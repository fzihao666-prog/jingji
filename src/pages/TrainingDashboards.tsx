import { latestStrengthMetricTests } from '../components/strength-test-samples';
import { metricAppliesToProject } from '../../shared/import-metric-choice';
import { StrengthSessionAnalysis, strengthSessionSummary } from '../components/StrengthSessionAnalysis';
import { Activity, Check, ChevronDown, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../api';
import { PhysicalChampionModel } from '../components/PhysicalChampionModel';
import { PhysicalTestModule } from '../components/PhysicalTestModule';
import { TREND_CONNECTS_NULLS } from '../components/trend-connection';
import { filterAnalysisAthletes } from '../../shared/athlete-analysis-filter';
import {
  AppCard,
  ChartCard,
  ContentState,
  PageContainer,
  PageHeader,
  SectionHeader,
} from '../components/PageLayout';
import type {
  Athlete,
  Project,
  StrengthTest,
  StrengthTrainingSession,
} from '../types';
import { formatNumber } from '../utils';
import { STRENGTH_METRICS, type StrengthMetricKey } from '../../shared/strength-model';
import '../components/EChart.css';
import {
  STRENGTH_CONTENT_ANALYSIS_CATEGORIES,
  inferStrengthContentAnalysisCategory,
} from '../../shared/strength-training';
import '../pages/SpecialTrainingPage.css';
import './StrengthOverview.css';
import { useStrengthOverviewCalendar } from './StrengthOverviewCalendar';
import { StrengthDayStatusPanel, useStrengthDayStatuses } from './StrengthDayStatusPanel';
import { StrengthPeriodSummary } from './StrengthPeriodSummary';

const strengthTooltipStyle = {
  borderRadius: 12, border: '1px solid var(--line)', padding: '12px 16px',
  background: 'var(--surface, white)', color: 'var(--ink)', fontSize: 12,
  boxShadow: '0 8px 24px rgb(18 61 74 / 12%)', lineHeight: 1.8,
};

type CurrentMetric = {
  key: StrengthMetricKey;
  label: string;
  unit: string;
  value: number;
  score: number | null;
  sampleCount: number;
};
type ScopedStrengthSession = StrengthTrainingSession & { athleteId: number };

type StrengthProps = {
  renderFilters: (scopeFilters: ReactNode) => ReactNode;
  teamId?: number | null;
  athletes: Athlete[];
  project: Project;
  canEditDailyStatus?: boolean;
};

function configuredMetrics(project: Project) {
  return STRENGTH_METRICS.filter((metric) => metricAppliesToProject(metric, project));
}

function metricsFromTests(tests: StrengthTest[], project: Project) {
  return configuredMetrics(project).flatMap((definition) => {
    const rows = latestStrengthMetricTests(tests, definition.key).map((test) => ({
      value: Number(test.metrics[definition.key]),
      target: test.targets[definition.key],
    }));
    if (!rows.length) return [];
    const values = rows.map((row) => row.value);
    const paired = rows.filter((row) => typeof row.target === 'number' && Number.isFinite(row.target) && row.target > 0);
    const score = paired.length
      ? paired.reduce((sum, row) => sum + row.value / Number(row.target) * 100, 0) / paired.length
      : null;
    return [
      {
        key: definition.key,
        label: definition.label,
        unit: definition.unit,
        value: values.reduce((sum, value) => sum + value, 0) / values.length,
        sampleCount: values.length,
        score,
      },
    ];
  });
}

function PhysicalCoreMetrics({
  sessions,
  athleteId,
}: {
  sessions: ScopedStrengthSession[];
  athleteId: number | null;
}) {
  const summary = strengthSessionSummary(sessions);
  const durations = sessions.filter((session) => session.durationReported !== false);
  const participants = new Set(sessions.map((session) => session.athleteId)).size;
  const cards: Array<[string, string | number, string, string]> = [
    ['累计体能训练时长', durations.length ? formatNumber(durations.reduce((sum, session) => sum + session.durationMin, 0) / 60, 1) : '—', 'h', '按当前周期已记录时长汇总'],
    ['累计训练负荷', summary.load === null ? '—' : formatNumber(summary.load), 'AU', '按当前周期有效 SRPE 汇总'],
    ['平均 RPE', summary.rpe === null ? '—' : formatNumber(summary.rpe, 1), '分', '按当前周期有效 RPE 取平均'],
    ['训练参与人数', participants, '人', athleteId ? '当前运动员' : '当前周期有训练记录的运动员'],
  ];
  // 测试结果在下方测试模块展示，顶部集中呈现训练投入。
  return (
    <section className="training-dashboard-metrics physical-core-metrics">
      {cards.map(([label, value, unit, note]) => (
        <AppCard key={label} variant="compact" className="training-dashboard-metric">
          <span className="strength-metric-heading">{label}</span>
          <strong>
            {value}
            <small>{unit}</small>
          </strong>
          <em>{note}</em>
        </AppCard>
      ))}
    </section>
  );
}

function AbilityProfile({
  metrics,
  athleteId,
}: {
  metrics: CurrentMetric[];
  athleteId: number | null;
}) {
  const ordered = metrics.flatMap((metric) =>
    metric.score === null ? [] : [{ ...metric, score: metric.score }]
  ).sort((a, b) => b.score - a.score);
  return (
    <div className="physical-ability-profile">
      {!metrics.length && <span className="app-chart-example">当前周期暂无体能测试</span>}
      <div className="physical-radar">
        {metrics.map((metric, index) => (
          <div
            key={metric.key}
            style={
              {
                '--profile-score': `${metric.score === null ? 0 : Math.min(metric.score, 100)}%`,
                '--profile-color': [
                  '#0d9488',
                  '#3b82f6',
                  '#f59e0b',
                  '#8b5cf6',
                  '#ef6b5b',
                  '#22a06b',
                ][index % 6],
              } as CSSProperties
            }
          >
            <span>{metric.label}</span>
            <strong title={athleteId ? undefined : `${metric.sampleCount} 人实测`}>{formatNumber(metric.value, 1)} {metric.unit}</strong>
            {metric.score !== null && (
              <>
                <i aria-hidden="true"><b /></i>
                <strong>{formatNumber(metric.score, 0)}%</strong>
              </>
            )}
          </div>
        ))}
      </div>
      <aside>
        {ordered.length ? <>
        <span>{athleteId ? '按个人目标计算' : '仅汇总已有对应目标的运动员达成率'}</span>
        <h3>{athleteId ? '个人能力摘要' : '团队能力摘要'}</h3>
        <p>
          <b>相对达成</b>
          {ordered.slice(0, 2).map((metric) => (
            <em key={metric.key}>
              {metric.label} · {formatNumber(metric.score, 0)}%
            </em>
          ))}
        </p>
        <p>
          <b>优先关注</b>
          {ordered
            .slice(-2)
            .reverse()
            .map((metric) => (
              <em key={metric.key}>
                {metric.label} · {formatNumber(metric.score, 0)}%
              </em>
            ))}
        </p>
        </> : <p>{metrics.length ? '已展示实测成绩，填写目标后可查看达成率。' : '调整日期范围可查看其他周期。'}</p>}
      </aside>
    </div>
  );
}

function MetricTrend({
  tests,
  metrics,
  athleteId,
}: {
  tests: StrengthTest[];
  metrics: CurrentMetric[];
  athleteId: number | null;
}) {
  const [selected, setSelected] = useState<StrengthMetricKey | ''>('');
  const metricKey = metrics.some((metric) => metric.key === selected) ? selected : metrics[0]?.key ?? STRENGTH_METRICS[0].key;
  const definition = STRENGTH_METRICS.find((metric) => metric.key === metricKey);
  const raw = [...tests]
    .sort((a, b) => a.testDate.localeCompare(b.testDate))
    .map((test) => {
      const measured = test.metrics[metricKey as StrengthMetricKey];
      return { date: test.testDate, value: typeof measured === 'number' && Number.isFinite(measured) ? measured : null };
    });
  const data = athleteId
    ? raw
    : [...new Set(raw.map((item) => item.date))].map((date) => {
        const values = raw.filter((item) => item.date === date).flatMap((item) => item.value === null ? [] : [item.value]);
        return { date, value: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null };
      });
  const values = data.flatMap((item) => item.value === null ? [] : [item.value]);
  const best = values.length ? Math.max(...values) : null;
  const isPlaceholder = values.length === 0;
  const chartData = data.length ? data : [{ date: '', value: null }];
  return (
    <div className="physical-trend">
      <label>
        指标
        <select
          value={metricKey}
          onChange={(event) => setSelected(event.target.value as StrengthMetricKey)}
        >
          {(metrics.length ? metrics : STRENGTH_METRICS.slice(0, 1)).map((metric) => (
            <option key={metric.key} value={metric.key}>
              {metric.label}
            </option>
          ))}
        </select>
      </label>
      {isPlaceholder && <p className="app-chart-example">暂无真实体能测试趋势</p>}
      <div className="physical-chart-canvas">
        {(
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 18, right: 18, left: -12, bottom: 0 }}>
              <CartesianGrid stroke="var(--line)" strokeDasharray="3 6" vertical={false} />
              <XAxis
                dataKey="date"
                tick={{ fontSize: 11, fill: 'var(--muted)' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                allowDataOverflow={isPlaceholder}
                domain={isPlaceholder ? [0, 1] : undefined}
                ticks={isPlaceholder ? [0, 0.25, 0.5, 0.75, 1] : undefined}
                tick={{ fontSize: 11, fill: 'var(--muted)' }}
                axisLine={false}
                tickLine={false}
                unit={definition?.unit}
              />
              <Tooltip contentStyle={strengthTooltipStyle}
                labelFormatter={(label) => `${label}`}
                formatter={(value) => [
                  `${formatNumber(Number(value), 1)} ${definition?.unit || ''}`,
                  definition?.label || '测试值',
                ]}
              />
              {athleteId && best !== null && <ReferenceLine
                y={best ?? undefined}
                stroke="#f59e0b"
                strokeDasharray="4 3"
                label={{ value: 'PB', position: 'right', fontSize: 10, fill: '#b7791f' }}
              />}
              <Line
                type="monotone"
                dataKey="value"
                name={definition?.label || '测试值'}
                stroke="var(--teal)"
                strokeWidth={3}
                activeDot={{ r: 6, strokeWidth: 3 }}
                dot={{ r: 3, fill: '#fff', strokeWidth: 2 }}
                connectNulls={TREND_CONNECTS_NULLS}
              />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
      {isPlaceholder && <p className="app-chart-example-note">PB 仅根据真实测试显示。</p>}
    </div>
  );
}

function TrainingStructure({ sessions }: { sessions: StrengthTrainingSession[] }) {
  const recordedSets = sessions.flatMap((session) => session.sets.map((set) => ({ session, set })));
  const items = STRENGTH_CONTENT_ANALYSIS_CATEGORIES.map((name) => ({
    name,
    value: recordedSets.filter(
      ({ session, set }) =>
        inferStrengthContentAnalysisCategory({
          sessionLabel: session.sessionLabel,
          trainingType: session.trainingType,
          structureType: session.structureType,
          exerciseName: set.exerciseName,
          trainingCategory: set.trainingCategory,
        }) === name
    ).length,
  }));
  const total = items.reduce((sum, item) => sum + item.value, 0);
  const displayItems = items;
  const displayTotal = total || 1;
  return (
    <div className="physical-structure">
      {!total && <p className="app-chart-example">暂无数据</p>}
      <div className="physical-structure-bar">
        {displayItems
          .filter((item) => item.value)
          .map((item, index) => (
            <i
              key={item.name}
              style={{
                width: `${(item.value / displayTotal) * 100}%`,
                background: [
                  '#0d9488',
                  '#3b82f6',
                  '#8b5cf6',
                  '#f59e0b',
                  '#ef6b5b',
                  '#22a06b',
                  '#64748b',
                  '#16a3b6',
                ][index],
              }}
              title={`${item.name}：${item.value} 项`}
            />
          ))}
      </div>
      {displayItems
        .map((item) => (
          <div key={item.name}>
            <span>{item.name}</span>
            <b>{total ? `${item.value} 项` : '—'}</b>
            <strong>{total ? `${formatNumber((item.value / displayTotal) * 100, 1)}%` : '—'}</strong>
          </div>
        ))}
      <small>{total ? '统计口径：当前筛选范围内已记录的训练项次数。' : '暂无真实训练项，暂不计算占比。'}</small>
    </div>
  );
}

function TrainingLoadTrend({ sessions }: { sessions: StrengthTrainingSession[] }) {
  const data = [
    ...new Map(sessions.map((session) => [session.trainingDate, session.trainingDate])).keys(),
  ]
    .sort()
    .map((date) => {
      const items = sessions.filter((session) => session.trainingDate === date);
      const loads = items.filter((item) => item.srpe != null);
      const durations = items.filter((item) => item.durationReported !== false);
      return {
        date,
        duration: durations.length ? durations.reduce((sum, item) => sum + item.durationMin, 0) : null,
        load: loads.length ? loads.reduce((sum, item) => sum + (item.srpe ?? 0), 0) : null,
      };
    });
  const isPlaceholder = data.length === 0;
  const hasLoad = data.some((item) => item.load !== null);
  const chartData: Array<{ date: string; duration: number | null; load: number | null }> = data.length
    ? data
    : [{ date: '', duration: null, load: null }];
  return (
    <div className="physical-chart-canvas">
      {isPlaceholder && <span className="app-chart-example">暂无数据</span>}
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={chartData} margin={{ top: 18, right: 18, left: -12, bottom: 0 }}>
          <CartesianGrid yAxisId="duration" stroke="var(--line)" strokeDasharray="3 6" vertical={false} />
          <XAxis
            dataKey="date"
            tick={{ fontSize: 11, fill: 'var(--muted)' }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            allowDataOverflow={isPlaceholder}
            domain={isPlaceholder ? [0, 1] : undefined}
            ticks={isPlaceholder ? [0, 0.25, 0.5, 0.75, 1] : undefined}
            yAxisId="duration"
            tick={{ fontSize: 11, fill: 'var(--muted)' }}
            axisLine={false}
            tickLine={false}
            unit=" min"
          />
          <YAxis
            allowDataOverflow={!hasLoad}
            domain={!hasLoad ? [0, 1] : undefined}
            ticks={!hasLoad ? [0, 0.25, 0.5, 0.75, 1] : undefined}
            yAxisId="load"
            orientation="right"
            tick={{ fontSize: 11, fill: 'var(--muted)' }}
            axisLine={false}
            tickLine={false}
            unit=" AU"
          />
          <Legend verticalAlign="top" iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, paddingBottom: 12 }} />
          <Tooltip contentStyle={strengthTooltipStyle} cursor={{ fill: 'var(--line)', fillOpacity: 0.25 }} labelFormatter={(label) => `${label}`} />
          <Bar
            yAxisId="duration"
            dataKey="duration"
            name="训练时长 min"
            fill="var(--teal)"
            fillOpacity={0.75}
            radius={[6, 6, 0, 0]}
            maxBarSize={28}
          />
          <Line
            yAxisId="load"
            type="monotone"
            dataKey="load"
            name="SRPE 训练负荷 AU"
            stroke="var(--amber)"
            strokeWidth={3}
            dot={{ r: 3, fill: 'var(--surface, white)', strokeWidth: 2 }}
            activeDot={{ r: 6 }}
            connectNulls={TREND_CONNECTS_NULLS}
          />
        </ComposedChart>
      </ResponsiveContainer>
      {isPlaceholder && <p className="app-chart-example-note">暂无当前周期真实数据</p>}
    </div>
  );
}

export function StrengthTrainingDashboard({
  renderFilters,
  teamId,
  athletes,
  project,
  canEditDailyStatus = false,
}: StrengthProps) {
  const { date, from, to, period, chooseDate, toolbar, renderCalendar, calendarFrom, calendarTo } = useStrengthOverviewCalendar();
  const trainingTitle = period === 'week' ? '当周训练' : period === 'month' ? '当月训练' : '当日训练';
  const trainingDateLabel = period === 'day' ? date : `${from} 至 ${to}`;
  const [selection, setSelection] = useState<{ project: Project; teamId: number | null | undefined; athleteId: number } | null>(null);
  const [query, setQuery] = useState('');
  const athleteMenu = useRef<HTMLDetailsElement>(null);
  const athleteSearch = useRef<HTMLInputElement>(null);
  useEffect(() => {
    function dismissOutside(event: PointerEvent) {
      const menu = athleteMenu.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) {
        menu.open = false;
        setQuery('');
      }
    }
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, []);
  const selectedAthlete = teamId != null && selection?.project === project && selection.teamId === teamId
    ? athletes.find((athlete) => athlete.id === selection.athleteId)
    : undefined;
  const athleteId = selectedAthlete?.id ?? null;
  const dailyStatus = useStrengthDayStatuses(athleteId, project, calendarFrom, calendarTo);
  const athleteOptions = filterAnalysisAthletes(teamId == null ? [] : athletes, query);
  useEffect(() => {
    setSelection(null);
    setQuery('');
  }, [project, teamId]);

  function closeAthleteMenu(returnFocus = false) {
    if (!athleteMenu.current?.open) return;
    athleteMenu.current.open = false;
    setQuery('');
    if (returnFocus) athleteMenu.current.querySelector('summary')?.focus();
  }

  function chooseAthlete(id: number | null) {
    setSelection(id === null ? null : { project, teamId, athleteId: id });
    closeAthleteMenu(true);
  }
  const [sessions, setSessions] = useState<ScopedStrengthSession[]>([]);
  const [tests, setTests] = useState<StrengthTest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [factsRevision, setFactsRevision] = useState(0);
  const athleteKey = athletes.map((item) => item.id).join(',');
  useEffect(() => {
    let ignored = false;
    setLoading(true);
    setError(false);
    const athleteIds = athleteKey ? athleteKey.split(',').map(Number) : [];
    api.strengthDashboardData(athleteIds, from, to)
      .then((result) => {
        if (!ignored) {
          setSessions(result.sessions);
          setTests(result.tests);
        }
      })
      .catch(() => {
        if (!ignored) {
          setError(true);
          setSessions([]);
          setTests([]);
        }
      })
      .finally(() => {
        if (!ignored) setLoading(false);
      });
    return () => {
      ignored = true;
    };
  }, [athleteKey, from, to, factsRevision]);
  const periodSessions = useMemo(
    () => sessions.filter((item) => item.trainingDate >= from && item.trainingDate <= to),
    [sessions, from, to]
  );
  const periodTests = useMemo(
    () => tests.filter((test) => test.testDate >= from && test.testDate <= to),
    [tests, from, to]
  );
  const selectedTests = useMemo(
    () => (athleteId ? periodTests.filter((test) => test.athleteId === athleteId) : periodTests),
    [athleteId, periodTests]
  );
  const analysisSessions = useMemo(
    () => (athleteId ? periodSessions.filter((session) => session.athleteId === athleteId) : periodSessions),
    [athleteId, periodSessions]
  );
  const displayMetrics = useMemo(
    () => metricsFromTests(selectedTests, project),
    [selectedTests, project]
  );
  return (
    <PageContainer className="professional-overview training-dashboard-page strength-dashboard-page">
      <PageHeader variant="dashboard" className="overview-page-heading" title="体能训练" />
      <div className="strength-overview-fixed">
        <div className="app-page-header-filters strength-overview-filters">
          {renderFilters(
          <>
            <details
              ref={athleteMenu}
              className="strength-overview-athlete-filter"
              onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) closeAthleteMenu(); }}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && athleteMenu.current?.open) {
                  event.preventDefault();
                  closeAthleteMenu(true);
                }
              }}
            >
              <summary className="project-select-trigger">
                运动员：{selectedAthlete?.name ?? '全部运动员'}
                <ChevronDown size={14} aria-hidden="true" />
              </summary>
              <div className="strength-overview-athlete-options">
                <div className="strength-athlete-search">
                  <Search size={17} aria-hidden="true" />
                  <input ref={athleteSearch} type="search" aria-label="搜索运动员" value={query}
                    onChange={(event) => setQuery(event.target.value)} placeholder="姓名、编号、队伍或小项" />
                  {query && <button type="button" aria-label="清空搜索" onClick={() => {
                    athleteSearch.current?.focus();
                    setQuery('');
                  }}><X size={16} aria-hidden="true" /></button>}
                </div>
                <div className="strength-athlete-results">
                  <button type="button" className="strength-athlete-option" aria-pressed={athleteId === null} onClick={() => chooseAthlete(null)}>
                    <strong>全部运动员</strong>{athleteId === null && <Check size={16} aria-hidden="true" />}
                  </button>
                  {athleteOptions.map((athlete) => (
                    <button key={athlete.id} type="button" className="strength-athlete-option" aria-pressed={athlete.id === athleteId} onClick={() => chooseAthlete(athlete.id)}>
                      <strong>{athlete.name}</strong>
                      <small>{[athlete.athleteNumber, athlete.team].filter(Boolean).join(' · ')}</small>
                      {athlete.id === athleteId && <Check size={16} aria-hidden="true" />}
                    </button>
                  ))}
                  {!athleteOptions.length && <p role="status">{teamId == null ? '请先选择队伍。' : '当前范围内没有匹配的运动员。'}</p>}
                </div>
              </div>
            </details>
            {toolbar}
          </>
          )}
        </div>
        {renderCalendar(dailyStatus.result?.days ?? null)}
      </div>

        <StrengthPeriodSummary key={`${project}:${teamId}:${athleteId}:${from}:${to}`}
          project={project} teamId={teamId ?? null} athleteId={athleteId} athletes={athletes} from={from} to={to}
          showPeriod={period !== 'day'} revision={factsRevision}
          overview={loading ? (
        <ContentState
          kind="loading"
          title="正在同步体能训练数据"
          icon={<Activity className="spin" />}
        />
      ) : error ? (
        <ContentState kind="error" title="体能训练数据加载失败" description="请刷新页面重试。" />
      ) : (
          <>
            <SectionHeader
              title="整体体能指标概览"
              description={
                athleteId
                  ? '当前运动员在所选周期内的体能训练汇总'
                  : '当前项目、权限与组织范围内的整体体能训练数据'
              }
            />
            <PhysicalCoreMetrics
              sessions={analysisSessions}
              athleteId={athleteId}
            />
          </>
      )}
          onSelect={(day, memberId) => {
            chooseDate(day);
            if (memberId !== undefined) chooseAthlete(memberId);
          }}>
      {teamId == null ? (
        <ChartCard title={trainingTitle} variant="compact"><p>请先选择队伍</p></ChartCard>
      ) : selectedAthlete ? (
        <StrengthDayStatusPanel
          title={trainingTitle}
          dateLabel={trainingDateLabel}
          key={`${project}:${selectedAthlete.id}:${date}`}
          athleteId={selectedAthlete.id}
          name={selectedAthlete.name}
          project={project}
          date={date}
          canEdit={canEditDailyStatus}
          canEditStatus={canEditDailyStatus && period === 'day'}
          days={dailyStatus.result?.days}
          loadError={dailyStatus.result?.error}
          refresh={() => {
            dailyStatus.refresh();
            setFactsRevision((value) => value + 1);
          }}
        />
      ) : (
        <ChartCard title={trainingTitle} description={<>
          <span className="strength-training-period">{trainingDateLabel}</span>
          {athletes[0]?.team && ` · ${athletes[0].team}`}
        </>} variant="compact">
          {athletes.length === 0 && <p>当前队伍暂无可查看的运动员。</p>}
        </ChartCard>
      )}

      </StrengthPeriodSummary>

      <hr className="strength-overview-divider" aria-label="体能训练数据分析" />

      {!loading && !error && (
        <>
          <section className="training-dashboard-grid physical-dashboard-grid">
            <ChartCard
              title={athleteId ? '体能能力画像' : '团队体能能力画像'}
              description={
                athleteId ? '各指标最近有效实测与目标达成率' : '各指标按每名运动员最近有效实测汇总'
              }
              className="dashboard-span-5"
            >
              <AbilityProfile metrics={displayMetrics} athleteId={athleteId} />
            </ChartCard>
            <ChartCard
              title={athleteId ? '关键体能指标趋势' : '关键体能指标整体趋势'}
              description={
                athleteId ? '单指标展示，标记个人历史最佳值' : '单指标展示，按测试日期汇总团队均值'
              }
              className="dashboard-span-7"
            >
              <MetricTrend tests={selectedTests} metrics={displayMetrics} athleteId={athleteId} />
            </ChartCard>
            <ChartCard
              title="体能训练结构"
              description="100% 堆叠比例 · 按当前范围内已记录训练项次数"
              className="dashboard-span-5"
            >
              <TrainingStructure sessions={analysisSessions} />
            </ChartCard>
            <ChartCard
              title="体能训练量趋势"
              description="柱状为总训练时长；折线为已有 SRPE 训练负荷"
              className="dashboard-span-7"
            >
              <TrainingLoadTrend sessions={analysisSessions} />
            </ChartCard>
          </section>
          <StrengthSessionAnalysis sessions={analysisSessions} />
          <PhysicalChampionModel project={project} from={from} to={to} teamId={teamId} />
          <PhysicalTestModule
            tests={periodTests}
            project={project}
            from={from}
            to={to}
            athleteId={athleteId}
            athletes={athletes}
          />
        </>
      )}
    </PageContainer>
  );
}
