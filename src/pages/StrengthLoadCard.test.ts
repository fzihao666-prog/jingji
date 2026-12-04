import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { summarizeStrengthLoad } from './StrengthLoadCard';
import { StrengthPeriodSummary } from './StrengthPeriodSummary';
import { StrengthDayPlanImport } from './StrengthDayPlanImport';
import { strengthPlanTrendData } from './StrengthPlanTrend';

it.each([
  [null, undefined, null, 'day', '全部队伍 · 当日'],
  [1, '测试队', null, 'week', '测试队 · 本周'],
  [1, '测试队', 2, 'month', '测试运动员 · 本月'],
] as const)('在概览标题旁统一显示统计范围，卡片使用固定标题', (teamId, teamName, athleteId, period, scope) => {
  const html = renderToStaticMarkup(createElement(StrengthPeriodSummary, {
    project: 'ROWING', teamId, teamName, athleteId, athletes: [{ id: 2, name: '测试运动员' }],
    from: '2026-12-01', to: '2026-12-02', period, summary: { result: undefined, error: '', retry() {} },
    overview: (attendanceCard, loadCard) => createElement(Fragment, null, attendanceCard, loadCard),
    onSelect() {},
    children: null,
  }));
  expect(html).toContain(`<h2><span>整体体能指标概览</span><small class="strength-summary-scope">${scope}</small></h2>`);
  expect(html).toContain('class="strength-metric-heading">参训情况</span>');
  expect(html).toContain('class="strength-metric-heading">训练负荷完成情况</span>');
});

it.each([null, 1])('体能计划导入始终显示上传控件，选定队伍后可用（%s）', teamId => {
  const html = renderToStaticMarkup(createElement(StrengthDayPlanImport, {
    project: 'ROWING', teamId, onImported() {},
  }));
  expect(html.match(/<input[^>]*type="file"[^>]*>/)?.[0]).toContain('accept=".xlsx"');
  expect(html).toContain('上传并导入');
  const submit = html.match(/<button[^>]*type="submit"[^>]*>/)?.[0];
  expect(Boolean(submit?.includes('disabled'))).toBe(teamId === null);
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

it('趋势展示没有计划的实际组次负荷，已关联组次只计一次', () => {
  const planDays = [
    { date: '2026-12-01', plannedLoad: 40, actualLoad: null },
    { date: '2026-12-01', plannedLoad: 60, actualLoad: 40 },
    { date: '2026-12-02', plannedLoad: 0, actualLoad: null },
    { date: '2026-12-05', plannedLoad: 100, actualLoad: 100 },
  ];
  expect(strengthPlanTrendData('2026-12-01', '2026-12-04', planDays, [
    { date: '2026-12-01', load: 40 },
    { date: '2026-12-03', load: 120 },
    { date: '2026-12-04', load: 0 },
    { date: '2026-12-05', load: 100 },
  ], [
    { trainingDate: '2026-12-01', srpe: 75 },
    { trainingDate: '2026-12-01', srpe: 45 },
    { trainingDate: '2026-12-02', srpe: null },
    { trainingDate: '2026-12-04', srpe: 0 },
    { trainingDate: '2026-12-05', srpe: 100 },
  ])).toEqual([
    { date: '2026-12-01', planned: 100, actual: 40, srpe: 120 },
    { date: '2026-12-02', planned: 0, actual: null, srpe: null },
    { date: '2026-12-03', planned: null, actual: 120, srpe: null },
    { date: '2026-12-04', planned: null, actual: 0, srpe: 0 },
  ]);
});
