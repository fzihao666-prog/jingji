import type { Express } from 'express';
import { z } from 'zod';
import { isProject } from '../../shared/projects.ts';
import { ATHLETE_TRAINING_STATUSES } from '../../shared/strength-day-status.ts';
import type { StrengthPlannedAction } from '../../shared/strength-day-plan.ts';
import { requireAuth, requireRole } from '../core/auth.ts';
import type { AuthUser } from '../core/shared-server.ts';
import { isValidIsoDate } from '../core/date-utils.ts';
import { db } from '../core/db.ts';
import { accessibleAthleteIds, hasAthleteAccess } from '../core/permissions.ts';
import { readStrengthDayActual, saveStrengthDayActual } from './strength-day-actual.ts';

const athleteIdSchema = z.string().regex(/^[1-9]\d{0,15}$/).transform(Number).refine(Number.isSafeInteger);
const date = z.string().length(10).refine(isValidIsoDate);
const project = z.string().max(64).refine(isProject);
const range = z.object({ project, from: date, to: date }).strict().refine(({ from, to }) =>
  from <= to && Date.parse(to) - Date.parse(from) < 31 * 86_400_000
);
const update = z.object({ project, date, status: z.enum(ATHLETE_TRAINING_STATUSES) }).strict();
const planScope = z.object({ project, date }).strict();
const plannedSet = z.object({
  id: z.uuid(),
  plannedReps: z.number().int().positive(),
  plannedWeightKg: z.number().nonnegative(),
}).strict().refine(({ plannedReps, plannedWeightKg }) => Number.isFinite(plannedReps * plannedWeightKg));
const plannedAction = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(120),
  sets: z.array(plannedSet).min(1),
}).strict();
const planUpdate = planScope.extend({
  version: z.number().int().nonnegative(),
  actions: z.array(plannedAction).refine((actions) => {
    const ids = actions.flatMap(({ id, sets }) => [id, ...sets.map((set) => set.id)]);
    return ids.length === new Set(ids).size;
  }),
});
const actualUpdate = planScope.extend({
  version: z.number().int().nonnegative(),
  sets: z.array(z.object({
    id: z.uuid(),
    actualReps: z.number().int().nonnegative().nullable(),
    actualWeightKg: z.number().nonnegative().nullable(),
  }).strict().refine(({ actualReps, actualWeightKg }) =>
    Number.isFinite((actualReps ?? 0) * (actualWeightKg ?? 0))
  )).min(1),
});

type PlanRow = { status: string; planJson: string | null; version: number };

function permitted(user: AuthUser, athleteId: number, project: string) {
  return hasAthleteAccess(user, athleteId) && Boolean(
    db.prepare('SELECT 1 FROM athletes WHERE id = ? AND project = ? AND active = 1')
      .get(athleteId, project)
  );
}

export function registerStrengthDayStatusRoutes(app: Express) {
  app.get('/api/strength-day-summary', requireAuth, (req, res) => {
    const query = range.safeParse(Object.fromEntries(Object.entries(req.query).filter(([key]) => key !== 'athleteId' && key !== 'teamId')));
    const athlete = athleteIdSchema.optional().safeParse(req.query.athleteId);
    const team = athleteIdSchema.optional().safeParse(req.query.teamId);
    if (!query.success || !athlete.success || !team.success)
      return res.status(400).json({ message: '请选择有效的汇总范围。' });
    const { project, from, to } = query.data;
    const roster = db.prepare(`SELECT id FROM athletes WHERE active = 1 AND project = ?
      AND (? IS NULL OR team_id = ?) AND (? IS NULL OR id = ?)
      AND id IN (SELECT value FROM json_each(?))`).all(project, team.data ?? null, team.data ?? null,
      athlete.data ?? null, athlete.data ?? null, JSON.stringify(accessibleAthleteIds(req.authUser!)));
    const ids = JSON.stringify(roster.map(({ id }) => id));
    const plans = db.prepare(`SELECT athlete_id AS athleteId, training_date AS date, plan_json AS planJson, status
      FROM strength_day_statuses WHERE project = ? AND training_date BETWEEN ? AND ?
      AND athlete_id IN (SELECT value FROM json_each(?)) ORDER BY training_date`)
      .all(project, from, to, ids) as { athleteId: number; date: string; planJson: string | null; status: string }[];
    const entries = plans.map(({ athleteId, date, planJson, status }) => {
      const actions = planJson ? JSON.parse(planJson) as StrengthPlannedAction[] : [];
      const actual = readStrengthDayActual({ project, athleteId, date }, actions);
      return { athleteId, date, status, actions, actual };
    });
    const days = entries.filter(entry => entry.actions.length > 0).map(({ date, actions, actual }) => {
      const plannedLoad = actions.flatMap(action => action.sets).reduce((sum, set) => sum + set.plannedReps * set.plannedWeightKg, 0);
      const measured = actual.flatMap(set => set.actualReps !== null && set.actualWeightKg !== null ? [set.actualReps * set.actualWeightKg] : []);
      return { date, plannedLoad, actualLoad: measured.length ? measured.reduce((sum, value) => sum + value, 0) : null };
    });
    const pre = db.prepare(`SELECT AVG(d.value_num) AS average FROM training_record_details d
      JOIN training_sessions s ON s.id = d.session_id
      WHERE d.template_name = '每日训练' AND d.field = 'PRE' AND d.detail_order = 1
      AND s.project_code = ? AND s.project_status = 'confirmed' AND s.is_demo = 0
      AND s.quality IN ('valid', 'partial') AND s.session_date BETWEEN ? AND ?
      AND s.athlete_id IN (SELECT value FROM json_each(?)) AND (? IS NULL OR d.team_id = ?)`)
      .get(project, from, to, ids, team.data ?? null, team.data ?? null)?.average ?? null;
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ days, pre, entries });
  });
  const path = '/api/athletes/:athleteId/strength-day-statuses';
  app.get(path, requireAuth, (req, res) => {
    const id = athleteIdSchema.safeParse(req.params.athleteId);
    const query = range.safeParse(req.query);
    if (!id.success || !query.success)
      return res.status(400).json({ message: '请选择有效的运动员、运动项目和日期范围。' });
    const { project, from, to } = query.data;
    if (!permitted(req.authUser!, id.data, project))
      return res.status(403).json({ message: '无权查看该运动员的当日训练情况。' });
    res.setHeader('Cache-Control', 'no-store');
    const days = db.prepare(`SELECT d.training_date AS date, d.status, d.plan_json IS NOT NULL AS hasPlan,
      d.plan_json IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM json_each(d.plan_json) action CROSS JOIN json_each(action.value, '$.sets') planned
        WHERE NOT EXISTS (
          SELECT 1 FROM strength_day_actual_inputs input
          WHERE input.project = d.project AND input.athlete_id = d.athlete_id
            AND input.training_date = d.training_date AND input.plan_set_id = json_extract(planned.value, '$.id')
            AND input.result_set_id IS NOT NULL
        )
      ) AS actualComplete
      FROM strength_day_statuses d WHERE d.project = ? AND d.athlete_id = ? AND d.training_date BETWEEN ? AND ?
      ORDER BY d.training_date`).all(project, id.data, from, to).map((day) => ({
        ...day, hasPlan: Boolean(day.hasPlan), actualComplete: Boolean(day.actualComplete),
      }));
    return res.json({ days });
  });

  app.put(path, requireAuth, requireRole('SCC', 'REG', 'TD', 'DMD'), (req, res) => {
    const id = athleteIdSchema.safeParse(req.params.athleteId);
    const body = update.safeParse(req.body);
    if (!id.success || !body.success)
      return res.status(400).json({ message: '请选择有效的运动员、日期和训练情况。' });
    const { project, date, status } = body.data;
    if (!permitted(req.authUser!, id.data, project))
      return res.status(403).json({ message: '无权修改该运动员的当日训练情况。' });
    db.prepare(`INSERT INTO strength_day_statuses (project, athlete_id, training_date, status)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(project, athlete_id, training_date) DO UPDATE SET status = excluded.status`)
      .run(project, id.data, date, status);
    return res.json({ date, status });
  });

  const planPath = '/api/athletes/:athleteId/strength-day-plan';
  const readPlan = db.prepare(`SELECT status, plan_json AS planJson, plan_version AS version
    FROM strength_day_statuses WHERE project = ? AND athlete_id = ? AND training_date = ?`);
  const writePlan = db.prepare(`UPDATE strength_day_statuses SET plan_json = ?, plan_version = plan_version + 1
    WHERE project = ? AND athlete_id = ? AND training_date = ? AND status = '在训' AND plan_version = ?
    RETURNING plan_version AS version`);
  function planResult(project: string, athleteId: number, date: string, actions: StrengthPlannedAction[], version: number) {
    return { actions, version, actual: readStrengthDayActual({ project, athleteId, date }, actions) };
  }

  app.get(planPath, requireAuth, (req, res) => {
    const id = athleteIdSchema.safeParse(req.params.athleteId);
    const query = planScope.safeParse(req.query);
    if (!id.success || !query.success)
      return res.status(400).json({ message: '请选择有效的运动员、运动项目和日期。' });
    const { project, date } = query.data;
    if (!permitted(req.authUser!, id.data, project))
      return res.status(403).json({ message: '无权查看该运动员的每日计划。' });
    const row = readPlan.get(project, id.data, date) as PlanRow | undefined;
    const actions = row?.planJson ? JSON.parse(row.planJson) as StrengthPlannedAction[] : [];
    res.setHeader('Cache-Control', 'no-store');
    return res.json(planResult(project, id.data, date, actions, row?.version ?? 0));
  });

  app.put(planPath, requireAuth, requireRole('SCC', 'REG', 'TD', 'DMD'), (req, res) => {
    const id = athleteIdSchema.safeParse(req.params.athleteId);
    const body = planUpdate.safeParse(req.body);
    if (!id.success || !body.success)
      return res.status(400).json({ message: '请核对动作、组数、计划次数和重量。' });
    const { project, date, version, actions } = body.data;
    if (!permitted(req.authUser!, id.data, project))
      return res.status(403).json({ message: '无权修改该运动员的每日计划。' });
    const planJson = actions.length ? JSON.stringify(actions) : null;
    const saved = writePlan.get(planJson, project, id.data, date, version) as { version: number } | undefined;
    if (!saved) {
      const current = readPlan.get(project, id.data, date) as PlanRow | undefined;
      if (current?.status !== '在训')
        return res.status(409).json({ message: '当日训练情况需要设为在训才能保存计划。' });
      if (current.planJson === planJson) return res.json(planResult(project, id.data, date, actions, current.version));
      return res.status(409).json({ message: '计划已被更新，请关闭弹窗并重新打开后再编辑。' });
    }
    return res.json(planResult(project, id.data, date, actions, saved.version));
  });

  app.put('/api/athletes/:athleteId/strength-day-actual', requireAuth, requireRole('SCC', 'REG', 'TD', 'DMD'), (req, res) => {
    const id = athleteIdSchema.safeParse(req.params.athleteId);
    const body = actualUpdate.safeParse(req.body);
    if (!id.success || !body.success)
      return res.status(400).json({ message: '请核对训练组、实际次数和重量。' });
    const { project, date, version, sets } = body.data;
    const athleteId = id.data;
    const scope = { project, athleteId, date };
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!permitted(req.authUser!, athleteId, project)) {
        db.exec('ROLLBACK');
        return res.status(403).json({ message: '无权录入该运动员的实际完成情况。' });
      }
      const row = readPlan.get(project, athleteId, date) as PlanRow | undefined;
      if (!row?.planJson || row.status !== '在训') {
        db.exec('ROLLBACK');
        return res.status(409).json({ message: '当日需要标记为在训并已有计划，才能录入实际完成情况。' });
      }
      const actions = JSON.parse(row.planJson) as StrengthPlannedAction[];
      const plannedIds = new Set(actions.flatMap((action) => action.sets.map((set) => set.id)));
      if (plannedIds.size !== sets.length || new Set(sets.map((set) => set.id)).size !== sets.length
        || sets.some((set) => !plannedIds.has(set.id))) {
        db.exec('ROLLBACK');
        return res.status(409).json({ message: '计划组已变化，请重新打开弹窗后录入。' });
      }
      const existing = planResult(project, athleteId, date, actions, row.version);
      const actualById = new Map(existing.actual.map((set) => [set.id, set]));
      if (sets.every(({ id, actualReps, actualWeightKg }) =>
        (actualById.get(id)?.actualReps ?? null) === actualReps
        && (actualById.get(id)?.actualWeightKg ?? null) === actualWeightKg)) {
        db.exec('COMMIT');
        return res.json(existing);
      }
      if (version !== row.version) {
        db.exec('ROLLBACK');
        return res.status(409).json({ message: '计划或实测数据已更新，请重新打开弹窗后录入。' });
      }
      saveStrengthDayActual(scope, actions, sets, req.authUser!.id);
      db.prepare(`UPDATE strength_day_statuses SET plan_version = plan_version + 1
        WHERE project = ? AND athlete_id = ? AND training_date = ?`).run(project, athleteId, date);
      const result = planResult(project, athleteId, date, actions, row.version + 1);
      db.exec('COMMIT');
      return res.json(result);
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  });
}
