import { db } from '../core/db.ts';
import { teamPlanScope } from '../training-plan/team-plan-scope.ts';
import { effectiveWeekPlans } from '../training-plan/effective-week-plans.ts';
import { readTeamPlanChecks } from '../core/team-plan-checks.ts';
import { readStrengthDayActual } from '../strength/strength-day-actual.ts';
import { readTeamCoaches } from '../core/coach-team-responsibility.ts';
import { readOrganization } from '../access/coach-organization.ts';
import { supervisorName } from '../../shared/coach-organization.ts';
import { weekDate, weekStart, planWeekPeriods } from '../../shared/team-plan-week.ts';
import { resolveTeamPlanSessions } from '../../shared/team-plan.ts';
import { actualStatus, type ActualTeam } from '../../shared/actual-training.ts';
import type { StrengthPlannedAction } from '../../shared/strength-day-plan.ts';
import type { AuthUser } from '../core/shared-server.ts';

export function actualTraining(
  user: AuthUser,
  from: string,
  to: string,
  today: string,
  coach: string
): ActualTeam[] {
  const scope = teamPlanScope(db, user);
  const org = readOrganization().entries;
  const result: ActualTeam[] = [];
  const records =
    db.prepare(`SELECT s.session_date date,s.training_type kind,s.structure_type structure,l.session_id session,p.root_id root
 FROM training_sessions s LEFT JOIN training_plan_execution_links l ON l.training_session_id=s.id
 LEFT JOIN training_plans p ON p.id=l.plan_id
 WHERE s.athlete_id=? AND s.project_code=? AND s.session_date BETWEEN ? AND ? AND s.project_status='confirmed'
 AND s.quality IN ('valid','partial') AND s.is_demo=0 AND lower(s.source) NOT GLOB '*demo*'
 AND lower(s.source) NOT GLOB '*seed*' AND lower(s.source) NOT GLOB '*estimated*'
 AND lower(s.source) NOT GLOB '*synthetic*' AND lower(s.source) NOT GLOB '*simulation*'`);
  const attendance = db.prepare(
    `SELECT a.training_date date,a.session_id session,p.root_id root FROM plan_attendance a JOIN training_plans p ON p.id=a.plan_id WHERE a.athlete_id=? AND p.team_id=? AND a.training_date BETWEEN ? AND ? AND a.status='未参加'`
  );
  const strength = db.prepare(
    'SELECT training_date date,status,plan_json data FROM strength_day_statuses WHERE athlete_id=? AND project=? AND training_date BETWEEN ? AND ?'
  );
  for (const team of scope.teams) {
    if (
      user.role === 'SCC' &&
      !readTeamCoaches(db, team.project, team.name).some((c) => c.id === user.id)
    )
      continue;
    const coaches = readTeamCoaches(db, team.project, team.name)
      .filter((c) => !coach || String(c.id) === coach)
      .map((c) => ({ id: c.id, name: c.displayName, leader: supervisorName(org, c.displayName) }));
    if (coach && !coaches.length) continue;
    const plans = effectiveWeekPlans(db, team.id, team.project, from, to);
    const cancelled = new Map(
      plans.map((p) => [
        p.id,
        new Set(
          readTeamPlanChecks(db, p.id)
            .filter((c) => !c.itemId && c.status === 'cancelled')
            .map((c) => c.sessionId)
        ),
      ])
    );
    const days: ActualTeam['days'] = [];
    for (const { id, name } of scope.athletes.filter(
      (a) => a.teamId === team.id && a.project === team.project
    )) {
      const actual = records.all(id, team.project, from, to);
      const absent = attendance.all(id, team.id, from, to);
      const personal = strength.all(id, team.project, from, to);
      for (let date = from; date <= to; date = weekDate(date, 1)) {
        const plan = plans.find((p) => p.startDate === weekStart(date));
        const sessions = plan
            ? resolveTeamPlanSessions(plan, id).filter(
                (s) => s.date === date && !cancelled.get(plan.id)?.has(s.id)
              )
            : [],
          day = personal.find((r) => r.date === date),
          actions = day?.data ? (JSON.parse(String(day.data)) as StrengthPlannedAction[]) : [],
          logged = actual.filter((r) => r.date === date),
          missing: string[] = [],
          review: string[] = [];
        let total = 0;
        for (const s of sessions.filter((s) => s.category !== 'physical')) {
          total++;
          if (
            [...logged, ...absent].some(
              (r) => r.date === date && r.root === plan?.rootId && r.session === s.id
            )
          )
            continue;
          const label = [
            s.period,
            s.category === 'special' ? '专项' : '恢复',
            s.content || s.items?.map((i) => i.title).join('、'),
          ].join(' · ');
          if (
            logged.some(
              (r) => !r.session && r.structure !== '体能训练' && !/力量|体能/.test(String(r.kind))
            )
          )
            review.push(label);
          else missing.push(label);
        }
        const physical = sessions.filter((s) => s.category === 'physical');
        if (day?.status !== '休息日' && (actions.length || physical.length)) {
          const sets = readStrengthDayActual(
            { project: team.project, athleteId: id, date },
            actions
          );
          const unlinked =
            logged.some(
              (r) =>
                !r.session &&
                (r.structure === '体能训练' || /力量|体能/.test(String(r.kind))) &&
                r.kind !== '力量训练'
            ) || logged.some((r) => r.kind === '力量训练' && !sets.length);
          for (const action of actions)
            action.sets.forEach((set, i) => {
              total++;
              const value = sets.find((v) => v.id === set.id);
              if (value?.actualReps != null && value.actualWeightKg != null) return;
              const label = '体能 · ' + action.name + ' 第' + (i + 1) + '组';
              if (unlinked && !value) review.push(label);
              else missing.push(label);
            });
          if (!actions.length) {
            total++;
            const label = '体能 · ' + physical.map((s) => s.content).join('、');
            if (unlinked) review.push(label);
            else missing.push(label);
          }
        }
        const rest = planWeekPeriods.every(
          (p) => plan?.data.week?.slots[date + ':' + p.code] === 'rest'
        );
        days.push({
          id,
          name,
          date,
          status: actualStatus(today, date, total, missing, review, rest),
          missing,
          review,
        });
      }
    }
    result.push({ ...team, coaches, days });
  }
  return result;
}
