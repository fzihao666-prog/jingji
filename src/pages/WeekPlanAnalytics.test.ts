import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { EChartsOption } from 'echarts';
import { newWeekSession } from '../../shared/team-plan-week';
import { WeekPlanAnalytics } from './WeekPlanAnalytics';

vi.mock('../components/EChart', () => ({
  EChart: ({ label, option }: { label: string; option: EChartsOption }) =>
    createElement('div', {
      'aria-label': label,
      'data-series': Array.isArray(option.series)
        ? option.series.map((series) => series.name).join('、')
        : '',
    }),
}));

const from = '2026-12-07';
const to = '2026-12-13';
const sessions = [
  { ...newWeekSession('serve', from, 'morning'), durationMin: 30, intensity: 'RPE 5' },
];
it('多项目计划图展示时长、强度和负荷，并提供表格明细', () => {
  const html = renderToStaticMarkup(
    createElement(WeekPlanAnalytics, { from, to, teamName: '排球队', sessions })
  );
  expect(html).toContain('排球队 · 2026-12-07 至 2026-12-13 · 按日');
  expect(html).toContain('合计 30 分钟');
  expect(html).toContain('合计 150 AU');
  expect(html).toContain('按日期和时段分组');
  expect(html).toContain('计划时长、平均 RPE 与负荷的组合图');
  expect(html).toContain('按 RPE 1–10 分统计');
  expect(html).toContain('计划汇总趋势明细');
  expect(html).not.toMatch(/公里|距离/);
});

it('保存的纯文字计划仍保留三个指标的空态', () => {
  const html = renderToStaticMarkup(
    createElement(WeekPlanAnalytics, {
      from,
      to,
      sessions: [newWeekSession('drill', from, 'morning')],
    })
  );
  expect(html).toContain('当前周期暂无已填写的计划时长。');
  expect(html).toContain('当前周期暂无可统计的计划 RPE。');
  expect(html).toContain('填写计划时长和 RPE 后可计算负荷。');
});

it('时长和负荷按有数据的时段显示图例，强度使用独立系列', () => {
  const html = renderToStaticMarkup(
    createElement(WeekPlanAnalytics, {
      from,
      to,
      sessions: [
        ...sessions,
        { ...newWeekSession('strength', from, 'afternoon'), durationMin: 20, intensity: 'RPE 6' },
        { ...newWeekSession('duration-only', from, 'evening'), durationMin: 10 },
      ],
    })
  );
  expect(html).toContain('data-series="上午、下午、晚上"');
  expect(html).toContain('data-series="上午、下午"');
  expect(html).toContain('data-series="计划强度分布"');
});
