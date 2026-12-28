import { isScheduleOnlyTeamPlan } from '../../shared/team-plan-week.ts';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import {
  readTeamPlansForAthlete,
  athleteGender,
  resolveTeamPlanSessions,
} from '../training-plan/team-plan-service.ts';
import { isProject } from '../../shared/projects.ts';
import { trainingLoadCategory } from '../../shared/training-content-category.ts';
import { extractTodayPlanDay, type TodayPlanDay } from './plan-today.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
export const HIGH_LOAD_AU = 600;
// 复查提醒窗口：复查日期在今天起 N 天内（含逾期与当天）进入待办"复查提醒"分组。
export const REVIEW_DUE_WINDOW_DAYS = 3;
const BEIJING_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function beijingDate(now: Date) {
  return new Date(now.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// 两个北京日期的天数差：target - base（已逾期为负）。
export function beijingDayDiff(target: string, base: string) {
  if (!BEIJING_DATE_PATTERN.test(target) || !BEIJING_DATE_PATTERN.test(base)) return Number.NaN;
  return Math.round((Date.parse(`${target}T00:00:00Z`) - Date.parse(`${base}T00:00:00Z`)) / DAY_MS);
}

export function dailyTodoQuery(now: Date) {
  const today = beijingDate(now);
  return z.strictObject({
    project: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .refine((value) => isProject(value)),
    // 本接口只提供当天闭环；拒绝历史、未来和不存在的日期。
    date: z
      .string()
      .max(10)
      .refine((value) => value === today)
      .optional(),
  });
}

type TodoAthlete = { athleteId: number; athleteName: string; project: string; team: string };
type TodoSession = {
  athleteId: number;
  date: string;
  startTime: string;
  srpe: number;
  trainingType: string;
  structureType: string;
  content: string;
  source: string;
  quality: string;
  isDemo: number;
  // 今日训练执行反馈扩展字段：旧查询缺省时不参与展示。
  id?: number;
  durationMin?: number;
  distanceKm?: number;
  durationReported?: number;
  distanceReported?: number;
  rpe?: number | null;
};
type TodoInjury = {
  athleteId: number;
  status: string;
  injuryName: string;
  bodyPart: string;
  painScore: number | null;
  createdAt: string;
};
type TodoReviewInjury = {
  athleteId: number;
  status: string;
  injuryName: string;
  bodyPart: string;
  painScore: number | null;
  reviewDate: string;
};

// 与训练总览的正式训练筛选一致，不新增旧 training_records 依赖。
function isOfficialSession(session: TodoSession) {
  return (
    !session.isDemo &&
    !['insufficient', 'outlier', 'estimated'].includes(session.quality) &&
    !/demo|seed|estimated/i.test(session.source)
  );
}

// 未填报、开训时间缺失与24小时负荷的唯一计算口径；教练待办与运动员今日状态共用。
export function sessionFacts(sessions: TodoSession[], athleteIds: number[], now: Date) {
  const date = beijingDate(now);
  const since = now.getTime() - DAY_MS;
  const sinceDate = beijingDate(new Date(since));
  const ids = new Set(athleteIds);
  const submitted = new Set<number>();
  const incomplete = new Set<number>();
  const loads = new Map<number, number>();
  for (const session of sessions) {
    if (!ids.has(session.athleteId) || !isOfficialSession(session)) continue;
    if (session.date < sinceDate || session.date > date) continue;
    if (session.date === date) submitted.add(session.athleteId);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(session.startTime)) {
      incomplete.add(session.athleteId);
      continue;
    }
    const timestamp = Date.parse(`${session.date}T${session.startTime}:00+08:00`);
    if (timestamp < since || timestamp > now.getTime() || !Number.isFinite(timestamp)) continue;
    // 使用持久化 SRPE 与既有分类；逐人累计，不应用团队共同课次去重。
    if (trainingLoadCategory(session) && Number.isFinite(session.srpe) && session.srpe >= 0) {
      loads.set(session.athleteId, (loads.get(session.athleteId) || 0) + session.srpe);
    }
  }
  return { date, submitted, incomplete, loads };
}

export function buildDailyTodos(input: {
  athletes: TodoAthlete[];
  sessions: TodoSession[];
  injuries: TodoInjury[];
  restAthleteIds?: number[];
  reviewDueInjuries?: TodoReviewInjury[];
  followedUpAthleteIds?: number[];
  now: Date;
}) {
  const { now, athletes } = input;
  const date = beijingDate(now);
  const since = now.getTime() - DAY_MS;
  const ids = new Set(athletes.map((athlete) => athlete.athleteId));
  const athleteById = new Map(athletes.map((athlete) => [athlete.athleteId, athlete]));
  const restIds = new Set((input.restAthleteIds ?? []).filter((id) => ids.has(id)));
  const { submitted, incomplete, loads } = sessionFacts(
    input.sessions,
    athletes.map((athlete) => athlete.athleteId),
    now
  );
  const injuries = new Map<number, TodoInjury & { recent: boolean }>();
  for (const injury of input.injuries) {
    // SQLite CURRENT_TIMESTAMP 为 UTC；无时区后缀时显式按 UTC 解析。
    const timestamp = Date.parse(
      /[zZ]|[+-]\d\d:\d\d$/.test(injury.createdAt)
        ? injury.createdAt
        : `${injury.createdAt.replace(' ', 'T')}Z`
    );
    if (
      ids.has(injury.athleteId) &&
      injury.status !== 'healthy' &&
      Number.isFinite(timestamp) &&
      timestamp <= now.getTime()
    ) {
      injuries.set(injury.athleteId, { ...injury, recent: timestamp >= since });
    }
  }
  // 复查提醒：取每名运动员最近一条非健康且填了复查日期的记录，到期/逾期进入分组。
  const reviewDue = (input.reviewDueInjuries ?? [])
    .map((injury) => {
      const athlete = athleteById.get(injury.athleteId);
      const dueIn = beijingDayDiff(injury.reviewDate, date);
      if (!athlete || injury.status === 'healthy') return null;
      if (!Number.isFinite(dueIn) || dueIn > REVIEW_DUE_WINDOW_DAYS) return null;
      return {
        athleteId: athlete.athleteId,
        athleteName: athlete.athleteName,
        project: athlete.project,
        team: athlete.team,
        reviewDate: injury.reviewDate,
        dueIn,
        injuryName: injury.injuryName,
        bodyPart: injury.bodyPart,
        status: injury.status,
        painScore: injury.painScore,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => a.dueIn - b.dueIn || a.athleteId - b.athleteId);
  const missing = athletes.filter((athlete) => !submitted.has(athlete.athleteId));
  const incompleteTime = athletes.filter((athlete) => incomplete.has(athlete.athleteId));
  const attention = athletes
    .map((athlete) => {
      const load = loads.get(athlete.athleteId) || 0;
      return {
        ...athlete,
        load24h: Math.round(load * 10) / 10,
        highLoad: load >= HIGH_LOAD_AU,
        injury: injuries.get(athlete.athleteId) || null,
        timeIncomplete: incomplete.has(athlete.athleteId),
        restRequested: restIds.has(athlete.athleteId),
      };
    })
    .filter((athlete) => athlete.highLoad || athlete.injury || athlete.restRequested)
    .sort((a, b) => Number(Boolean(b.injury)) - Number(Boolean(a.injury)) || b.load24h - a.load24h);
  return {
    date,
    timezone: 'Asia/Shanghai',
    generatedAt: now.toISOString(),
    windowStart: new Date(since).toISOString(),
    highLoadThreshold: HIGH_LOAD_AU,
    counts: {
      total: athletes.length,
      submitted: athletes.length - missing.length,
      missing: missing.length,
      attention: attention.length,
      incompleteTime: incompleteTime.length,
      reviewDue: reviewDue.length,
    },
    missing,
    attention,
    incompleteTime,
    reviewDue,
    // 当前用户今日已跟进的标记：只属于工作流状态，不影响任何统计口径。
    followedUp: (input.followedUpAthleteIds ?? []).filter((id) => ids.has(id)),
  };
}

export function readFollowedUpAthleteIds(
  db: DatabaseSync,
  input: { userId: number; athleteIds: number[]; date: string; project?: string }
): number[] {
  if (!input.athleteIds.length) return [];
  const placeholders = input.athleteIds.map(() => '?').join(',');
  const rows = (
    input.project
      ? db
          .prepare(
            `
    SELECT f.athlete_id AS athleteId
    FROM coach_todo_followups f JOIN athletes a ON a.id = f.athlete_id
    WHERE f.user_id = ? AND f.followup_date = ? AND a.project = ?
      AND f.athlete_id IN (${placeholders})
    ORDER BY f.athlete_id
  `
          )
          .all(input.userId, input.date, input.project, ...input.athleteIds)
      : db
          .prepare(
            `
    SELECT athlete_id AS athleteId FROM coach_todo_followups
    WHERE user_id = ? AND followup_date = ? AND athlete_id IN (${placeholders})
    ORDER BY athlete_id
  `
          )
          .all(input.userId, input.date, ...input.athleteIds)
  ) as { athleteId: number }[];
  return rows.map((row) => Number(row.athleteId));
}

// 标记/撤销都幂等：重复写入或删除不产生副作用；写入时惰性清理 90 天前的过期标记。
export function markFollowups(
  db: DatabaseSync,
  input: { userId: number; athleteIds: number[]; date: string }
) {
  const cutoff = new Date(Date.parse(`${input.date}T00:00:00Z`) - 90 * DAY_MS)
    .toISOString()
    .slice(0, 10);
  db.prepare('DELETE FROM coach_todo_followups WHERE followup_date < ?').run(cutoff);
  const insert = db.prepare(
    'INSERT OR IGNORE INTO coach_todo_followups (user_id, athlete_id, followup_date) VALUES (?, ?, ?)'
  );
  for (const athleteId of input.athleteIds) insert.run(input.userId, athleteId, input.date);
}

export function unmarkFollowups(
  db: DatabaseSync,
  input: { userId: number; athleteIds: number[]; date: string }
) {
  const remove = db.prepare(
    'DELETE FROM coach_todo_followups WHERE user_id = ? AND athlete_id = ? AND followup_date = ?'
  );
  for (const athleteId of input.athleteIds) remove.run(input.userId, athleteId, input.date);
}

export function readDailyTodos(
  db: DatabaseSync,
  input: {
    athleteIds: number[];
    project: string;
    now: Date;
    followUpUserId?: number;
  }
) {
  const date = beijingDate(input.now);
  if (!input.athleteIds.length) {
    return buildDailyTodos({ athletes: [], sessions: [], injuries: [], now: input.now });
  }
  const athletes = db
    .prepare(
      `
    SELECT a.id AS athleteId, a.name AS athleteName, a.project, COALESCE(pt.name, a.team, '') AS team
    FROM athletes a LEFT JOIN project_teams pt ON pt.id = a.team_id
    WHERE a.active = 1 AND a.project = ? AND a.id IN (${input.athleteIds.map(() => '?').join(',')})
    ORDER BY a.name, a.id
  `
    )
    .all(input.project, ...input.athleteIds) as TodoAthlete[];
  if (!athletes.length)
    return buildDailyTodos({ athletes, sessions: [], injuries: [], now: input.now });
  const ids = athletes.map((athlete) => athlete.athleteId);
  const placeholders = ids.map(() => '?').join(',');
  const sessions = db
    .prepare(
      `
    SELECT athlete_id AS athleteId, session_date AS date, start_time AS startTime, srpe,
      training_type AS trainingType, structure_type AS structureType, content, source, quality, is_demo AS isDemo
    FROM training_sessions WHERE athlete_id IN (${placeholders}) AND session_date BETWEEN ? AND ?
  `
    )
    .all(
      ...ids,
      beijingDate(new Date(input.now.getTime() - DAY_MS)),
      beijingDate(input.now)
    ) as TodoSession[];
  const injuries = db
    .prepare(
      `
    SELECT ir.athlete_id AS athleteId, ir.status, ir.injury_name AS injuryName,
      ir.body_part AS bodyPart, ir.pain_score AS painScore, ir.created_at AS createdAt
    FROM injury_records ir WHERE ir.athlete_id IN (${placeholders}) AND ir.id = (
      SELECT latest.id FROM injury_records latest WHERE latest.athlete_id = ir.athlete_id
        AND datetime(latest.created_at) <= datetime(?)
      ORDER BY datetime(latest.created_at) DESC, latest.id DESC LIMIT 1
    )
  `
    )
    .all(...ids, input.now.toISOString()) as TodoInjury[];
  const restRows = db
    .prepare(
      `
    SELECT athlete_id AS athleteId FROM daily_wellness
    WHERE athlete_id IN (${placeholders}) AND wellness_date = ? AND status = 'rest'
  `
    )
    .all(...ids, date) as { athleteId: number }[];
  // 复查提醒候选：每名运动员最近一条非健康且填了复查日期的记录（不看更早的复查日期，
  // 也排除未来时间戳记录，与伤病关注口径一致）。
  const reviewDueInjuries = db
    .prepare(
      `
    SELECT ir.athlete_id AS athleteId, ir.status, ir.injury_name AS injuryName,
      ir.body_part AS bodyPart, ir.pain_score AS painScore, ir.review_date AS reviewDate
    FROM injury_records ir WHERE ir.athlete_id IN (${placeholders}) AND ir.status != 'healthy'
      AND ir.review_date != '' AND datetime(ir.created_at) <= datetime(?)
      AND ir.id = (
      SELECT latest.id FROM injury_records latest WHERE latest.athlete_id = ir.athlete_id
        AND latest.status != 'healthy' AND latest.review_date != ''
        AND datetime(latest.created_at) <= datetime(?)
      ORDER BY datetime(latest.created_at) DESC, latest.id DESC LIMIT 1
    )
  `
    )
    .all(...ids, input.now.toISOString(), input.now.toISOString()) as TodoReviewInjury[];
  const followedUpAthleteIds = input.followUpUserId
    ? readFollowedUpAthleteIds(db, {
        userId: input.followUpUserId,
        athleteIds: ids,
        date,
        project: input.project,
      })
    : [];
  return buildDailyTodos({
    athletes,
    sessions,
    injuries,
    restAthleteIds: restRows.map((row) => Number(row.athleteId)),
    reviewDueInjuries,
    followedUpAthleteIds,
    now: input.now,
  });
}

type OverviewWellness = {
  athleteId: number;
  sleepHours: number | null;
  morningPulse: number | null;
  weightKg: number | null;
  fatigueIndex: number | null;
  sorenessIndex: number | null;
  moodIndex: number | null;
  status: string | null;
};

// 队伍总览：聚合当日训练提交、24h负荷与恢复日报，供教练快速扫全队状态。
export function buildTeamOverview(input: {
  athletes: TodoAthlete[];
  sessions: TodoSession[];
  wellness: OverviewWellness[];
  now: Date;
}) {
  const { athletes, now } = input;
  const date = beijingDate(now);
  const ids = athletes.map((a) => a.athleteId);
  const { submitted, loads } = sessionFacts(input.sessions, ids, now);
  const wellnessMap = new Map(input.wellness.map((w) => [w.athleteId, w]));
  const rows = athletes.map((athlete) => {
    const load = loads.get(athlete.athleteId) || 0;
    const w = wellnessMap.get(athlete.athleteId) || null;
    return {
      athleteId: athlete.athleteId,
      athleteName: athlete.athleteName,
      team: athlete.team,
      hasTraining: submitted.has(athlete.athleteId),
      load24h: Math.round(load * 10) / 10,
      highLoad: load >= HIGH_LOAD_AU,
      wellnessReported: Boolean(w),
      sleepHours: w?.sleepHours ?? null,
      morningPulse: w?.morningPulse ?? null,
      weightKg: w?.weightKg ?? null,
      fatigueIndex: w?.fatigueIndex ?? null,
      sorenessIndex: w?.sorenessIndex ?? null,
      moodIndex: w?.moodIndex ?? null,
      wellnessStatus: w?.status ?? null,
    };
  });
  const trained = rows.filter((r) => r.hasTraining).length;
  const wellnessReported = rows.filter((r) => r.wellnessReported).length;
  const totalLoad = rows.reduce((sum, r) => sum + r.load24h, 0);
  return {
    date,
    timezone: 'Asia/Shanghai',
    generatedAt: now.toISOString(),
    summary: {
      total: rows.length,
      trained,
      wellnessReported,
      averageLoad: rows.length ? Math.round((totalLoad / rows.length) * 10) / 10 : 0,
    },
    athletes: rows,
  };
}

export function readTeamOverview(
  db: DatabaseSync,
  input: { athleteIds: number[]; project: string; now: Date }
) {
  if (!input.athleteIds.length) {
    return buildTeamOverview({ athletes: [], sessions: [], wellness: [], now: input.now });
  }
  const athletes = db
    .prepare(
      `
    SELECT a.id AS athleteId, a.name AS athleteName, a.project, COALESCE(pt.name, a.team, '') AS team
    FROM athletes a LEFT JOIN project_teams pt ON pt.id = a.team_id
    WHERE a.active = 1 AND a.project = ? AND a.id IN (${input.athleteIds.map(() => '?').join(',')})
    ORDER BY a.name, a.id
  `
    )
    .all(input.project, ...input.athleteIds) as TodoAthlete[];
  if (!athletes.length)
    return buildTeamOverview({ athletes, sessions: [], wellness: [], now: input.now });
  const ids = athletes.map((a) => a.athleteId);
  const placeholders = ids.map(() => '?').join(',');
  const sessions = db
    .prepare(
      `
    SELECT athlete_id AS athleteId, session_date AS date, start_time AS startTime, srpe,
      training_type AS trainingType, structure_type AS structureType, content, source, quality, is_demo AS isDemo
    FROM training_sessions WHERE athlete_id IN (${placeholders}) AND session_date BETWEEN ? AND ?
  `
    )
    .all(
      ...ids,
      beijingDate(new Date(input.now.getTime() - DAY_MS)),
      beijingDate(input.now)
    ) as TodoSession[];
  const wellness = db
    .prepare(
      `
    SELECT athlete_id AS athleteId, sleep_hours AS sleepHours, morning_pulse AS morningPulse,
      weight_kg AS weightKg, fatigue_index AS fatigueIndex, soreness_index AS sorenessIndex,
      mood_index AS moodIndex, status
    FROM daily_wellness WHERE athlete_id IN (${placeholders}) AND wellness_date = ?
  `
    )
    .all(...ids, beijingDate(input.now)) as OverviewWellness[];
  return buildTeamOverview({ athletes, sessions, wellness, now: input.now });
}

// 运动员本人的今日状态：与教练待办同口径，只针对单个运动员。
export function buildTodayStatus(input: {
  athleteId: number;
  sessions: TodoSession[];
  plans?: { planData: string; startDate: string; endDate: string; title: string }[];
  now: Date;
}) {
  const { athleteId, now } = input;
  const date = beijingDate(now);
  const { submitted, incomplete, loads } = sessionFacts(input.sessions, [athleteId], now);
  const todaySessions = input.sessions.filter(
    (session) =>
      session.athleteId === athleteId && session.date === date && isOfficialSession(session)
  );
  const latest = todaySessions[0];
  // 今日安排与教练端共用同一提取口径；无覆盖今日的计划时为 null，不拿旧计划冒充。
  let plan: TodayPlanDay | null = null;
  for (const planRecord of input.plans || []) {
    plan = extractTodayPlanDay(planRecord.planData, date, {
      startDate: planRecord.startDate,
      endDate: planRecord.endDate,
      title: planRecord.title,
    });
    if (plan) break;
  }
  return {
    date,
    timezone: 'Asia/Shanghai',
    generatedAt: now.toISOString(),
    submitted: submitted.has(athleteId),
    timeIncomplete: incomplete.has(athleteId),
    load24h: Math.round((loads.get(athleteId) || 0) * 10) / 10,
    source: latest ? latest.source : null,
    plan,
    sessions: todaySessions.map((session) => ({
      id: session.id ?? 0,
      content: session.content,
      trainingType: session.trainingType,
      startTime: session.startTime,
      durationMin: session.durationReported ? (session.durationMin ?? null) : null,
      distanceKm: session.distanceReported ? (session.distanceKm ?? null) : null,
      rpe: session.rpe ?? null,
    })),
  };
}

export function readTodayStatus(db: DatabaseSync, input: { athleteId: number; now: Date }) {
  const date = beijingDate(input.now);
  const sessions = db
    .prepare(
      `
    SELECT id, athlete_id AS athleteId, session_date AS date, start_time AS startTime, srpe,
      training_type AS trainingType, structure_type AS structureType, content, source, quality, is_demo AS isDemo,
      duration_min AS durationMin, distance_km AS distanceKm,
      duration_reported AS durationReported, distance_reported AS distanceReported, rpe
    FROM training_sessions
    WHERE athlete_id = ? AND session_date BETWEEN ? AND ?
    ORDER BY session_date DESC, session_order DESC
  `
    )
    .all(
      input.athleteId,
      beijingDate(new Date(input.now.getTime() - DAY_MS)),
      date
    ) as TodoSession[];
  const hasTeamSchema = (
    db.prepare('PRAGMA table_info(training_plans)').all() as { name: string }[]
  ).some((column) => column.name === 'model');
  const plans = db
    .prepare(
      `
    SELECT plan_data AS planData, start_date AS startDate, end_date AS endDate, title
    FROM training_plans
    WHERE ${hasTeamSchema ? "model='legacy' AND" : ''} athlete_id = ? AND start_date <= ? AND end_date >= ?
    ORDER BY start_date DESC, id DESC
  `
    )
    .all(input.athleteId, date, date) as {
    planData: string;
    startDate: string;
    endDate: string;
    title: string;
  }[];
  if (hasTeamSchema) {
    // 原有执行计划排在周课表前；只有当天没有执行计划时才展示周课表。
    const gender=athleteGender(db,input.athleteId)
    const teamPlans = readTeamPlansForAthlete(db, input.athleteId, false);
    for (const plan of teamPlans.sort((a, b) => Number(isScheduleOnlyTeamPlan(b.data)) - Number(isScheduleOnlyTeamPlan(a.data)))) {
      if (plan.publishedAt && beijingDate(new Date(plan.publishedAt)) <= date)
        plans.unshift({
          title: plan.title,
          startDate: plan.startDate,
          endDate: plan.endDate,
          planData: JSON.stringify({
            sessions: resolveTeamPlanSessions(plan, input.athleteId,gender),
            focus: plan.data.focus,
          }),
        });
    }
  }
  return buildTodayStatus({ athleteId: input.athleteId, sessions, plans, now: input.now });
}
