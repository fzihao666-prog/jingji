import type { EChartsOption } from 'echarts';
import type { TeamPlan } from '../../shared/team-plan';
import { ChartCard, ContentState } from '../components/PageLayout';
import { EChart } from '../components/EChart';
import { specialTooltip } from '../components/special-chart-options';
import { formatNumber } from '../utils';
import { summarizeWeekPlan } from './week-plan-analytics';

const value = (number: number | null) => (number === null ? '—' : formatNumber(number, 1));

function weekPlanBarOption(input: {
  title: string;
  unit: string;
  labels: string[];
  values: (number | null)[];
  integerTicks?: boolean;
}): EChartsOption {
  return {
    animation: false,
    tooltip: {
      ...specialTooltip,
      trigger: 'axis',
      valueFormatter: (amount) =>
        typeof amount === 'number' ? `${value(amount)} ${input.unit}` : '—',
    },
    grid: { top: 32, bottom: 30, left: 48, right: 16, outerBoundsContain: 'axisLabel' },
    xAxis: { type: 'category', data: input.labels, axisLabel: { interval: 0, fontSize: 10 } },
    yAxis: {
      type: 'value',
      min: 0,
      name: input.unit,
      minInterval: input.integerTicks ? 1 : undefined,
    },
    series: [
      {
        type: 'bar',
        name: input.title,
        data: input.values,
        barMaxWidth: 30,
        itemStyle: { borderRadius: [4, 4, 0, 0] },
      },
    ],
  };
}

export function WeekPlanAnalytics({ plan }: { plan?: TeamPlan }) {
  if (!plan)
    return (
      <ChartCard title="计划训练分析">
        <p>本周暂无已生效的计划。</p>
      </ChartCard>
    );

  const { days, intensity, totals } = summarizeWeekPlan(plan.startDate, plan.data.sessions);
  const dayLabels = days.map((day) => day.label);
  const charts = [
    {
      title: '计划时长',
      unit: '分钟',
      labels: dayLabels,
      values: days.map((day) => day.durationMin),
      description: `合计 ${value(totals.durationMin)} 分钟 · ${totals.durationCount}/${totals.sessionCount} 项有时长`,
      sampleCount: totals.durationCount,
      empty: '本周暂无已填写的计划时长。',
    },
    {
      title: '计划强度分布',
      unit: '项',
      labels: intensity.map((row) => String(row.rpe)),
      values: intensity.map((row) => row.count),
      integerTicks: true,
      description: `按 RPE 1–10 分统计 · ${totals.rpeCount}/${totals.sessionCount} 项有计划 RPE`,
      sampleCount: totals.rpeCount,
      empty: '本周暂无可统计的计划 RPE。',
    },
    {
      title: '计划负荷',
      unit: 'AU',
      labels: dayLabels,
      values: days.map((day) => day.load),
      description: `合计 ${value(totals.load)} AU · ${totals.loadCount}/${totals.sessionCount} 项可计算`,
      sampleCount: totals.loadCount,
      empty: '填写计划时长和 RPE 后可计算负荷。',
    },
  ];

  return (
    <ChartCard
      title="计划训练分析"
      description={`${plan.startDate} 至 ${plan.endDate} · ${plan.title}`}
      className="week-plan-analytics"
    >
      <div className="week-plan-chart-grid">
        {charts.map((chart) => (
          <section key={chart.title} className="week-plan-chart">
            <h3>{chart.title}</h3>
            <p>{chart.description}</p>
            {chart.sampleCount > 0 ? (
              <EChart
                option={weekPlanBarOption(chart)}
                label={`${chart.title}，${chart.description}`}
              />
            ) : (
              <ContentState kind="empty" title={chart.empty} />
            )}
          </section>
        ))}
      </div>
      <details>
        <summary>查看计划数据</summary>
        <div className="table-scroll">
          <table className="data-table">
            <caption>每日计划时长和负荷</caption>
            <thead>
              <tr>
                <th scope="col">日期</th>
                <th scope="col">时长（分钟）</th>
                <th scope="col">负荷（AU）</th>
              </tr>
            </thead>
            <tbody>
              {days.map((day) => (
                <tr key={day.date}>
                  <th scope="row">
                    {day.label} {day.date}
                  </th>
                  <td>{value(day.durationMin)}</td>
                  <td>{value(day.load)}</td>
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
        计划负荷按每项训练的时长（分钟）× 计划 RPE 计算，再按日合计。
      </p>
    </ChartCard>
  );
}
