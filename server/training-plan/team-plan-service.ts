import { planWeekPeriod, planWeekSlotKey, weekDate, weekStart } from '../../shared/team-plan-week.ts';
import { trainingContext } from '../../shared/training-context.ts';
import { resolveTeamPlanSessions as effectiveSessions } from '../../shared/team-plan.ts';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { MAX_TEAM_PLAN_SESSIONS, type TeamPlan, type TeamPlanData } from '../../shared/team-plan.ts';
export { resolveTeamPlanSessions } from '../../shared/team-plan.ts';
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) =>
      !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
  );
const metric = z.number().finite().min(0).max(100000).nullable().default(null);
const fields = {
  activityCode: z.string().trim().max(40).optional(),
  intensitySystem: z.string().trim().max(40).optional(),
  rulesVersion: z.string().trim().max(80).optional(),
  period: z.string().max(80).default(''),
  content: z.string().trim().min(1).max(4000),
  durationMin: metric,
  distanceKm: metric,
  intensity: z.string().max(200).default(''),
  sets: metric,
  reps: metric,
  load: metric,
  notes: z.string().max(4000).default(''),
  interval: z.string().max(200).optional(),
  cadenceRpm: metric.unwrap().optional(),
  strokeRateSpm: metric.unwrap().optional(),
};
const item = z
  .object({
    id: z.string().trim().min(1).max(100),
    title: z.string().trim().min(1).max(200),
    exerciseCode: z.string().trim().min(1).max(80).optional(),
    description: z.string().max(2000).default(''),
  })
  .strict();
const session = z
  .object({
    id: z.string().trim().min(1).max(100),
    date,
    category: z.enum(['special', 'physical', 'recovery']),
    ...fields,
    items: z.array(item).max(50).optional(),
  })
  .strict();
const changes = z
  .object({
    activityCode: fields.activityCode,
    intensitySystem: fields.intensitySystem,
    rulesVersion: fields.rulesVersion,
    period: fields.period.unwrap().optional(),
    content: fields.content.optional(),
    durationMin: metric.unwrap().optional(),
    distanceKm: metric.unwrap().optional(),
    intensity: fields.intensity.unwrap().optional(),
    sets: metric.unwrap().optional(),
    reps: metric.unwrap().optional(),
    load: metric.unwrap().optional(),
    notes: fields.notes.unwrap().optional(),
    interval: fields.interval,
    cadenceRpm: fields.cadenceRpm,
    strokeRateSpm: fields.strokeRateSpm,
    items: z.array(item).max(50).optional(),
  })
  .strict();
export const teamPlanInput = z
  .object({
    title: z.string().trim().min(1).max(100),
    startDate: date,
    endDate: date,
    data: z
      .object({
        goal: z.string().max(4000).default(''),
        focus: z.string().max(4000).default(''),
        week: z.strictObject({
          phase: z.string().trim().max(100),
          phaseWeek: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable(),
          location: z.string().trim().max(200),
          coach: z.string().trim().max(100),
          countsTowardExecution: z.literal(true).optional(),
          slots: z.record(z.string().max(30), z.enum(['rest', 'unscheduled']))
            .transform(slots => Object.fromEntries(Object.entries(slots).filter(([, status]) => status === 'rest'))),
        }).optional(),
        sessions: z.array(session).max(MAX_TEAM_PLAN_SESSIONS),
        overrides: z
          .array(
            z
              .object({
                athleteId: z.number().int().positive(),
                sessionId: z.string().trim().min(1).max(100),
                changes,
                reason: z.string().trim().min(1).max(1000),
                createdBy: z.number().int().positive().optional(),
                updatedBy: z.number().int().positive().optional(),
                createdAt: z.string().max(40).optional(),
                updatedAt: z.string().max(40).optional(),
              })
              .strict()
          )
          .max(10000),
      })
      .strict(),
  })
  .superRefine((value, ctx) => {
    const week = value.data.week;
    if (week && date.safeParse(value.startDate).success) {
      if (value.startDate !== weekStart(value.startDate) || value.endDate !== weekDate(value.startDate, 6))
        ctx.addIssue({ code: 'custom', message: '周计划日期须为周一至周日' });
      for (const key of Object.keys(week.slots)) {
        const [day, period] = key.split(':');
        const code = planWeekPeriod(period);
        if (!code || key !== planWeekSlotKey(day, code) || !date.safeParse(day).success ||
            day < value.startDate || day > value.endDate ||
            value.data.sessions.some(item => item.date === day && planWeekPeriod(item.period) === code))
          ctx.addIssue({ code: 'custom', message: '时段状态无效或与训练安排冲突' });
      }
    }
    const ids = new Set<string>();
    const keys = new Set<string>();
    if (value.startDate > value.endDate)
      ctx.addIssue({ code: 'custom', message: '结束日期不能早于开始日期' });
    for (const item of value.data.sessions) {
      if (ids.has(item.id) || item.date < value.startDate || item.date > value.endDate)
        ctx.addIssue({ code: 'custom', message: '训练课标识重复或日期超出计划周期' });
      ids.add(item.id);
    }
    for (const item of value.data.overrides) {
      const key = `${item.athleteId}:${item.sessionId}`;
      if (!ids.has(item.sessionId) || keys.has(key) || !Object.keys(item.changes).length)
        ctx.addIssue({ code: 'custom', message: '个人调整关联无效或重复' });
      const base = value.data.sessions.find((session) => session.id === item.sessionId);
      if (base) {
        for (const field of Object.keys(item.changes) as Array<keyof typeof item.changes>)
          if (item.changes[field] === base[field]) delete item.changes[field];
        if (!Object.keys(item.changes).length)
          ctx.addIssue({ code: 'custom', message: '个人调整必须包含实际差异' });
      }
      keys.add(key);
    }
  });
export function readTeamPlans(
  db: DatabaseSync,
  teamId?: number,
  publishedRange?: { from: string; to: string }
): TeamPlan[] {
  // 兼容缺省 ai_metadata 列的旧库/测试表（生产迁移会补列）。
  const hasAiMetadata = (
    db.prepare('PRAGMA table_info(training_plans)').all() as { name: string }[]
  ).some((column) => column.name === 'ai_metadata');
  const rows = db
    .prepare(
      `SELECT p.id,p.root_id AS rootId,p.version,p.revision,p.status,p.team_id AS teamId,t.project,t.name AS team,p.title,p.start_date AS startDate,p.end_date AS endDate,p.plan_data AS data,${hasAiMetadata ? 'p.ai_metadata AS aiMetadata' : 'NULL AS aiMetadata'},p.published_at AS publishedAt,p.archived_at AS archivedAt FROM training_plans p JOIN project_teams t ON t.id=p.team_id WHERE p.model='team' ${teamId === undefined ? '' : 'AND p.team_id=?'} ${publishedRange ? "AND p.status='published' AND p.published_at IS NOT NULL AND p.end_date>=? AND p.start_date<=?" : ''} ORDER BY p.start_date DESC,p.version DESC`
    )
    .all(...(teamId === undefined ? [] : [teamId]), ...(publishedRange ? [publishedRange.from, publishedRange.to] : [])) as unknown as Array<
    Omit<TeamPlan, 'data' | 'aiMetadata'> & {
      data: string;
      aiMetadata: string | null;
    }
  >;
  return rows.map((row) => {
    let aiMetadata: TeamPlan['aiMetadata'] = null;
    if (row.aiMetadata) {
      try {
        aiMetadata = JSON.parse(row.aiMetadata) as TeamPlan['aiMetadata'];
      } catch {
        aiMetadata = null;
      }
    }
    return { ...row, data: JSON.parse(row.data) as TeamPlanData, aiMetadata };
  });
}
export function readTeamPlansForAthlete(
  db: DatabaseSync,
  athleteId: number,
  includeHistory = true
): TeamPlan[] {
  const athlete = db.prepare('SELECT team_id AS teamId FROM athletes WHERE id=?').get(athleteId) as
    { teamId: number } | undefined;
  return readTeamPlans(db)
    .filter(
      (plan) =>
        plan.teamId === athlete?.teamId &&
        (plan.status === 'published' || (includeHistory && plan.publishedAt !== null))
    )
    .map((plan) => ({
      ...plan,
      data: {
        ...plan.data,
        overrides: plan.data.overrides.filter((item) => item.athleteId === athleteId),
      },
    }));
}

/** 计划数量是目标而非测量，可留空；活动和体系与实际写入遵守相同边界。 */
export function validateTeamPlanContext(
  project: string,
  data: Parameters<typeof effectiveSessions>[0]['data']
) {
  const check = (session: TeamPlanData['sessions'][number]) =>
    trainingContext(project, {
      trainingType: { special: '专项训练', physical: '体能训练', recovery: '恢复训练' }[
        session.category
      ],
      activityCode: session.activityCode,
      intensitySystem: session.intensitySystem,
      intensityZone: session.intensity,
      rulesVersion: session.rulesVersion,
      cadenceRpm: session.cadenceRpm,
      strokeRateSpm: session.strokeRateSpm,
    });
  data.sessions.forEach(check);
  for (const athlete of new Set(data.overrides.map((item) => item.athleteId)))
    effectiveSessions({ data }, athlete).forEach(check);
}
