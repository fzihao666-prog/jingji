import { useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { RadarChart, Radar, PolarGrid, PolarAngleAxis, PolarRadiusAxis } from 'recharts';
import type { OverviewMeasurement, OverviewPayload, TrainingRecord } from '../types';
import { addDays, formatNumber, percentage, startOfWeek } from '../utils';
import {
  trainingContentCategories,
  projectTrainingContentCategory,
  trainingLoadCategory as classifyTrainingLoad,
} from '../../shared/training-content-category';
import './EChart.css';
import { sortTrendRows, TREND_CONNECTS_NULLS } from './trend-connection';
import { OVERVIEW_METRIC_MAP } from '../../shared/overview-metrics';
import { STRENGTH_INTENSITY_ZONES } from '../../shared/strength-training';

import { TRAINING_ANALYSIS_PALETTE as colors } from '../../shared/training-chart-colors';

export const trainingLoadCategory = classifyTrainingLoad;

type TrainingVolume = OverviewPayload['trainingVolume'];

type TrendGranularity = 'auto' | 'day' | 'week' | 'month';

export function TrainingVolumeChart({
  data,
  from,
  to,
}: {
  data: TrainingVolume;
  from: string;
  to: string;
}) {
  const [granularity, setGranularity] = useState<TrendGranularity>('auto');
  const [chartWidth, setChartWidth] = useState(0);
  const rangeDays = Math.max(
    1,
    Math.round((Date.parse(`${to}T12:00:00`) - Date.parse(`${from}T12:00:00`)) / 86_400_000) + 1
  );
  const effectiveGranularity =
    granularity === 'auto'
      ? rangeDays <= 31
        ? 'day'
        : rangeDays <= 120
          ? 'week'
          : 'month'
      : granularity;
  const chartData = useMemo(() => {
    const rows = new Map<
      string,
      {
        date: string;
        durationMin: number;
        distanceKm: number;
        durationCount: number;
        distanceCount: number;
      }
    >();
    for (const row of data.days) {
      const date =
        effectiveGranularity === 'day'
          ? row.date
          : effectiveGranularity === 'week'
            ? startOfWeek(row.date)
            : `${row.date.slice(0, 7)}-01`;
      const target = rows.get(date) || {
        date,
        durationMin: 0,
        distanceKm: 0,
        durationCount: 0,
        distanceCount: 0,
      };
      if (row.durationMin !== null) {
        target.durationMin += row.durationMin;
        target.durationCount += 1;
      }
      if (row.distanceKm !== null) {
        target.distanceKm += row.distanceKm;
        target.distanceCount += 1;
      }
      rows.set(date, target);
    }
    return sortTrendRows([...rows.values()], (row) => row.date).map((row) => ({
      ...row,
      label:
        effectiveGranularity === 'month'
          ? row.date.slice(0, 7).replace('-', '/')
          : row.date.slice(5).replace('-', '/'),
      durationMin: row.durationCount ? row.durationMin : null,
      distanceKm: row.distanceCount ? row.distanceKm : null,
    }));
  }, [data.days, effectiveGranularity]);
  const hasData = data.totalDurationMin !== null || data.totalDistanceKm !== null;
  const displayChartData = [...(chartData.length ? chartData : [{ date: from, label: '—', durationMin: null, distanceKm: null, durationCount: 0, distanceCount: 0 }])];
  const xAxisTicks = useMemo(() => {
    const labels = displayChartData.map((row) => row.label);
    const maxTicks = chartWidth > 0 ? Math.max(2, Math.floor(chartWidth / 50)) : 7;
    if (labels.length <= maxTicks) return labels;
    const step = Math.ceil((labels.length - 1) / (maxTicks - 1));
    return labels.filter(
      (_, index) => index === 0 || index === labels.length - 1 || index % step === 0
    );
  }, [displayChartData, chartWidth]);
  const value = (number: number | null, digits = 1) =>
    number === null ? '—' : formatNumber(number, digits);
  return (
    <div className="analysis-chart-module training-volume-module">
      <div className="analysis-chart-toolbar">
        <span className="analysis-caption">按日期累计训练时长与公里数；空白数据不按 0 处理</span>
        <label className="analysis-granularity">
          粒度
          <select
            aria-label="训练量趋势粒度"
            value={granularity}
            onChange={(event) => setGranularity(event.target.value as TrendGranularity)}
          >
            <option value="auto">
              自动（
              {effectiveGranularity === 'day'
                ? '按天'
                : effectiveGranularity === 'week'
                  ? '按周'
                  : '按月'}
              ）
            </option>
            <option value="day">按天</option>
            <option value="week">按周</option>
            <option value="month">按月</option>
          </select>
        </label>
      </div>
      <div className="training-volume-kpis">
        <article>
          <span>累计训练时长</span>
          <strong>
            {data.totalDurationMin === null ? '—' : value(data.totalDurationMin / 60)}
            <small>{data.totalDurationMin === null ? '' : ' h'}</small>
          </strong>
        </article>
        <article>
          <span>累计公里数</span>
          <strong>
            {value(data.totalDistanceKm)}
            <small>{data.totalDistanceKm === null ? '' : ' km'}</small>
          </strong>
        </article>
        <article>
          <span>日均训练时长</span>
          <strong>
            {data.averageDurationMin === null ? '—' : value(data.averageDurationMin / 60)}
            <small>{data.averageDurationMin === null ? '' : ' h'}</small>
            <em>{data.durationDayCount ? `${data.durationDayCount} 个有效训练日` : ''}</em>
          </strong>
        </article>
        <article>
          <span>日均公里数</span>
          <strong>
            {value(data.averageDistanceKm)}
            <small>{data.averageDistanceKm === null ? '' : ' km'}</small>
            <em>{data.distanceDayCount ? `${data.distanceDayCount} 个有效训练日` : ''}</em>
          </strong>
        </article>
      </div>
      <div className="analysis-chart-medium">
        <ResponsiveContainer
          width="100%"
          height="100%"
          onResize={(width) => setChartWidth((current) => (current === width ? current : width))}
        >
          <ComposedChart data={displayChartData} margin={{ top: 12, right: 12, left: -12, bottom: 0 }}>
            <CartesianGrid yAxisId="time" stroke="#dce7e9" strokeDasharray="3 5" vertical={false} />
            <XAxis
              dataKey="label"
              ticks={xAxisTicks}
              interval={0}
              tick={{ fontSize: 9, fill: '#62767d' }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis allowDataOverflow={!hasData} domain={!hasData ? [0, 1] : undefined} ticks={!hasData ? [0, 0.25, 0.5, 0.75, 1] : undefined}
              yAxisId="time"
              tick={{ fontSize: 9, fill: '#62767d' }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis allowDataOverflow={!hasData} domain={!hasData ? [0, 1] : undefined} ticks={!hasData ? [0, 0.25, 0.5, 0.75, 1] : undefined}
              yAxisId="distance"
              orientation="right"
              tick={{ fontSize: 9, fill: '#62767d' }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              labelFormatter={(label) => `${label}`}
              formatter={(number, name) => [
                `${formatNumber(Number(number), name === '公里数' ? 1 : 0)} ${name === '公里数' ? 'km' : 'min'}`,
                name,
              ]}
              contentStyle={{
                border: '1px solid #d5e3e5',
                borderRadius: 10,
                boxShadow: '0 10px 24px rgba(9,54,65,.12)',
              }}
            />
            <Legend wrapperStyle={{ fontSize: 10 }} />
            <Bar
              yAxisId="time"
              dataKey="durationMin"
              name="训练时长"
              fill="#69aebb"
              fillOpacity={0.86}
              radius={[5, 5, 0, 0]}
              maxBarSize={30}
            />
            <Line
              yAxisId="distance"
              type="monotone"
              dataKey="distanceKm"
              name="公里数"
              stroke="#0b4d59"
              strokeWidth={3}
              dot={{ r: 3, fill: '#fff', stroke: '#0b4d59', strokeWidth: 2 }}
              activeDot={{
                r: 5,
                fill: '#4165cd',
                stroke: '#fff',
                strokeWidth: 2,
              }}
              connectNulls={TREND_CONNECTS_NULLS}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {!hasData && <p className="analysis-empty-note">暂无当前周期真实数据</p>}
    </div>
  );
}

type TrainingAnalytics = OverviewPayload['trainingAnalytics'];
type PhysiologyHeatmap = OverviewPayload['physiologyHeatmap'];
const chartTooltipStyle = {
  border: '1px solid #d5e3e5',
  borderRadius: 10,
  boxShadow: '0 10px 24px rgba(9,54,65,.12)',
  fontSize: 10,
};

function TrainingAnalyticsEmpty({ text }: { text: string }) {
  return <p className="analysis-empty-note training-analytics-empty">{text}</p>;
}

const physiologyStatusMeta = {
  NORMAL: { label: '正常', color: '#7cb9a9' },
  FLUCTUATION: { label: '波动', color: '#d8ad59' },
  ATTENTION: { label: '关注', color: '#d47d4f' },
  ABNORMAL: { label: '异常', color: '#b74e4e' },
  MISSING: { label: '未监测', color: '#e7edef' },
} as const;

export function PhysiologyBiochemistryHeatmap({
  data,
  dates,
}: {
  data: PhysiologyHeatmap;
  dates: string[];
}) {
  const [active, setActive] = useState<{ metricIndex: number; date: string } | null>(null);
  const isPlaceholder = !data.metrics.some((item) =>
    item.days.some((day) => day.status !== 'MISSING')
  );
  const displayMetrics = data.metrics.length
    ? data.metrics
    : [{ code: 'empty', label: '待监测', days: [] }];
  const displayDates = dates.length ? dates : ['—'];
  const metric = active ? data.metrics[active.metricIndex] : null;
  const cell = metric?.days.find((day) => day.date === active?.date);
  return (
    <div className="physiology-heatmap">
      <div className="physiology-heatmap-toolbar">
        <span>团队状态趋势</span>
      </div>
      <div
        className="physiology-heatmap-table"
        style={{ '--physiology-days': displayDates.length } as CSSProperties}
        aria-label="生理生化监测网格"
      >
        <div className="physiology-heatmap-head">
          <span>指标</span>
          {displayDates.map((date) => (
            <span key={date}>{date === '—' ? date : date.slice(5).replace('-', '/')}</span>
          ))}
        </div>
        {displayMetrics.map((item, metricIndex) => {
          const daysByDate = new Map(item.days.map((day) => [day.date, day]));
          return (
            <div className="physiology-heatmap-row" key={item.code}>
              <span>{item.label}</span>
              {displayDates.map((date) => {
                const day = daysByDate.get(date);
                return day ? (
                  <button
                    key={date}
                    type="button"
                    className={`physiology-cell ${day.status.toLowerCase()}`}
                    aria-label={`${item.label} ${date} ${physiologyStatusMeta[day.status].label}`}
                    onMouseEnter={() => setActive({ metricIndex, date })}
                    onFocus={() => setActive({ metricIndex, date })}
                    onClick={() => setActive({ metricIndex, date })}
                  >
                    <i />
                  </button>
                ) : (
                  <span key={date} className="physiology-cell missing" aria-label="未监测"><i /></span>
                );
              })}
            </div>
          );
        })}
      </div>
      <div className="physiology-heatmap-legend">
        {Object.entries(physiologyStatusMeta)
          .slice(0, 4)
          .map(([key, item]) => (
            <span key={key}>
              <i style={{ background: item.color }} />
              {item.label}
            </span>
          ))}
      </div>
      {cell && metric && (
        <div className="physiology-heatmap-detail">
          <strong>
            {metric.label} · {cell.date}
          </strong>
          <span>
            {cell.status === 'MISSING'
              ? '未监测'
              : cell.isEstimated
                ? 'V1 模拟状态（等待实测导入）'
                : `团队中位数：${cell.median === null ? '—' : `${formatNumber(cell.median, 1)} ${metric.unit}`}`}{' '}
            · 监测人数：{cell.sampleCount} 人
          </span>
          <span>
            正常 {cell.normal} · 波动 {cell.fluctuation} · 关注 {cell.attention} · 异常{' '}
            {cell.abnormal}
            {cell.abnormalRateChange === null
              ? ''
              : ` · 较前日异常率 ${cell.abnormalRateChange >= 0 ? '↑' : '↓'} ${formatNumber(Math.abs(cell.abnormalRateChange), 1)}%`}
          </span>
        </div>
      )}
      {isPlaceholder && <p className="app-chart-example-note">暂无生理生化数据</p>}
    </div>
  );
}

const physiologyStatusLabel: Record<string, string> = {
  NORMAL: '正常',
  FLUCTUATION: '波动',
  ATTENTION: '关注',
  ABNORMAL: '异常',
  MISSING: '未监测',
};

function physiologyValue(value: number | null, unit: string) {
  return value === null ? '—' : `${formatNumber(value, unit === 'U/L' ? 0 : 1)} ${unit}`;
}

export function PhysiologyBiochemistryOverview({ data }: { data: PhysiologyHeatmap }) {
  const metrics = data.metrics;
  return (
    <div className="physiology-overview" aria-label="生理生化重点指标趋势">
      <div className="physiology-overview-grid">
        {metrics.map((metric) => {
          const latest = metric.summary.latest;
          const previous = metric.trend.length > 1 ? metric.trend[metric.trend.length - 2] : null;
          const change = latest && previous ? latest.value - previous.value : null;
          const chartData: Array<{ date: string; label: string; value: number | null; status: string }> = metric.trend.length
            ? metric.trend.map((point) => ({ ...point, label: point.date.slice(5).replace('-', '/') }))
            : [{ date: 'empty', label: '—', value: null, status: 'MISSING' }];
          const status = latest?.status ?? 'MISSING';
          const trendText = metric.summary.trendDirection === 'up'
            ? '较前次上升'
            : metric.summary.trendDirection === 'down'
              ? '较前次下降'
              : '暂无明显变化';
          return (
            <article className={`physiology-overview-card ${status.toLowerCase()}`} key={metric.code}>
              <header>
                <div>
                  <h3>{metric.label}</h3>
                  <small>{metric.unit} · 最近 {metric.summary.dataDays} 个有效日</small>
                </div>
                <span className="physiology-status-pill">{physiologyStatusLabel[status]}</span>
              </header>
              <div className="physiology-overview-value">
                <strong>{physiologyValue(latest?.value ?? null, metric.unit)}</strong>
                <span>{latest ? latest.date : '暂无有效检测'}</span>
              </div>
              <div className="physiology-overview-chart" aria-label={`${metric.label}${trendText}`}>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData} margin={{ top: 8, right: 4, bottom: 2, left: 4 }}>
                    <XAxis dataKey="label" hide />
                    <YAxis hide domain={['auto', 'auto']} />
                    <Tooltip
                      labelFormatter={(label) => `${label}`}
                      formatter={(value) => [physiologyValue(typeof value === 'number' ? value : null, metric.unit), metric.label]}
                      contentStyle={chartTooltipStyle}
                    />
                    <Line
                      type="monotone"
                      dataKey="value"
                      name={metric.label}
                      stroke="#3456ae"
                      strokeWidth={2.5}
                      dot={{ r: 2.5, fill: '#fff', stroke: '#3456ae', strokeWidth: 1.5 }}
                      activeDot={{ r: 4, fill: '#3456ae', stroke: '#fff', strokeWidth: 2 }}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <footer>
                <span>{trendText}{change === null ? '' : ` ${change >= 0 ? '↑' : '↓'} ${physiologyValue(Math.abs(change), metric.unit)}`}</span>
                <span>近7日均值 {physiologyValue(metric.summary.avgValue, metric.unit)}</span>
              </footer>
              <table className="visually-hidden">
                <caption>{metric.label}趋势数据</caption>
                <thead><tr><th>日期</th><th>数值</th><th>状态</th></tr></thead>
                <tbody>{metric.trend.map((point) => <tr key={point.date}><th>{point.date}</th><td>{physiologyValue(point.value, metric.unit)}</td><td>{physiologyStatusLabel[point.status] || point.status}</td></tr>)}</tbody>
              </table>
            </article>
          );
        })}
      </div>
      {!metrics.some((metric) => metric.summary.latest) && <p className="analysis-empty-note">暂无当前周期真实生理生化数据</p>}
    </div>
  );
}

export function PhysiologyBiochemistryWaveforms({ data }: { data: PhysiologyHeatmap }) {
  return (
    <div className="physiology-waveforms" aria-label="生理生化最近两次测试个人值对比">
      <div className="physiology-waveforms-grid">
        {data.metrics.map((metric) => {
          const waveform = metric.waveform;
          if (!waveform) return null;
          const athleteIds = new Set<number>();
          waveform.previous.values.forEach((point) => athleteIds.add(point.athleteId));
          waveform.current.values.forEach((point) => athleteIds.add(point.athleteId));
          const previous = new Map(waveform.previous.values.map((point) => [point.athleteId, point.value]));
          const current = new Map(waveform.current.values.map((point) => [point.athleteId, point.value]));
          const names = new Map([
            ...waveform.previous.values.map((point) => [point.athleteId, point.athleteName] as const),
            ...waveform.current.values.map((point) => [point.athleteId, point.athleteName] as const),
          ]);
          const chartData = [...athleteIds]
            .sort((left, right) => (names.get(left) || '').localeCompare(names.get(right) || '', 'zh-CN'))
            .map((athleteId) => ({
              athleteId,
              athleteName: names.get(athleteId) || String(athleteId),
              previous: previous.get(athleteId) ?? null,
              current: current.get(athleteId) ?? null,
            }));
          return (
            <article className="physiology-waveform-card" key={metric.code}>
              <header>
                <div><h3>{metric.label}</h3><small>{metric.unit}</small></div>
                <div className="physiology-waveform-legend">
                  <span className="previous"><i />上次 {waveform.previous.date}</span>
                  <span className="current"><i />本次 {waveform.current.date}</span>
                </div>
              </header>
              <div className="physiology-waveform-chart" aria-label={`${metric.label}最近两次测试个人值波形图`}>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData} margin={{ top: 16, right: 10, bottom: 12, left: 4 }}>
                    <CartesianGrid stroke="#e5edef" strokeDasharray="3 5" vertical={false} />
                    <XAxis dataKey="athleteName" tick={{ fontSize: 10, fill: '#62767d' }} interval={0} tickLine={false} axisLine={false} />
                    <YAxis domain={['auto', 'auto']} tick={{ fontSize: 10, fill: '#62767d' }} tickLine={false} axisLine={false} width={42} />
                    <Tooltip contentStyle={chartTooltipStyle} formatter={(value, name) => [`${value ?? '—'} ${metric.unit}`, name === 'previous' ? '上次测试' : '本次测试']} />
                    <ReferenceLine y={waveform.previous.average} stroke="#e58b32" strokeDasharray="5 4" strokeWidth={1.5} />
                    <ReferenceLine y={waveform.current.average} stroke="#3456ae" strokeDasharray="5 4" strokeWidth={1.5} />
                    <Line type="monotone" dataKey="previous" name="previous" stroke="#e58b32" strokeWidth={2.5} connectNulls={false} dot={{ r: 3, fill: '#fff', stroke: '#e58b32', strokeWidth: 2 }} isAnimationActive={false} />
                    <Line type="monotone" dataKey="current" name="current" stroke="#3456ae" strokeWidth={2.5} connectNulls={false} dot={{ r: 3, fill: '#fff', stroke: '#3456ae', strokeWidth: 2 }} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              {waveform.isSimulated && <p className="physiology-waveform-simulated">模拟数据：当前无两次真实有效测试，仅用于展示图表结构。</p>}
              <footer>
                <span>橙色均值 {formatNumber(waveform.previous.average, metric.unit === 'U/L' ? 0 : 1)} {metric.unit}</span>
                <span>绿色均值 {formatNumber(waveform.current.average, metric.unit === 'U/L' ? 0 : 1)} {metric.unit}</span>
              </footer>
              <table className="visually-hidden">
                <caption>{metric.label}最近两次测试个人值</caption>
                <thead><tr><th>运动员</th><th>上次测试</th><th>本次测试</th></tr></thead>
                <tbody>{chartData.map((row) => <tr key={row.athleteId}><th>{row.athleteName}</th><td>{row.previous === null ? '—' : `${row.previous} ${metric.unit}`}</td><td>{row.current === null ? '—' : `${row.current} ${metric.unit}`}</td></tr>)}</tbody>
              </table>
            </article>
          );
        })}
      </div>
    </div>
  );
}

export function TrainingVolumeDashboard({
  data,
  physiology,
  plan,
  individual = false,
  from,
  to,
}: {
  data: TrainingAnalytics;
  physiology: PhysiologyHeatmap;
  plan?: OverviewPayload['plan'];
  individual?: boolean;
  from: string;
  to: string;
}) {
  const { summary, days } = data;
  const planned = plan?.summary;
  const value = (number: number | null, digits = 1) =>
    number === null ? '—' : formatNumber(number, digits);
  const [hiddenVolumeSeries, setHiddenVolumeSeries] = useState({ physical: false, special: false });
  const actualByDate = new Map(days.map((row) => [row.date, row]));
  const loadByDate = new Map((plan?.days ?? []).map((row) => [row.date, row]));
  const trainingLoadDays: Array<{
    date: string;
    specialLoad: number | null;
    physicalLoad: number | null;
  }> = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const row = loadByDate.get(date);
    trainingLoadDays.push({
      date,
      specialLoad: row?.specialLoadAu ?? null,
      physicalLoad: row?.physicalLoadKg ?? null,
    });
  }
  const volumeChartDays = trainingLoadDays.map(({ date }) => ({
    date,
    physicalDurationMin: loadByDate.get(date)?.physicalDurationMin ?? null,
    specialDurationMin: loadByDate.get(date)?.specialDurationMin ?? null,
    specialDistanceKm: actualByDate.get(date)?.specialDistanceKm ?? null,
  }));
  const displayVolumeDays = volumeChartDays;
  const hasVolumeData = displayVolumeDays.some(
    (row) => row.physicalDurationMin !== null || row.specialDurationMin !== null
  );
  const hasVisibleVolumeData = displayVolumeDays.some(
    (row) =>
      (!hiddenVolumeSeries.physical && row.physicalDurationMin !== null) ||
      (!hiddenVolumeSeries.special && row.specialDurationMin !== null)
  );
  const hasTrainingLoad = trainingLoadDays.some((row) => row.specialLoad !== null || row.physicalLoad !== null);
  const trainingLoadChartDays = trainingLoadDays;
  const rpeByDate = new Map(days.map((row) => [row.date, row]));
  const rpeDays: Array<{
    date: string;
    averageRpe: number | null;
    stdRpe: number | null;
    rpeCount: number;
    rpeRange: [number, number] | null;
  }> = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const row = rpeByDate.get(date);
    rpeDays.push({
      date,
      averageRpe: row?.averageRpe ?? null,
      stdRpe: row?.stdRpe ?? null,
      rpeCount: row?.rpeCount ?? 0,
      rpeRange:
        row?.lowerRpe != null && row?.upperRpe != null ? [row.lowerRpe, row.upperRpe] : null,
    });
  }
  const hasRpe = rpeDays.some((row) => row.averageRpe !== null);
  const rpeChartDays = rpeDays;
  return (
    <div className="training-analytics-dashboard">
      <section className="training-analytics-summary" aria-label="训练量统计核心摘要">
        <article>
          <span>累计计划时长</span>
          <strong>
            {value(planned?.totalDurationMin ?? null)}
            <small>{planned?.totalDurationMin == null ? '' : ' 分钟'}</small>
          </strong>
          <em>专项与体能计划</em>
        </article>
        <article>
          <span>测试</span>
          <strong>
            {value(summary.testDurationMin === null ? null : summary.testDurationMin / 60)}
            <small>{summary.testDurationMin === null ? '' : ' h'}</small>
          </strong>
          <em>{summary.testDurationMin === null ? '未录入测试时长' : '按队伍测试日去重累计'}</em>
        </article>
        <article>
          <span>恢复时长</span>
          <strong>
            {value(summary.recoveryDurationMin === null ? null : summary.recoveryDurationMin / 60)}
            <small>{summary.recoveryDurationMin === null ? '' : ' 小时'}</small>
          </strong>
          <em>累计恢复训练时间</em>
        </article>
        <article>
          <span>专项计划</span>
          <div className="training-analytics-double-metric">
            <div>
              <strong>
                {value(planned?.specialDurationMin ?? null)}
                <small>{planned?.specialDurationMin == null ? '' : ' 分钟'}</small>
              </strong>
              <em>时长</em>
            </div>
            <div>
              <strong>
                {value(planned?.specialLoadAu ?? null)}
                <small>{planned?.specialLoadAu == null ? '' : ' AU'}</small>
              </strong>
              <em>计划负荷</em>
            </div>
          </div>
        </article>
        <article>
          <span>体能计划</span>
          <div className="training-analytics-double-metric">
            <div>
              <strong>
                {value(planned?.physicalDurationMin ?? null)}
                <small>{planned?.physicalDurationMin == null ? '' : ' 分钟'}</small>
              </strong>
              <em>{individual ? '时长' : '每日人均时长累计'}</em>
            </div>
            <div>
              <strong>
                {value(planned?.physicalLoadKg ?? null)}
                <small>{planned?.physicalLoadKg == null ? '' : ' kg'}</small>
              </strong>
              <em>负荷</em>
            </div>
          </div>
        </article>
      </section>
      <section className="training-analytics-grid" aria-label="训练量统计分析图表">
        <article className="training-analytics-chart training-analytics-volume-comparison">
          <header>
            <h3>体能与专项计划时长</h3>
            <small>每日 · 分钟</small>
          </header>
          <p className="analysis-caption">{individual ? '按本人计划填写的分钟数统计' : '专项按队伍计划累计，体能按每日已填写时长的队员取平均'}</p>
          <div className="training-volume-legend" role="group" aria-label="训练类型图例">
            <button type="button" aria-pressed={!hiddenVolumeSeries.physical}
              onClick={() => setHiddenVolumeSeries((current) => ({ ...current, physical: !current.physical }))}>
              <i className="training-volume-physical-key" aria-hidden="true" />{individual ? '体能计划' : '体能计划人均'}
            </button>
            <button type="button" aria-pressed={!hiddenVolumeSeries.special}
              onClick={() => setHiddenVolumeSeries((current) => ({ ...current, special: !current.special }))}>
              <i className="training-volume-special-key" aria-hidden="true" />专项计划
            </button>
          </div>
          <div className="training-analytics-canvas">
            {!hasVisibleVolumeData && (
              <p className="analysis-empty-note">
                {hasVolumeData ? '当前显示的训练类型暂无时长数据' : '暂无训练时长记录'}
              </p>
            )}
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={displayVolumeDays} accessibilityLayer
                margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#e0e7e8" vertical={false} />
                <XAxis dataKey="date" minTickGap={24}
                  tickFormatter={(date) => String(date).slice(5).replace('-', '/')}
                  tick={{ fontSize: 11, fill: '#52636a' }} axisLine={false} tickLine={false} />
                <YAxis allowDataOverflow={!hasVisibleVolumeData} domain={[0, hasVisibleVolumeData ? 'auto' : 1]}
                  tick={{ fontSize: 11, fill: '#52636a' }} axisLine={false} tickLine={false} />
                <Tooltip content={({ active, label }) => {
                  const row = displayVolumeDays.find((item) => item.date === String(label));
                  if (!active || !row) return null;
                  return <div className="training-volume-tooltip">
                    <strong>{row.date}</strong>
                    {!hiddenVolumeSeries.physical && <p>{individual ? '体能计划' : '体能计划人均'}：{row.physicalDurationMin === null ? '缺失' : `${value(row.physicalDurationMin)} 分钟`}</p>}
                    {!hiddenVolumeSeries.special && <p>专项计划：{row.specialDurationMin === null ? '缺失' : `${value(row.specialDurationMin)} 分钟`}</p>}
                    {row.specialDistanceKm !== null && <p>实际专项距离：{value(row.specialDistanceKm)} km</p>}
                  </div>;
                }} />
                <Bar dataKey="physicalDurationMin" name="体能训练" fill="var(--volume-physical)"
                  hide={hiddenVolumeSeries.physical} radius={[2, 2, 0, 0]} maxBarSize={28} isAnimationActive={false} />
                <Bar dataKey="specialDurationMin" name="专项训练" fill="var(--volume-special)"
                  hide={hiddenVolumeSeries.special} radius={[2, 2, 0, 0]} maxBarSize={28} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <details className="training-volume-data">
            <summary>查看训练时长数据</summary>
            <div className="training-volume-table-scroll" tabIndex={0} role="region" aria-label="每日训练量数据表">
              <table>
                <caption>当前筛选范围的每日计划时长与负荷；缺失不代表 0</caption>
                <thead><tr><th scope="col">日期</th><th scope="col">{individual ? '体能' : '体能人均'}（分钟）</th><th scope="col">专项（分钟）</th><th scope="col">专项负荷（AU）</th><th scope="col">体能负荷（kg）</th><th scope="col">实际专项距离（km）</th></tr></thead>
                <tbody>{displayVolumeDays.map((row) => <tr key={row.date}>
                  <th scope="row">{row.date}</th><td>{row.physicalDurationMin === null ? '缺失' : value(row.physicalDurationMin)}</td>
                  <td>{row.specialDurationMin === null ? '缺失' : value(row.specialDurationMin)}</td>
                  <td>{value(loadByDate.get(row.date)?.specialLoadAu ?? null)}</td>
                  <td>{value(loadByDate.get(row.date)?.physicalLoadKg ?? null)}</td>
                  <td>{row.specialDistanceKm === null ? '缺失' : value(row.specialDistanceKm)}</td>
                </tr>)}</tbody>
              </table>
            </div>
          </details>
        </article>
        <article className="training-analytics-chart training-analytics-load-trend">
          <header>
            <div>
              <h3>计划训练负荷分析</h3>
            </div>
            <small>专项 AU · 体能 kg</small>
          </header>
          <div className="training-analytics-canvas">
            {!hasTrainingLoad && <p className="analysis-empty-note">暂无当前周期真实数据</p>}
            {(
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={trainingLoadChartDays}
                  margin={{ top: 12, right: 12, left: 6, bottom: 0 }}
                >
                  <CartesianGrid stroke="#dce7e9" strokeDasharray="3 5" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tickFormatter={(date) => String(date).slice(5).replace('-', '/')}
                    tick={{ fontSize: 9, fill: '#62767d' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis allowDataOverflow={!hasTrainingLoad} domain={!hasTrainingLoad ? [0, 1] : [0, 'auto']} ticks={!hasTrainingLoad ? [0, 0.25, 0.5, 0.75, 1] : undefined}
                    label={{
                      value: '专项（AU）',
                      angle: -90,
                      position: 'insideLeft',
                      fill: '#62767d',
                      fontSize: 9,
                    }}
                    tick={{ fontSize: 9, fill: '#62767d' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis yAxisId="kg" orientation="right" domain={[0, 'auto']}
                    label={{ value: '体能（kg）', angle: 90, position: 'insideRight', fontSize: 9 }}
                    tick={{ fontSize: 9, fill: '#62767d' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    content={({ active, payload, label }) => {
                      const row = payload?.[0]?.payload as
                        (typeof trainingLoadDays)[number] | undefined;
                      if (!active || !row) return null;
                      return (
                        <div
                          style={{
                            ...chartTooltipStyle,
                            background: '#fff',
                            padding: '10px 12px',
                            color: '#3d5c65',
                          }}
                        >
                          <div>日期：{String(label).slice(5).replace('-', '/')}</div>
                          <div>专项计划负荷：{value(row.specialLoad)} AU</div>
                          <div>体能计划负荷：{value(row.physicalLoad)} kg</div>
                        </div>
                      );
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 10 }} />
                  <Line
                    type="monotone"
                    dataKey="specialLoad"
                    name="专项计划负荷（AU）"
                    stroke="#0b7f7a"
                    strokeWidth={2.6}
                    dot={{
                      r: 2.5,
                      fill: '#fff',
                      stroke: '#0b7f7a',
                      strokeWidth: 2,
                    }}
                    activeDot={{ r: 5 }}
                    connectNulls={TREND_CONNECTS_NULLS}
                  />
                  <Line
                    type="monotone"
                    dataKey="physicalLoad"
                    yAxisId="kg"
                    name="体能计划负荷（kg）"
                    stroke="#d59125"
                    strokeWidth={2.6}
                    dot={{
                      r: 2.5,
                      fill: '#fff',
                      stroke: '#d59125',
                      strokeWidth: 2,
                    }}
                    activeDot={{ r: 5 }}
                    connectNulls={TREND_CONNECTS_NULLS}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>
        </article>
        <article className="training-analytics-chart physiology-heatmap-card">
          <header>
            <div>
              <h3>生理生化</h3>
            </div>
            <small>团队风险状态热力图</small>
          </header>
          <PhysiologyBiochemistryHeatmap
            data={physiology}
            dates={trainingLoadDays.map(({ date }) => date)}
          />
        </article>
        <article className="training-analytics-chart training-analytics-rpe">
          <header>
            <div>
              <h3>RPE</h3>
            </div>
          </header>
          <div className="training-analytics-canvas">
            {!hasRpe && <p className="analysis-empty-note">暂无当前周期真实数据</p>}
            {(
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={rpeChartDays} margin={{ top: 12, right: 10, left: -12, bottom: 0 }}>
                  <CartesianGrid stroke="#dce7e9" strokeDasharray="3 5" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tickFormatter={(date) => String(date).slice(5).replace('-', '/')}
                    tick={{ fontSize: 9, fill: '#62767d' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    domain={[0, 10]}
                    allowDataOverflow
                    ticks={[0, 2, 4, 6, 8, 10]}
                    tick={{ fontSize: 9, fill: '#62767d' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    content={({ active, payload, label }) => {
                      const row = payload?.[0]?.payload as (typeof rpeDays)[number] | undefined;
                      if (!active || !row || row.averageRpe === null) return null;
                      return (
                        <div
                          style={{
                            ...chartTooltipStyle,
                            background: '#fff',
                            padding: '10px 12px',
                            color: '#3d5c65',
                          }}
                        >
                          <div>日期：{String(label).slice(5).replace('-', '/')}</div>
                          <div>全队平均 RPE：{value(row.averageRpe)}</div>
                          <div>标准差：{value(row.stdRpe)}</div>
                          <div>
                            波动范围：{value(row.rpeRange?.[0] ?? null)} -{' '}
                            {value(row.rpeRange?.[1] ?? null)}
                          </div>
                          <div>有效人数：{row.rpeCount}</div>
                        </div>
                      );
                    }}
                  />
                  <Area
                    type="linear"
                    dataKey="rpeRange"
                    name="±1 标准差"
                    stroke="none"
                    fill="#b86447"
                    fillOpacity={0.18}
                    connectNulls={TREND_CONNECTS_NULLS}
                    isAnimationActive={false}
                    tooltipType="none"
                  />
                  <Line
                    type="linear"
                    dataKey="averageRpe"
                    name="全队平均 RPE"
                    stroke="#b86447"
                    strokeWidth={2.8}
                    dot={{
                      r: 3,
                      fill: '#fff',
                      stroke: '#b86447',
                      strokeWidth: 2,
                    }}
                    activeDot={{ r: 5 }}
                    connectNulls={TREND_CONNECTS_NULLS}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>
        </article>
      </section>
    </div>
  );
}

function durationDisplay(minutes: number) {
  return minutes > 60
    ? { value: formatNumber(minutes / 60, 1), unit: '小时' }
    : { value: formatNumber(minutes, Number.isInteger(minutes) ? 0 : 1), unit: '分钟' };
}

export function TrainingContentChart({ records, project }: { records: TrainingRecord[]; project?: string }) {
  const data = useMemo(() => {
    const durationByCategory = new Map(trainingContentCategories(project).map((name) => [name, 0]));
    for (const row of records) {
      if (!row.durationReported || !Number.isFinite(row.durationMin) || row.durationMin <= 0) continue;
      const category = projectTrainingContentCategory(project, row);
      durationByCategory.set(category, (durationByCategory.get(category) || 0) + row.durationMin);
    }
    return trainingContentCategories(project).map((name, index) => ({
      name,
      value: durationByCategory.get(name) || 0,
      fill: colors[index % colors.length],
    }));
  }, [records, project]);
  const total = data.reduce((sum, row) => sum + row.value, 0);
  const totalDisplay = durationDisplay(total);
  const chartData = data.filter((row) => row.value > 0);
  return (
    <div className="analysis-chart-module">
      <div className="analysis-chart-toolbar">
        <span className="analysis-caption">按当前页面时间范围统计；仅统计已记录时长的记录，每条仅归入一个类别；优先按已有字段及明确内容自动归类，无法识别的显示未分类</span>
      </div>
      <div className="content-chart-layout training-ratio-layout">
        <div className="content-pie training-ratio-pie">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={[{ value: 1 }]}
                tooltipType="none"
                isAnimationActive={false}
                dataKey="value"
                innerRadius={56}
                outerRadius={82}
                fill="#edf3f4"
                stroke="none"
              />
              <Pie
                data={chartData}
                dataKey="value"
                nameKey="name"
                innerRadius={57}
                outerRadius={78}
                paddingAngle={2}
                cornerRadius={5}
              >
                {chartData.map((row) => (
                  <Cell key={row.name} fill={row.fill} />
                ))}
              </Pie>
              <Tooltip
                formatter={(value, name) => {
                  const shown = durationDisplay(Number(value));
                  return [
                    `${shown.value} ${shown.unit} · ${percentage(Number(value), total)}%`,
                    name,
                  ];
                }}
                contentStyle={{
                  border: '1px solid #d5e3e5',
                  borderRadius: 10,
                  boxShadow: '0 10px 24px rgba(9,54,65,.12)',
                }}
              />
            </PieChart>
          </ResponsiveContainer>
          <div>
            <strong>{totalDisplay.value}</strong>
            <span>总时长 · {totalDisplay.unit}</span>
          </div>
        </div>
        <div className="content-legend training-ratio-legend">
          {data.map((row) => {
            const shown = durationDisplay(row.value);
            return (
              <div key={row.name}>
                <i style={{ background: row.fill }} />
                <span>{row.name}</span>
                <b>{shown.value}{shown.unit}</b>
                <strong>{percentage(row.value, total)}%</strong>
              </div>
            );
          })}
        </div>
      </div>
      {!total && <p className="analysis-empty-note">暂无有效训练时长记录</p>}
    </div>
  );
}

type IntensityDistribution = OverviewPayload['intensityDistribution'];
type TrainingLoadRatio = OverviewPayload['trainingLoadRatio'];

export function TrainingIntensityChart({ data }: { data: IntensityDistribution }) {
  const totalDuration = data.reduce((sum, row) => sum + row.durationMin, 0);
  const rows = [
    ...STRENGTH_INTENSITY_ZONES.map((zone) => ({
      zone,
      record: data.find((row) => row.zone === zone),
    })),
    ...data.filter((row) => !STRENGTH_INTENSITY_ZONES.some((zone) => zone === row.zone))
      .map((record) => ({ zone: record.zone, record })),
  ].map((row, index) => ({ ...row, color: colors[index % colors.length] }));
  const chartData = rows.flatMap(({ record, color }) =>
    record && record.durationMin > 0 ? [{ ...record, color }] : []
  );
  return (
    <div className="analysis-chart-module">
      <div className="analysis-chart-toolbar">
        <span className="analysis-caption">
          按原始强度区间汇总训练时长；不根据桨频或乳酸重新推导
        </span>
      </div>
      <div className="content-chart-layout intensity-ratio-layout">
        <div className="content-pie intensity-ratio-pie">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={[{ durationMin: 1 }]}
                tooltipType="none"
                isAnimationActive={false}
                dataKey="durationMin"
                innerRadius={56}
                outerRadius={82}
                fill="#edf3f4"
                stroke="none"
              />
              <Pie
                data={chartData}
                dataKey="durationMin"
                nameKey="zone"
                innerRadius={57}
                outerRadius={78}
                paddingAngle={2}
                cornerRadius={5}
              >
                {chartData.map((row) => (
                  <Cell key={row.zone} fill={row.color} />
                ))}
              </Pie>
              <Tooltip
                content={({ active, payload }) => {
                  const row = active
                    ? (payload?.[0]?.payload as IntensityDistribution[number] | undefined)
                    : undefined;
                  if (!row || !row.zone) return null;
                  return (
                    <div className="intensity-tooltip">
                      <strong>
                        {row.zone}
                      </strong>
                      <span>训练量：{formatNumber(row.durationMin, 1)} 分钟</span>
                      <span>占比：{formatNumber(row.percentage, 1)}%</span>
                    </div>
                  );
                }}
              />
            </PieChart>
          </ResponsiveContainer>
          <div>
            <strong>{formatNumber(totalDuration / 60, 1)}</strong>
            <span>总小时</span>
          </div>
        </div>
        <div className="content-legend intensity-ratio-legend">
          {rows.map(({ zone, record, color }) => {
            return (
              <div key={zone}>
                <i style={{ background: color }} />
                <span>
                  <b>{zone}</b>
                </span>
                <em>{record ? `${formatNumber(record.durationMin, 1)} 分` : '—'}</em>
                <strong>{record ? `${formatNumber(record.percentage, 1)}%` : '—'}</strong>
              </div>
            );
          })}
        </div>
      </div>
      {!totalDuration && <p className="analysis-empty-note">当前筛选条件下无有效训练强度数据</p>}
    </div>
  );
}

export function TrainingLoadEnergyChart({ data }: { data: TrainingLoadRatio }) {
  const [active, setActive] = useState<'special' | 'physical' | 'recovery' | null>(null);
  const [pinned, setPinned] = useState<'special' | 'physical' | 'recovery' | null>(null);
  const hasLoad = data.totalLoad > 0;
  const segments = [
    {
      key: 'special' as const,
      label: '专项',
      load: data.specialLoad,
      percentage: data.specialPercentage,
    },
    {
      key: 'physical' as const,
      label: '体能',
      load: data.physicalLoad,
      percentage: data.physicalPercentage,
    },
    {
      key: 'recovery' as const,
      label: '恢复',
      load: data.recoveryLoad,
      percentage: data.recoveryPercentage,
    },
  ];
  const selected = segments.find((item) => item.key === active);
  return (
    <div className="analysis-chart-module training-load-energy-module">
      <div className="analysis-chart-toolbar">
        <span className="analysis-caption">按 SRPE 训练负荷汇总；仅统计已明确归类的训练记录</span>
        <span className="training-load-total">
          <b>有效总训练负荷</b>
          <strong>
            {formatNumber(data.totalLoad, 1)} <small>AU</small>
          </strong>
        </span>
      </div>
      <div
        className="training-load-energy-grid"
        aria-label={hasLoad ? `专项负荷 ${formatNumber(data.specialLoad)} AU，体能负荷 ${formatNumber(data.physicalLoad)} AU，恢复负荷 ${formatNumber(data.recoveryLoad)} AU` : '暂无训练负荷数据'}
      >
        {segments.map((item) => (
          <div
            key={item.key}
            tabIndex={0}
            className={`training-load-energy-column ${item.key}`}
            aria-label={hasLoad ? `${item.label}训练负荷 ${formatNumber(item.load, 1)} AU，占比 ${formatNumber(item.percentage, 1)}%` : `${item.label}暂无真实负荷`}
            onMouseEnter={() => {
              if (!pinned) setActive(item.key);
            }}
            onMouseLeave={() => {
              if (!pinned) setActive(null);
            }}
            onFocus={() => {
              if (!pinned) setActive(item.key);
            }}
            onBlur={() => {
              if (!pinned) setActive(null);
            }}
            onClick={() => {
              if (pinned === item.key) {
                setPinned(null);
                setActive(null);
              } else {
                setPinned(item.key);
                setActive(item.key);
              }
            }}
          >
            <span className="training-load-energy-label">{item.label}</span>
            <strong className="training-load-energy-percentage">
              {hasLoad ? formatNumber(item.percentage, 1) : '—'}
              <small>%</small>
            </strong>
            <span className="training-load-energy-tank" aria-hidden="true">
              <i
                style={{
                  height: `${hasLoad ? Math.max(0, Math.min(100, item.percentage)) : 0}%`,
                }}
              />
            </span>
            <span className="training-load-energy-value">
              {formatNumber(item.load, 1)}
              <small>训练负荷 · AU</small>
            </span>
          </div>
        ))}
      </div>
      {selected && (
        <div className={`training-load-energy-tooltip ${selected.key}`}>
          {!hasLoad ? <span>暂无训练负荷数据</span> : <>
          <strong>{selected.label}</strong>
          <span>训练负荷：{formatNumber(selected.load, 1)} AU</span>
          <span>占比：{formatNumber(selected.percentage, 1)}%</span>
          </>}
        </div>
      )}
      {!hasLoad && <p className="analysis-empty-note">暂无训练负荷数据</p>}
    </div>
  );
}

export function FmsTeamChart({ measurements }: { measurements: OverviewMeasurement[] }) {
  const keys = [
    'fms_deep_squat',
    'fms_hurdle_step',
    'fms_inline_lunge',
    'fms_shoulder_mobility',
    'fms_active_straight_leg_raise',
    'fms_trunk_stability_pushup',
    'fms_rotary_stability',
  ];
  const data = keys.map((key) => {
    const row = measurements.find((item) => item.code === key);
    const score = row?.value ?? null;
    return {
      name: row?.label || OVERVIEW_METRIC_MAP[key].label,
      score,
      sampleCount: row?.sampleCount || 0,
    };
  });
  const available = data.filter((row) => row.score !== null);
  const isPlaceholder = available.length === 0;
  const chartData = data;
  const complete = available.length === keys.length;
  const total = complete ? available.reduce((sum, row) => sum + Number(row.score), 0) : null;
  const achieved = available.filter((row) => Number(row.score) >= 2).length;
  const correction = available.filter((row) => Number(row.score) < 2);
  const sampleCount = Math.max(0, ...available.map((row) => row.sampleCount));
  return (
    <div className="fms-analysis-layout">
      <div className="analysis-chart-medium fms-team-chart">
        {isPlaceholder && <TrainingAnalyticsEmpty text="暂无FMS测试数据" />}
        <div className="fms-team-legend">
          <span>
            <i />
            本次队均
          </span>
          <span>
            <i />
            动作达标线 2分
          </span>
        </div>
        <div className="fms-team-plot">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={chartData}
              layout="vertical"
              barCategoryGap="14%"
              margin={{ top: 2, right: 26, left: 22, bottom: 0 }}
            >
              <CartesianGrid stroke="#dce7e9" strokeDasharray="3 5" horizontal={false} />
              <XAxis
                type="number"
                domain={[0, 3]}
                allowDataOverflow
                ticks={[0, 1, 2, 3]}
                tick={{ fontSize: 9 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={96}
                tick={{ fontSize: 9, fill: '#4d666e' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                formatter={(value, name, entry) => [
                  `${formatNumber(Number(value), 1)} 分 · n=${entry.payload.sampleCount}`,
                  name,
                ]}
              />
              <ReferenceLine x={2} stroke="#d89222" strokeWidth={1.6} strokeDasharray="4 3" />
              <Bar dataKey="score" name="本次队均" fill="#3456ae" radius={[0, 5, 5, 0]}>
                {chartData.map((row) => (
                  <Cell
                    key={row.name}
                    fill={
                      row.score === null
                        ? '#dce6e8'
                        : row.score < 2
                          ? '#df634d'
                          : row.score < 2.5
                            ? '#e1a12c'
                            : '#3456ae'
                    }
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <aside className="fms-summary">
        <strong>
          {total === null ? '—' : formatNumber(total, 1)}
          <small>/21</small>
        </strong>
        <span>七项综合队均</span>
        <div className="fms-summary-grid">
          <p>
            <b>{isPlaceholder ? '—' : achieved}</b>
            <small>达标项目</small>
          </p>
          <p>
            <b>{isPlaceholder ? '—' : correction.length}</b>
            <small>待纠正项目</small>
          </p>
          <p>
            <b>{isPlaceholder ? '—' : `${available.length}/7`}</b>
            <small>有效项目</small>
          </p>
        </div>
        <em>最近一次团队测试 · {sampleCount ? `最多 ${sampleCount} 人/项` : '暂无有效样本'}</em>
        <p>
          {correction.length
            ? `优先复核：${correction.map((row) => row.name).join('、')}。结合左右侧最低分安排纠正训练。`
            : complete
              ? '七个动作队均均达到2分，仍需继续关注个体低分和左右不对称。'
              : '测试项目不完整，补齐七项后再生成综合分。'}
        </p>
      </aside>
    </div>
  );
}

export function FmsPersonalChart({ measurements }: { measurements: OverviewMeasurement[] }) {
  const keys = [
    'fms_deep_squat',
    'fms_hurdle_step',
    'fms_inline_lunge',
    'fms_shoulder_mobility',
    'fms_active_straight_leg_raise',
    'fms_trunk_stability_pushup',
    'fms_rotary_stability',
  ];
  const labels: Record<string, string> = {
    fms_deep_squat: '深蹲',
    fms_hurdle_step: '跨栏步',
    fms_inline_lunge: '弓箭步',
    fms_shoulder_mobility: '肩灵活',
    fms_active_straight_leg_raise: '直腿抬高',
    fms_trunk_stability_pushup: '躯干俯卧撑',
    fms_rotary_stability: '旋转稳定',
  };
  const data = keys.map((key, index) => {
    const row = measurements.find((item) => item.code === key);
    const score = row?.value ?? null;
    const target = row?.target ?? 2;
    return {
      name: labels[key] || row?.label || key,
      score,
      target,
      gap: score === null ? null : score - target,
      fill: colors[index % colors.length],
    };
  });
  const available = data.filter((row) => typeof row.score === 'number');
  const isPlaceholder = available.length === 0;
  const hasMissingScores = available.length < data.length;
  const chartData = data;
  const total = hasMissingScores ? null : available.reduce((sum, row) => sum + (row.score ?? 0), 0);
  const weakest = [...available]
    .sort((left, right) => (left.gap || 0) - (right.gap || 0))
    .slice(0, 2);
  const lowScoreCount = available.filter((row) => (row.score ?? 0) < 2).length;

  const status =
    total === null
      ? { label: '待评估', className: 'pending' }
      : lowScoreCount >= 2
        ? { label: '优先纠正', className: 'attention' }
        : lowScoreCount === 1 || total < 14
          ? { label: '需关注', className: 'watch' }
          : { label: '整体良好', className: 'good' };
  return (
    <div className="fms-personal-layout">
      <div className="fms-personal-chart fms-radar-redesign">
        <div className="fms-radar-heading">动作评分 · 0–3分</div>
        <div className="fms-radar-legend"><span><i />个人得分</span><span><i />达标参考</span></div>
        {isPlaceholder && <p className="analysis-empty-note">暂无FMS测试数据</p>}
          <>
            <div className="fms-radar-stage"><ResponsiveContainer width="100%" height="100%">
              <RadarChart
                data={chartData}
                outerRadius="70%"
                margin={{ top: 30, right: 48, bottom: 30, left: 48 }}
              >
                <PolarGrid gridType="circle" radialLines={true} stroke="#dce7e7" strokeWidth={1} />

                <PolarAngleAxis
                  dataKey="name"
                  tick={{
                    fontSize: 11,
                    fill: '#36545d',
                    fontWeight: 600,
                  }}
                />

                <PolarRadiusAxis
                  domain={[0, 3]}
                  allowDataOverflow
                  ticks={[0, 1, 2, 3]}
                  tickCount={4}
                  axisLine={false}
                  tick={{
                    fontSize: 10,
                    fill: '#8aa0a6',
                  }}
                />

                <Tooltip contentStyle={{ borderRadius: 12, padding: '12px 16px', border: '1px solid var(--line)', fontSize: 12 }}
                  formatter={(value, name) => [`${formatNumber(Number(value), 1)} 分`, name]}
                />

                <Radar dataKey="target" name="达标参考" stroke="#b18a42" strokeDasharray="5 4" strokeWidth={1.5} fill="transparent" fillOpacity={0} dot={false} isAnimationActive={false} />
                {!isPlaceholder && (
                  <Radar
                    dataKey="score"
                    name="个人得分"
                    stroke={hasMissingScores ? 'none' : '#3456ae'}
                    strokeWidth={3}
                    fill={hasMissingScores ? 'none' : '#3456ae'}
                    fillOpacity={0.14}
                    isAnimationActive={false}
                    activeDot={!hasMissingScores}
                    dot={({ cx, cy, value }) =>
                      typeof value === 'number' ? (
                        <circle cx={cx} cy={cy} r={4.5} fill="#fff" stroke="#3456ae" strokeWidth={2} />
                      ) : null
                    }
                  />
                )}
              </RadarChart>
            </ResponsiveContainer></div>

            <span className="visually-hidden fms-radar-center">已测 {available.length}/7 项</span>
          </>
      <div className="fms-radar-score-list" aria-label="FMS各项实际得分">
        {data.map(row => <div key={row.name}><span>{row.name}</span><strong>{row.score === null ? '—' : formatNumber(row.score, 1)}</strong></div>)}
      </div>
      </div>
      <aside className="fms-personal-summary">
        <article>
          <div className="fms-summary-top">
            <span>综合评分</span>

            <i className={`fms-status ${status.className}`}>{status.label}</i>
          </div>

          <strong>
            {total === null ? '—' : formatNumber(total, 1)}
            <small>/21</small>
          </strong>

          <em>已完成 {available.length}/7 项筛查</em>
        </article>

        <div>
          {weakest.length ? (
            weakest.map((row) => (
              <p key={row.name}>
                <b>{row.name}</b>
                <span>
                  {(row.score || 0) >= 2
                    ? '动作质量达标'
                    : `${formatNumber(row.score || 0, 1)} 分，建议优先纠正`}
                </span>
              </p>
            ))
          ) : (
            <p>
              <b>暂无测试</b>

            </p>
          )}
        </div>
      </aside>
    </div>
  );
}

export function InjuryAssessmentChart({
  injuries,
  athleteCount,
}: {
  injuries: OverviewPayload['injuries'];
  athleteCount: number;
}) {
  const meta = [
    { key: 'healthy', name: '健康', fill: '#504bc5' },
    { key: 'observation', name: '观察', fill: '#e5a72e' },
    { key: 'restricted', name: '受限', fill: '#e67c49' },
    { key: 'rehab', name: '康复', fill: '#8b6eb0' },
    { key: 'suspended', name: '停训', fill: '#d84f4f' },
  ];
  const data = meta.map((item) => ({
    ...item,
    value: injuries.filter((row) => row.status === item.key).length,
  }));
  const recorded = injuries.length;
  if (athleteCount > recorded) data[0].value += athleteCount - recorded;
  const focus = injuries.filter((row) => row.status !== 'healthy').slice(0, 4);
  const total = data.reduce((sum, row) => sum + row.value, 0);
  const chartData = total
    ? data.filter((row) => row.value > 0)
    : [];
  return (
    <div className="analysis-chart-module injury-analysis-module">
      <div className="analysis-chart-toolbar">
        <span className="analysis-caption">按每名运动员最新伤病记录统计；未录入者计入健康</span>
      </div>
      <div className="content-chart-layout training-ratio-layout injury-ratio-layout">
        <div className="content-pie training-ratio-pie">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={[{ value: 1 }]}
                tooltipType="none"
                isAnimationActive={false}
                dataKey="value"
                innerRadius={56}
                outerRadius={82}
                fill="#edf3f4"
                stroke="none"
              />
              <Pie
                data={chartData}
                dataKey="value"
                nameKey="name"
                innerRadius={57}
                outerRadius={78}
                paddingAngle={total ? 2 : 0}
                cornerRadius={5}
              >
                {chartData.map((row) => (
                  <Cell key={row.name} fill={row.fill} />
                ))}
              </Pie>
              <Tooltip
                formatter={(value, name) => [
                  `${formatNumber(Number(value))} 人 · ${percentage(Number(value), total)}%`,
                  name,
                ]}
                contentStyle={{
                  border: '1px solid #d5e3e5',
                  borderRadius: 10,
                  boxShadow: '0 10px 24px rgba(9,54,65,.12)',
                }}
              />
            </PieChart>
          </ResponsiveContainer>
          <div>
            <strong>{formatNumber(focus.length)}</strong>
            <span>重点关注</span>
          </div>
        </div>
        <div className="content-legend training-ratio-legend">
          {data.map((row) => (
            <div key={row.key}>
              <i style={{ background: row.fill }} />
              <span>{row.name}</span>
              <b>{formatNumber(row.value)}人</b>
              <strong>{percentage(row.value, total)}%</strong>
            </div>
          ))}
        </div>
      </div>
      <div className="injury-focus-list injury-focus-list-inline">
        {focus.length ? (
          focus.map((row) => (
            <div key={row.athleteId}>
              <span>
                <strong>{row.athleteName}</strong>
                <small>
                  {row.bodyPart} · {row.injuryName}
                </small>
              </span>
              <b>{row.painScore == null ? '未提供' : `${row.painScore}/10`}</b>
            </div>
          ))
        ) : (
          <p>当前无活动性损伤记录</p>
        )}
      </div>
      {!total && <p className="analysis-empty-note">当前筛选范围内暂无运动员数据</p>}
    </div>
  );
}
