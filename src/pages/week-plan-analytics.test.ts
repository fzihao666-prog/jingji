import { expect, it } from 'vitest';
import { newWeekSession, weekDate } from '../../shared/team-plan-week';
import { summarizePlanRange } from './week-plan-analytics';

const monday = '2026-12-07';
const summarizeWeekPlan = (week: string, sessions: Parameters<typeof summarizePlanRange>[2]) =>
  summarizePlanRange(week, weekDate(week, 6), sessions);

it('跨项目共用时长和计划 RPE，负荷按每项有效配对合计', () => {
  const rows = summarizeWeekPlan(monday, [
    {
      ...newWeekSession('volleyball', monday, 'morning'),
      durationMin: 30,
      intensity: 'RPE 5',
    },
    {
      ...newWeekSession('cycling', monday, 'evening'),
      durationMin: 20,
      intensity: 'RPE 7',
    },
    { ...newWeekSession('duration-only', monday, 'evening'), durationMin: 10, intensity: 'UT1' },
    { ...newWeekSession('rpe-only', '2026-12-08', 'morning'), intensity: 'RPE 3' },
    { ...newWeekSession('zero', '2026-12-09', 'morning'), durationMin: 0, intensity: 'RPE 2' },
    { ...newWeekSession('text-only', '2026-12-10', 'morning') },
    { ...newWeekSession('outside', '2026-12-14', 'morning'), durationMin: 90, intensity: 'RPE 10' },
  ]);

  expect(rows.totals).toMatchObject({
    sessionCount: 6,
    durationCount: 4,
    durationMin: 60,
    rpeCount: 4,
    loadCount: 3,
    load: 290,
  });
  expect(rows.buckets.slice(0, 4)).toMatchObject([
    { date: monday, durationMin: 60, load: 290 },
    { date: '2026-12-08', durationMin: null, load: null },
    { date: '2026-12-09', durationMin: 0, load: 0 },
    { date: '2026-12-10', durationMin: null, load: null },
  ]);
  expect(rows.intensity.filter((row) => row.count > 0)).toEqual([
    { rpe: 2, count: 1 },
    { rpe: 3, count: 1 },
    { rpe: 5, count: 1 },
    { rpe: 7, count: 1 },
  ]);
});

it('旧文字强度、项目分区和无数据周没有推算出计划负荷', () => {
  const values = summarizeWeekPlan(monday, [
    { ...newWeekSession('legacy', monday, 'morning'), intensity: '中等', durationMin: 42 },
    { ...newWeekSession('unknown', monday, 'afternoon'), intensity: '5', durationMin: 30 },
    { ...newWeekSession('invalid', '2026-12-09', 'morning'), intensity: 'RPE 11' },
  ]);
  expect(values.totals).toMatchObject({ durationMin: 72, rpeCount: 0, loadCount: 0, load: null });
  expect(summarizeWeekPlan(monday, []).buckets).toHaveLength(7);
  expect(summarizeWeekPlan(monday, []).totals).toMatchObject({ durationMin: null, load: null });
});

it('分组柱按早操、上午、下午和晚上统计，保留未知时段与缺失值', () => {
  const { buckets: days } = summarizeWeekPlan(monday, [
    { ...newWeekSession('warmup', monday, '早操'), durationMin: 0, intensity: 'RPE 2' },
    { ...newWeekSession('practice', monday, 'morning'), durationMin: 30, intensity: 'RPE 5' },
    { ...newWeekSession('review', monday, 'evening'), period: '17:30', durationMin: 10 },
  ]);
  expect(days[0].periods).toMatchObject([
    { code: '早操', label: '早操', durationMin: 0, load: 0 },
    { code: 'morning', label: '上午', durationMin: 30, load: 150 },
    { code: 'afternoon', label: '下午', durationMin: null, load: null },
    { code: 'evening', label: '晚上', durationMin: null, load: null },
    { code: 'other', label: '其他时段', durationMin: 10, load: null },
  ]);
});

it('汇总图按单日时段和跨月自然周切换，周期外的训练不进入累计', () => {
  const sessions = [
    { ...newWeekSession('outside', monday, 'morning'), durationMin: 60, intensity: 'RPE 10' },
    { ...newWeekSession('practice', '2026-12-08', 'morning'), durationMin: 30, intensity: 'RPE 5' },
    {
      ...newWeekSession('recovery', '2026-12-08', 'afternoon'),
      durationMin: 10,
      intensity: 'RPE 3',
    },
    { ...newWeekSession('later', '2026-12-21', 'morning'), durationMin: 20, intensity: 'RPE 7' },
  ];
  const day = summarizePlanRange('2026-12-08', '2026-12-08', sessions);
  expect(day.granularity).toBe('period');
  expect(day.trend.map((row) => row.label)).toEqual(['早操', '上午', '下午', '晚上']);
  expect(day.trend[1]).toMatchObject({ durationMin: 30, load: 150, averageRpe: 5 });
  expect(day.trend[0]).toMatchObject({ durationMin: null, load: null, averageRpe: null });
  const range = summarizePlanRange('2026-12-08', '2027-01-17', sessions);
  expect(range.granularity).toBe('week');
  expect(range.totals).toMatchObject({ durationMin: 60, averageRpe: 5, load: 320 });
  expect(range.trend[0]).toMatchObject({
    detail: '2026-12-08 至 2026-12-13',
    durationMin: 40,
    averageRpe: 4,
  });
  expect(range.trend[1]).toMatchObject({ durationMin: null, load: null, averageRpe: null });
});
