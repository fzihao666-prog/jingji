import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  buildBuckets,
  buildTrendSeries,
  changePercentText,
  customGranularity,
  detectOverviewPeriod,
  formatRangeLabel,
  granularityFor,
  previousPeriodRange,
  rangeForPeriod,
  shiftPeriodRange,
  visibleLabelIndices,
  type TrendDayValue,
} from './overview-period';

const charts = vi.hoisted(() => ({
  lines: [] as Record<string, unknown>[],
  axes: [] as Record<string, unknown>[],
}));
vi.mock('recharts', () => {
  const component = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  return Object.fromEntries(
    [
      'CartesianGrid',
      'Line',
      'LineChart',
      'ResponsiveContainer',
      'Tooltip',
      'XAxis',
      'YAxis',
    ].map((key) => [
      key,
      ['Line', 'XAxis'].includes(key)
        ? (props: Record<string, unknown>) => {
            (key === 'Line' ? charts.lines : charts.axes).push(props);
            return component(props);
          }
        : component,
    ])
  );
});
import { TrainingVolumeTrend } from '../components/TrainingVolumeTrend';
import { DateToolbar } from '../components/DateToolbar';

describe('统计周期与日期范围', () => {
  it('周为周一至周日，支持跨月跨年与上下周', () => {
    expect(rangeForPeriod('week', '2026-01-01')).toEqual({
      from: '2025-12-29',
      to: '2026-01-04',
    });
    expect(shiftPeriodRange('week', { from: '2025-12-29', to: '2026-01-04' }, -1)).toEqual({
      from: '2025-12-22',
      to: '2025-12-28',
    });
    expect(shiftPeriodRange('week', { from: '2025-12-29', to: '2026-01-04' }, 1)).toEqual({
      from: '2026-01-05',
      to: '2026-01-11',
    });
    expect(formatRangeLabel('2025-12-29', '2026-01-04')).toBe('2025年12月29日 — 2026年1月4日');
  });

  it('日为自然日，支持跨年切换与上一日对比；单日范围归为自选', () => {
    expect(rangeForPeriod('day', '2027-01-01')).toEqual({ from: '2027-01-01', to: '2027-01-01' });
    expect(shiftPeriodRange('day', { from: '2027-01-01', to: '2027-01-01' }, -1)).toEqual({
      from: '2026-12-31',
      to: '2026-12-31',
    });
    expect(previousPeriodRange('day', { from: '2027-01-01', to: '2027-01-01' })).toEqual({
      from: '2026-12-31',
      to: '2026-12-31',
    });
    expect(detectOverviewPeriod('2026-12-31', '2026-12-31')).toBe('custom');
  });

  it('月为自然月，上一周期与上一年按自然历法计算', () => {
    expect(rangeForPeriod('month', '2024-02-15')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    expect(previousPeriodRange('month', { from: '2024-02-01', to: '2024-02-29' })).toEqual({
      from: '2024-01-01',
      to: '2024-01-31',
    });
    expect(previousPeriodRange('year', { from: '2026-01-01', to: '2026-12-31' })).toEqual({
      from: '2025-01-01',
      to: '2025-12-31',
    });
    expect(detectOverviewPeriod('2026-12-21', '2026-12-27')).toBe('week');
    expect(detectOverviewPeriod('2026-12-01', '2026-12-31')).toBe('month');
    expect(detectOverviewPeriod('2026-01-01', '2026-12-31')).toBe('year');
    expect(detectOverviewPeriod('2026-12-02', '2026-12-27')).toBe('custom');
  });
});

describe('统计粒度与横坐标', () => {
  it('周视图7个自然日，月视图按实际周数，年视图12个月', () => {
    expect(buildBuckets('2026-12-21', '2026-12-27', 'day', true).map((b) => b.label)).toEqual([
      '周一', '周二', '周三', '周四', '周五', '周六', '周日',
    ]);
    const monthBuckets = buildBuckets('2026-12-01', '2026-12-31', 'week');
    expect(monthBuckets).toHaveLength(5);
    expect(monthBuckets[0]).toMatchObject({ start: '2026-12-01', end: '2026-12-06' });
    expect(monthBuckets.at(-1)).toMatchObject({ start: '2026-12-28', end: '2026-12-31' });
    expect(buildBuckets('2026-01-01', '2026-12-31', 'month')).toHaveLength(12);
    expect(buildBuckets('2026-12-01', '2026-12-01', 'week')).toHaveLength(1);
  });

  it('自选按7天/30天/90天切换天、周、月粒度，正确处理跨月跨年周', () => {
    expect(customGranularity('2026-12-01', '2026-12-07')).toBe('day');
    expect(customGranularity('2026-12-01', '2026-12-30')).toBe('week');
    expect(customGranularity('2026-01-01', '2026-03-31')).toBe('month');
    expect(customGranularity('2025-01-01', '2027-01-05')).toBe('year');
    expect(granularityFor('day', '2027-01-01', '2027-01-01')).toBe('day');
    expect(granularityFor('week', '2025-12-29', '2026-01-04')).toBe('day');
    expect(granularityFor('year', '2026-01-01', '2026-12-31')).toBe('month');
    const crossYear = buildBuckets('2025-12-29', '2026-01-11', 'week');
    expect(crossYear).toHaveLength(2);
    expect(crossYear[0]).toMatchObject({ start: '2025-12-29', end: '2026-01-04' });
    expect(crossYear[1]).toMatchObject({ start: '2026-01-05', end: '2026-01-11' });
    expect(crossYear[0].fullLabel).toContain('至');
    const crossYearDays = buildBuckets('2026-12-29', '2027-01-02', 'day');
    expect(crossYearDays.map((b) => b.label)).toEqual(['26/12/29', '26/12/30', '26/12/31', '27/01/01', '27/01/02']);
    const crossYearMonths = buildBuckets('2025-12-01', '2027-03-31', 'month');
    expect(crossYearMonths[0].label).toBe('2025/12');
    expect(crossYearMonths.at(-1)?.label).toBe('2027/3');
    const years = buildBuckets('2025-06-01', '2027-03-31', 'year');
    expect(years.map((b) => b.label)).toEqual(['2025年', '2026年', '2027年']);
    expect(years[0]).toMatchObject({ start: '2025-06-01', end: '2025-12-31' });
    expect(years[2]).toMatchObject({ start: '2027-01-01', end: '2027-03-31' });
  });

  it('标签过密只隐藏部分标签，不删除数据点', () => {
    const visible = visibleLabelIndices(365, 400);
    const buckets = buildBuckets('2026-01-01', '2026-12-31', 'day');
    expect(buckets).toHaveLength(365);
    expect(visible.size).toBeLessThan(buckets.length);
    expect(visible.has(0)).toBe(true);
    expect(visible.has(364)).toBe(true);
  });
});

describe('趋势汇总与对比口径', () => {
  const days: TrendDayValue[] = [
    { date: '2026-12-21', totalDurationMin: 100, physicalDurationMin: 60, specialDurationMin: 40, recoveryDurationMin: 0 },
    { date: '2026-12-22', totalDurationMin: 0, physicalDurationMin: 0, specialDurationMin: null, recoveryDurationMin: null },
    { date: '2026-12-23', totalDurationMin: null, physicalDurationMin: null, specialDurationMin: null, recoveryDurationMin: null },
  ];
  const previousDays: TrendDayValue[] = [
    { date: '2026-12-14', totalDurationMin: 50, physicalDurationMin: 50, specialDurationMin: 0, recoveryDurationMin: 0 },
  ];

  it('不同粒度汇总前后总时长一致，并区分真实零与缺失', () => {
    const currentRange = { from: '2026-12-21', to: '2026-12-27' };
    const week = buildTrendSeries({
      currentDays: days,
      previousDays,
      currentRange,
      previousRange: { from: '2026-12-14', to: '2026-12-20' },
      granularity: 'day',
      metric: 'total',
    });
    const month = buildTrendSeries({
      currentDays: days,
      previousDays,
      currentRange,
      previousRange: { from: '2026-12-01', to: '2026-12-31' },
      granularity: 'week',
      metric: 'total',
    });
    expect(week.currentTotal).toBe(100);
    expect(month.currentTotal).toBe(100);
    expect(week.points[0].current).toBe(100);
    expect(week.points[1].current).toBe(0);
    expect(week.points[2].current).toBeNull();
    expect(week.averagePerDay).toBe(100 / 7);
    const physical = buildTrendSeries({
      currentDays: days,
      previousDays,
      currentRange,
      previousRange: null,
      granularity: 'day',
      metric: 'physical',
    });
    expect(physical.currentTotal).toBe(60);
  });

  it('上一周期为零时不除零，无历史数据时显示暂无对比数据', () => {
    expect(changePercentText(100, 0)).toEqual({ text: '—', tone: 'muted' });
    expect(changePercentText(100, null)).toEqual({ text: '暂无对比数据', tone: 'muted' });
    expect(changePercentText(120, 100)).toEqual({ text: '+20%', tone: 'up' });
    expect(changePercentText(80, 100)).toEqual({ text: '-20%', tone: 'down' });
  });
});

describe('训练量趋势分析组件', () => {
  const analytics = (days: TrendDayValue[]) => ({
    summary: {} as never,
    days: days.map((day) => ({
      date: day.date,
      physicalDurationMin: day.physicalDurationMin ?? null,
      specialDurationMin: day.specialDurationMin ?? null,
      recoveryDurationMin: day.recoveryDurationMin ?? null,
      totalDurationMin: day.totalDurationMin ?? null,
      physicalLoad: null,
      specialLoad: null,
      specialDistanceKm: null,
      averageRpe: null,
      stdRpe: null,
      lowerRpe: null,
      upperRpe: null,
      rpeCount: 0,
      morningPulse: null,
      averageHeartRate: null,
    })),
  });

  it('标准周期显示同色系虚线对比线和实际日期范围；自选隐藏对比线与变化率', () => {
    charts.lines = [];
    const standard = renderToStaticMarkup(
      createElement(TrainingVolumeTrend, {
        current: analytics([{ date: '2026-12-21', totalDurationMin: 100 }]),
        previous: analytics([{ date: '2026-12-14', totalDurationMin: 50 }]),
        from: '2026-12-21',
        to: '2026-12-27',
        period: 'week',
      })
    );
    expect(standard).toContain('本周总训练时长');
    expect(standard).toContain('上周总训练时长');
    expect(standard).toContain('+100%');
    expect(standard).toContain('2026年12月14日 — 12月20日');
    expect(charts.lines).toHaveLength(2);
    expect(charts.lines[0]).toMatchObject({ stroke: '#2862b5', strokeWidth: 2.8 });
    expect(charts.lines[1]).toMatchObject({ strokeDasharray: '6 5' });
    const previousColor = String(charts.lines[1].stroke);
    expect(previousColor).not.toBe('#2862b5');
    expect(previousColor.startsWith('#')).toBe(true);

    charts.lines = [];
    const custom = renderToStaticMarkup(
      createElement(TrainingVolumeTrend, {
        current: analytics([{ date: '2026-12-01', totalDurationMin: 100 }]),
        previous: null,
        from: '2026-12-01',
        to: '2026-12-30',
        period: 'custom',
      })
    );
    expect(custom).toContain('自选周期暂不进行周期对比');
    expect(custom).not.toContain('较上周变化');
    expect(charts.lines).toHaveLength(1);
  });

  it('无历史数据不伪造增长率，空数据不造数', () => {
    const html = renderToStaticMarkup(
      createElement(TrainingVolumeTrend, {
        current: null,
        previous: null,
        from: '2026-12-21',
        to: '2026-12-27',
        period: 'week',
      })
    );
    expect(html).toContain('暂无对比数据');
    expect(html).toContain('暂无当前周期真实训练记录');
    expect(html).not.toContain('示例');
  });
});

describe('总览周期筛选栏', () => {
  const toolbarProps = {
    from: '2026-12-21',
    to: '2026-12-27',
    onRangeChange: () => undefined,
    project: 'ROWING' as never,
    projects: ['ROWING', 'VOLLEYBALL'] as never[],
    onProjectChange: () => undefined,
    showDates: true,
    periodSelector: true,
  };

  it('提供周/月/年/自选滑块周期，日期控件固定为起止两个日期框', () => {
    const cases = [
      { period: 'week', from: '2026-12-21', to: '2026-12-27' },
      { period: 'month', from: '2026-12-01', to: '2026-12-31' },
      { period: 'year', from: '2026-01-01', to: '2026-12-31' },
      { period: 'custom', from: '2025-12-20', to: '2027-01-05' },
    ] as const;
    for (const item of cases) {
      const html = renderToStaticMarkup(
        createElement(DateToolbar, { ...toolbarProps, ...item })
      );
      expect(html).toContain('统计周期：');
      expect(html).toContain(`data-period="${item.period}"`);
      expect(html).toContain('week-plan-switch-thumb');
      expect(html).toContain('>周<');
      expect(html).toContain('>月<');
      expect(html).toContain('>年<');
      expect(html).toContain('>自选<');
      expect(html).toContain('overview-period-current');
      expect(html).toContain('>回到当前<');
      expect(html).not.toContain('>日<');
      expect(html.match(/type="date"/g)).toHaveLength(2);
      expect(html).toContain('aria-label="开始日期"');
      expect(html).toContain('aria-label="结束日期"');
      expect(html).toContain(`value="${item.from}"`);
      expect(html).toContain(`value="${item.to}"`);
      expect(html).not.toContain('type="week"');
      expect(html).not.toContain('type="month"');
      expect(html).not.toContain('上一周期');
      expect(html).not.toContain('下一周期');
      expect(html).not.toContain('开始日期不能晚于结束日期');
    }
  });

  it('自选开始晚于结束时给出校验提示', () => {
    const html = renderToStaticMarkup(
      createElement(DateToolbar, {
        ...toolbarProps,
        period: 'custom',
        from: '2026-12-30',
        to: '2026-12-01',
      })
    );
    expect(html).toContain('开始日期不能晚于结束日期');
    expect(html).toContain('aria-invalid="true"');
  });
});
