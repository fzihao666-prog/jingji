import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { TeamPlan } from '../../shared/team-plan';
import { newWeekSession } from '../../shared/team-plan-week';
import { WeekPlanAnalytics } from './WeekPlanAnalytics';

vi.mock('../components/EChart', () => ({
  EChart: ({ label }: { label: string }) => createElement('div', { 'aria-label': label }),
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
  expect(html).toContain('按 RPE 1–10 分统计');
  expect(html).toContain('每日计划时长和负荷');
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
