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
