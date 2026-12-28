import { formatNumber } from '../utils';

export type OverviewPeriod = 'day' | 'week' | 'month' | 'year' | 'custom';
export type TrendGranularity = 'day' | 'week' | 'month' | 'year';
export type TrendMetric = 'total' | 'physical' | 'special' | 'recovery';
export type DateRange = { from: string; to: string };

export type TrendDayValue = {
  date: string;
  totalDurationMin?: number | null;
  physicalDurationMin?: number | null;
  specialDurationMin?: number | null;
  recoveryDurationMin?: number | null;
};

export type PeriodBucket = {
  index: number;
  start: string;
  end: string;
  label: string;
  fullLabel: string;
};

export type TrendPoint = {
  index: number;
  tick: string;
  label: string;
  fullLabel: string;
  current: number | null;
  previous: number | null;
  currentRange: string;
  previousRange: string | null;
};

const DAY_MS = 86_400_000;
const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function parseUtc(date: string) {
  return Date.parse(`${date}T00:00:00Z`);
}

function fromUtc(time: number) {
  return new Date(time).toISOString().slice(0, 10);
}

export function addDaysUtc(date: string, amount: number) {
  return fromUtc(parseUtc(date) + amount * DAY_MS);
}

export function daysBetween(from: string, to: string) {
  return Math.round((parseUtc(to) - parseUtc(from)) / DAY_MS) + 1;
}

export function weekdayLabel(date: string) {
  return WEEKDAYS[(new Date(parseUtc(date)).getUTCDay() + 6) % 7];
}

export function startOfWeekUtc(date: string) {
  const offset = (new Date(parseUtc(date)).getUTCDay() + 6) % 7;
  return addDaysUtc(date, -offset);
}

function monthStartUtc(date: string) {
  return `${date.slice(0, 7)}-01`;
}

function monthEndUtc(date: string) {
  const [year, month] = date.slice(0, 7).split('-').map(Number);
  return fromUtc(Date.UTC(year, month, 0));
}

function shiftMonthAnchor(anchor: string, delta: number) {
  const [year, month, day] = anchor.split('-').map(Number);
  const target = new Date(Date.UTC(year, month - 1 + delta, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return fromUtc(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(day, lastDay)));
}

function shiftYearAnchor(anchor: string, delta: number) {
  const [year, month, day] = anchor.split('-').map(Number);
  const targetYear = year + delta;
  const lastDay = new Date(Date.UTC(targetYear, month, 0)).getUTCDate();
  return fromUtc(Date.UTC(targetYear, month - 1, Math.min(day, lastDay)));
}

export function rangeForPeriod(period: OverviewPeriod, anchor: string): DateRange {
  if (period === 'day') return { from: anchor, to: anchor };
  if (period === 'week') {
    const from = startOfWeekUtc(anchor);
    return { from, to: addDaysUtc(from, 6) };
  }
  if (period === 'month') {
    return { from: monthStartUtc(anchor), to: monthEndUtc(anchor) };
  }
  if (period === 'year') {
    return { from: `${anchor.slice(0, 4)}-01-01`, to: `${anchor.slice(0, 4)}-12-31` };
  }
  return { from: anchor, to: anchor };
}

export function detectOverviewPeriod(from: string, to: string): OverviewPeriod {
  if (from === to) return 'day';
  if (from === startOfWeekUtc(to) && to === addDaysUtc(from, 6)) return 'week';
  if (from === monthStartUtc(to) && to === monthEndUtc(to)) return 'month';
  if (from === `${to.slice(0, 4)}-01-01` && to === `${to.slice(0, 4)}-12-31`) return 'year';
  return 'custom';
}

export function shiftPeriodRange(period: OverviewPeriod, range: DateRange, delta: number): DateRange {
  if (period === 'day') return rangeForPeriod('day', addDaysUtc(range.from, delta));
  if (period === 'week') return rangeForPeriod('week', addDaysUtc(range.from, delta * 7));
  if (period === 'month') return rangeForPeriod('month', shiftMonthAnchor(range.from, delta));
  if (period === 'year') return rangeForPeriod('year', shiftYearAnchor(range.from, delta));
  return range;
}

export function previousPeriodRange(period: OverviewPeriod, range: DateRange): DateRange | null {
  if (period === 'custom') return null;
  return shiftPeriodRange(period, range, -1);
}

export function formatRangeLabel(from: string, to: string) {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  return fy === ty
    ? `${fy}年${fm}月${fd}日 — ${tm}月${td}日`
    : `${fy}年${fm}月${fd}日 — ${ty}年${tm}月${td}日`;
}

export function customGranularity(from: string, to: string): TrendGranularity {
  const days = daysBetween(from, to);
  if (days <= 7) return 'day';
  if (days <= 60) return 'week';
  if (days <= 365) return 'month';
  return 'year';
}

export function granularityFor(period: OverviewPeriod, from: string, to: string): TrendGranularity {
  if (period === 'day' || period === 'week') return 'day';
  if (period === 'month') return 'week';
  if (period === 'year') return 'month';
  return customGranularity(from, to);
}

export function buildBuckets(
  from: string,
  to: string,
  granularity: TrendGranularity,
  showWeekday = false
): PeriodBucket[] {
  if (from > to) return [];
  const buckets: PeriodBucket[] = [];
  if (granularity === 'day') {
    const crossYear = from.slice(0, 4) !== to.slice(0, 4);
    for (let date = from; date <= to; date = addDaysUtc(date, 1)) {
      const shortDate = date.slice(5).replace('-', '/');
      buckets.push({
        index: buckets.length,
        start: date,
        end: date,
        label: showWeekday
          ? weekdayLabel(date)
          : crossYear
            ? `${date.slice(2, 4)}/${shortDate}`
            : shortDate,
        fullLabel: `${date} ${weekdayLabel(date)}`,
      });
    }
    return buckets;
  }
  if (granularity === 'week') {
    for (let monday = startOfWeekUtc(from); monday <= to; monday = addDaysUtc(monday, 7)) {
      const start = monday < from ? from : monday;
      const sunday = addDaysUtc(monday, 6);
      const end = sunday > to ? to : sunday;
      buckets.push({
        index: buckets.length,
        start,
        end,
        label: `第${buckets.length + 1}周`,
        fullLabel: start === end ? `${start} ${weekdayLabel(start)}` : `${start} 至 ${end}`,
      });
    }
    return buckets;
  }
  if (granularity === 'year') {
    let year = Number(from.slice(0, 4));
    const endYear = Number(to.slice(0, 4));
    while (year <= endYear) {
      const start = `${year}-01-01` < from ? from : `${year}-01-01`;
      const end = `${year}-12-31` > to ? to : `${year}-12-31`;
      buckets.push({
        index: buckets.length,
        start,
        end,
        label: `${year}年`,
        fullLabel: `${start} 至 ${end}`,
      });
      year += 1;
    }
    return buckets;
  }
  let month = monthStartUtc(from);
  const multiYear = from.slice(0, 4) !== to.slice(0, 4);
  while (month <= to) {
    const monthEnd = monthEndUtc(month);
    const start = month < from ? from : month;
    const end = monthEnd > to ? to : monthEnd;
    const year = month.slice(0, 4);
    const number = Number(month.slice(5, 7));
    buckets.push({
      index: buckets.length,
      start,
      end,
      label: multiYear ? `${year}/${number}` : `${number}月`,
      fullLabel: `${start} 至 ${end}`,
    });
    month = addDaysUtc(monthEnd, 1);
  }
  return buckets;
}

/** 屏幕宽度只决定标签显示密度，数据点始终由统计粒度决定，不删除任何桶。 */
export function visibleLabelIndices(count: number, width: number) {
  if (count <= 0) return new Set<number>();
  const maxTicks = width > 0 ? Math.max(2, Math.min(12, Math.floor(width / 66))) : 7;
  if (count <= maxTicks) return new Set(Array.from({ length: count }, (_, index) => index));
  const step = Math.ceil((count - 1) / (maxTicks - 1));
  const visible = new Set<number>([0, count - 1]);
  for (let index = step; index < count - 1; index += step) visible.add(index);
  return visible;
}

function finiteOrNull(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function dayMetricValue(day: TrendDayValue, metric: TrendMetric): number | null {
  if (metric !== 'total') return finiteOrNull(day[`${metric}DurationMin` as const]);
  const total = finiteOrNull(day.totalDurationMin);
  if (total !== null) return total;
  const parts = [
    finiteOrNull(day.physicalDurationMin),
    finiteOrNull(day.specialDurationMin),
    finiteOrNull(day.recoveryDurationMin),
  ].filter((value): value is number => value !== null);
  return parts.length ? parts.reduce((sum, value) => sum + value, 0) : null;
}

export function sumDailyValues(
  days: readonly TrendDayValue[],
  start: string,
  end: string,
  metric: TrendMetric
): number | null {
  const byDate = new Map(days.map((day) => [day.date, day]));
  let sum = 0;
  let hasValue = false;
  for (let date = start; date <= end; date = addDaysUtc(date, 1)) {
    const value = dayMetricValue(byDate.get(date) ?? { date }, metric);
    if (value === null) continue;
    sum += value;
    hasValue = true;
  }
  return hasValue ? sum : null;
}

export function buildTrendSeries(input: {
  currentDays: readonly TrendDayValue[];
  previousDays: readonly TrendDayValue[];
  currentRange: DateRange;
  previousRange: DateRange | null;
  granularity: TrendGranularity;
  metric: TrendMetric;
  showWeekday?: boolean;
  visibleIndices?: ReadonlySet<number>;
}): { points: TrendPoint[]; currentTotal: number | null; previousTotal: number | null; averagePerDay: number | null } {
  const currentBuckets = buildBuckets(
    input.currentRange.from,
    input.currentRange.to,
    input.granularity,
    input.showWeekday
  );
  const previousBuckets = input.previousRange
    ? buildBuckets(input.previousRange.from, input.previousRange.to, input.granularity, input.showWeekday)
    : [];
  const points = currentBuckets.map((bucket) => {
    const previousBucket = previousBuckets[bucket.index];
    return {
      index: bucket.index,
      tick: input.visibleIndices?.has(bucket.index) ? bucket.label : '',
      label: bucket.label,
      fullLabel: bucket.fullLabel,
      current: sumDailyValues(input.currentDays, bucket.start, bucket.end, input.metric),
      previous: previousBucket
        ? sumDailyValues(input.previousDays, previousBucket.start, previousBucket.end, input.metric)
        : null,
      currentRange: bucket.start === bucket.end ? bucket.start : `${bucket.start} 至 ${bucket.end}`,
      previousRange: previousBucket
        ? previousBucket.start === previousBucket.end
          ? previousBucket.start
          : `${previousBucket.start} 至 ${previousBucket.end}`
        : null,
    };
  });
  const totalOf = (values: Array<number | null>) => {
    const valid = values.filter((value): value is number => value !== null);
    return valid.length ? valid.reduce((sum, value) => sum + value, 0) : null;
  };
  const currentTotal = totalOf(points.map((point) => point.current));
  const previousTotal = input.previousRange
    ? sumDailyValues(input.previousDays, input.previousRange.from, input.previousRange.to, input.metric)
    : null;
  const dayCount = daysBetween(input.currentRange.from, input.currentRange.to);
  return {
    points,
    currentTotal,
    previousTotal,
    averagePerDay: currentTotal === null ? null : currentTotal / dayCount,
  };
}

export function changePercentText(current: number | null, previous: number | null) {
  if (previous === null || current === null) return { text: '暂无对比数据', tone: 'muted' as const };
  if (previous === 0) return { text: '—', tone: 'muted' as const };
  const pct = ((current - previous) / previous) * 100;
  return {
    text: `${pct > 0 ? '+' : pct < 0 ? '-' : ''}${formatNumber(Math.abs(pct), 1)}%`,
    tone: pct > 0 ? ('up' as const) : pct < 0 ? ('down' as const) : ('muted' as const),
  };
}
