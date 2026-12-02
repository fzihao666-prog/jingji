import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { summarizeStrengthLoad } from './StrengthLoadCard';
import { StrengthPeriodSummary } from './StrengthPeriodSummary';

it.each([
  [null, undefined, null, 'day', '训练负荷完成情况'],
  [1, '测试队', null, 'week', '测试队 本周训练负荷完成情况'],
  [1, '测试队', 2, 'month', '测试运动员 本月训练负荷完成情况'],
] as const)('负荷卡片标题随队伍、运动员和周期变化', (teamId, teamName, athleteId, period, title) => {
  const html = renderToStaticMarkup(createElement(StrengthPeriodSummary, {
    project: 'ROWING', teamId, teamName, athleteId, athletes: [{ id: 2, name: '测试运动员' }],
    from: '2026-12-01', to: '2026-12-02', period, revision: 0,
    overview: (_attendanceCard, loadCard) => loadCard,
    onSelect() {},
    children: null,
  }));
  expect(html).toContain(`class="strength-metric-heading">${title}</span>`);
});

it('按周期合计负荷并以较大值为共用刻度，完成率可超过 100%', () => {
  expect(summarizeStrengthLoad([
    { plannedLoad: 30, actualLoad: 100 },
    { plannedLoad: 50, actualLoad: null },
  ])).toEqual({ planned: 80, actual: 100, scale: 100, completion: 125 });
});

it('区分实际负荷为零和未记录', () => {
  expect(summarizeStrengthLoad([{ plannedLoad: 80, actualLoad: 0 }]))
    .toEqual({ planned: 80, actual: 0, scale: 80, completion: 0 });
  expect(summarizeStrengthLoad([{ plannedLoad: 80, actualLoad: null }]))
    .toEqual({ planned: 80, actual: null, scale: 80, completion: null });
});

it('在没有计划负荷时保留实际值且不计算完成率', () => {
  expect(summarizeStrengthLoad([{ plannedLoad: 0, actualLoad: 50 }]))
    .toEqual({ planned: 0, actual: 50, scale: 50, completion: null });
  expect(summarizeStrengthLoad([]))
    .toEqual({ planned: 0, actual: null, scale: 0, completion: null });
});
