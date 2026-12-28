import type { DatabaseSync } from 'node:sqlite';
import type { OverviewPlan, OverviewPlanValues } from '../../shared/overview-plan.ts';
import { resolveTeamPlanSessions } from '../../shared/team-plan.ts';
import { parsePlanWeekRpe } from '../../shared/team-plan-week.ts';
import { effectiveWeekPlans } from '../training-plan/effective-week-plans.ts';
import { durationTotals } from '../../shared/plan-duration.ts';
import type { TeamPlanSession } from '../../shared/team-plan.ts';

const emptyValues = (): OverviewPlanValues => ({
  specialDurationMin: null,
  physicalDurationMin: null,
  specialLoadAu: null,
  physicalLoadKg: null,
});

export function readOverviewPlan(
  db: DatabaseSync,
  scope: {
    project: string;
    teamIds: number[];
    athleteIds: number[];
    individualId: number | null;
    from: string;
    to: string;
  }
): OverviewPlan {
  const { project, from, to, individualId } = scope;
  const scopedSessions: TeamPlanSession[] = [];
  const byDate = new Map<string, OverviewPlanValues>();
  function day(date: string) {
    const values = byDate.get(date) ?? emptyValues();
    byDate.set(date, values);
    return values;
  }
  for (const teamId of scope.teamIds) {
    for (const plan of effectiveWeekPlans(db, teamId, project, from, to)) {
      const sessions =
        individualId === null ? plan.data.sessions : resolveTeamPlanSessions(plan, individualId);
      for (const session of sessions) {
        if (!(session.date >= from && session.date <= to)) continue;
        scopedSessions.push(session);
        const minutes = session.durationMin;
        if (
          session.category !== 'special' ||
          typeof minutes !== 'number' ||
          !Number.isFinite(minutes) ||
          minutes < 0
        )
          continue;
        const values = day(session.date);
        values.specialDurationMin = (values.specialDurationMin ?? 0) + minutes;
        const intensity = session.intensity?.trim() ?? '';
        const rpe = /^(RPE|PRE)/iu.test(intensity) && parsePlanWeekRpe(intensity);
        if (rpe)
          values.specialLoadAu = (values.specialLoadAu ?? 0) + minutes * Number(rpe.slice(4));
      }
    }
  }
  const strengthDays = db
    .prepare(
      `
    SELECT training_date AS date, AVG(planned_duration_min) AS minutes,
      SUM((SELECT SUM(json_extract(s.value,'$.plannedWeightKg') * json_extract(s.value,'$.plannedReps'))
        FROM json_each(d.plan_json) a, json_each(a.value,'$.sets') s)) AS kg
    FROM strength_day_statuses d
    WHERE project = ? AND training_date BETWEEN ? AND ?
      AND athlete_id IN (SELECT value FROM json_each(?))
    GROUP BY training_date
  `
    )
    .all(project, from, to, JSON.stringify(scope.athleteIds)) as Array<{
    date: string;
    minutes: number | null;
    kg: number | null;
  }>;
  for (const row of strengthDays) {
    const values = day(row.date);
    values.physicalDurationMin = row.minutes;
    values.physicalLoadKg = row.kg;
  }
  const days = [...byDate]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, values]) => ({ date, ...values }));
  const totals = emptyValues();
  for (const key of Object.keys(totals) as Array<keyof OverviewPlanValues>) {
    for (const row of days) {
      const value = row[key];
      if (value !== null) totals[key] = (totals[key] ?? 0) + value;
    }
  }
  const totalDurationMin =
    totals.specialDurationMin === null && totals.physicalDurationMin === null
      ? null
      : (totals.specialDurationMin ?? 0) + (totals.physicalDurationMin ?? 0);
  return {
    days,
    durationRows: durationTotals(scopedSessions),
    sessions: scopedSessions,
    summary: { ...totals, totalDurationMin },
  };
}
