import { expect, it } from 'vitest';
import { newWeekSession } from '../../shared/team-plan-week';
import { summarizeWeekPlan } from './week-plan-analytics';

const monday = '2026-12-07';

it('跨项目共用时长和计划 RPE，负荷按每项有效配对合计', () => {
  const rows = summarizeWeekPlan(monday, [
    {
      ...newWeekSession('volleyball', monday, 'morning'),
      content: '发接球',
      durationMin: 30,
      intensity: 'RPE 5',
    },
    {
      ...newWeekSession('cycling', monday, 'evening'),
      content: '踏频练习',
      durationMin: 20,
      intensity: 'RPE 7',
    },
    { ...newWeekSession('duration-only', monday, 'evening'), durationMin: 10, intensity: 'UT1' },
    { ...newWeekSession('rpe-only', '2026-12-08', 'morning'), intensity: 'RPE 3' },
    { ...newWeekSession('zero', '2026-12-09', 'morning'), durationMin: 0, intensity: 'RPE 2' },
    { ...newWeekSession('text-only', '2026-12-10', 'morning'), content: '动作复盘' },
    { ...newWeekSession('outside', '2026-12-14', 'morning'), durationMin: 90, intensity: 'RPE 10' },
  ]);

  expect(rows.totals).toEqual({
    sessionCount: 6,
    durationCount: 4,
    durationMin: 60,
    rpeCount: 4,
    loadCount: 3,
    load: 290,
  });
  expect(rows.days.slice(0, 4)).toMatchObject([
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
  expect(summarizeWeekPlan(monday, []).days).toHaveLength(7);
  expect(summarizeWeekPlan(monday, []).totals).toMatchObject({ durationMin: null, load: null });
});

it('分组柱按早操、上午、下午和晚上统计，保留未知时段与缺失值', () => {
  const { days } = summarizeWeekPlan(monday, [
    { ...newWeekSession('warmup', monday, '早操'), durationMin: 0, intensity: 'RPE 2' },
    { ...newWeekSession('practice', monday, 'morning'), durationMin: 30, intensity: 'RPE 5' },
    { ...newWeekSession('review', monday, 'evening'), period: '17:30', durationMin: 10 },
  ]);
  expect(days[0].periods).toEqual([
    { code: '早操', label: '早操', durationMin: 0, load: 0 },
    { code: 'morning', label: '上午', durationMin: 30, load: 150 },
    { code: 'afternoon', label: '下午', durationMin: null, load: null },
    { code: 'evening', label: '晚上', durationMin: null, load: null },
    { code: 'other', label: '其他时段', durationMin: 10, load: null },
  ]);
});
