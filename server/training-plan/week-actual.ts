import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../core/auth.ts';
import { db } from '../core/db.ts';
import { beijingDate } from '../core/coach-daily-todos.ts';
import {
  readTeamPlanChecks,
  writeTeamPlanCheck,
  TeamPlanCheckError,
} from '../core/team-plan-checks.ts';
import { TrainingPlanLinkError } from '../core/training-plan-links.ts';
import {
  ergResultSchema,
  insertSession,
  sessionSchema,
  TrainingInputError,
} from '../athlete/training-session-service.ts';
import { COACH_REPORT_SOURCE } from '../athlete/self-daily-service.ts';
import { teamPlanScope } from './team-plan-scope.ts';
import { readTeamPlans } from './team-plan-service.ts';
import { resolveTeamPlanSessions } from '../../shared/team-plan.ts';
import type { WeekActual } from '../../shared/week-actual.ts';

const sessionId = z.string().min(1).max(100);
const metric = z.number().finite().nullable();
const action = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('check'),
    items: z
      .array(z.object({ sessionId, revision: z.number().int().nonnegative() }))
      .min(1)
      .max(1000),
    status: z.enum(['executed', 'cancelled']).nullable(),
    reason: z.string().max(500).optional(),
  }),
  z.object({
    kind: z.literal('save'),
    sessionId,
    rows: z
      .array(
        z.object({
          athleteId: z.number().int().positive(),
          status: z.enum(['完成', '部分完成', '未参加']).optional(),
          note: z.string().trim().max(300).optional(),
          duration: metric,
          distance: metric,
          rpe: metric,
          ergResult: ergResultSchema.optional(),
        })
      )
      .min(1),
  }),
]);
class Conflict extends Error {}
class Forbidden extends Error {}

function handle(req: Request, res: Response) {
  const user = req.authUser!;
  const id = Number(req.params.id);
  const input = req.method === 'POST' ? action.safeParse(req.body) : null;
  if (!Number.isSafeInteger(id) || id <= 0 || input?.success === false)
    return res.status(400).json({ message: '请核对计划和录入数据' });
  const change = input?.data;
  db.exec(change ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    const scope = teamPlanScope(db, user);
    const plan = readTeamPlans(db).find((p) => p.id === id);
    if (!plan || !scope.teams.some((t) => t.id === plan.teamId && t.project === plan.project))
      throw new Forbidden('无权维护该队伍');
    if (plan.status !== 'published') throw new Conflict('计划版本已变化，请刷新');
    const athletes = scope.athletes
      .filter((a) => a.teamId === plan.teamId && a.project === plan.project)
      .map(({ id, name }) => ({ id, name }));
    const today = beijingDate(new Date());
    const snapshot = (): WeekActual => {
      const records = db
        .prepare(
          `SELECT s.athlete_id AS athleteId,l.session_id AS sessionId,s.session_date AS date,
 CASE WHEN s.duration_reported=1 THEN s.duration_min END AS duration,
 CASE WHEN s.distance_reported=1 THEN s.distance_km END AS distance,s.rpe,a.status,a.note
 FROM training_plan_execution_links l JOIN training_sessions s ON s.id=l.training_session_id
 LEFT JOIN plan_attendance a ON a.training_session_id=s.id
 JOIN training_plans p ON p.id=l.plan_id
 WHERE p.root_id=? AND p.team_id=? AND s.project_code=? AND s.project_status='confirmed'
 AND s.is_demo=0 AND s.quality IN ('valid','partial')
 AND lower(s.source) NOT LIKE '%demo%' AND lower(s.source) NOT LIKE '%seed%'
 AND lower(s.source) NOT LIKE '%estimated%' AND lower(s.source) NOT LIKE '%synthetic%'
 AND lower(s.source) NOT LIKE '%simulation%'`
        )
        .all(plan.rootId, plan.teamId, plan.project) as WeekActual['records'];
      const absent = db
        .prepare(
          "SELECT a.athlete_id AS athleteId,a.session_id AS sessionId,a.training_date AS date,a.status,a.note,null AS duration,null AS distance,null AS rpe FROM plan_attendance a JOIN training_plans p ON p.id=a.plan_id WHERE p.root_id=? AND p.team_id=? AND a.status='未参加'"
        )
        .all(plan.rootId, plan.teamId) as WeekActual['records'];
      for (const a of absent)
        if (
          !records.some(
            (r) => r.sessionId === a.sessionId && r.athleteId === a.athleteId && r.date === a.date
          )
        )
          records.push(a);
      const members = new Set(athletes.map((a) => a.id));
      return {
        today,
        athletes,
        checks: readTeamPlanChecks(db, id).map(
          ({ sessionId, itemId, status, reason, revision }) => ({
            sessionId,
            itemId,
            status,
            reason,
            revision,
          })
        ),
        records: records.filter((r) => members.has(r.athleteId)),
      };
    };
    const before = snapshot();
    const sessions = plan.data.sessions.filter((s) => s.category !== 'physical');
    if (change?.kind === 'check') {
      for (const item of change.items) {
        const s = sessions.find((s) => s.id === item.sessionId);
        if (!s || (change.status === 'executed' && s.date > today))
          throw new Conflict('请核对训练日期和项目');
        if (
          change.items.length > 1 &&
          before.checks.some((c) => c.sessionId === s.id && c.status !== 'pending')
        )
          throw new Conflict('确认状态已变化，请刷新');
        writeTeamPlanCheck(db, {
          ...item,
          planId: id,
          userId: user.id,
          status: change.status,
          reason: change.reason,
        });
      }
    }
    if (change?.kind === 'save') {
      const s = sessions.find((s) => s.id === change.sessionId);
      if (
        !s ||
        s.date > today ||
        before.checks.some((c) => c.sessionId === s.id && !c.itemId && c.status === 'cancelled')
      )
        throw new Conflict('请核对训练日期和取消状态');
      const seen = new Set(
        before.records
          .filter((r) => r.sessionId === s.id && r.date === s.date)
          .map((r) => r.athleteId)
      );
      for (const { athleteId, status = '完成', note = '', ...values } of change.rows) {
        const member = athletes.find((a) => a.id === athleteId);
        if (!member) throw new Forbidden('运动员不在当前队伍授权范围');
        if (seen.has(athleteId)) throw new Conflict(member.name + '已有记录，请刷新后重试');
        seen.add(athleteId);
        const saveAttendance = (trainingId: number | null) =>
          db
            .prepare(
              'INSERT INTO plan_attendance(plan_id,session_id,athlete_id,training_date,status,note,training_session_id) VALUES(?,?,?,?,?,?,?)'
            )
            .run(id, s.id, athleteId, s.date, status, note, trainingId);
        if (status === '未参加') {
          if (Object.values(values).some((v) => v !== null))
            throw new Conflict('未参加不能填报训练量');
          saveAttendance(null);
          continue;
        }
        const target = resolveTeamPlanSessions(plan, athleteId).find((t) => t.id === s.id)!;
        const row = sessionSchema.safeParse({
          ...values,
          teamPlanId: id,
          planSessionId: s.id,
          date: s.date,
          startTime: '',
          trainingType: s.category === 'special' ? '专项训练' : '恢复训练',
          content: target.content,
          activityCode: target.activityCode,
        });
        if (!row.success)
          throw new TrainingInputError(member.name + '的时长、距离、RPE 或训练内容不符合填报要求');
        saveAttendance(insertSession(athleteId, row.data, COACH_REPORT_SOURCE, user.id));
      }
    }
    if (change)
      db.prepare(
        "INSERT INTO audit_logs(user_id,action,entity_type,entity_id,detail) VALUES(?,?,'training_plan',?,?)"
      ).run(
        user.id,
        change.kind === 'save' ? 'TEAM_PLAN_ACTUAL' : 'TEAM_PLAN_CHECK_BATCH',
        id,
        JSON.stringify(
          change.kind === 'save'
            ? { sessionId: change.sessionId, count: change.rows.length }
            : change
        )
      );
    const result = change ? snapshot() : before;
    db.exec('COMMIT');
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  } catch (e) {
    if (db.isTransaction) db.exec('ROLLBACK');
    if (e instanceof Forbidden) return res.status(403).json({ message: e.message });
    if (e instanceof Conflict || e instanceof TeamPlanCheckError)
      return res.status(409).json({ message: e.message });
    if (e instanceof TrainingInputError || e instanceof TrainingPlanLinkError)
      return res.status(400).json({ message: e.message });
    throw e;
  }
}
export function registerWeekActual(app: Express) {
  const roles = requireRole('SCC', 'REG', 'TD', 'DMD');
  app
    .route('/api/team-plans/:id/actual')
    .get(requireAuth, roles, handle)
    .post(requireAuth, roles, handle);
}
