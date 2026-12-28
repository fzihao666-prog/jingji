import { useMemo, useState } from 'react';
import {
  Accessibility,
  Activity,
  Footprints,
  Volleyball,
  type LucideIcon,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { OverviewPayload } from '../types';
import { formatNumber } from '../utils';
import { typeColors } from '../pages/plan-duration';
import {
  buildBuckets,
  buildTrendSeries,
  changePercentText,
  formatRangeLabel,
  granularityFor,
  previousPeriodRange,
  visibleLabelIndices,
  type OverviewPeriod,
  type TrendMetric,
} from '../pages/overview-period';
import './TrainingVolumeTrend.css';

type TrainingAnalytics = OverviewPayload['trainingAnalytics'];
type MetricMeta = { label: string; color: string; icon: LucideIcon };

const METRICS: Array<{ key: TrendMetric } & MetricMeta> = [
  { key: 'total', label: '总训练时长', color: '#2862b5', icon: Activity },
  { key: 'physical', label: '体能', color: typeColors.体能, icon: Footprints },
  { key: 'special', label: '专项', color: typeColors.专项, icon: Volleyball },
  { key: 'recovery', label: '恢复', color: typeColors.恢复, icon: Accessibility },
];

const PERIOD_TITLES: Record<OverviewPeriod, { current: string; previous: string }> = {
  day: { current: '当日', previous: '上一日' },
  week: { current: '本周', previous: '上周' },
  month: { current: '本月', previous: '上月' },
  year: { current: '今年', previous: '去年' },
  custom: { current: '当前周期', previous: '' },
};

function lighten(hex: string, ratio = 0.52) {
  const rgb = hex.replace('#', '').match(/.{2}/g)?.map((part) => parseInt(part, 16)) ?? [40, 98, 181];
  return `#${rgb.map((value) => Math.round(value + (255 - value) * ratio).toString(16).padStart(2, '0')).join('')}`;
}

function minutesText(value: number | null) {
  return value === null ? '—' : `${formatNumber(value, 0)} 分钟`;
}

export function TrainingVolumeTrend({
  current,
  previous,
  from,
  to,
  period,
  loading = false,
}: {
  current: TrainingAnalytics | null;
  previous: TrainingAnalytics | null;
  from: string;
  to: string;
  period: OverviewPeriod;
  loading?: boolean;
}) {
  const [metric, setMetric] = useState<TrendMetric>('total');
  const [chartWidth, setChartWidth] = useState(0);
  const previousRange = useMemo(() => previousPeriodRange(period, { from, to }), [period, from, to]);
  const granularity = granularityFor(period, from, to);
  const visibleIndices = useMemo(
    () => visibleLabelIndices(buildBuckets(from, to, granularity).length, chartWidth),
    [from, to, granularity, chartWidth]
  );
  const series = useMemo(
    () =>
      buildTrendSeries({
        currentDays: current?.days ?? [],
        previousDays: previous?.days ?? [],
        currentRange: { from, to },
        previousRange,
        granularity,
        metric,
        showWeekday: period === 'week',
        visibleIndices,
      }),
    [current, previous, period, from, to, previousRange, granularity, metric, visibleIndices]
  );
  const active = METRICS.find((item) => item.key === metric)!;
  const previousColor = lighten(active.color);
  const titles = PERIOD_TITLES[period];
  const change = changePercentText(series.currentTotal, series.previousTotal);
  const hasCurrentData = series.currentTotal !== null;
  const hasPreviousData = Boolean(previousRange && series.previousTotal !== null);
  const granularityLabel =
    granularity === 'day'
      ? '按自然日'
      : granularity === 'week'
        ? '按自然周'
        : granularity === 'month'
          ? '按自然月'
          : '按自然年';
  const chartData = series.points;
  const emptyChartData = chartData.length
    ? chartData
    : [{ index: 0, tick: '', label: '—', fullLabel: from, current: null, previous: null, currentRange: from, previousRange: null }];
  const maxValue = Math.max(
    0,
    ...emptyChartData.flatMap((point) => [point.current ?? 0, point.previous ?? 0])
  );
  const yStep = Math.max(1, Math.ceil(maxValue / 5 / 100) * 100);
  const yMax = Math.max(500, yStep * 5);

  return (
    <section className="training-volume-trend" aria-label="训练量趋势分析">
      <header className="trend-header">
        <div className="trend-heading">
          <h3>训练量趋势分析</h3>
          <span>训练量随时间的变化趋势 · {granularityLabel}</span>
          <em>新增模块</em>
        </div>
        <div className="trend-metrics" role="group" aria-label="训练量趋势分类">
          {METRICS.map(({ key, label, color, icon: Icon }) => (
            <button
              key={key}
              type="button"
              className="secondary-button"
              aria-pressed={metric === key}
              onClick={() => setMetric(key)}
            >
              <Icon size={15} aria-hidden="true" style={{ color }} />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </header>
      <div className="trend-summary">
        <article>
          <span>{titles.current}总训练时长</span>
          <strong>{minutesText(series.currentTotal)}</strong>
          <em>{formatRangeLabel(from, to)}</em>
        </article>
        {previousRange && (
          <article>
            <span>{titles.previous}总训练时长</span>
            <strong>
              {hasPreviousData
                ? minutesText(series.previousTotal)
                : loading && !previous
                  ? '加载中…'
                  : '暂无对比数据'}
            </strong>
            <em>{formatRangeLabel(previousRange.from, previousRange.to)}</em>
          </article>
        )}
        {previousRange && (
          <article className="trend-change" data-tone={change.tone}>
            <span>较{titles.previous}变化</span>
            <strong>{previousRange && loading && !previous ? '加载中…' : change.text}</strong>
            <em>按周期总时长计算</em>
          </article>
        )}
        <article>
          <span>日均训练时长</span>
          <strong>{series.averagePerDay === null ? '—' : `${formatNumber(series.averagePerDay, 0)} 分钟`}</strong>
          <em>周期总时长 ÷ 自然日数</em>
        </article>
      </div>
      <div className="trend-legend" aria-label="趋势图例">
        {previousRange ? (
          <>
            <span className="trend-legend-item">
              <i className="trend-line-solid" style={{ background: active.color }} />
              {titles.current}（{formatRangeLabel(from, to)}）
            </span>
            <span className="trend-legend-item">
              <i className="trend-line-dashed" style={{ borderColor: previousColor }} />
              {titles.previous}（{formatRangeLabel(previousRange.from, previousRange.to)}）
            </span>
            {!hasPreviousData && (
              <span className="trend-legend-note">
                {loading && !previous ? '正在加载对比数据…' : '暂无对比数据'}
              </span>
            )}
          </>
        ) : (
          <span className="trend-legend-note">自选周期暂不进行周期对比</span>
        )}
      </div>
      <div className="trend-chart" role="img" aria-label={`${active.label}训练量趋势图`}>
        <ResponsiveContainer
          width="100%"
          height="100%"
          onResize={(width) => setChartWidth((currentWidth) => (currentWidth === width ? currentWidth : width))}
        >
          <LineChart data={emptyChartData} margin={{ top: 14, right: 20, left: 6, bottom: 6 }}>
            <CartesianGrid stroke="#dce7e9" strokeDasharray="3 5" vertical={false} />
            <XAxis
              dataKey="tick"
              interval={0}
              tick={{ fontSize: 11, fill: '#62767d' }}
              axisLine={false}
              tickLine={false}
              height={30}
            />
            <YAxis
              domain={[0, yMax]}
              ticks={[0, yStep, yStep * 2, yStep * 3, yStep * 4, yStep * 5]}
              tick={{ fontSize: 11, fill: '#62767d' }}
              axisLine={false}
              tickLine={false}
              width={44}
            />
            <Tooltip
              cursor={{ stroke: active.color, strokeDasharray: '3 3', strokeOpacity: 0.45 }}
              content={({ active: tooltipActive, payload }) => {
                const point = payload?.[0]?.payload as (typeof emptyChartData)[number] | undefined;
                if (!tooltipActive || !point) return null;
                return (
                  <div className="training-volume-tooltip">
                    <strong>{point.fullLabel}</strong>
                    <p>
                      <i className="trend-line-solid" style={{ background: active.color }} />
                      {titles.current}（{point.currentRange}）：{minutesText(point.current)}
                    </p>
                    {previousRange && (
                      <p>
                        <i className="trend-line-dashed" style={{ borderColor: previousColor }} />
                        {titles.previous}（{point.previousRange ?? '无对应区间'}）：
                        {hasPreviousData ? minutesText(point.previous) : '暂无对比数据'}
                      </p>
                    )}
                  </div>
                );
              }}
            />
            <Line
              type="monotone"
              dataKey="current"
              name={titles.current || '当前周期'}
              stroke={active.color}
              strokeWidth={2.8}
              dot={{ r: 3.5, fill: '#fff', stroke: active.color, strokeWidth: 2 }}
              activeDot={{ r: 5, fill: active.color, stroke: '#fff', strokeWidth: 2 }}
              connectNulls={false}
              isAnimationActive={false}
            />
            {previousRange && hasPreviousData && (
              <Line
                type="monotone"
                dataKey="previous"
                name={titles.previous}
                stroke={previousColor}
                strokeWidth={2}
                strokeDasharray="6 5"
                dot={{ r: 2.5, fill: '#fff', stroke: previousColor, strokeWidth: 1.5 }}
                activeDot={{ r: 4, fill: previousColor, stroke: '#fff', strokeWidth: 2 }}
                connectNulls={false}
                isAnimationActive={false}
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
      {loading ? (
        <p className="analysis-empty-note">正在加载训练量趋势…</p>
      ) : !hasCurrentData ? (
        <p className="analysis-empty-note">暂无当前周期真实训练记录</p>
      ) : null}
    </section>
  );
}
