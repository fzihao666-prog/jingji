import { expect, it } from 'vitest';
import { planSummaryChartOption } from './plan-summary-chart-option';
import { summarizePlanRange } from './week-plan-analytics';

it('组合图用统一日期和独立刻度，缺失留空并断开折线与面积', () => {
  const { trend } = summarizePlanRange('2026-12-07', '2026-12-09', [
    { date: '2026-12-07', period: 'morning', durationMin: 30, intensity: 'RPE 5' },
    { date: '2026-12-09', period: 'morning', durationMin: 20, intensity: 'RPE 4' },
  ]);
  const option = planSummaryChartOption(trend);
  expect(option.axisPointer).toMatchObject({ link: [{ xAxisIndex: [0, 1, 2] }] });
  expect(option.yAxis).toMatchObject([
    { name: '时长（分钟）' },
    { name: '平均 RPE', min: 1, max: 10 },
    { name: '负荷（AU）' },
  ]);
  expect(option.series).toMatchObject([
    { type: 'bar', data: [30, null, 20] },
    { type: 'line', data: [5, null, 4], connectNulls: false },
    { type: 'line', data: [150, null, 80], connectNulls: false, areaStyle: {} },
  ]);
});
