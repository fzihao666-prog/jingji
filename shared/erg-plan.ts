import type { TeamPlanItem } from './team-plan.js';

export function ergPlan(item: TeamPlanItem) {
  const mode = item.ergMode ?? ((item.groups ?? 0) > 1 ? 'interval' : 'distance');
  const free = mode === 'free';
  const timed = mode === 'time' || mode === 'timedInterval';
  const grouped = mode === 'interval' || mode === 'timedInterval';
  const metres = item.metres ?? Math.round((item.distanceKm ?? 0) * 1000);
  const target = free ? 1 : timed ? (item.durationMin ?? 0) * 60 : metres;
  const step = free
    ? 1
    : grouped
      ? timed
        ? (item.minutesPerGroup ?? 0) * 60
        : metres
      : (item.ergSplit ?? (timed ? 5 : 500)) * (timed ? 60 : 1);
  const count = grouped ? (item.groups ?? 0) : Math.ceil(target / step);
  const rest = item.fields?.find((f) => f.name === '组间歇')?.value.trim();
  const restSeconds =
    rest && /^\d+:[0-5]\d$/.test(rest)
      ? Number(rest.split(':')[0]) * 60 + Number(rest.split(':')[1])
      : rest && Number.isFinite(Number(rest))
        ? Number(rest)
        : null;
  const label = free
    ? '自由划行'
    : grouped
      ? (timed ? step / 60 + ' 分钟' : metres + ' m') +
        ' × ' +
        count +
        (restSeconds == null ? '' : ' 间歇 ' + restSeconds + ' s')
      : timed
        ? target / 60 + ' 分钟 · 每 ' + step / 60 + ' 分钟'
        : metres + ' m · 每 ' + step + ' m';
  return {
    mode,
    free,
    timed,
    grouped,
    metres,
    target,
    step,
    count,
    restSeconds,
    label,
    valid: target > 0 && step > 0 && Number.isInteger(count) && count > 0 && count <= 100,
  };
}
export type PlannedErg = {
  itemId: string;
  time: number;
  distance: number;
  elapsed: number | null;
  rate: number | null;
  power: number | null;
  heart: number | null;
  peak: number | null;
  values: (number | null)[];
  rates: (number | null)[];
  hearts: (number | null)[];
  powers: (number | null)[];
};
export type ErgHistoryRow = {
  id: number;
  athleteId: number;
  date: string;
  protocol: string;
  source: string;
  metrics: Record<string, number>;
};
