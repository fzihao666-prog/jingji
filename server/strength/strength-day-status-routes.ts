import type { Express, RequestHandler } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { isProject } from '../../shared/projects.ts';
import { STRENGTH_DAY_STATUSES, type StrengthPersonalAttendance, type StrengthTeamAttendance, type StrengthWorkbenchMember } from '../../shared/strength-day-status.ts';
import { STRENGTH_COMPLETION_STATUSES, type StrengthActualSet, type StrengthPlannedAction } from '../../shared/strength-day-plan.ts';
import { STRENGTH_CONTENT_ANALYSIS_CATEGORIES } from '../../shared/strength-training.ts';
import { trainingLoadCategory, type TrainingContentSource } from '../../shared/training-content-category.ts';
import { requireAuth, requireRole } from '../core/auth.ts';
import { beijingDate } from '../core/coach-daily-todos.ts';
import type { AuthUser } from '../core/shared-server.ts';
import { isValidIsoDate } from '../core/date-utils.ts';
import { db } from '../core/db.ts';
import { accessibleAthleteIds, accountPermissions, hasAthleteAccess, permissionsAllowProjectTeam } from '../core/permissions.ts';
import { readStrengthDayActual, saveStrengthDayActual } from './strength-day-actual.ts';
import { dailySrpeByAthletes } from './daily-load-service.ts';
import { strengthReadScope } from './strength-read-scope.ts';
import { importStrengthDayPlans, StrengthDayPlanImportError } from './strength-day-plan-import.ts';
import { buildStrengthDayPlanWorkbook, readStrengthDayPlanWorkbook, STRENGTH_DAY_PLAN_MAX_BYTES } from './strength-day-plan-workbook.ts';

const athleteIdSchema = z.string().regex(/^[1-9]\d{0,15}$/).transform(Number).refine(Number.isSafeInteger);
const date = z.string().length(10).refine(isValidIsoDate);
const project = z.string().max(64).refine(isProject);
const dateRange = z.object({ project, from: date, to: date }).strict();
const validRange = ({ from, to }: { from: string; to: string }) =>
  from <= to && Date.parse(to) - Date.parse(from) < 31 * 86_400_000;
const range = dateRange.refine(validRange);
const baselineSetup = dateRange.extend({ teamId: z.number().int().positive() }).refine(validRange);
const attendanceEditorRoles = ['SCC', 'REG', 'TD', 'DMD'] as const;
const uploadPlan = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: STRENGTH_DAY_PLAN_MAX_BYTES, files: 1, fields: 1, parts: 3 },
}).single('file');
const uploadPlanWithErrors: RequestHandler = (req, res, next) => {
  uploadPlan(req, res, (error: unknown) => {
    if (error || !req.file || !/\.xlsx$/i.test(req.file.originalname))
      return res.status(400).json({ message: '请选择不超过 2 MB 的 .xlsx 计划文件。' });
    next();
  });
};
const update = z.object({ project, date, status: z.enum(STRENGTH_DAY_STATUSES) }).strict();
const planScope = z.object({ project, date }).strict();
const plannedSet = z.object({
  id: z.uuid(),
  plannedReps: z.number().int().positive(),
  plannedWeightKg: z.number().nonnegative(),
}).strict().refine(({ plannedReps, plannedWeightKg }) => Number.isFinite(plannedReps * plannedWeightKg));
const duration = z.number().int().nonnegative().max(1439).nullable();
const plannedAction = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(120),
  category: z.enum(STRENGTH_CONTENT_ANALYSIS_CATEGORIES).optional(),
  sets: z.array(plannedSet).min(1),
}).strict();
const planUpdate = planScope.extend({
  version: z.number().int().nonnegative(),
  plannedDurationMin: duration,
  actions: z.array(plannedAction).refine((actions) => {
    const ids = actions.flatMap(({ id, sets }) => [id, ...sets.map((set) => set.id)]);
    return ids.length === new Set(ids).size;
  }),
});
const actualUpdate = planScope.extend({
  version: z.number().int().nonnegative(),
  actualDurationMin: duration,
  completionStatus: z.enum(STRENGTH_COMPLETION_STATUSES).optional(),
  actualNote: z.string().trim().max(300).optional(),
  sets: z.array(z.object({
    id: z.uuid(),
    actualReps: z.number().int().nonnegative().nullable(),
    actualWeightKg: z.number().nonnegative().nullable(),
    durationMin: duration.optional().nullable(),
    rpe: z.number().min(0).max(10).optional().nullable(),
  }).strict().refine(({ actualReps, actualWeightKg, durationMin, rpe }) =>
    Number.isFinite((actualReps ?? 0) * (actualWeightKg ?? 0))
    && Number.isFinite((durationMin ?? 0) * (rpe ?? 0))
  )).min(1),
});
const batchActualUpdate = z.object({
  project, date,
  rows: z.array(z.object({
    athleteId: z.number().int().positive(),
    version: z.number().int().nonnegative(),
    status: z.enum(STRENGTH_COMPLETION_STATUSES),
    note: z.string().trim().max(300),
    actualDurationMin: duration,
    sets: z.array(z.object({
      id: z.uuid(),
      actualReps: z.number().int().nonnegative().nullable(),
      actualWeightKg: z.number().nonnegative().nullable(),
      durationMin: duration.optional().nullable(),
      rpe: z.number().min(0).max(10).optional().nullable(),
    }).strict().refine(({ actualReps, actualWeightKg, durationMin, rpe }) =>
      Number.isFinite((actualReps ?? 0) * (actualWeightKg ?? 0))
      && Number.isFinite((durationMin ?? 0) * (rpe ?? 0))
    )).max(200),
  }).strict()).min(1).max(500),
}).strict();

function actualValues(status: typeof STRENGTH_COMPLETION_STATUSES[number], sets: StrengthActualSet[]): StrengthActualSet[] {
  return status === '未参加'
    ? sets.map(({ id }) => ({ id, actualReps: null, actualWeightKg: null, durationMin: null, rpe: null }))
    : sets;
}

type PlanRow = { status: string; planJson: string | null; plannedDurationMin: number | null; actualDurationMin: number | null; completionStatus: typeof STRENGTH_COMPLETION_STATUSES[number]; actualNote: string; version: number };

function permitted(user: AuthUser, athleteId: number, project: string) {
  return hasAthleteAccess(user, athleteId) && Boolean(
    db.prepare('SELECT 1 FROM athletes WHERE id = ? AND project = ? AND active = 1')
      .get(athleteId, project)
  );
}

function teamAttendanceScope(user: AuthUser, project: string, teamId: number) {
  if (user.role === 'ATL') return false;
  const team = db.prepare('SELECT name FROM project_teams WHERE id = ? AND project = ? AND active = 1')
    .get(teamId, project);
  if (typeof team?.name !== 'string') return false;
  const permissions = accountPermissions(user.id);
  if (user.role === 'OBS')
    return permissions.projects.includes(project)
      && permissions.teams.some((item) => item.project === project && item.team === team.name);
  return permissionsAllowProjectTeam(permissions, project, team.name);
}

function readTeamAttendance(project: string, teamId: number, from: string, to: string, user: AuthUser): StrengthTeamAttendance | null {
  if (!teamAttendanceScope(user, project, teamId)) return null;
  const baseline = db.prepare(`
    SELECT json_array_length(b.athlete_ids_json) AS expected,
      (SELECT COUNT(DISTINCT s.athlete_id)
        FROM json_each(b.athlete_ids_json) member
        JOIN athletes a ON a.id = member.value AND a.team_id = b.team_id AND a.project = b.project
        JOIN strength_day_statuses s ON s.athlete_id = a.id AND s.project = b.project
        WHERE s.training_date BETWEEN ? AND ? AND json_array_length(s.plan_json) > 0
      ) AS planned
    FROM strength_attendance_baselines b WHERE b.project = ? AND b.team_id = ?
  `).get(from, to, project, teamId) as StrengthTeamAttendance['baseline'] | undefined;
  return {
    baseline: baseline ?? null,
    canSetBaseline: !baseline && attendanceEditorRoles.some((role) => role === user.role),
  };
}

function readPhysicalSessions(project: string, ids: string, from: string, to: string) {
  const sessions = db.prepare(`
    SELECT athlete_id AS athleteId, session_date AS date, training_category AS trainingCategory, activity_code AS activityCode,
      training_type AS trainingType, structure_type AS structureType, content
    FROM training_sessions
    WHERE athlete_id IN (SELECT value FROM json_each(?)) AND project_code = ? AND project_status = 'confirmed'
      AND session_date BETWEEN ? AND ?
      AND is_demo = 0 AND quality IN ('valid', 'partial')
      AND lower(source) NOT LIKE '%synthetic%' AND lower(source) NOT LIKE '%simulation%'
  `).all(ids, project, from, to) as (TrainingContentSource & { date: string; athleteId: number })[];
  return sessions.filter(session => trainingLoadCategory(session) === 'physical');
}

function readWorkbench(project: string, date: string, ids: string): StrengthWorkbenchMember[] {
  const trained = new Set(readPhysicalSessions(project, ids, date, date).map(session => session.athleteId));
  const members = db.prepare(`
    SELECT a.id, a.name, CASE current.status
      WHEN 'observation' THEN 'observation' WHEN 'restricted' THEN 'restricted'
      WHEN 'rehab' THEN 'rehab' WHEN 'suspended' THEN 'suspended' END AS injuryStatus
    FROM athletes a
    LEFT JOIN injury_records current ON current.id = (
      SELECT ir.id FROM injury_records ir WHERE ir.athlete_id = a.id
        AND ir.onset_date <= ? AND COALESCE(ir.note, '') NOT LIKE '%模拟数据%'
      ORDER BY datetime(ir.created_at) DESC, ir.id DESC LIMIT 1
    )
    WHERE a.id IN (SELECT value FROM json_each(?))
    ORDER BY a.name, a.id
  `).all(date, ids) as Omit<StrengthWorkbenchMember, 'hasPhysicalSession'>[];
  return members.map(member => ({ ...member, hasPhysicalSession: trained.has(member.id) }));
}

function readPersonalAttendance(
  project: string, athleteId: number, from: string, to: string,
  entries: { date: string; status: string; actions: StrengthPlannedAction[] }[],
): StrengthPersonalAttendance {
  const today = beijingDate(new Date());
  const done = new Set(readPhysicalSessions(project, JSON.stringify([athleteId]), from, to < today ? to : today)
    .map(session => session.date));
  const scheduled = entries.filter(entry => entry.status === '在训' && entry.actions.length > 0);
  const outstanding = scheduled.filter(entry => !done.has(entry.date));
  const incomplete = outstanding.filter(entry => entry.date < today).length;
  const planned = outstanding.length - incomplete;
  const completed = done.size;
  const periodDays = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;

  return {
    dayStatus: done.has(from) ? '已参训'
      : from >= today && scheduled.some(entry => entry.date === from) ? '待完成' : '未参训',
    isRestDay: entries.some(entry => entry.date === from && entry.status === '休息日'),
    period: { planned, completed, incomplete, noTraining: periodDays - outstanding.length - completed },
  };
}

export function registerStrengthDayStatusRoutes(app: Express) {
  // 组级负荷：按运动员与日期聚合 SRPE，不依赖课次。
  app.get('/api/strength/daily-srpe', requireAuth, (req, res) => {
    const scope = strengthReadScope(req.query);
    if (!scope) return res.status(400).json({ message: '运动员或日期范围无效。' });
    const selectedProject = project.safeParse(req.query.project);
    if (!selectedProject.success) return res.status(400).json({ message: '请选择有效的运动项目。' });
    const allowedIds = new Set(accessibleAthleteIds(req.authUser!));
    if (scope.ids.some((id) => !allowedIds.has(id)))
      return res.status(403).json({ message: '无权查看所选运动员的体能负荷。' });
    const roster = db.prepare('SELECT id FROM athletes WHERE project = ? AND active = 1 AND id IN (SELECT value FROM json_each(?))')
      .all(selectedProject.data, JSON.stringify(scope.ids));
    if (roster.length !== scope.ids.length) return res.status(403).json({ message: '运动员不属于当前项目。' });
    return res.json({ days: dailySrpeByAthletes(scope.ids, selectedProject.data, scope.from, scope.to) });
  });

  app.post('/api/strength-attendance-baseline', requireAuth, requireRole(...attendanceEditorRoles), (req, res) => {
    const input = baselineSetup.safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: '请选择有效的项目、队伍和汇总范围。' });
    const { project, teamId, from, to } = input.data;
    const user = req.authUser!;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!teamAttendanceScope(user, project, teamId)) {
        db.exec('ROLLBACK');
        return res.status(403).json({ message: '无权设置该队伍的应参训基准。' });
      }
      db.prepare(`
        INSERT INTO strength_attendance_baselines (project, team_id, athlete_ids_json, created_by)
        VALUES (?, ?, (SELECT json_group_array(id) FROM athletes WHERE project = ? AND team_id = ? AND active = 1), ?)
        ON CONFLICT (project, team_id) DO NOTHING
      `).run(project, teamId, project, teamId, user.id);
      const attendance = readTeamAttendance(project, teamId, from, to, user);
      db.exec('COMMIT');
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ attendance });
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  });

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
    const plans = db.prepare(`SELECT athlete_id AS athleteId, training_date AS date, plan_json AS planJson,
      planned_duration_min AS plannedDurationMin, actual_duration_min AS actualDurationMin,
      completion_status AS completionStatus, actual_note AS actualNote, plan_version AS version, status
      FROM strength_day_statuses WHERE project = ? AND training_date BETWEEN ? AND ?
      AND athlete_id IN (SELECT value FROM json_each(?)) ORDER BY training_date`)
      .all(project, from, to, ids) as { athleteId: number; date: string; planJson: string | null; plannedDurationMin: number | null; actualDurationMin: number | null; completionStatus: typeof STRENGTH_COMPLETION_STATUSES[number]; actualNote: string; version: number; status: string }[];
    const entries = plans.map(({ athleteId, date, planJson, plannedDurationMin, actualDurationMin, completionStatus, actualNote, version, status }) => {
      const actions = planJson ? JSON.parse(planJson) as StrengthPlannedAction[] : [];
      const actual = readStrengthDayActual({ project, athleteId, date }, actions);
      return { athleteId, date, status, plannedDurationMin, actualDurationMin, completionStatus, actualNote, version, actions, actual };
    });
    const days = entries.filter(entry => entry.actions.length > 0).map(({ date, actions, actual }) => {
      const plannedLoad = actions.flatMap(action => action.sets).reduce((sum, set) => sum + set.plannedReps * set.plannedWeightKg, 0);
      const measured = actual.flatMap(set => set.actualReps !== null && set.actualWeightKg !== null ? [set.actualReps * set.actualWeightKg] : []);
      return { date, plannedLoad, actualLoad: measured.length ? measured.reduce((sum, value) => sum + value, 0) : null };
    });
    const actualLoads = db.prepare(`SELECT ts.session_date AS date,
        SUM(srs.actual_reps * srs.actual_weight_kg) AS load
      FROM training_sessions ts
      JOIN strength_result_sets srs ON srs.training_session_id = ts.id
      WHERE ts.athlete_id IN (SELECT value FROM json_each(?))
        AND ts.project_code = ? AND ts.project_status = 'confirmed'
        AND ts.session_date BETWEEN ? AND ? AND ts.is_demo = 0
        AND ts.quality IN ('valid', 'partial')
        AND lower(ts.source) NOT LIKE '%synthetic%' AND lower(ts.source) NOT LIKE '%simulation%'
      GROUP BY ts.session_date ORDER BY ts.session_date`).all(ids, project, from, to) as { date: string; load: number }[];
    const attendance = team.data !== undefined && athlete.data === undefined
      ? readTeamAttendance(project, team.data, from, to, req.authUser!)
      : null;
    const personalAttendance = athlete.data !== undefined && roster.length > 0
      ? readPersonalAttendance(project, athlete.data, from, to, entries)
      : null;
    res.setHeader('Cache-Control', 'no-store');
    const includeWorkbench = athlete.data === undefined && from === to && from === beijingDate(new Date())
      && attendanceEditorRoles.some(role => role === req.authUser!.role);
    return res.json({ days, actualLoads, entries, attendance, personalAttendance,
      ...(includeWorkbench ? { workbench: readWorkbench(project, from, ids) } : {}),
    });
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
      d.plan_json IS NOT NULL AND d.completion_status = '完成' AND NOT EXISTS (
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
  const readPlan = db.prepare(`SELECT status, plan_json AS planJson,
    planned_duration_min AS plannedDurationMin, actual_duration_min AS actualDurationMin,
    completion_status AS completionStatus, actual_note AS actualNote, plan_version AS version
    FROM strength_day_statuses WHERE project = ? AND athlete_id = ? AND training_date = ?`);
  const writePlan = db.prepare(`UPDATE strength_day_statuses SET plan_json = ?, planned_duration_min = ?, plan_version = plan_version + 1
    WHERE project = ? AND athlete_id = ? AND training_date = ? AND status = '在训' AND plan_version = ?
    RETURNING plan_version AS version`);
  const createPlan = db.prepare(`INSERT INTO strength_day_statuses
    (project, athlete_id, training_date, status, plan_json, planned_duration_min, plan_version)
    VALUES (?, ?, ?, '在训', ?, ?, 1)
    ON CONFLICT(project, athlete_id, training_date) DO NOTHING
    RETURNING plan_version AS version`);
  function planResult(project: string, athleteId: number, date: string, actions: StrengthPlannedAction[], version: number,
    durations: Partial<Pick<PlanRow, 'plannedDurationMin' | 'actualDurationMin' | 'completionStatus' | 'actualNote'>> = {}) {
    return { plannedDurationMin: durations.plannedDurationMin ?? null, actualDurationMin: durations.actualDurationMin ?? null,
      completionStatus: durations.completionStatus ?? '完成', actualNote: durations.actualNote ?? '',
      actions, version, actual: readStrengthDayActual({ project, athleteId, date }, actions) };
  }

  const planEditors = requireRole(...attendanceEditorRoles);
  app.get('/api/strength-day-plan/template', requireAuth, planEditors, async (_req, res) => {
    const buffer = Buffer.from(await buildStrengthDayPlanWorkbook().xlsx.writeBuffer());
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.attachment('竞迹体能训练计划模板.xlsx').send(buffer);
  });

  app.post('/api/strength-day-plan/import', requireAuth, planEditors, uploadPlanWithErrors, (req, res) => {
    const scope = z.object({ project, teamId: athleteIdSchema }).strict().safeParse(req.query);
    if (!scope.success) return res.status(400).json({ message: '请选择有效的项目和队伍。' });
    const { project: selectedProject, teamId } = scope.data;
    const user = req.authUser!;
    let rows: ReturnType<typeof readStrengthDayPlanWorkbook>;
    try {
      rows = readStrengthDayPlanWorkbook(req.file!.buffer);
    } catch (error) {
      return res.status(400).json({ message: error instanceof Error ? error.message : '计划文件无效。' });
    }

    let confirmedNames: string[] = [];
    if (req.body?.confirmedNames !== undefined) {
      try {
        if (typeof req.body.confirmedNames !== 'string') throw new Error();
        confirmedNames = z.array(z.string().trim().min(1).max(40)).max(2000)
          .parse(JSON.parse(req.body.confirmedNames));
      } catch {
        return res.status(400).json({ message: '建档确认名单无效，请重新检查文件。' });
      }
    }

    try {
      return res.json(importStrengthDayPlans({ project: selectedProject, teamId, user, rows }, confirmedNames));
    } catch (error) {
      if (!(error instanceof StrengthDayPlanImportError)) throw error;
      return res.status(error.status).json({ message: error.message });
    }
  });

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
    return res.json(planResult(project, id.data, date, actions, row?.version ?? 0, row));
  });

  app.put(planPath, requireAuth, requireRole('SCC', 'REG', 'TD', 'DMD'), (req, res) => {
    const id = athleteIdSchema.safeParse(req.params.athleteId);
    const body = planUpdate.safeParse(req.body);
    if (!id.success || !body.success)
      return res.status(400).json({ message: '请核对动作、组数、计划次数和重量。' });
    const { project, date, version, plannedDurationMin, actions } = body.data;
    if (!permitted(req.authUser!, id.data, project))
      return res.status(403).json({ message: '无权修改该运动员的每日计划。' });
    const planJson = actions.length ? JSON.stringify(actions) : null;
    const first = version === 0 && planJson !== null ? createPlan.get(project, id.data, date, planJson, plannedDurationMin) : undefined;
    const saved = (first ?? writePlan.get(planJson, plannedDurationMin, project, id.data, date, version)) as { version: number } | undefined;
    if (!saved) {
      const current = readPlan.get(project, id.data, date) as PlanRow | undefined;
      if (!current && version === 0 && planJson === null)
        return res.json(planResult(project, id.data, date, actions, 0, { plannedDurationMin, actualDurationMin: null }));
      if (current && current.status !== '在训')
        return res.status(409).json({ message: '当日训练情况需要设为在训才能保存计划。' });
      if (current && current.planJson === planJson && current.plannedDurationMin === plannedDurationMin)
        return res.json(planResult(project, id.data, date, actions, current.version, current));
      return res.status(409).json({ message: '计划已被更新，请关闭弹窗并重新打开后再编辑。' });
    }
    const savedRow = readPlan.get(project, id.data, date) as PlanRow;
    return res.json(planResult(project, id.data, date, actions, saved.version, savedRow));
  });

  app.put('/api/athletes/:athleteId/strength-day-actual', requireAuth, requireRole('SCC', 'REG', 'TD', 'DMD'), (req, res) => {
    const id = athleteIdSchema.safeParse(req.params.athleteId);
    const body = actualUpdate.safeParse(req.body);
    if (!id.success || !body.success)
      return res.status(400).json({ message: '请核对训练组、实际次数和重量。' });
    const { project, date, version } = body.data;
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
      const completionStatus = body.data.completionStatus ?? row.completionStatus;
      const actualNote = body.data.actualNote ?? row.actualNote;
      const actualDurationMin = completionStatus === '未参加' ? null : body.data.actualDurationMin;
      const sets = actualValues(completionStatus, body.data.sets);
      const plannedIds = new Set(actions.flatMap((action) => action.sets.map((set) => set.id)));
      if (plannedIds.size !== sets.length || new Set(sets.map((set) => set.id)).size !== sets.length
        || sets.some((set) => !plannedIds.has(set.id))) {
        db.exec('ROLLBACK');
        return res.status(409).json({ message: '计划组已变化，请重新打开弹窗后录入。' });
      }
      const existing = planResult(project, athleteId, date, actions, row.version, row);
      const actualById = new Map(existing.actual.map((set) => [set.id, set]));
      if (sets.every(({ id, actualReps, actualWeightKg, durationMin, rpe }) =>
        (actualById.get(id)?.actualReps ?? null) === actualReps
        && (actualById.get(id)?.actualWeightKg ?? null) === actualWeightKg
        && (actualById.get(id)?.durationMin ?? null) === (durationMin ?? null)
        && (actualById.get(id)?.rpe ?? null) === (rpe ?? null))
        && row.completionStatus === completionStatus && row.actualNote === actualNote
        && row.actualDurationMin === actualDurationMin) {
        db.exec('COMMIT');
        return res.json(existing);
      }
      if (version !== row.version) {
        db.exec('ROLLBACK');
        return res.status(409).json({ message: '计划或实测数据已更新，请重新打开弹窗后录入。' });
      }
      saveStrengthDayActual(scope, actions, sets, req.authUser!.id, actualDurationMin);
      db.prepare(`UPDATE strength_day_statuses SET actual_duration_min = ?, completion_status = ?, actual_note = ?, plan_version = plan_version + 1
        WHERE project = ? AND athlete_id = ? AND training_date = ?`).run(actualDurationMin, completionStatus, actualNote, project, athleteId, date);
      const result = planResult(project, athleteId, date, actions, row.version + 1,
        { plannedDurationMin: row.plannedDurationMin, actualDurationMin, completionStatus, actualNote });
      db.exec('COMMIT');
      return res.json(result);
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  });

  app.put('/api/strength-day-actual-batch', requireAuth, requireRole('SCC', 'REG', 'TD', 'DMD'), (req, res) => {
    const body = batchActualUpdate.safeParse(req.body);
    if (!body.success) return res.status(400).json({ message: '请核对批量实际完成数据。' });
    const { project, date, rows } = body.data;
    const user = req.authUser!;
    const uniqueAthletes = new Set(rows.map(row => row.athleteId));
    if (uniqueAthletes.size !== rows.length)
      return res.status(400).json({ message: '批量名单中存在重复运动员。' });
    db.exec('BEGIN IMMEDIATE');
    try {
      const results: Array<ReturnType<typeof planResult> & { athleteId: number }> = [];
      for (const rowInput of rows) {
        const athleteId = rowInput.athleteId;
        if (!permitted(user, athleteId, project)) throw new Error('无权录入所选运动员的实际完成情况。');
        const current = readPlan.get(project, athleteId, date) as PlanRow | undefined;
        if (!current?.planJson || current.status !== '在训') throw new Error('所选运动员没有可录入的当日体能计划。');
        if (current.version !== rowInput.version) throw new Error('部分运动员的计划已变化，请刷新后重试。');
        const actions = JSON.parse(current.planJson) as StrengthPlannedAction[];
        const plannedIds = new Set(actions.flatMap(action => action.sets.map(set => set.id)));
        const values = actualValues(rowInput.status, rowInput.sets);
        if (values.length !== plannedIds.size || new Set(values.map(set => set.id)).size !== values.length || values.some(set => !plannedIds.has(set.id)))
          throw new Error('部分运动员的训练组已变化，请刷新后重试。');
        saveStrengthDayActual({ project, athleteId, date }, actions, values, user.id, rowInput.status === '未参加' ? null : rowInput.actualDurationMin);
        db.prepare(`UPDATE strength_day_statuses SET actual_duration_min = ?, completion_status = ?, actual_note = ?, plan_version = plan_version + 1
          WHERE project = ? AND athlete_id = ? AND training_date = ?`).run(
          rowInput.status === '未参加' ? null : rowInput.actualDurationMin,
          rowInput.status, rowInput.note, project, athleteId, date);
        results.push({ athleteId, ...planResult(project, athleteId, date, actions, current.version + 1, {
          plannedDurationMin: current.plannedDurationMin,
          actualDurationMin: rowInput.status === '未参加' ? null : rowInput.actualDurationMin,
          completionStatus: rowInput.status,
          actualNote: rowInput.note,
        }) });
      }
      db.exec('COMMIT');
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ plans: results });
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      const message = error instanceof Error ? error.message : '批量保存实际完成失败。';
      return res.status(message.startsWith('无权') ? 403 : 409).json({ message });
    }
  });
}
