import type { DatabaseSync } from 'node:sqlite';
import type {
  TeamWeeklyQuery,
  TeamWeeklyReport,
  LegacyTeamWeeklyReport,
  CombinedTeamWeeklyReport,
} from '../../shared/team-weekly-report.ts';
import { reportPeriod } from '../../shared/training-report.ts';
import {
  trainingLoadCategory,
  projectTrainingContentCategory,
} from '../../shared/training-content-category.ts';
import { readReportSnapshot } from './report-service.ts';
import { readTeamPlans } from '../training-plan/team-plan-service.ts';

export class TeamWeeklyAccessError extends Error {}
const realSource = (
  alias: string
) => `lower(${alias}.source) NOT LIKE '%demo%' AND lower(${alias}.source) NOT LIKE '%seed%'
  AND lower(${alias}.source) NOT LIKE '%estimated%' AND lower(${alias}.source) NOT LIKE '%synthetic%'
  AND lower(${alias}.source) NOT LIKE '%simulation%'`;
const valid = (alias: string) =>
  `${alias}.is_demo=0 AND ${alias}.quality IN ('valid','partial') AND ${realSource(alias)}`;
const sum = (values: (number | null)[]) => {
  const present = values.filter((v): v is number => v !== null && Number.isFinite(v));
  return present.length ? Math.round(present.reduce((a, b) => a + b, 0) * 100) / 100 : null;
};
const mean = (values: (number | null)[]) => {
  const present = values.filter((v): v is number => v !== null && Number.isFinite(v));
  return present.length
    ? Math.round((present.reduce((a, b) => a + b, 0) / present.length) * 100) / 100
    : null;
};
type Session = {
  id: number;
  date: string;
  order: number;
  athleteId: number;
  duration: number | null;
  distance: number | null;
  srpe: number | null;
  rpe: number | null;
  trainingType: string;
  structureType: string;
  content: string;
  activityCode: string | null;
  trainingCategory: string | null;
  teamPlanId: number | null;
  planSessionId: string | null;
};
const sessionKey = (r: Session) =>
  r.teamPlanId !== null && r.planSessionId
    ? `${r.date}:plan:${r.teamPlanId}:${r.planSessionId}`
    : `${r.date}:order:${r.order}`;
const summarize = (rows: Session[], combined = false) => ({
  sessions: new Set(rows.map((r) => (combined ? sessionKey(r) : `${r.date}:${r.order}`))).size,
  participations: rows.length,
  duration: sum(rows.map((r) => r.duration)),
  distance: sum(rows.map((r) => r.distance)),
  srpe: sum(rows.map((r) => r.srpe)),
  rpe: mean(rows.map((r) => r.rpe)),
  durationCount: rows.filter((r) => r.duration !== null).length,
  distanceCount: rows.filter((r) => r.distance !== null).length,
  srpeCount: rows.filter((r) => r.srpe !== null).length,
  rpeCount: rows.filter((r) => r.rpe !== null).length,
});

export type TeamWeeklyMetadata = { stage?: string; coachNotes?: string };
/** 普通预览持有只读事务；保存复核使用不嵌套事务的快照入口。 */
export function readTeamWeeklyReport(
  db: DatabaseSync,
  query: TeamWeeklyQuery & { reportType: 'special' | 'physical' },
  accessibleIds: number[],
  metadata?: TeamWeeklyMetadata
): LegacyTeamWeeklyReport;
export function readTeamWeeklyReport(
  db: DatabaseSync,
  query: TeamWeeklyQuery & { reportType: 'combined' },
  accessibleIds: number[],
  metadata?: TeamWeeklyMetadata
): CombinedTeamWeeklyReport;
export function readTeamWeeklyReport(
  db: DatabaseSync,
  query: TeamWeeklyQuery,
  accessibleIds: number[],
  metadata?: TeamWeeklyMetadata
): TeamWeeklyReport;
export function readTeamWeeklyReport(
  db: DatabaseSync,
  query: TeamWeeklyQuery,
  accessibleIds: number[],
  metadata: TeamWeeklyMetadata = {}
): TeamWeeklyReport {
  db.exec('BEGIN');
  try {
    const report = readTeamWeeklyReportSnapshot(db, query, accessibleIds, metadata);
    db.exec('COMMIT');
    return report;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
export function readTeamWeeklyReportSnapshot(
  db: DatabaseSync,
  query: TeamWeeklyQuery,
  accessibleIds: number[],
  metadata: TeamWeeklyMetadata = {}
): TeamWeeklyReport {
  const team = db
    .prepare('SELECT name FROM project_teams WHERE id=? AND project=? AND active=1')
    .get(query.teamId, query.project) as { name: string } | undefined;
  const allowed = new Set(accessibleIds);
  const members = db
    .prepare('SELECT id,name,project FROM athletes WHERE active=1 AND team_id=? ORDER BY name,id')
    .all(query.teamId) as { id: number; name: string; project: string }[];
  const athletes = members
    .filter((a) => a.project === query.project && allowed.has(a.id))
    .map(({ id, name }) => ({ id, name }));
  const plansAvailable = members.length > 0 && members.every((a) => allowed.has(a.id));
  if (!team || !athletes.length)
    throw new TeamWeeklyAccessError('无权查看该项目队伍报告，或队伍暂无可访问运动员。');
  const range = reportPeriod('week', query.date);
  const shift = (date: string, days: number) =>
    new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
  const placeholders = athletes.map(() => '?').join(',');
  const readSessions = (from: string, to: string) =>
    db
      .prepare(
        `SELECT s.id,s.session_date AS date,s.session_order AS "order",s.athlete_id AS athleteId,
      CASE WHEN s.duration_reported=1 THEN s.duration_min END AS duration,
      CASE WHEN s.distance_reported=1 THEN s.distance_km END AS distance,
      CASE WHEN s.duration_reported=1 AND s.rpe IS NOT NULL THEN s.srpe END AS srpe,
      s.rpe,s.training_type AS trainingType,s.structure_type AS structureType,s.content,s.activity_code AS activityCode,s.training_category AS trainingCategory,
      l.plan_id AS teamPlanId,l.session_id AS planSessionId
      FROM training_sessions s LEFT JOIN training_plan_execution_links l ON l.training_session_id=s.id WHERE s.athlete_id IN (${placeholders}) AND s.project_code=? AND s.project_status='confirmed'
      AND s.session_date BETWEEN ? AND ? AND ${valid('s')} ORDER BY s.session_date,s.session_order`
      )
      .all(...athletes.map((a) => a.id), query.project, from, to) as Session[];
  const allRows = readSessions(range.from, range.to);
  const combined = query.reportType === 'combined';
  const rows = combined
    ? allRows
    : allRows.filter((r) => trainingLoadCategory(r) === query.reportType);
  const allPreviousRows = readSessions(shift(range.from, -7), shift(range.from, -1));
  const previousRows = combined
    ? allPreviousRows
    : allPreviousRows.filter((r) => trainingLoadCategory(r) === query.reportType);
  const totals = summarize(rows, combined),
    previous = summarize(previousRows, combined);
  const daily = Array.from({ length: 7 }, (_, i) => {
    const date = shift(range.from, i);
    const d = summarize(
      rows.filter((r) => r.date === date),
      combined
    );
    return {
      date,
      sessions: d.sessions,
      participations: d.participations,
      duration: d.duration,
      srpe: d.srpe,
      rpe: d.rpe,
    };
  });
  const strengthRows = db
    .prepare(
      `
      SELECT s.athlete_id AS athleteId,a.name AS athleteName,COALESCE(d.exercise_name,r.exercise_name) AS exercise,
        COUNT(*) AS sets,SUM(r.actual_reps) AS reps,
        ROUND(SUM(r.actual_reps*r.actual_weight_kg),2) AS volumeKg
      FROM strength_result_sets r LEFT JOIN exercise_definitions d ON d.exercise_code=r.exercise_code JOIN training_sessions s ON s.id=r.training_session_id
      JOIN athletes a ON a.id=s.athlete_id
      WHERE s.athlete_id IN (${placeholders}) AND s.project_code=? AND s.project_status='confirmed'
        AND s.session_date BETWEEN ? AND ? AND ${valid('s')} AND ${realSource('r')}
        AND s.id IN (${rows.length ? rows.map((r) => r.id).join(',') : 'NULL'})
        AND r.completed=1 AND r.actual_reps>=0 AND r.actual_weight_kg>=0
      GROUP BY s.athlete_id,a.name,r.exercise_code,exercise ORDER BY a.name,s.athlete_id,r.exercise_name
    `
    )
    .all(...athletes.map((a) => a.id), query.project, range.from, range.to) as NonNullable<
    TeamWeeklyReport['strength']
  >;
  // 力量组必须由同类型的正式父课次支持，不从另一类课次借用容量。
  const strength = query.reportType !== 'special' ? strengthRows : [];
  const wellnessRows = db
    .prepare(
      `
      SELECT w.wellness_date AS date,w.sleep_hours AS sleep,w.morning_pulse AS pulse,w.fatigue_index AS fatigue
      FROM daily_wellness w JOIN athletes a ON a.id=w.athlete_id
      WHERE w.athlete_id IN (${placeholders}) AND a.project=?
        AND w.wellness_date BETWEEN ? AND ? AND ${valid('w')}
      ORDER BY w.wellness_date
    `
    )
    .all(...athletes.map((a) => a.id), query.project, range.from, range.to) as {
    date: string;
    sleep: number | null;
    pulse: number | null;
    fatigue: number | null;
  }[];
  const recovery = daily.map(({ date }) => {
    const records = wellnessRows.filter((w) => w.date === date);
    return {
      date,
      sleep: mean(records.map((w) => w.sleep)),
      pulse: mean(records.map((w) => w.pulse)),
      fatigue: mean(records.map((w) => w.fatigue)),
      samples: records.filter((w) =>
        [w.sleep, w.pulse, w.fatigue].some((v) => v !== null && Number.isFinite(v))
      ).length,
    };
  });
  const details = athletes.map((a) => ({
    ...a,
    data: readReportSnapshot(
      db,
      a.id,
      query.project,
      range,
      combined ? undefined : (query.reportType as 'special' | 'physical')
    ),
  }));
  const injuries = db
    .prepare(
      `SELECT a.name AS athlete,i.onset_date AS date,i.injury_name AS name,i.status,i.pain_score AS pain
      FROM injury_records i JOIN athletes a ON a.id=i.athlete_id WHERE i.athlete_id IN (${placeholders}) AND i.onset_date BETWEEN ? AND ? ORDER BY i.onset_date,a.name`
    )
    .all(...athletes.map((a) => a.id), range.from, range.to) as TeamWeeklyReport['injuries'];
  const plans = (plansAvailable ? readTeamPlans(db, query.teamId) : []).filter(
    (p) => p.project === query.project && p.teamId === query.teamId && p.status === 'published'
  );
  const checks = db
    .prepare(
      `SELECT c.plan_id AS planId,c.session_id AS sessionId,c.item_id AS itemId,c.status FROM team_plan_item_checks c JOIN training_plans p ON p.id=c.plan_id WHERE p.team_id=? AND p.status='published'`
    )
    .all(query.teamId) as { planId: number; sessionId: string; itemId: string; status: string }[];
  const planRows = (from: string, to: string): TeamWeeklyReport['plans'] =>
    plans
      .flatMap((p) =>
        p.data.sessions
          .filter(
            (s) => s.date >= from && s.date <= to && (combined || s.category === query.reportType)
          )
          .map((s) => {
            const sessionChecks = checks.filter((c) => c.planId === p.id && c.sessionId === s.id);
            const whole = sessionChecks.find((c) => !c.itemId);
            const itemStatuses = (s.items || []).map(
              (item) => sessionChecks.find((c) => c.itemId === item.id)?.status || 'pending'
            );
            const status =
              whole?.status ||
              (itemStatuses.length && itemStatuses.every((v) => v === 'executed')
                ? 'executed'
                : itemStatuses.length && itemStatuses.every((v) => v === 'cancelled')
                  ? 'cancelled'
                  : itemStatuses.some((v) => v !== 'pending')
                    ? 'partial'
                    : 'pending');
            return {
              ...(combined
                ? {
                    category: s.category,
                    sets: s.sets,
                    reps: s.reps,
                    load: s.load,
                    notes: s.notes,
                    items: s.items || [],
                  }
                : {}),
              date: s.date,
              period: s.period,
              content: s.content,
              duration: s.durationMin,
              distance: s.distanceKm,
              status,
              linkedRecords: rows.filter(
                (r) => r.teamPlanId === p.id && r.planSessionId === s.id && r.date === s.date
              ).length,
            };
          })
      )
      .sort((a, b) => a.date.localeCompare(b.date));
  const labels = [...new Set(rows.map((r) => projectTrainingContentCategory(query.project, r)))];
  const categories = labels.map((label) => {
    const selected = rows.filter((r) => projectTrainingContentCategory(query.project, r) === label);
    return {
      label,
      participations: selected.length,
      duration: sum(selected.map((r) => r.duration)),
    };
  });
  const comparison: TeamWeeklyReport['comparison'] = {
    metrics: [],
    notes: [
      '两周均按当前权限内在册名单取数；仅在有记录人员一致且对应指标完整填报时并列，不代表历史花名册或训练效果。',
    ],
  };
  const cohort = (records: Session[]) =>
    [...new Set(records.map((r) => r.athleteId))].sort((a, b) => a - b).join(',');
  const sameCohort =
    rows.length > 0 && previousRows.length > 0 && cohort(rows) === cohort(previousRows);
  for (const [key, label, unit] of [
    ['duration', '个人累计时长', '分钟'],
    ['distance', '个人累计距离', 'km'],
    ['srpe', '个人累计SRPE', 'AU'],
  ] as const) {
    const complete = (records: Session[]) =>
      records.every((r) => r[key] !== null && Number.isFinite(r[key]));
    if (
      sameCohort &&
      complete(rows) &&
      complete(previousRows) &&
      totals[key] !== null &&
      previous[key] !== null
    ) {
      comparison.metrics.push({ key, label, unit, current: totals[key], previous: previous[key] });
    } else if (rows.length)
      comparison.notes.push(`${label}：上周资料、人员范围或有效记录覆盖不足，仅展示原始统计。`);
  }
  const dataNotes = [
    ...(!details.some((a) => a.data.tests.length) ? ['本周暂无本类型测试成绩记录。'] : []),
    ...(!recovery.some((r) => r.samples) ? ['本周暂无有效恢复记录，不能据此判断健康状态。'] : []),
    ...(query.reportType === 'physical' && !strength.length ? ['本周暂无已完成力量组记录。'] : []),
    ...(allRows.some((r) => !trainingLoadCategory(r))
      ? [
          combined
            ? '未分类训练保留在整体和附录，不推算专项或体能时长。'
            : '未分类训练未计入本类型统计。',
        ]
      : []),
  ];
  const participating = details.filter((a) => a.data.totals.sessions > 0).length;
  const summary = totals.participations
    ? [
        `当前权限范围内 ${athletes.length} 名队员中，${participating} 人有有效训练记录；本周记录 ${totals.sessions} 个队伍课次、${totals.participations} 人次。`,
        `已报告个人累计训练时长 ${totals.duration ?? '—'} 分钟、距离 ${totals.distance ?? '—'} km、SRPE 累计 ${totals.srpe ?? '—'} AU。`,
      ]
    : ['本周暂无有效训练记录，暂不能评价训练开展情况。'];
  const concerns = [
    `有效时长 ${totals.durationCount}/${totals.participations} 人次，距离 ${totals.distanceCount}/${totals.participations} 人次，SRPE ${totals.srpeCount}/${totals.participations} 人次。记录覆盖不代表完成率。`,
    `恢复日报 ${details.reduce((n, a) => n + a.data.wellnessDays, 0)} 人天；本周新增伤病/疼痛记录 ${injuries.length} 条，需结合具体记录由教练进一步了解。`,
  ];
  const report: LegacyTeamWeeklyReport = {
    reportType: combined ? 'physical' : (query.reportType as 'special' | 'physical'),
    stage: metadata.stage?.trim() || '',
    coachNotes: metadata.coachNotes?.trim() || '',
    templateVersion: 'weekly-v2',
    comparison,
    dataNotes,
    project: query.project,
    teamId: query.teamId,
    teamName: team.name,
    generatedAt: new Date().toISOString(),
    range,
    totals,
    previous,
    daily,
    categories,
    strength,
    recovery,
    athletes: details,
    injuries,
    plansAvailable,
    plans: planRows(range.from, range.to),
    nextPlans: planRows(shift(range.from, 7), shift(range.to, 7)),
    summary,
    concerns,
    sourceNotes: [
      '仅汇总当前权限内、当前队伍在册运动员；并非历史队伍花名册。训练和测试只取发生时项目已确认的正式事实，排除演示、模拟、估算和无效记录。',
      '队伍课次按同队同日同课次序号去重；时长、距离、SRPE为个人累计量，不能解释为队伍训练时长。RPE为有效记录均值。',
      '力量按运动员和动作汇总已完成组的实际次数与外部重量，容量为次数×kg之和；自重或零外部重量可为0，不按容量判定能力。恢复趋势为当日有效填报均值，各指标缺失分别排除，样本为至少填报一项的日报人次，不推断健康状态或训练因果。',
      '缺失显示“—”，不代表零或未训练。上周仅列原始统计，不在覆盖不明时推算环比或训练效果。',
      '计划章节仅展示当前已发布版本及教练实施确认；关联记录人次不代表完成率，个人调整和目标达成不在此推算。伤病仅列本周起始日期的记录，不代表全部在伤人数。',
      '模板参考国家体育总局训练总结要求及澳大利亚体育学院AMS监控方法，非官方统一模板；不生成医学判断、正式评分或自动训练处方。',
    ],
  };
  if (!combined) return report;
  const combinedCategory = (r: Session) => {
    // 明确混合目的不拆分时长；保留正式字段优先及旧分类器的其他行为。
    if (!r.trainingCategory) {
      const purpose = `${r.trainingType} ${r.structureType}`;
      if (/专项|技术训练|水上训练/.test(purpose) && /体能|力量训练/.test(purpose)) return null;
    }
    return trainingLoadCategory(r);
  };
  const breakdownView = (category: 'special' | 'physical' | 'unclassified') => {
    const matches = (r: Session) =>
      category === 'unclassified'
        ? !['special', 'physical'].includes(combinedCategory(r) || '')
        : combinedCategory(r) === category;
    const selected = allRows.filter(matches);
    return {
      totals: summarize(selected, true),
      previous: summarize(allPreviousRows.filter(matches), true),
      daily: daily.map(({ date }) => {
        const d = summarize(
          selected.filter((r) => r.date === date),
          true
        );
        return {
          date,
          sessions: d.sessions,
          participations: d.participations,
          duration: d.duration,
          srpe: d.srpe,
          rpe: d.rpe,
        };
      }),
      categories: [
        ...new Set(selected.map((r) => projectTrainingContentCategory(query.project, r))),
      ].map((label) => {
        const matching = selected.filter(
          (r) => projectTrainingContentCategory(query.project, r) === label
        );
        return {
          label,
          participations: matching.length,
          duration: sum(matching.map((r) => r.duration)),
        };
      }),
    };
  };
  const strengthDetails = db
    .prepare(
      `SELECT s.athlete_id AS athleteId,a.name AS athleteName,
    s.session_date AS date,r.*,COALESCE(d.exercise_name,r.exercise_name) AS exercise,r.actual_reps AS reps,r.actual_weight_kg AS weightKg,r.completed
    FROM strength_result_sets r LEFT JOIN exercise_definitions d ON d.exercise_code=r.exercise_code JOIN training_sessions s ON s.id=r.training_session_id JOIN athletes a ON a.id=s.athlete_id
    WHERE s.id IN (${rows.length ? rows.map((r) => r.id).join(',') : 'NULL'}) AND ${realSource('r')}
    ORDER BY a.id,s.session_date,r.exercise_name`
    )
    .all() as (Omit<
    CombinedTeamWeeklyReport['strengthDetails'][number],
    'completed' | 'durationMin' | 'distanceKm' | 'note'
  > & {
    completed: number;
    duration_min?: number;
    distance_km?: number;
    note?: string;
  })[];
  const previousStrengthIncomplete = db
    .prepare(
      `SELECT COUNT(*) AS n FROM strength_result_sets r
    WHERE r.training_session_id IN (${previousRows.length ? previousRows.map((r) => r.id).join(',') : 'NULL'})
    AND ${realSource('r')} AND r.completed=1 AND (r.actual_reps IS NULL OR r.actual_weight_kg IS NULL OR r.actual_reps<0 OR r.actual_weight_kg<0)`
    )
    .get() as { n: number };
  const strengthPrevious = db
    .prepare(
      `SELECT s.athlete_id AS athleteId,a.name AS athleteName,COALESCE(d.exercise_name,r.exercise_name) AS exercise,
    COUNT(*) AS sets,SUM(r.actual_reps) AS reps,ROUND(SUM(r.actual_reps*r.actual_weight_kg),2) AS volumeKg
    FROM strength_result_sets r LEFT JOIN exercise_definitions d ON d.exercise_code=r.exercise_code JOIN training_sessions s ON s.id=r.training_session_id JOIN athletes a ON a.id=s.athlete_id
    WHERE s.id IN (${previousRows.length ? previousRows.map((r) => r.id).join(',') : 'NULL'}) AND ${realSource('r')}
    AND r.completed=1 AND r.actual_reps>=0 AND r.actual_weight_kg>=0 GROUP BY s.athlete_id,a.name,r.exercise_code,exercise ORDER BY a.id,r.exercise_name`
    )
    .all() as NonNullable<TeamWeeklyReport['strength']>;
  return {
    ...report,
    reportType: 'combined',
    templateVersion: 'weekly-v3',
    breakdown: {
      special: breakdownView('special'),
      physical: breakdownView('physical'),
      unclassified: breakdownView('unclassified'),
    },
    trainingDetails: rows.map((r) => ({
      id: r.id,
      athleteId: r.athleteId,
      athleteName: athletes.find((a) => a.id === r.athleteId)?.name || '',
      date: r.date,
      order: r.order,
      category:
        combinedCategory(r) === 'special'
          ? 'special'
          : combinedCategory(r) === 'physical'
            ? 'physical'
            : 'unclassified',
      content: r.content,
      duration: r.duration,
      distance: r.distance,
      srpe: r.srpe,
    })),
    strengthPrevious,
    strengthComparable:
      sameCohort &&
      previousStrengthIncomplete.n === 0 &&
      strengthDetails.every(
        (r) =>
          !r.completed || (r.reps !== null && r.reps >= 0 && r.weightKg !== null && r.weightKg >= 0)
      ),
    strengthDetails: strengthDetails.map((r) => ({
      athleteId: r.athleteId,
      athleteName: r.athleteName,
      date: r.date,
      exercise: r.exercise,
      reps: r.reps,
      weightKg: r.weightKg,
      durationMin: r.duration_min ?? null,
      distanceKm: r.distance_km ?? null,
      note: r.note || '',
      completed: !!r.completed,
    })),
    plans: planRows(range.from, range.to) as CombinedTeamWeeklyReport['plans'],
    nextPlans: planRows(
      shift(range.from, 7),
      shift(range.to, 7)
    ) as CombinedTeamWeeklyReport['nextPlans'],
    sourceNotes: report.sourceNotes.map((n) =>
      n.startsWith('队伍课次按')
        ? '队伍课次优先按正式计划与课次ID去重；未关联计划时沿用同日课次序号。时长、距离、SRPE为个人累计量。混合或未分类课保留整体与明细，不拆分时长；分类课次可能交叉，不能相加代替整体课次。'
        : n
    ),
  };
}
