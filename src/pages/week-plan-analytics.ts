import type { TeamPlanChartSession } from '../../shared/team-plan';
import {
  parsePlanWeekRpe,
  planWeekPeriod,
  planWeekPeriods,
  planWeekRpeOptions,
  weekDate,
  weekStart,
} from '../../shared/team-plan-week';

export const weekPlanChartPeriods = [
  ...planWeekPeriods,
  { code: 'other', label: '其他时段' },
] as const;

const dayMs = 86_400_000;

function emptyMetrics() {
  return {
    sessionCount: 0,
    durationCount: 0,
    durationMin: null as number | null,
    rpeCount: 0,
    rpeSum: 0,
    loadCount: 0,
    load: null as number | null,
  };
}

function addMetrics(
  metrics: ReturnType<typeof emptyMetrics>,
  duration: number | null,
  rpe: number | null
) {
  metrics.sessionCount++;
  if (duration !== null) {
    metrics.durationMin = (metrics.durationMin ?? 0) + duration;
    metrics.durationCount++;
  }
  if (rpe !== null) {
    metrics.rpeSum += rpe;
    metrics.rpeCount++;
  }
  if (duration !== null && rpe !== null) {
    metrics.load = (metrics.load ?? 0) + duration * rpe;
    metrics.loadCount++;
  }
}

function withAverage<T extends ReturnType<typeof emptyMetrics>>(metrics: T) {
  return { ...metrics, averageRpe: metrics.rpeCount ? metrics.rpeSum / metrics.rpeCount : null };
}

export function summarizePlanRange(
  from: string,
  to: string,
  sessions: readonly TeamPlanChartSession[]
) {
  const first = Date.parse(from);
  const last = Date.parse(to);
  const weekly = (last - first) / dayMs + 1 > 31;
  const firstBucket = weekly ? Date.parse(weekStart(from)) : first;
  const bucketCount = Math.floor((last - firstBucket) / (weekly ? 7 * dayMs : dayMs)) + 1;
  const buckets = Array.from({ length: bucketCount }, (_, index) => {
    const date = new Date(firstBucket + index * (weekly ? 7 : 1) * dayMs)
      .toISOString()
      .slice(0, 10);
    const start = date < from ? from : date;
    const weekEnd = weekly ? weekDate(date, 6) : date;
    const end = weekEnd > to ? to : weekEnd;
    return {
      date,
      label: weekly ? `${date.slice(5)} 周` : date.slice(5),
      detail: weekly ? `${start} 至 ${end}` : date,
      ...emptyMetrics(),
      periods: weekPlanChartPeriods.map((period) => ({ ...period, ...emptyMetrics() })),
    };
  });
  const byDate = new Map(buckets.map((bucket) => [bucket.date, bucket]));
  const intensity = planWeekRpeOptions.map((_, index) => ({ rpe: index + 1, count: 0 }));
  const totals = emptyMetrics();

  for (const session of sessions) {
    if (session.date < from || session.date > to) continue;
    const bucket = byDate.get(weekly ? weekStart(session.date) : session.date);
    if (!bucket) continue;
    const code = planWeekPeriod(session.period) ?? 'other';
    const period = bucket.periods[weekPlanChartPeriods.findIndex((item) => item.code === code)];
    const duration =
      typeof session.durationMin === 'number' &&
      Number.isFinite(session.durationMin) &&
      session.durationMin >= 0
        ? session.durationMin
        : null;

    // 项目专属分区或裸数字不能换算成 RPE。
    const source = session.intensity?.trim() ?? '';
    const rpeLabel = /^(?:RPE|PRE)/iu.test(source) ? parsePlanWeekRpe(source) : '';
    const rpe = rpeLabel ? Number(rpeLabel.slice(4)) : null;
    if (rpe !== null) intensity[rpe - 1].count++;

    addMetrics(period, duration, rpe);
    addMetrics(bucket, duration, rpe);
    addMetrics(totals, duration, rpe);
  }

  const singleDay = from === to;
  const trend = singleDay
    ? buckets[0].periods
        .filter((period) => period.code !== 'other' || period.sessionCount > 0)
        .map((period) => withAverage({ ...period, detail: `${from} · ${period.label}` }))
    : buckets.map(withAverage);

  return {
    buckets,
    trend,
    intensity,
    totals: withAverage(totals),
    granularity: singleDay ? ('period' as const) : weekly ? ('week' as const) : ('day' as const),
  };
}
