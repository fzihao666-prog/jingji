import type { TeamPlanSession } from './team-plan.js';

export const planWeekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;
export const planWeekPeriods = [
  { code: '早操', label: '早操' },
  { code: 'morning', label: '上午' },
  { code: 'afternoon', label: '下午' },
  { code: 'evening', label: '晚上' },
] as const;

export type PlanWeekPeriod = (typeof planWeekPeriods)[number]['code'];
// unscheduled 兼容旧计划，新增的空时段以缺省值表示。
export type PlanWeekSlot = 'rest' | 'unscheduled';

export function planWeekSlotLabel(status?: PlanWeekSlot) {
  return status === 'rest' ? '休息' : '未安排';
}

export interface TeamPlanWeek {
  phase: string;
  phaseWeek: number | null;
  location: string;
  coach: string;
  slots: Record<string, PlanWeekSlot>;
}

export function weekDate(date: string, offset: number) {
  const day = new Date(date);
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
}

export function weekStart(date: string) {
  return weekDate(date, 1 - (new Date(date).getUTCDay() || 7));
}

export function naturalWeek(date: string) {
  const thursday = weekDate(weekStart(date), 3);
  return Math.ceil(
    (Date.parse(thursday) - Date.parse(thursday.slice(0, 4) + '-01-01') + 86_400_000) / 604_800_000
  );
}

export function planWeekPeriod(value: string) {
  return planWeekPeriods.find(({ code, label }) => value === code || value === label)?.code;
}

export function planWeekSlotKey(date: string, period: PlanWeekPeriod) {
  return `${date}:${period}`;
}

export function emptyPlanWeek(): TeamPlanWeek {
  return { phase: '', phaseWeek: null, location: '', coach: '', slots: {} };
}

export function newWeekSession(id: string, date: string, period: PlanWeekPeriod): TeamPlanSession {
  return {
    id,
    date,
    period,
    category: 'special',
    content: '',
    intensity: '',
    durationMin: null,
    distanceKm: null,
    sets: null,
    reps: null,
    load: null,
    notes: '',
  };
}
