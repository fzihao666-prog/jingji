import type { EChartsOption } from 'echarts';
import { useEffect, useState } from 'react';
import type { TeamPlanChartSession } from '../../shared/team-plan';
import { api } from '../api';
import { ChartCard, ContentState } from '../components/PageLayout';
import { EChart } from '../components/EChart';
import { specialTooltip } from '../components/special-chart-options';
import { formatNumber } from '../utils';
import { planSummaryChartOption } from './plan-summary-chart-option';
import { summarizePlanRange, weekPlanChartPeriods } from './week-plan-analytics';

const value = (number: number | null) => (number === null ? '—' : formatNumber(number, 1));

const periodColors = {
  早操: '#a06923',
  morning: '#08756d',
  afternoon: '#3163a1',
  evening: '#75548e',
  other: '#596773',
};

type PlanBar = { name: string; values: (number | null)[]; color: string };

function weekPlanBarOption(input: {
  unit: string;
  labels: string[];
  bars: PlanBar[];
  grouped?: boolean;
  integerTicks?: boolean;
}): EChartsOption {
  return {
    animation: false,
    tooltip: {
      ...specialTooltip,
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      valueFormatter: (amount) =>
        typeof amount === 'number' ? `${value(amount)} ${input.unit}` : '—',
    },
    legend: input.grouped
      ? {
          bottom: 0,
          type: 'scroll',
          icon: 'roundRect',
          itemWidth: 10,
          itemHeight: 8,
          itemGap: 10,
          textStyle: { fontSize: 11 },
        }
      : undefined,
    grid: {
      top: 28,
      bottom: input.grouped ? 54 : 30,
      left: 46,
      right: 14,
      outerBoundsContain: 'axisLabel',
    },
    xAxis: { type: 'category', data: input.labels, axisLabel: { interval: 0, fontSize: 10 } },
    yAxis: {
      type: 'value',
      min: 0,
      name: input.unit,
      minInterval: input.integerTicks ? 1 : undefined,
    },
    series: input.bars.map(({ name, values, color }) => ({
      type: 'bar',
      name,
      data: values,
      barGap: '16%',
      barCategoryGap: '28%',
      barMaxWidth: input.grouped ? 18 : 28,
      itemStyle: { color, borderRadius: [4, 4, 0, 0] },
    })),
  };
}

type PlanRangeProps = { teamName?: string; from: string; to: string };

export function WeekPlanAnalyticsPanel({
  project,
  teamId,
  from,
  to,
  teamName,
  refresh,
}: PlanRangeProps & {
  project: string;
  teamId: number | null;
  refresh: number;
}) {
  const [result, setResult] = useState<{
    key: string;
    sessions?: TeamPlanChartSession[];
    error?: string;
  }>();
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify([project, teamId, from, to, refresh, retry]);
  useEffect(() => {
    if (teamId === null) return;
    const controller = new AbortController();
    api.teamPlanRange({ project, teamId, from, to }, controller.signal).then(
      ({ sessions }) => {
        if (!controller.signal.aborted) setResult({ key, sessions });
      },
      (failure: unknown) => {
        if (!controller.signal.aborted)
          setResult({
            key,
            error: failure instanceof Error ? failure.message : '计划训练分析读取失败。',
          });
      }
    );
    return () => controller.abort();
  }, [project, teamId, from, to, key]);

  if (teamId === null) return null;
  if (result?.key !== key || !result.sessions)
    return (
      <ChartCard title="计划训练分析">
        {result?.key === key && result.error ? (
          <ContentState
            kind="error"
            title="计划训练分析读取失败"
            description={result.error}
            action={
              <button
                type="button"
                className="secondary-button"
                onClick={() => setRetry((value) => value + 1)}
              >
                重试
              </button>
            }
          />
        ) : (
          <ContentState kind="loading" title="正在读取所选周期的训练计划" />
        )}
      </ChartCard>
    );

  return <WeekPlanAnalytics from={from} to={to} teamName={teamName} sessions={result.sessions} />;
}

export function WeekPlanAnalytics({
  from,
  to,
  teamName,
  sessions,
}: PlanRangeProps & {
  sessions: readonly TeamPlanChartSession[];
}) {
  const { buckets, trend, intensity, totals, granularity } = summarizePlanRange(from, to, sessions);
  const dayLabels = buckets.map((bucket) => bucket.label);
  const bucketName =
    granularity === 'week' ? '按自然周' : granularity === 'period' ? '按时段' : '按日';
  const description = `${teamName ? `${teamName} · ` : ''}${from} 至 ${to} · ${bucketName}`;
  const hasValues = totals.durationCount > 0 || totals.rpeCount > 0;
  const groupedBars = (metric: 'durationMin' | 'load') =>
    weekPlanChartPeriods
      .map(({ code, label }, index) => ({
        name: label,
        color: periodColors[code],
        values: buckets.map((bucket) => bucket.periods[index][metric]),
      }))
      .filter(({ values }) => values.some((amount) => amount !== null));
  const charts = [
    {
      title: '计划时长',
      unit: '分钟',
      labels: dayLabels,
      bars: groupedBars('durationMin'),
      grouped: true,
      description: `合计 ${value(totals.durationMin)} 分钟 · ${totals.durationCount}/${totals.sessionCount} 项有时长`,
      sampleCount: totals.durationCount,
      empty: '当前周期暂无已填写的计划时长。',
    },
    {
      title: '计划强度分布',
      unit: '项',
      labels: intensity.map((row) => String(row.rpe)),
      bars: [
        {
          name: '计划强度分布',
          values: intensity.map((row) => row.count),
          color: periodColors.morning,
        },
      ],
      integerTicks: true,
      description: `按 RPE 1–10 分统计 · ${totals.rpeCount}/${totals.sessionCount} 项有计划 RPE`,
      sampleCount: totals.rpeCount,
      empty: '当前周期暂无可统计的计划 RPE。',
    },
    {
      title: '计划负荷',
      unit: 'AU',
      labels: dayLabels,
      bars: groupedBars('load'),
      grouped: true,
      description: `合计 ${value(totals.load)} AU · ${totals.loadCount}/${totals.sessionCount} 项可计算`,
      sampleCount: totals.loadCount,
      empty: '填写计划时长和 RPE 后可计算负荷。',
    },
  ];

  return (
    <ChartCard title="计划训练分析" description={description} className="week-plan-analytics">
      <dl className="plan-summary-metrics">
        <div>
          <dt>计划时长</dt>
          <dd>
            {value(totals.durationMin)} <small>分钟</small>
          </dd>
        </div>
        <div>
          <dt>平均计划 RPE</dt>
          <dd>
            {value(totals.averageRpe)} <small>分</small>
          </dd>
        </div>
        <div>
          <dt>计划负荷</dt>
          <dd>
            {value(totals.load)} <small>AU</small>
          </dd>
        </div>
      </dl>
      <details><summary>计划趋势</summary>{hasValues ? (
        <div className="plan-summary-trend">
          <EChart
            option={planSummaryChartOption(trend)}
            preserveTrendGaps
            label={`计划时长、平均 RPE 与负荷的组合图，${bucketName}对照，可展开明细查看数值`}
          />
        </div>
      ) : (
        <ContentState
          kind="empty"
          title={
            sessions.length
              ? '当前周期暂无已填写的计划时长或 RPE。'
              : '当前周期暂无已生效的训练安排。'
          }
        />
      )}
      </details><details>
        <summary>查看分项图表</summary>
        <div className="week-plan-chart-grid">
          {charts.map((chart) => (
            <section key={chart.title} className="week-plan-chart">
              <h3>{chart.title}</h3>
              <p>{chart.description}</p>
              {chart.sampleCount > 0 ? (
                <EChart
                  option={weekPlanBarOption(chart)}
                  label={`${chart.title}，${chart.grouped ? '按日期和时段分组，' : ''}${chart.description}`}
                />
              ) : (
                <ContentState kind="empty" title={chart.empty} />
              )}
            </section>
          ))}
        </div>
      </details>
      <details>
        <summary>查看明细数据</summary>
        <div className="table-scroll">
          <table className="data-table">
            <caption>计划汇总趋势明细</caption>
            <thead>
              <tr>
                <th scope="col">周期</th>
                <th scope="col">时长（分钟）</th>
                <th scope="col">平均 RPE</th>
                <th scope="col">负荷（AU）</th>
              </tr>
            </thead>
            <tbody>
              {trend.map((row) => (
                <tr key={row.detail}>
                  <th scope="row">{row.detail}</th>
                  <td>{value(row.durationMin)}</td>
                  <td>{value(row.averageRpe)}</td>
                  <td>{value(row.load)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {totals.rpeCount > 0 && (
          <div className="table-scroll">
            <table className="data-table">
              <caption>计划强度分布</caption>
              <thead>
                <tr>
                  <th scope="col">RPE</th>
                  <th scope="col">计划训练项数</th>
                </tr>
              </thead>
              <tbody>
                {intensity
                  .filter((row) => row.count > 0)
                  .map((row) => (
                    <tr key={row.rpe}>
                      <th scope="row">{row.rpe}</th>
                      <td>{row.count}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
      <p className="week-plan-analytics-note">
        平均 RPE 只统计已填写强度的训练。计划负荷按每项训练的时长（分钟）× 计划 RPE
        计算，再按周期相加。
      </p>
    </ChartCard>
  );
}
