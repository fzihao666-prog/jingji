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

export const planWeekTextLimits = {
  title: 100,
  phase: 100,
  phaseWeek: 100,
  location: 200,
  coach: 100,
  focus: 4000,
  content: 4000,
} as const;

export function planWeekSlotLabel(status?: PlanWeekSlot) {
  return status === 'rest' ? '休息' : '未安排';
}

export const planWeekRpeOptions = [
  { value: 'RPE 1', label: '1 · 很轻松' },
  { value: 'RPE 2', label: '2 · 轻松' },
  { value: 'RPE 3', label: '3 · 较轻松' },
  { value: 'RPE 4', label: '4 · 有些费力' },
  { value: 'RPE 5', label: '5 · 中等' },
  { value: 'RPE 6', label: '6 · 中等偏上' },
  { value: 'RPE 7', label: '7 · 吃力' },
  { value: 'RPE 8', label: '8 · 很吃力' },
  { value: 'RPE 9', label: '9 · 接近极限' },
  { value: 'RPE 10', label: '10 · 最大用力' },
] as const;

export function parsePlanWeekRpe(value: string) {
  const score = /^(?:(?:RPE|PRE)\s*)?(10|[1-9])$/iu.exec(value.trim())?.[1];
  return score ? `RPE ${score}` : '';
}

export interface TeamPlanWeek {
  phase: string;
  phaseWeek: string | number | null;
  location: string;
  coach: string;
  slots: Record<string, PlanWeekSlot>;
  // 旧整周执行计划补充周表信息后仍参与执行统计。
  countsTowardExecution?: true;
}

export function planPhaseWeekText(value: TeamPlanWeek['phaseWeek']) {
  return typeof value === 'number' ? `第${value}周` : value ?? '';
}

export function isScheduleOnlyTeamPlan(data: { week?: TeamPlanWeek }) {
  return Boolean(data.week && !data.week.countsTowardExecution);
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
