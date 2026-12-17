import { Activity } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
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
import { TrainingHeader, TrainingTabs, type TrainingTab } from './TrainingControls';
import type { StrengthPlannedAction } from '../../shared/strength-day-plan';
import type { StrengthCatalogMetric } from '../../shared/strength-model';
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
import { PhysicalTestModule } from '../components/PhysicalTestModule';
import {
  latestMetricTests,
  legacyCatalog,
  metricTarget,
  metricValue,
} from '../components/strength-test-samples';
import { strengthSessionSummary } from '../components/StrengthSessionAnalysis';
import '../pages/SpecialTrainingPage.css';
import type { Athlete, Project, StrengthTest, StrengthTrainingSession } from '../types';
import { formatNumber } from '../utils';
import { StrengthDayStatusPanel, useStrengthDayStatuses } from './StrengthDayStatusPanel';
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
  key: string;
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
  canEditTests?: boolean;
  onRosterChanged?: () => void;
  onOpenDataImport?: () => void;
  onOpenTestProjectManagement?: () => void;
};

function metricsFromTests(tests: StrengthTest[], catalog: StrengthCatalogMetric[]): CurrentMetric[] {
  return catalog.flatMap((metric) => {
    // 内置指标读 metrics[key]，自定义指标读 extraMetrics[code]，口径与体能测试卡片一致。
    const rows = latestMetricTests(tests, metric).flatMap((test) => {
      const value = metricValue(test, metric);
      if (typeof value !== 'number' || !Number.isFinite(value)) return [];
      return [{ value, target: metricTarget(test, metric) }];
    });
    if (!rows.length) return [];
    const values = rows.map((row) => row.value);
    const paired = rows.filter(
      (row) =>
        typeof row.target === 'number' &&
        Number.isFinite(row.target) &&
        row.target > 0 &&
        (metric.direction !== 'lower_better' || row.value > 0)
    );
    // 达成率按指标方向计算：高优=实测/目标，低优=目标/实测，中性或无目标不计算。
    const score =
      metric.direction === 'neutral' || !paired.length
        ? null
        : paired.reduce((sum, row) => {
            const target = Number(row.target);
            const ratio =
              metric.direction === 'lower_better' ? target / row.value : row.value / target;
            return sum + ratio * 100;
          }, 0) / paired.length;
    return [
      {
        key: metric.key ?? metric.code,
        label: metric.label,
        unit: metric.unit,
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
  canEditTests,
  onRosterChanged,
  onOpenDataImport,
  onOpenTestProjectManagement,
}: StrengthProps) {
  const {
    today,
    date,
    from,
    to,
    period,
    chooseDate,
    toolbar,
    renderCalendar,
    calendarFrom,
    calendarTo,
    setLastSixDates,
    lastSixDates,
  } = useStrengthOverviewCalendar();
  const trainingDateLabel =
    period === 'day' ? date : period === 'custom' || period === 'last6' ? `${from} — ${to}` : `${from} 至 ${to}`;
  const [selection, setSelection] = useState<{
    project: Project;
    teamId: number | null | undefined;
    athleteId: number;
  } | null>(null);
  // 画像指标目录与体能测试卡片同源：内置固定清单 + 项目字典自定义指标。
  const [factsRevision, setFactsRevision] = useState(0);
  const [abilityCatalog, setAbilityCatalog] = useState<StrengthCatalogMetric[]>(() =>
    legacyCatalog(project)
  );
  useEffect(() => {
    let ignored = false;
    setAbilityCatalog(legacyCatalog(project));
    api
      .strengthTestMetrics(project)
      .then((result) => {
        if (!ignored && result.metrics.length) setAbilityCatalog(result.metrics);
      })
      .catch(() => {
        // 接口不可用时保留固定清单兜底。
      });
    return () => {
      ignored = true;
    };
  }, [project, factsRevision]);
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
  useEffect(() => {
    setSelection(null);
  }, [project, teamId]);

  function chooseAthlete(id: number | null) {
    setSelection(id === null ? null : { project, teamId, athleteId: id });
  }
  const [sessions, setSessions] = useState<ScopedStrengthSession[]>([]);
  const [tests, setTests] = useState<StrengthTest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [dailySrpe, setDailySrpe] = useState<Array<{ date: string; srpe: number; legacySrpe?: number }>>([]);
  const [srpeLoading, setSrpeLoading] = useState(true);
  const [srpeError, setSrpeError] = useState(false);
  const [srpeScope, setSrpeScope] = useState('');
  const silentRefresh = useRef(false);
  const [analysisTab, setAnalysisTab] = useState<TrainingTab>('analysis');
  useEffect(() => {
    if (athleteId !== null) setAnalysisTab('plan');
  }, [athleteId]);
  const periodSummary = useStrengthPeriodSummary({
    project,
    teamId: teamId ?? null,
    athleteId,
    from,
    to,
    revision: factsRevision,
  });
  const athleteKey = athletes.map((item) => item.id).join(',');
  // 最近六次模式：不限制日期读取全历史测试日期，自动对应区间。
  useEffect(() => {
    if (period !== 'last6') return;
    let ignored = false;
    const ids = athleteKey ? athleteKey.split(',').map(Number) : [];
    api
      .strengthTestDates(ids)
      .then((dates) => {
        if (!ignored) setLastSixDates(dates.slice(0, 6));
      })
      .catch(() => {
        if (!ignored) setLastSixDates([]);
      });
    return () => {
      ignored = true;
    };
  }, [period, athleteKey, project, teamId, setLastSixDates]);
  const sessionScope = JSON.stringify([project, teamId, athleteKey, from, to]);
  const srpeAthleteKey = athleteId === null ? athleteKey : String(athleteId);
  const srpeRequestScope = JSON.stringify([project, teamId, srpeAthleteKey, from, to]);
  useEffect(() => {
    let ignored = false;
    // 录入成绩后的静默刷新不重置加载态，避免卡片卸载丢失当前指标与提示。
    const silent = silentRefresh.current;
    silentRefresh.current = false;
    if (!silent) setLoading(true);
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
  const periodTests = useMemo(() => {
    const inRange = tests.filter((test) => test.testDate >= from && test.testDate <= to);
    if (period !== 'last6') return inRange;
    const allowed = new Set(lastSixDates);
    return inRange.filter((test) => allowed.has(test.testDate));
  }, [tests, from, to, period, lastSixDates]);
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
    () => metricsFromTests(selectedTests, abilityCatalog),
    [selectedTests, abilityCatalog]
  );

  function renderAnalysis(tab: TrainingTab) {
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
        <PhysicalTestModule tests={periodTests} project={project} teamName={teamName}
          periodLabel={strengthOverviewPeriodLabel[period]} from={from} to={to}
          athleteId={athleteId} teamId={teamId} athletes={athletes}
          canEditEntry={canEditTests ?? canEditDailyStatus}
          onTestSaved={() => {
            silentRefresh.current = true;
            setFactsRevision((value) => value + 1);
          }} />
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
          title={teamId == null ? `${strengthOverviewPeriodLabel[period]}训练` : trainingTitle}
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
      <TrainingHeader key={project + ':' + teamId} athletes={athletes} selectedAthlete={selectedAthlete}
        onSelect={chooseAthlete} renderFilters={renderFilters} toolbar={toolbar} requireTeam={teamId == null}
        calendar={renderCalendar(dailyStatus.result?.days ?? null)} />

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

      <TrainingTabs label="体能" analysisTab={analysisTab} setAnalysisTab={setAnalysisTab} renderAnalysis={renderAnalysis} />
    </PageContainer>
  );
}
