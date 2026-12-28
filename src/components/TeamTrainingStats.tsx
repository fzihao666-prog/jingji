import { useEffect, useRef, useState } from 'react';
import type { EChartsOption } from 'echarts';
import { api } from '../api';
import { EChart } from './EChart';
import { ChartCard, ContentState, SectionHeader } from './PageLayout';
import {
  type TeamTrainingBoard,
  type TeamTrainingBoardGroup,
  type TeamTrainingPeriod,
} from '../../shared/team-training-stats';
import type { Project } from '../types';
import './TeamTrainingStats.css';

const numberFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const show = (value: number | null | undefined) =>
  value == null ? '—' : numberFormat.format(value);
const labelFor = (date: string, year: boolean) =>
  year ? `${Number(date.slice(5, 7))} 月` : date.slice(5);
const ratioColor = (name: string) =>
  name === '未分类' ? '#737e88' : name === '主课' || name === '水上' ? '#176f7f' : '#be7329';

const weekday = new Intl.DateTimeFormat('zh-CN', { weekday: 'short', timeZone: 'UTC' });
const weekLabel = (date: string) => weekday.format(new Date(`${date}T00:00:00Z`));
const percent = (value: number | null | undefined) => (value == null ? '—' : `${show(value)}%`);

function VolumeChart({
  stats,
  period,
  metric,
  unit,
  title,
}: {
  stats: TeamTrainingBoard;
  period: TeamTrainingPeriod;
  metric: 'minutes' | 'distance';
  unit: string;
  title: string;
}) {
  const option: EChartsOption = {
    animation: false,
    tooltip: { trigger: 'axis', renderMode: 'richText' },
    grid: { left: 48, right: 16, top: 30, bottom: 32 },
    xAxis: {
      type: 'category',
      data: stats.buckets.map(({ start }) => (period === 'year' ? start.slice(0, 7) : start)),
      axisLabel: {
        hideOverlap: true,
        formatter: (value: string) =>
          period === 'week' ? weekLabel(value) : labelFor(value, period === 'year'),
      },
    },
    yAxis: { type: 'value', name: unit, min: 0 },
    series: [
      {
        type: 'bar',
        name: `${title}（${unit}）`,
        data: stats.buckets.map((bucket) => bucket[metric]),
        barMaxWidth: 32,
        barMinHeight: 2,
        itemStyle: {
          color: metric === 'minutes' ? '#2458a6' : '#b44716',
          borderRadius: [4, 4, 0, 0],
        },
        label: { show: period === 'week', position: 'top' },
      },
    ],
  };
  return (
    <section className="team-training-volume-chart" aria-label={title}>
      <EChart
        option={option}
        isPlaceholder={stats.totals[metric] === null}
        label={title + '，分项数值见具体训练统计'}
      />
    </section>
  );
}

function Donut({
  title,
  groups,
  colors,
  total,
  showLegend = true,
}: {
  title: string;
  groups: TeamTrainingBoardGroup[];
  colors: string[];
  total: number | null | undefined;
  showLegend?: boolean;
}) {
  return (
    <div className="team-training-donut-layout">
      {total ? (
        <div className="team-training-donut">
          <EChart
            label={title}
            option={{
              animation: false,
              color: colors,
              tooltip: {
                trigger: 'item',
                renderMode: 'richText',
                formatter: '{b}：{c} min（{d}%）',
              },
              series: [
                {
                  type: 'pie',
                  radius: ['58%', '84%'],
                  label: { show: false },
                  itemStyle: { borderColor: '#fff', borderWidth: 2 },
                  data: groups.flatMap((group, index) =>
                    group.value > 0 ? [{ ...group, itemStyle: { color: colors[index] } }] : []
                  ),
                },
              ],
            }}
          />
          <div className="team-training-donut-total" aria-hidden="true">
            <strong>{show(total)}</strong>
            <span className="team-training-donut-unit">min</span>
          </div>
        </div>
      ) : (
        <div className="board-empty-ring">{total === 0 ? '0 min' : '—'}</div>
      )}
      {showLegend && groups.length > 0 && (
        <ul className="team-training-ratio-legend" aria-label={`${title}图例`}>
          {groups.map(({ name, value, percentage }, index) => (
            <li key={name}>
              <span>
                <i style={{ background: colors[index] }} aria-hidden="true" />
                {name}
              </span>
              <strong>{show(value)} min</strong>
              <span className="team-training-legend-share">{percent(percentage)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RatioChart({
  title,
  groups,
  total,
}: {
  title: string;
  groups: TeamTrainingBoardGroup[];
  total: number | null;
}) {
  return (
    <ChartCard title={title} className="team-training-chart team-training-ratio">
      <Donut
        title={title}
        groups={groups}
        colors={groups.map(({ name }) => ratioColor(name))}
        total={total}
      />
    </ChartCard>
  );
}

const analysisPalettes = [
  ['#2458a6', '#167381', '#387c68', '#5d5fa3', '#427ca9', '#536171'],
  ['#b44716', '#9a4d70', '#75599a', '#ac6542', '#996334', '#536171'],
];

function TimeAnalysis({
  group,
  index,
  water,
}: {
  group: TeamTrainingBoard['timeAnalysis'][number];
  index: number;
  water: boolean;
}) {
  const maximum = Math.max(0, ...group.points.map(({ value }) => value));
  const palette = analysisPalettes[index % analysisPalettes.length];
  const colors = group.points.map((_, i) => palette[i % palette.length]);
  return (
    <ChartCard title={`${group.title}（min）`} className="team-training-chart">
      {group.points.length === 0 ? (
        <p>此周期暂无该类训练时长。</p>
      ) : (
        <div className={water ? 'team-training-analysis-grid' : ''}>
          <ul className="team-training-bars">
            {group.points.map(({ name, value, percentage }, i) => (
              <li key={name}>
                <span>{name}</span>
                <strong>
                  {show(value)} min · {percent(percentage)}
                </strong>
                <span className="team-training-bar-track" aria-hidden="true">
                  <i
                    style={{
                      width: maximum ? `${(value / maximum) * 100}%` : '0%',
                      background: colors[i],
                    }}
                  />
                </span>
              </li>
            ))}
          </ul>
          {water && (
            <Donut
              title={`${group.title}分项占比`}
              groups={group.points}
              colors={colors}
              total={group.total}
              showLegend={false}
            />
          )}
        </div>
      )}
    </ChartCard>
  );
}

function TrainingDetails({
  stats,
  period,
}: {
  stats: TeamTrainingBoard;
  period: TeamTrainingPeriod;
}) {
  const totals = stats.details.filter(({ total }) => total !== null);
  const raw = stats.details.filter(({ total }) => total === null);
  const [showRaw, setShowRaw] = useState(totals.length === 0 && raw.length > 0);
  const [page, setPage] = useState(0);
  const rows = showRaw ? raw : totals;
  const dates = showRaw
    ? [...new Set(raw.flatMap(({ values }) => Object.keys(values)))].sort()
    : stats.buckets.map(({ start }) => start);
  const size = showRaw || period !== 'year' ? 7 : 12;
  const visible = dates.slice(page * size, (page + 1) * size);
  const year = period === 'year' && !showRaw;
  const rowGroups = stats.waterProject
    ? [
        { name: '水上', rows: rows.filter(({ waterGroup }) => waterGroup === 'water') },
        { name: '陆上', rows: rows.filter(({ waterGroup }) => waterGroup === 'land') },
        { name: '未分类', rows: rows.filter(({ waterGroup }) => !waterGroup) },
      ].filter((group) => group.rows.length)
    : [{ name: '', rows }];
  return (
    <ChartCard title="具体训练统计" className="team-training-chart">
      {totals.length > 0 && raw.length > 0 && (
        <label className="team-training-controls">
          <span>数值类型</span>
          <select
            value={showRaw ? 'raw' : 'total'}
            onChange={(event) => {
              setShowRaw(event.target.value === 'raw');
              setPage(0);
            }}
          >
            <option value="total">训练时长与距离</option>
            <option value="raw">其他单位的每日原值</option>
          </select>
        </label>
      )}
      {showRaw && <p>按日显示原值。</p>}
      <div
        className="team-training-table-scroll"
        tabIndex={0}
        role="region"
        aria-label="具体训练统计，可横向滚动"
      >
        <table aria-label="具体训练统计">
          <thead>
            <tr>
              <th scope="col">分项 · 单位</th>
              {visible.map((date) => (
                <th key={date} scope="col" title={date}>
                  {period === 'week' ? weekLabel(date) : labelFor(date, year)}
                </th>
              ))}
              {!showRaw && <th scope="col">周期合计</th>}
            </tr>
          </thead>
          {!rows.length && (
            <tbody>
              {['时长 · min', '距离 · km'].map((label) => (
                <tr key={label}>
                  <th>{label}</th>
                  {visible.map((d) => (
                    <td key={d}>—</td>
                  ))}
                  <td>—</td>
                </tr>
              ))}
            </tbody>
          )}
          {rowGroups.map((group) => (
            <tbody key={group.name}>
              {group.name && (
                <tr className="team-training-table-group">
                  <th scope="rowgroup">{group.name}</th>
                  <td colSpan={visible.length + Number(!showRaw)} />
                </tr>
              )}
              {group.rows.map((row) => (
                <tr key={JSON.stringify([row.category, row.unit])}>
                  <th scope="row">
                    {row.category} · {row.unit}
                  </th>
                  {visible.map((date) => (
                    <td key={date}>{show(row.values[date])}</td>
                  ))}
                  {!showRaw && <td>{show(row.total)}</td>}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      {dates.length > size && (
        <div className="team-training-controls">
          <button
            type="button"
            className="secondary-button"
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
          >
            前一段
          </button>
          <span>
            {visible[0]} 至 {visible.at(-1)}
          </span>
          <button
            type="button"
            className="secondary-button"
            disabled={(page + 1) * size >= dates.length}
            onClick={() => setPage(page + 1)}
          >
            后一段
          </button>
        </div>
      )}
    </ChartCard>
  );
}

function TrainingBoard({
  stats,
  period,
}: {
  stats: TeamTrainingBoard;
  period: TeamTrainingPeriod;
}) {
  const [metric, setMetric] = useState<'minutes' | 'distance'>(
    stats.totals.minutes === null && stats.totals.distance !== null ? 'distance' : 'minutes'
  );
  const summary = [
    { name: '总训练时长', value: stats.totals.minutes, unit: 'min' },
    ...(stats.waterProject
      ? ['水上', '陆上'].map((name) => ({
          name,
          value: stats.waterRatio.find((group) => group.name === name)?.value,
          unit: 'min',
        }))
      : [{ name: '总训练距离', value: stats.totals.distance, unit: 'km' }]),
  ];
  return (
    <>
      <dl className="team-training-kpis">
        {summary.map(({ name, value, unit }) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>
              {show(value)} <small className="team-training-kpi-unit">{unit}</small>
            </dd>
          </div>
        ))}
      </dl>
      <div
        className={`team-training-overview ${stats.waterProject ? 'team-training-overview-water' : ''}`}
      >
        <ChartCard title="训练量统计" className="team-training-chart">
          <div className="team-training-metric-switch" aria-label="训练量指标">
            <button
              type="button"
              className="secondary-button"
              aria-pressed={metric === 'minutes'}
              onClick={() => setMetric('minutes')}
            >
              训练时长
            </button>
            <button
              type="button"
              className="secondary-button"
              aria-pressed={metric === 'distance'}
              onClick={() => setMetric('distance')}
            >
              训练距离
            </button>
          </div>
          {metric === 'minutes' ? (
            <VolumeChart
              stats={stats}
              period={period}
              metric="minutes"
              unit="min"
              title="训练时长"
            />
          ) : (
            <VolumeChart
              stats={stats}
              period={period}
              metric="distance"
              unit="km"
              title="训练距离"
            />
          )}
        </ChartCard>
        <RatioChart title="主辅训练比例" groups={stats.lessonRatio} total={stats.totals.minutes} />
        {stats.waterProject && (
          <RatioChart title="水陆训练比例" groups={stats.waterRatio} total={stats.totals.minutes} />
        )}
      </div>
      <details>
        <summary>训练时间分项</summary>
        {stats.timeAnalysis.map((group, index) => (
          <TimeAnalysis key={group.title} group={group} index={index} water={stats.waterProject} />
        ))}
      </details>
      <TrainingDetails stats={stats} period={period} />
    </>
  );
}

export function TeamTrainingStats({
  project,
  teamId: selectedId,
  date,
  period,
  focusOnOpen,
}: {
  project: Project;
  teamId: number | null;
  date: string;
  period: TeamTrainingPeriod;
  focusOnOpen: boolean;
}) {
  const section = useRef<HTMLElement>(null);
  const positioned = useRef(false);
  useEffect(() => {
    if (!focusOnOpen || positioned.current) return;
    positioned.current = true;
    section.current?.scrollIntoView({ block: 'start' });
    section.current?.focus({ preventScroll: true });
  }, [focusOnOpen]);
  const [state, setState] = useState<{
    key: string;
    data?: TeamTrainingBoard;
    error?: string;
  }>({ key: '' });
  const [reload, setReload] = useState(0);
  const key = [project, selectedId, period, date, reload].join(':');
  const data = state.key === key ? state.data : undefined;
  useEffect(() => {
    if (selectedId === null) return;
    const controller = new AbortController();
    api
      .teamTrainingStats(project, selectedId, period, date || undefined, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setState({ key, data });
      })
      .catch((failure) => {
        if (!controller.signal.aborted)
          setState({ key, error: failure instanceof Error ? failure.message : '统计读取失败。' });
      });
    return () => controller.abort();
  }, [project, selectedId, period, date, key]);

  return (
    <section
      id="team-training-statistics"
      className="team-training-module"
      ref={section}
      tabIndex={-1}
    >
      <SectionHeader title="周训练数据看板" />
      {selectedId === null ? (
        <ContentState kind="empty" title="请选择队伍" />
      ) : state.key === key && state.error ? (
        <ContentState
          kind="error"
          title={state.error}
          action={
            <button
              className="secondary-button"
              type="button"
              onClick={() => setReload((n) => n + 1)}
            >
              重试
            </button>
          }
        />
      ) : data ? (
        <TrainingBoard key={key} stats={data} period={period} />
      ) : (
        <ContentState kind="loading" title="正在读取队伍统计" />
      )}
    </section>
  );
}
