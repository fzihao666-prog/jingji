import type { TeamPlanSession } from '../../shared/team-plan';
import {
  parsePlanWeekRpe,
  planWeekPeriod,
  planWeekPeriods,
  planWeekdays,
  planWeekRpeOptions,
  weekDate,
} from '../../shared/team-plan-week';

export const weekPlanChartPeriods = [
  ...planWeekPeriods,
  { code: 'other', label: '其他时段' },
] as const;

export function summarizeWeekPlan(week: string, sessions: readonly TeamPlanSession[]) {
  const days = planWeekdays.map((label, index) => ({
    date: weekDate(week, index),
    label,
    durationMin: null as number | null,
    load: null as number | null,
    periods: weekPlanChartPeriods.map((period) => ({
      ...period,
      durationMin: null as number | null,
      load: null as number | null,
    })),
  }));
  const byDate = new Map(days.map((day) => [day.date, day]));
  const intensity = planWeekRpeOptions.map((_, index) => ({ rpe: index + 1, count: 0 }));
  const totals = {
    sessionCount: 0,
    durationCount: 0,
    durationMin: null as number | null,
    rpeCount: 0,
    loadCount: 0,
    load: null as number | null,
  };

  for (const session of sessions) {
    const day = byDate.get(session.date);
    if (!day) continue;
    totals.sessionCount++;
    const code = planWeekPeriod(session.period) ?? 'other';
    const period = day.periods[weekPlanChartPeriods.findIndex((item) => item.code === code)];

    const duration = session.durationMin;
    const hasDuration = typeof duration === 'number' && Number.isFinite(duration) && duration >= 0;
    if (hasDuration) {
      day.durationMin = (day.durationMin ?? 0) + duration;
      period.durationMin = (period.durationMin ?? 0) + duration;
      totals.durationCount++;
      totals.durationMin = (totals.durationMin ?? 0) + duration;
    }

    // 只有明确标记为 RPE 的强度参与统计，旧分区或裸数字保留原口径。
    const source = session.intensity?.trim() ?? '';
    if (!/^(?:RPE|PRE)/iu.test(source)) continue;
    const rpe = parsePlanWeekRpe(source);
    if (!rpe) continue;
    const score = Number(rpe.slice(4));
    intensity[score - 1].count++;
    totals.rpeCount++;

    if (hasDuration) {
      const load = duration * score;
      day.load = (day.load ?? 0) + load;
      period.load = (period.load ?? 0) + load;
      totals.loadCount++;
      totals.load = (totals.load ?? 0) + load;
    }
  }
  return { days, intensity, totals };
}
