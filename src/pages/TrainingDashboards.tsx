import { Activity, Check, ChevronDown, Search, X } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { filterAnalysisAthletes } from '../../shared/athlete-analysis-filter';
import { metricAppliesToProject } from '../../shared/import-metric-choice';
import type { StrengthPlannedAction } from '../../shared/strength-day-plan';
import { STRENGTH_METRICS, type StrengthMetricKey } from '../../shared/strength-model';
import { STRENGTH_CONTENT_ANALYSIS_CATEGORIES } from '../../shared/strength-training';
import { api } from '../api';
import '../components/EChart.css';
import {
  AppCard,
  ChartCard,
  ContentState,
  PageContainer,
  PageHeader,
} from '../components/PageLayout';
import { PhysicalChampionModel } from '../components/PhysicalChampionModel';
import { ChampionAbilityPanel } from '../components/AthleteAbilityCard';
import { PhysicalTestModule } from '../components/PhysicalTestModule';
import { latestStrengthMetricTests } from '../components/strength-test-samples';
import { strengthSessionSummary } from '../components/StrengthSessionAnalysis';
import '../pages/SpecialTrainingPage.css';
import type { Athlete, Project, StrengthTest, StrengthTrainingSession } from '../types';
import { formatNumber } from '../utils';
import { StrengthDayStatusPanel, useStrengthDayStatuses } from './StrengthDayStatusPanel';
import './StrengthOverview.css';
import {
  strengthOverviewPeriodLabel,
  useStrengthOverviewCalendar,
} from './StrengthOverviewCalendar';
import { StrengthPeriodPlan, StrengthPeriodSummary, useStrengthPeriodSummary } from './StrengthPeriodSummary';
import { StrengthDayPlanImport } from './StrengthDayPlanImport';
import { StrengthPlanTrend } from './StrengthPlanTrend';
import { StrengthWorkbench } from './StrengthWorkbench';

const strengthTooltipStyle = {
  borderRadius: 12,
  border: '1px solid var(--line)',
  padding: '12px 16px',
  background: 'var(--surface, white)',
  color: 'var(--ink)',
  fontSize: 12,
  boxShadow: '0 8px 24px rgb(18 61 74 / 12%)',
  lineHeight: 1.8,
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
  teamName?: string;
  athletes: Athlete[];
  project: Project;
  canEditDailyStatus?: boolean;
  onRosterChanged?: () => void;
  onOpenDataImport?: () => void;
  onOpenTestProjectManagement?: () => void;
};

type StrengthAnalysisTab = 'analysis' | 'ability' | 'champion' | 'plan';

const strengthAnalysisTabs: Array<{ id: StrengthAnalysisTab; label: string }> = [
  { id: 'plan', label: '计划情况' },
  { id: 'analysis', label: '训练分析' },
  { id: 'ability', label: '能力与测试' },
  { id: 'champion', label: '冠军模型' },
];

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
    const paired = rows.filter(
      (row) => typeof row.target === 'number' && Number.isFinite(row.target) && row.target > 0
    );
    const score = paired.length
      ? paired.reduce((sum, row) => sum + (row.value / Number(row.target)) * 100, 0) / paired.length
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
  attendanceCard,
  loadCard,
}: {
  sessions: ScopedStrengthSession[];
  attendanceCard: ReactNode;
  loadCard: ReactNode;
}) {
  const summary = strengthSessionSummary(sessions);
  const durations = sessions.filter((session) => session.durationReported !== false);
  const cards: Array<[string, string | number, string, string]> = [
    [
      '累计体能训练时长',
      durations.length
        ? formatNumber(durations.reduce((sum, session) => sum + session.durationMin, 0) / 60, 1)
        : '—',
      'h',
      '按当前周期已记录时长汇总',
    ],
    [
      '平均 RPE',
      summary.rpe === null ? '—' : formatNumber(summary.rpe, 1),
      '分',
      '按当前周期有效 RPE 取平均',
    ],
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
      {attendanceCard}
      {loadCard}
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
  const ordered = metrics
    .flatMap((metric) => (metric.score === null ? [] : [{ ...metric, score: metric.score }]))
    .sort((a, b) => b.score - a.score);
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
            <strong title={athleteId ? undefined : `${metric.sampleCount} 人实测`}>
              {formatNumber(metric.value, 1)} {metric.unit}
            </strong>
            {metric.score !== null && (
              <>
                <i aria-hidden="true">
                  <b />
                </i>
                <strong>{formatNumber(metric.score, 0)}%</strong>
              </>
            )}
          </div>
        ))}
      </div>
      <aside>
        {ordered.length ? (
          <>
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
          </>
        ) : (
          <p>
            {metrics.length
              ? '已展示实测成绩，填写目标后可查看达成率。'
              : '调整日期范围可查看其他周期。'}
          </p>
        )}
      </aside>
    </div>
  );
}

function TrainingStructure({
  entries,
  error,
}: {
  entries?: { actions: StrengthPlannedAction[] }[];
  error: string;
}) {
  if (error) return <p role="alert">训练计划读取失败，暂无法统计训练结构。</p>;
  if (!entries) return <p role="status">正在读取训练计划…</p>;
  const counts = new Map<string, number>();
  for (const { actions } of entries) {
    for (const action of actions) {
      const category = action.category ?? '未分类';
      counts.set(category, (counts.get(category) ?? 0) + action.sets.length);
    }
  }
  const items = [...STRENGTH_CONTENT_ANALYSIS_CATEGORIES, '未分类'].map((name, index) => ({
    name,
    value: counts.get(name) ?? 0,
    color: [
      '#0d9488',
      '#3b82f6',
      '#8b5cf6',
      '#f59e0b',
      '#ef6b5b',
      '#22a06b',
      '#64748b',
      '#16a3b6',
      '#475569',
    ][index],
  }));
  const total = items.reduce((sum, item) => sum + item.value, 0);
  const displayTotal = total || 1;
  return (
    <div className="physical-structure">
      {!total && <p className="app-chart-example">当前范围内暂无计划组</p>}
      <div className="physical-structure-bar" aria-hidden="true">
        {items
          .filter((item) => item.value)
          .map((item) => (
            <i
              key={item.name}
              style={{
                width: `${(item.value / displayTotal) * 100}%`,
                background: item.color,
              }}
              title={`${item.name}：${formatNumber(item.value, 0)} 组`}
            />
          ))}
      </div>
      {items.map((item) => (
        <div key={item.name}>
          <span>{item.name}</span>
          <b>{total ? `${formatNumber(item.value, 0)} 组` : '—'}</b>
          <strong>{total ? `${formatNumber((item.value / displayTotal) * 100, 1)}%` : '—'}</strong>
        </div>
      ))}
      {Boolean(counts.get('未分类')) && (
        <small>未分类的动作可在对应日期的「编辑计划」中补充训练分类。</small>
      )}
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
        duration: durations.length
          ? durations.reduce((sum, item) => sum + item.durationMin, 0)
          : null,
        load: loads.length ? loads.reduce((sum, item) => sum + (item.srpe ?? 0), 0) : null,
      };
    });
  const isPlaceholder = data.length === 0;
  const hasLoad = data.some((item) => item.load !== null);
  const chartData: Array<{ date: string; duration: number | null; load: number | null }> =
    data.length ? data : [{ date: '', duration: null, load: null }];
  return (
    <div className="physical-chart-canvas">
      {isPlaceholder && <span className="app-chart-example">暂无数据</span>}
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={chartData} margin={{ top: 18, right: 18, left: -12, bottom: 0 }}>
          <CartesianGrid
            yAxisId="duration"
            stroke="var(--line)"
            strokeDasharray="3 6"
            vertical={false}
          />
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
          <Legend
            verticalAlign="top"
            iconType="circle"
            iconSize={8}
            wrapperStyle={{ fontSize: 12, paddingBottom: 12 }}
          />
          <Tooltip
            contentStyle={strengthTooltipStyle}
            cursor={{ fill: 'var(--line)', fillOpacity: 0.25 }}
            labelFormatter={(label) => `${label}`}
          />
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
            connectNulls={false}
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
  teamName,
  athletes,
  project,
  canEditDailyStatus = false,
  onRosterChanged,
  onOpenDataImport,
  onOpenTestProjectManagement,
}: StrengthProps) {
  const { today, date, from, to, period, chooseDate, toolbar, renderCalendar, calendarFrom, calendarTo } =
    useStrengthOverviewCalendar();
  const trainingDateLabel = period === 'day' ? date : `${from} 至 ${to}`;
  const [selection, setSelection] = useState<{
    project: Project;
    teamId: number | null | undefined;
    athleteId: number;
  } | null>(null);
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
  const selectedAthlete =
    teamId != null && selection?.project === project && selection.teamId === teamId
      ? athletes.find((athlete) => athlete.id === selection.athleteId)
      : undefined;
  const athleteId = selectedAthlete?.id ?? null;
  const trainingTitle =
    `${selectedAthlete?.name ?? teamName ?? ''} ${strengthOverviewPeriodLabel[period]}训练计划情况`.trimStart();
  const dailyStatus = useStrengthDayStatuses(athleteId, project, calendarFrom, calendarTo);
  const planMessage = useRef<HTMLDialogElement>(null);
  const [planMessageText, setPlanMessageText] = useState('');
  useEffect(() => {
    if (planMessageText) planMessage.current?.showModal();
  }, [planMessageText]);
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
  const [dailySrpe, setDailySrpe] = useState<Array<{ date: string; srpe: number; legacySrpe?: number }>>([]);
  const [srpeLoading, setSrpeLoading] = useState(true);
  const [srpeError, setSrpeError] = useState(false);
  const [srpeScope, setSrpeScope] = useState('');
  const [factsRevision, setFactsRevision] = useState(0);
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const [analysisTab, setAnalysisTab] = useState<StrengthAnalysisTab>('analysis');
  useEffect(() => {
    if (athleteId !== null) setAnalysisTab('plan');
  }, [athleteId]);
  const analysisId = useId();
  useEffect(() => {
    const update = () => setHeaderScrolled(window.scrollY > 0);
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);
  const periodSummary = useStrengthPeriodSummary({
    project,
    teamId: teamId ?? null,
    athleteId,
    from,
    to,
    revision: factsRevision,
  });
  const athleteKey = athletes.map((item) => item.id).join(',');
  const sessionScope = JSON.stringify([project, teamId, athleteKey, from, to]);
  const srpeAthleteKey = athleteId === null ? athleteKey : String(athleteId);
  const srpeRequestScope = JSON.stringify([project, teamId, srpeAthleteKey, from, to]);
  useEffect(() => {
    let ignored = false;
    setLoading(true);
    setError(false);
    const athleteIds = athleteKey ? athleteKey.split(',').map(Number) : [];
    api
      .strengthDashboardData(athleteIds, from, to)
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
  }, [athleteKey, from, to, factsRevision, sessionScope]);
  useEffect(() => {
    let ignored = false;
    const athleteIds = srpeAthleteKey ? srpeAthleteKey.split(',').map(Number) : [];
    setSrpeLoading(true);
    setSrpeError(false);
    api
      .dailySrpe(athleteIds, project, from, to)
      .then((result) => {
        if (!ignored) setDailySrpe(result.days);
      })
      .catch(() => {
        if (!ignored) {
          setSrpeError(true);
          setDailySrpe([]);
        }
      })
      .finally(() => {
        if (!ignored) {
          setSrpeScope(srpeRequestScope);
          setSrpeLoading(false);
        }
      });
    return () => {
      ignored = true;
    };
  }, [srpeAthleteKey, project, from, to, factsRevision, srpeRequestScope]);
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
    () =>
      athleteId
        ? periodSessions.filter((session) => session.athleteId === athleteId)
        : periodSessions,
    [athleteId, periodSessions]
  );
  const displayMetrics = useMemo(
    () => metricsFromTests(selectedTests, project),
    [selectedTests, project]
  );

  function renderAnalysis(tab: StrengthAnalysisTab) {
    if (tab === 'plan') {
      return (
        <>
          {planPanel}
          <StrengthPlanTrend
            from={from}
            to={to}
            days={periodSummary.result?.days}
            actualLoads={periodSummary.result?.actualLoads}
            planError={Boolean(periodSummary.error)}
            dailySrpe={srpeScope === srpeRequestScope && !srpeLoading && !srpeError ? dailySrpe : undefined}
            srpeError={srpeScope === srpeRequestScope && !srpeLoading && srpeError}
          />
        </>
      );
    }
    if (tab === 'champion') {
      return (
        <PhysicalChampionModel
          project={project}
          athleteId={athleteId}
          from={from}
          to={to}
          teamId={teamId}
          teamName={teamName}
          athletes={athletes}
          onOpenDataImport={onOpenDataImport}
          onOpenTestProjectManagement={onOpenTestProjectManagement}
        />
      );
    }
    if (loading) return <ContentState kind="loading" title="正在同步分析数据" />;
    if (error) {
      return <ContentState kind="error" title="分析数据加载失败" description="请刷新页面重试。" />;
    }
    if (tab === 'analysis') {
      return (
        <div className="physical-dashboard-grid strength-analysis-columns">
          <ChartCard title="体能训练结构" description="按当前范围内各训练分类的计划组数统计">
            <TrainingStructure entries={periodSummary.result?.entries} error={periodSummary.error} />
          </ChartCard>
          <ChartCard title="体能训练量趋势" description="柱状为总训练时长；折线为已有 SRPE 训练负荷">
            <TrainingLoadTrend sessions={analysisSessions} />
          </ChartCard>
        </div>
      );
    }
    return (
      <div className="physical-dashboard-grid strength-analysis-columns strength-ability-columns">
        <ChartCard
          title={athleteId ? '体能能力画像' : '团队体能能力画像'}
          description={athleteId ? '各指标最近有效实测与目标达成率' : '各指标按每名运动员最近有效实测汇总'}
        >
          <AbilityProfile metrics={displayMetrics} athleteId={athleteId} />
        </ChartCard>
        <PhysicalTestModule tests={periodTests} project={project} from={from} to={to}
          athleteId={athleteId} athletes={athletes} />
        <ChampionAbilityPanel
          key={`${project}:${teamId}`}
          kind="fitness"
          testView
          teamId={teamId ?? null}
          preferredId={athleteId}
          athletes={athletes}
          from={from}
          to={to}
        />
      </div>
    );
  }

  const planPanel = (
    <StrengthPeriodPlan teamId={teamId ?? null} athleteId={athleteId} athletes={athletes}
      from={from} to={to} period={period} summary={periodSummary}
      onSelect={(day, memberId) => {
        chooseDate(day);
        if (memberId !== undefined) chooseAthlete(memberId);
      }}
    >
      {selectedAthlete ? (
        <StrengthDayStatusPanel
          title={trainingTitle}
          dateLabel={trainingDateLabel}
          key={`${project}:${selectedAthlete.id}:${date}`}
          athleteId={selectedAthlete.id}
          name={selectedAthlete.name}
          project={project}
          date={date}
          canEdit={canEditDailyStatus}
          revision={factsRevision}
          canEditStatus={canEditDailyStatus && period === 'day'}
          days={dailyStatus.result?.days}
          loadError={dailyStatus.result?.error}
          showPlanMessage={setPlanMessageText}
          refresh={() => {
            dailyStatus.refresh();
            setFactsRevision((value) => value + 1);
          }}
        />
      ) : (
        <ChartCard
          title={teamId == null ? { day: '当日训练', week: '当周训练', month: '当月训练' }[period] : trainingTitle}
          description={<span className="strength-training-period">{trainingDateLabel}</span>}
          className="strength-day-status"
          variant="compact"
          actions={<button type="button" className="primary-button"
            onClick={() => setPlanMessageText(teamId == null
              ? '请先选择队伍，再添加训练计划。' : '请先选择运动员，再添加训练计划。')}>添加计划</button>}
        >
          {teamId == null ? <p>请先选择队伍</p> : athletes.length === 0 && <p>当前队伍暂无可查看的运动员。</p>}
        </ChartCard>
      )}
    </StrengthPeriodPlan>
  );

  return (
    <PageContainer className="professional-overview training-dashboard-page strength-dashboard-page">
      <PageHeader variant="dashboard" className="overview-page-heading" title="体能训练" />
      <div className={`strength-overview-fixed${headerScrolled ? ' is-scrolled' : ''}`}>
        <div className="app-page-header-filters strength-overview-filters">
          {renderFilters(
            <>
              <details
                ref={athleteMenu}
                className="strength-overview-athlete-filter"
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) closeAthleteMenu();
                }}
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
                    <input
                      ref={athleteSearch}
                      type="search"
                      aria-label="搜索运动员"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="姓名、编号、队伍或小项"
                    />
                    {query && (
                      <button
                        type="button"
                        aria-label="清空搜索"
                        onClick={() => {
                          athleteSearch.current?.focus();
                          setQuery('');
                        }}
                      >
                        <X size={16} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <div className="strength-athlete-results">
                    <button
                      type="button"
                      className="strength-athlete-option"
                      aria-pressed={athleteId === null}
                      onClick={() => chooseAthlete(null)}
                    >
                      <strong>全部运动员</strong>
                      {athleteId === null && <Check size={16} aria-hidden="true" />}
                    </button>
                    {athleteOptions.map((athlete) => (
                      <button
                        key={athlete.id}
                        type="button"
                        className="strength-athlete-option"
                        aria-pressed={athlete.id === athleteId}
                        onClick={() => chooseAthlete(athlete.id)}
                      >
                        <strong>{athlete.name}</strong>
                        <small>
                          {[athlete.athleteNumber, athlete.team].filter(Boolean).join(' · ')}
                        </small>
                        {athlete.id === athleteId && <Check size={16} aria-hidden="true" />}
                      </button>
                    ))}
                    {!athleteOptions.length && (
                      <p role="status">
                        {teamId == null ? '请先选择队伍。' : '当前范围内没有匹配的运动员。'}
                      </p>
                    )}
                  </div>
                </div>
              </details>
              {toolbar}
            </>
          )}
        </div>
        {renderCalendar(dailyStatus.result?.days ?? null)}
      </div>

      {canEditDailyStatus && athleteId === null && period === 'day' && date === today && (
        <StrengthWorkbench key={`${project}:${teamId}:${date}`} project={project} teamName={teamName}
          date={date} summary={periodSummary} onSaved={() => setFactsRevision(value => value + 1)} />
      )}
      <StrengthPeriodSummary
        key={`${project}:${teamId}:${athleteId}:${from}:${to}`}
        project={project}
        teamId={teamId ?? null}
        teamName={teamName}
        athleteId={athleteId}
        athletes={athletes}
        from={from}
        to={to}
        period={period}
        summary={periodSummary}
        actions={canEditDailyStatus && <StrengthDayPlanImport project={project} teamId={teamId ?? null} teamName={teamName}
          onImported={(createdAthletes) => {
            if (createdAthletes) onRosterChanged?.();
            dailyStatus.refresh();
            setFactsRevision((value) => value + 1);
          }} />}
        overview={(attendanceCard, loadCard) =>
          loading ? (
            <ContentState
              kind="loading"
              title="正在同步体能训练数据"
              icon={<Activity className="spin" />}
            />
          ) : error ? (
            <ContentState
              kind="error"
              title="体能训练数据加载失败"
              description="请刷新页面重试。"
            />
          ) : (
            <PhysicalCoreMetrics
              sessions={analysisSessions}
              attendanceCard={attendanceCard}
              loadCard={loadCard}
            />
          )
        }
      />
      <dialog ref={planMessage} className="strength-plan-dialog" aria-label="添加计划提示" aria-describedby="strength-plan-message"
        onClose={() => setPlanMessageText('')}>
        <form method="dialog">
          <div className="strength-plan-dialog-body">
            <p className="message-banner" id="strength-plan-message">{planMessageText}</p>
          </div>
          <footer className="strength-plan-dialog-actions">
            <button type="submit" className="primary-button">确定</button>
          </footer>
        </form>
      </dialog>

      <section className="strength-analysis-section" aria-label="体能训练分析">
        <div className="strength-analysis-tabs">
          <div role="tablist" aria-label="体能分析模块">
            {strengthAnalysisTabs.map((tab, index) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                className="strength-analysis-tab"
                aria-selected={analysisTab === tab.id}
                aria-controls={`${analysisId}-panel-${tab.id}`}
                id={`${analysisId}-tab-${tab.id}`}
                tabIndex={analysisTab === tab.id ? 0 : -1}
                onClick={() => setAnalysisTab(tab.id)}
                onKeyDown={(event) => {
                  const count = strengthAnalysisTabs.length;
                  let next: number;
                  switch (event.key) {
                    case 'ArrowLeft': next = (index - 1 + count) % count; break;
                    case 'ArrowRight': next = (index + 1) % count; break;
                    case 'Home': next = 0; break;
                    case 'End': next = count - 1; break;
                    default: return;
                  }
                  event.preventDefault();
                  event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {strengthAnalysisTabs.map(({ id }) => (
          <div
            key={id}
            id={`${analysisId}-panel-${id}`}
            role="tabpanel"
            aria-labelledby={`${analysisId}-tab-${id}`}
            tabIndex={0}
            hidden={analysisTab !== id}
            className="strength-analysis-panel"
          >
            {analysisTab === id && renderAnalysis(id)}
          </div>
        ))}
      </section>
    </PageContainer>
  );
}
