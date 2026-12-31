import { planWeekPeriod, planWeekSlotKey, planWeekTextLimits, weekDate, weekStart } from '../../shared/team-plan-week.ts';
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
  content: z.string().trim().min(1).max(planWeekTextLimits.content),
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
import {rollup} from '../../shared/plan-detail.ts'
const item = z
  .object({
    ergMode:z.enum(['distance','time','interval','timedInterval','free']).optional(),
    finalRest:z.boolean().optional(),
    ergSplit:z.number().positive().max(100000).optional(),
    durationMin:metric.optional(), distanceKm:metric.optional(),minutesPerGroup:metric.optional(),
    metres:z.number().positive().max(100000).nullable().optional(),
    groups:z.number().int().positive().max(100000).nullable().optional(),
    setChanges:z.array(z.object({order:z.number().int().positive(),reps:z.number().int().nonnegative().optional(),kg:z.number().nonnegative().optional()}).strict()).optional(),
    id: z.string().trim().min(1).max(100),
    title: z.string().trim().min(1).max(200),
    exerciseCode: z.string().trim().min(1).max(80).optional(),
    fields:z.array(z.object({name:z.string().trim().min(1).max(80),unit:z.string().trim().max(40),value:z.string().trim().max(100),target:z.boolean(),actual:z.boolean(),
      byGender:z.object({male:z.string().trim().max(100),female:z.string().trim().max(100)}).strict().optional()
    }).strict()).optional(),
    description: z.string().max(2000).default(''),
  })
  .strict().refine(p=>p.minutesPerGroup==null||p.groups!=null,'填写每组时长后请填写组数')
  .refine(p=>!p.setChanges||(p.setChanges.every(s=>s.order<=(p.groups??0))&&new Set(p.setChanges.map(s=>s.order)).size===p.setChanges.length),'逐组调整的组号无效');
export const session = z
  .object({
    id: z.string().trim().min(1).max(100),
    date,
    statsSource: z.string().max(80).optional(),
    category: z.enum(['special', 'physical', 'recovery']),
    ...fields,
    items: z.array(item).max(50).optional(),
  })
  .strict().transform(s=>rollup(s)).refine(s=>(s.distanceKm??0)<=100000&&(s.durationMin??0)<=100000,'子项合计超出计划范围');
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
    title: z.string().trim().min(1).max(planWeekTextLimits.title),
    startDate: date,
    endDate: date,
    data: z
      .object({
        goal: z.string().max(4000).default(''),
        focus: z.string().max(planWeekTextLimits.focus).default(''),
        week: z.strictObject({
          phase: z.string().trim().max(planWeekTextLimits.phase),
          phaseWeek: z.union([
            z.string().trim().max(planWeekTextLimits.phaseWeek).transform(value => value || null),
            z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
          ]).nullable(),
          location: z.string().trim().max(planWeekTextLimits.location),
          coach: z.string().trim().max(planWeekTextLimits.coach),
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
  weekRange?: { from: string; to: string }
): TeamPlan[] {
  const columns = new Set((db.prepare('PRAGMA table_info(training_plans)').all() as { name: string }[])
    .map(column => column.name));
  const importedWeek = columns.has('plan_date') ? `
    (p.plan_date LIKE 'week-import:%' OR EXISTS (SELECT 1 FROM training_plans imported
      WHERE imported.model='team' AND imported.root_id=p.root_id AND imported.plan_date LIKE 'week-import:%'))` : '0';
  const rows = db
    .prepare(
      `SELECT p.id,p.root_id AS rootId,p.version,p.revision,p.status,p.team_id AS teamId,t.project,t.name AS team,p.title,p.start_date AS startDate,p.end_date AS endDate,p.plan_data AS data,${columns.has('ai_metadata') ? 'p.ai_metadata AS aiMetadata' : 'NULL AS aiMetadata'},p.published_at AS publishedAt,p.archived_at AS archivedAt,
       ${importedWeek} AS importedWeek
       FROM training_plans p JOIN project_teams t ON t.id=p.team_id WHERE p.model='team' ${teamId === undefined ? '' : 'AND p.team_id=?'} ${weekRange ? "AND p.status<>'archived' AND p.end_date>=? AND p.start_date<=?" : ''} ORDER BY p.start_date DESC,p.version DESC,p.id DESC`
    )
    .all(...(teamId === undefined ? [] : [teamId]), ...(weekRange ? [weekRange.from, weekRange.to] : [])) as unknown as Array<
    Omit<TeamPlan, 'data' | 'aiMetadata'> & {
      data: string;
      importedWeek: number;
      aiMetadata: string | null;
    }
  >;
  return rows.map(({ importedWeek, data: rawData, ...row }) => {
    let aiMetadata: TeamPlan['aiMetadata'] = null;
    if (row.aiMetadata) {
      try {
        aiMetadata = JSON.parse(row.aiMetadata) as TeamPlan['aiMetadata'];
      } catch {
        aiMetadata = null;
      }
    }
    const data = JSON.parse(rawData) as TeamPlanData;
    if (importedWeek && typeof data.focus === 'string') {
      // 历史 Excel 把时段占位抄到了重点里。休息已保存在对应周课表单元格。
      data.focus = data.focus.split(/\r?\n/u).filter(line =>
        !/^\d{4}-\d{2}-\d{2}\s+(?:早操|上午|下午|晚上)[：:]\s*(?:休息|调整)[。！! ]*$/u.test(line.trim())
      ).join('\n').trim();
    }
    return { ...row, data, aiMetadata };
  });
}
export function athleteGender(db:DatabaseSync,id:number){
 if(!db.prepare("SELECT 1 FROM pragma_table_info('athletes') WHERE name='gender'").get())return undefined
 return String(db.prepare('SELECT gender FROM athletes WHERE id=?').get(id)?.gender??'')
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
