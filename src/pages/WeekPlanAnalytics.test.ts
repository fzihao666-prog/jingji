import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { EChartsOption } from 'echarts';
import type { TeamPlan } from '../../shared/team-plan';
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

const plan: TeamPlan = {
  id: 1,
  rootId: 1,
  version: 1,
  revision: 1,
  teamId: 1,
  project: 'VOLLEYBALL',
  team: '一队',
  status: 'published',
  title: '排球技术安排',
  startDate: '2026-12-07',
  endDate: '2026-12-13',
  publishedAt: '2026-12-06',
  archivedAt: null,
  data: {
    goal: '',
    focus: '',
    overrides: [],
    sessions: [
      { ...newWeekSession('serve', '2026-12-07', 'morning'), durationMin: 30, intensity: 'RPE 5' },
    ],
  },
};

it('多项目计划图展示时长、强度和负荷，并提供表格明细', () => {
  const html = renderToStaticMarkup(createElement(WeekPlanAnalytics, { plan }));
  expect(html).toContain('合计 30 分钟');
  expect(html).toContain('合计 150 AU');
  expect(html).toContain('按日期和时段分组');
  expect(html).toContain('2026-12-07 · 上午');
  expect(html).toContain('按 RPE 1–10 分统计');
  expect(html).toContain('每日分时段计划时长和负荷');
  expect(html).not.toMatch(/公里|距离/);
});

it('保存的纯文字计划仍保留三个指标的空态', () => {
  const html = renderToStaticMarkup(
    createElement(WeekPlanAnalytics, {
      plan: {
        ...plan,
        data: { ...plan.data, sessions: [newWeekSession('drill', '2026-12-07', 'morning')] },
      },
    })
  );
  expect(html).toContain('本周暂无已填写的计划时长。');
  expect(html).toContain('本周暂无可统计的计划 RPE。');
  expect(html).toContain('填写计划时长和 RPE 后可计算负荷。');
});

it('时长和负荷按有数据的时段显示图例，强度使用独立系列', () => {
  const html = renderToStaticMarkup(
    createElement(WeekPlanAnalytics, {
      plan: {
        ...plan,
        data: {
          ...plan.data,
          sessions: [
            ...plan.data.sessions,
            {
              ...newWeekSession('strength', '2026-12-07', 'afternoon'),
              durationMin: 20,
              intensity: 'RPE 6',
            },
            { ...newWeekSession('duration-only', '2026-12-07', 'evening'), durationMin: 10 },
          ],
        },
      },
    })
  );
  expect(html).toContain('data-series="上午、下午、晚上"');
  expect(html).toContain('data-series="上午、下午"');
  expect(html).toContain('data-series="计划强度分布"');
});
