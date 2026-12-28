import {
  planWeekPeriods,
  planWeekdays,
  weekDate,
  planWeekPeriod,
  planWeekSlotKey,
} from './team-plan-week.js';
import type { TeamPlan } from './team-plan.js';
export function missingSlots(week: string, data?: TeamPlan['data']) {
  const filled = new Set(
    Object.keys(data?.week?.slots ?? {}).filter((k) => data?.week?.slots[k] === 'rest')
  );
  for (const s of data?.sessions ?? []) {
    const period = planWeekPeriod(s.period);
    if (period && (s.content?.trim() || s.items?.some((i) => i.title?.trim())))
      filled.add(planWeekSlotKey(s.date, period));
  }
  return planWeekdays.flatMap((day, i) =>
    planWeekPeriods
      .filter((p) => !filled.has(planWeekSlotKey(weekDate(week, i), p.code)))
      .map((p) => day + p.label)
  );
}
export function weeklyStatus(week: string, plans: Pick<TeamPlan, 'status' | 'publishedAt' | 'data'>[], now: number) {
  const deadline = Date.parse(weekDate(week, 1) + 'T00:00:00+08:00');
  const active =
    plans.find((p) => p.status === 'published') ??
    plans.find((p) => p.status !== 'archived' && p.data.week);
  const missing = missingSlots(week, active?.data);
  const times = plans
    .filter((p) => p.publishedAt && !missingSlots(week, p.data).length)
    .map((p) => Date.parse(p.publishedAt!))
    .filter(Number.isFinite);
  const first = times.length ? Math.min(...times) : null;
  const status = missing.length
    ? now < deadline
      ? '待填写'
      : '未填写'
    : first === null
      ? '时间未知'
      : first < deadline
        ? '按时填写'
        : '超时填写';
  return {
    week,
    missing,
    status,
    closed: now >= deadline,
    first:
      first === null ? '' : new Date(first + 28800000).toISOString().slice(0, 16).replace('T', ' '),
  };
}
export type WeeklyRow = ReturnType<typeof weeklyStatus> & {
  id: number;
  project: string;
  name: string;
  coach: string;
  leader: string;
  coaches: { id: number; name: string; leader: string }[];
};

