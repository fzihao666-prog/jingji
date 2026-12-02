import type { AthleteRadarModelsPayload } from '../types';
import { addDays } from '../utils';

export type ProfileResult<T> =
  { status: 'idle' | 'loading' | 'error'; data?: undefined } | { status: 'ready'; data: T };

export function previousProfilePeriod(from: string, to: string) {
  const dayCount = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  if (!Number.isFinite(dayCount) || dayCount < 1) return null;
  return { from: addDays(from, -dayCount), to: addDays(from, -1) };
}

export function profilePeriodChange(
  current: number | null,
  previous: number | null,
  comparable: boolean
) {
  return comparable && current !== null && previous !== null && previous > 0
    ? ((current - previous) / previous) * 100
    : null;
}

export function profileTestHighlights(radar: AthleteRadarModelsPayload | undefined) {
  if (!radar) return [];
  return [radar.special, radar.physical]
    .flatMap(({ kind, series }) =>
      (series ?? []).flatMap((metric) => {
        const points = metric.points
          .filter(({ value }) => Number.isFinite(value))
          .sort((left, right) => right.date.localeCompare(left.date));
        const latest = points[0];
        if (!latest) return [];
        const attemptCount = points.filter((point) => point.date === latest.date).length;
        const earlier = points.find((point) => point.date < latest.date);
        const previous =
          attemptCount === 1 &&
          metric.protocol.trim() &&
          metric.protocolVersion?.trim() &&
          earlier &&
          points.filter((point) => point.date === earlier.date).length === 1
            ? earlier
            : undefined;
        return [
          {
            key: metric.key,
            label: metric.label,
            context: metric.testContext,
            side: metric.side,
            category: kind === 'special' ? '专项测试' : '体能测试',
            unit: metric.unit,
            date: latest.date,
            value: attemptCount === 1 ? latest.value : null,
            attemptCount,
            previousDate: previous?.date ?? null,
            difference: previous ? latest.value - previous.value : null,
          },
        ];
      })
    )
    .sort((left, right) => right.date.localeCompare(left.date));
}
