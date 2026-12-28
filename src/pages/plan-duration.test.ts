import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PlanDuration } from './PlanDuration';
import { bucketDuration, dailyDuration, planDuration, stackOrder } from './plan-duration';
import { granularityFor, type OverviewPeriod } from './overview-period';
import { rollup } from '../../shared/plan-detail';
import { newWeekSession } from '../../shared/team-plan-week';

it('周图默认显示时长，每天固定三柱，标注每日和全周占比', () => {
  const week = '2026-12-21';
  const sample = newWeekSession('s', week, 'morning');
  const html = renderToStaticMarkup(
    createElement(PlanDuration, {
      week,
      sessions: [
        { ...sample, content: '测功仪', durationMin: 10 },
        { ...sample, content: '水上训练', durationMin: 30 },
        { ...sample, date: '2026-12-22', content: '水上训练', durationMin: 10 },
      ],
    })
  );
  expect(html.match(/class="daily-cluster"/g)).toHaveLength(7);
  expect(html.match(/class="duration-column"/g)).toHaveLength(21);
  expect(html).toContain('aria-pressed="true">分类');
  expect(html).toContain('aria-pressed="false">小项');
  expect(html).toContain('aria-pressed="true">按天');
  expect(html).toContain('aria-pressed="false">全周');
  expect(html).toContain('占当天专项 25%');
  expect(html).toContain('>20%</span>');
});

it('跨年周每日固定三柱，分项相加，区分零、缺失和休息', () => {
  const week = '2026-12-28';
  const session = newWeekSession('one', week, 'morning');
  const days = dailyDuration(
    [
      { ...session, content: '测功仪', durationMin: 30 },
      { ...session, content: '水上训练', durationMin: 15 },
      { ...session, content: '测功仪', durationMin: 15 },
      { ...session, content: '拉伸', durationMin: 0 },
    ],
    week,
    { '2027-01-03:morning': 'rest' }
  );
  expect(days).toHaveLength(7);
  expect(days[0].groups.map((g) => g.value)).toEqual([null, 60, 0]);
  expect(days[0].groups[1].stack.map((v) => v.value).sort()).toEqual([15, 45]);
  expect(days[6]).toMatchObject({ date: '2027-01-03', rest: true });
});

it('分开统计各类，混合子项不重复，保留零值', () => {
  const summary = planDuration([
    {
      category: 'physical',
      content: '核心',
      durationMin: 30,
      items: [
        { title: '卷腹', id: '1', description: '', durationMin: 20 },
        { title: '全身拉伸', id: '2', description: '', durationMin: 10 },
      ],
    },
    { category: 'special', content: '水上', durationMin: 70 },
    { category: 'special', content: '测功仪', durationMin: 0 },
    { category: 'physical' as const, content: '跑步', durationMin: null },
  ]);
  expect(summary.types.map((r) => r.value)).toEqual([20, 70, 10]);
  expect(summary.projects('体能')).toMatchObject([{ name: '核心', value: 20 }]);
  expect(summary.projects('恢复')).toMatchObject([{ name: '全身拉伸', value: 10 }]);
  expect(summary.projects('专项').map((r) => r.value)).toEqual([70, 0]);
});
it('拉伸和其他恢复合并为一个大项并保留小项', () => {
  const summary = planDuration([
    { category: 'physical' as const, content: '静态拉伸', durationMin: 10 },
    { category: 'recovery', content: '泡沫轴', durationMin: 15 },
  ]);
  expect(summary.types.map((t) => t.name)).toEqual(['体能', '专项', '恢复']);
  expect(summary.types[2].value).toBe(25);
  expect(summary.projects('恢复').map((t) => t.name)).toEqual(['泡沫轴', '静态拉伸']);
});
it('测功仪按组折算，删除最后子项清除汇总', () => {
  const s = rollup({
    ...newWeekSession('s', '2026-12-21', 'morning'),
    items: [{ id: '1', title: '主课', description: '', metres: 500, groups: 8, durationMin: 25 }],
  });
  expect(s).toMatchObject({ durationMin: 25, distanceKm: 4 });
  expect(rollup({ ...s, items: [] }, s)).toMatchObject({ durationMin: null, distanceKm: null });
});
it('小项跨周保持颜色，堆叠按不同色系交错排列', () => {
  const rows = (names: string[]) =>
    planDuration(
      names.map((content) => ({ content, category: 'physical', durationMin: 10 }))
    ).projects('体能');
  const group = rows(['核心', '专项速度', '最大力量', '自定义动作']);
  expect(group.find((r) => r.name === '自定义动作')?.color).toBe(rows(['自定义动作'])[0].color);
  const stack = stackOrder(group);
  expect(stack).toHaveLength(4);
  expect(stack.reduce((n, item) => n + item.value, 0)).toBe(40);
  const ordered = stackOrder(rows(['核心', '专项速度', '最大力量']));
  expect(ordered[1].name).toBe('最大力量');
});
it('仅有拉伸时大项统一显示为恢复，拉伸保留为恢复下的训练小项', () => {
  const week = '2026-12-21';
  const sample = newWeekSession('s', week, 'morning');
  const html = renderToStaticMarkup(
    createElement(PlanDuration, {
      week,
      sessions: [
        { ...sample, category: 'physical' as const, content: '静态拉伸', durationMin: 10 },
        { ...sample, category: 'recovery', content: '泡沫轴放松', durationMin: 15 },
      ],
    })
  );
  expect(html).toContain('>恢复</button>');
  expect(html).not.toContain('>拉伸</button>');
  expect(html).toContain('训练小项');
  expect(html).toContain('静态拉伸');
  expect(html).toContain('泡沫轴放松');
});

it('计划时长分桶按周期最小粒度聚合，分桶求和与全周期口径一致', () => {
  const base = newWeekSession('s', '2025-12-29', 'morning');
  const sessions = [
    { ...base, date: '2025-12-29', content: '测功仪', durationMin: 30 },
    { ...base, date: '2026-01-01', category: 'physical' as const, content: '核心', durationMin: 20 },
    { ...base, date: '2026-02-10', content: '水上训练', durationMin: 40 },
  ];
  const cases: Array<[string, string, OverviewPeriod]> = [
    ['2025-12-29', '2025-12-29', 'day'],
    ['2025-12-29', '2026-01-04', 'week'],
    ['2026-01-01', '2026-01-31', 'month'],
    ['2026-01-01', '2026-12-31', 'year'],
    ['2025-01-01', '2026-12-31', 'custom'],
  ];
  for (const [from, to, period] of cases) {
    const buckets = bucketDuration(sessions, from, to, granularityFor(period, from, to));
    const expected = planDuration(sessions.filter((s) => s.date >= from && s.date <= to));
    for (let i = 0; i < expected.types.length; i++) {
      const bucketSum = buckets.reduce((sum, bucket) => sum + (bucket.groups[i]?.value ?? 0), 0);
      expect(bucketSum).toBe(expected.types[i].value ?? 0);
    }
  }
});

it('月视图按自然周、年视图按自然月、多年自选按自然年紧凑展示，不铺每天长条', () => {
  const base = newWeekSession('s', '2026-12-01', 'morning');
  const sessions = [
    { ...base, date: '2026-12-01', content: '水上训练', durationMin: 30 },
    { ...base, date: '2026-12-15', category: 'physical' as const, content: '核心', durationMin: 20 },
  ];
  const month = renderToStaticMarkup(
    createElement(PlanDuration, {
      sessions,
      from: '2026-12-01',
      to: '2026-12-31',
      period: 'month',
    })
  );
  expect(month).toContain('aria-pressed="true">按周');
  expect(month).toContain('aria-pressed="false">全周期');
  expect(month).toContain('aria-pressed="true">分类');
  expect(month).toContain('aria-pressed="false">小项');
  expect(month.match(/class="daily-cluster"/g)).toHaveLength(5);
  expect(month).toContain('data-bucket="week"');
  expect(month).toContain('2026-12-01 至 2026-12-06');
  expect(month).not.toContain('class="daily-scroll"');
  expect(month).not.toContain('duration-band');

  const year = renderToStaticMarkup(
    createElement(PlanDuration, {
      sessions,
      from: '2026-01-01',
      to: '2026-12-31',
      period: 'year',
    })
  );
  expect(year).toContain('aria-pressed="true">按月');
  expect(year.match(/class="daily-cluster"/g)).toHaveLength(12);
  expect(year).toContain('data-dense="true"');
  expect(year).toContain('duration-color-key');

  const crossYear = renderToStaticMarkup(
    createElement(PlanDuration, {
      sessions,
      from: '2025-01-01',
      to: '2026-12-31',
      period: 'custom',
    })
  );
  expect(crossYear).toContain('aria-pressed="true">按年');
  expect(crossYear.match(/class="daily-cluster"/g)).toHaveLength(2);
  expect(crossYear).toContain('2025年');
  expect(crossYear).toContain('2026年');
});
