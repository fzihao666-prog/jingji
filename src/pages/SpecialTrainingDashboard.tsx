import { SpecialWeekPlan } from './SpecialWeekPlan';
import { WeekPlanAnalyticsPanel } from './WeekPlanAnalytics';
import { specialWeeklyOption } from '../components/special-weekly-option';
import './SpecialTrainingPage.css';
import { Activity, CalendarDays, Clock3, Plus, Route, Target } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../api';
import { TrainingHeader, TrainingTabs, type TrainingTab } from './TrainingControls';
import { useStrengthOverviewCalendar } from './StrengthOverviewCalendar';
import {
  AppCard,
  ChartCard,
  ContentState,
  PageContainer,
  PageHeader,
} from '../components/PageLayout';
import { EChart } from '../components/EChart';
import { SpecialChampionModel } from '../components/SpecialChampionModel';
import { TeamChampionModel } from '../components/TeamChampionModel';
import { PhysicalTestEntryDialog } from '../components/PhysicalTestEntryDialog';
import { legacyCatalog } from '../components/strength-test-samples';
import type { StrengthCatalogMetric } from '../../shared/strength-model';
import { projectCapability } from '../../shared/projects';
import { contentOption } from '../components/special-chart-options';
import type { Athlete, Project, ProjectTeam } from '../types';
import { formatNumber, startOfWeek } from '../utils';

const TeamTrainingStats = lazy(() =>
  import('../components/TeamTrainingStats').then(({ TeamTrainingStats }) => ({
    default: TeamTrainingStats,
  }))
);

type Props = {
  renderFilters: (controls: ReactNode) => ReactNode;
  athletes: Athlete[];
  initialChampion?: boolean;
  teamTraining?: { teamId: number | null; date?: string; focus: boolean; openPlan?:boolean };
  teamId?: number | null;
  teamName?: string;
  teams?: ProjectTeam[];
  teamError?: string;
  canEditEntry?: boolean;
  onNavigationGuardChange?: (guard: (() => boolean) | null) => void;
  project: Project;
};
type Payload = Awaited<ReturnType<typeof api.specialTrainingOverview>>;
const value = (number: number | null, digits = 1) =>
  number === null ? '—' : formatNumber(number, digits);
const empty = (title: string) => (
  <ContentState kind="empty" title={title} description="当前筛选范围内暂无有效数据。" />
);

export function SpecialTrainingDashboard({
  project,
  teamId = null,
  teamName,
  teams,
  teamError,
  canEditEntry = false,
  onNavigationGuardChange,
  renderFilters,
  athletes: roster,
  initialChampion,
  teamTraining: teamTrainingStats,
}: Props) {
  const [tab, setTab] = useState<TrainingTab>(initialChampion ? 'champion' : teamTrainingStats?.openPlan ? 'plan' : 'analysis');
  const guard = useRef<(() => boolean) | null>(null);
  const registerGuard = useCallback(
    (next: (() => boolean) | null) => {
      guard.current = next;
      onNavigationGuardChange?.(next);
    },
    [onNavigationGuardChange]
  );
  const [weekRevision, setWeekRevision] = useState(0);
  const calendar = useStrengthOverviewCalendar({
    initialDate: teamTrainingStats?.date,
    label: '专项训练日历',
    allowDate(next): boolean {
      if (startOfWeek(next) === startOfWeek(calendar.date)) return true;
      if (guard.current && !guard.current()) return false;
      setWeekRevision((n) => n + 1);
      return true;
    },
  });
  const { date, from, to } = calendar;
  const [result, setResult] = useState<{ key: string; payload?: Payload; error?: string } | null>(
    null
  );
  const [retry, setRetry] = useState(0);
  const [planRefresh, setPlanRefresh] = useState(0);
  // 专项测试在线录入：复用体能录入弹窗，按「专项测试」类型回填与覆盖。
  const [entryOpen, setEntryOpen] = useState(false);
  const [entryNotice, setEntryNotice] = useState('');
  const [entryMetrics, setEntryMetrics] = useState<StrengthCatalogMetric[]>(() =>
    legacyCatalog(project)
  );
  useEffect(() => {
    let ignored = false;
    setEntryMetrics(legacyCatalog(project));
    api
      .strengthTestMetrics(project)
      .then((data) => {
        if (!ignored && data.metrics.length) setEntryMetrics(data.metrics);
      })
      .catch(() => {
        // 保留固定清单兜底。
      });
    return () => {
      ignored = true;
    };
  }, [project]);
  useEffect(() => {
    if (!entryNotice) return;
    const timer = setTimeout(() => setEntryNotice(''), 8000);
    return () => clearTimeout(timer);
  }, [entryNotice]);
  const [athleteSelection, setAthleteSelection] = useState<{
    project: Project;
    teamId: number | null;
    athleteId: number | null;
  }>({ project, teamId, athleteId: null });
  const selected =
    athleteSelection.project === project && athleteSelection.teamId === teamId
      ? roster.find((a) => a.id === athleteSelection.athleteId)
      : undefined;
  const selectedAthleteId = selected?.id ?? null;
  const setSelectedAthleteId = (athleteId: number | null) =>
    setAthleteSelection({ project, teamId, athleteId });
  const requestKey = JSON.stringify([project, from, to, teamId, selectedAthleteId, retry]);
  useEffect(() => {
    setAthleteSelection({ project, teamId, athleteId: null });
  }, [project, teamId]);
  useEffect(() => {
    let active = true;
    api
      .specialTrainingOverview(from, to, project, teamId, selectedAthleteId)
      .then((payload) => {
        if (active) setResult({ key: requestKey, payload });
      })
      .catch((error) => {
        if (active)
          setResult({
            key: requestKey,
            error: error instanceof Error ? error.message : '专项数据加载失败',
          });
      });
    return () => {
      active = false;
    };
  }, [project, from, to, teamId, selectedAthleteId, requestKey]);
  const current = result?.key === requestKey ? result : null;
  const payload = current?.payload;
  const training = payload?.training;
  const { calendarFrom, calendarTo } = calendar;
  const planKey = JSON.stringify([project, teamId, calendarFrom, calendarTo, planRefresh]);
  const [planned, setPlanned] = useState<{ key: string; dates: Set<string> }>();
  useEffect(() => {
    if (teamId === null) return;
    const controller = new AbortController();
    api
      .teamPlanRange({ project, teamId, from: calendarFrom, to: calendarTo }, controller.signal)
      .then(({ sessions }) => {
        if (!controller.signal.aborted)
          setPlanned({ key: planKey, dates: new Set(sessions.map((s) => s.date)) });
      })
      .catch(() => {
        if (!controller.signal.aborted) setPlanned(undefined);
      });
    return () => controller.abort();
  }, [project, teamId, calendarFrom, calendarTo, planKey]);
  const actualKey = JSON.stringify([
    project,
    teamId,
    selectedAthleteId,
    calendarFrom,
    calendarTo,
    retry,
  ]);
  const [weekly, setWeekly] = useState<{ key: string; dates: string[] }>();
  const dayView = calendar.period === 'day';
  useEffect(() => {
    if (!dayView) return;
    let active = true;
    api
      .specialTrainingOverview(calendarFrom, calendarTo, project, teamId, selectedAthleteId)
      .then(({ training }) => {
        if (active) setWeekly({ key: actualKey, dates: training.days.map((d) => d.date) });
      })
      .catch(() => {
        if (active) setWeekly(undefined);
      });
    return () => {
      active = false;
    };
  }, [dayView, project, teamId, selectedAthleteId, calendarFrom, calendarTo, actualKey]);
  const teamTraining = payload?.teamTraining;
  const athletes = payload?.athletes || [];
  const selectedAthlete = payload?.selectedAthlete || null;
  const mean = (key: 'durationMin' | 'distanceKm' | 'load') => {
    const values = athletes.flatMap((athlete) =>
      athlete.summary[key] === null ? [] : [athlete.summary[key]]
    );
    return values.length ? values.reduce((sum, n) => sum + n, 0) / values.length : null;
  };
  const hasRecordedDistance =
    training?.summary.distanceKm != null || teamTraining?.summary.distanceKm != null;
  const hasProjectReference = Boolean(projectCapability(project));
  const metricItems = training
    ? [
        {
          label: '专项训练时长',
          tone: 'blue',
          icon: Clock3,
          amount:
            training.summary.durationMin === null ? '—' : value(training.summary.durationMin / 60),
          unit: 'h',
        },
        ...(hasRecordedDistance
          ? [{ label: '专项训练距离', tone: 'green', icon: Route, amount: value(training.summary.distanceKm), unit: 'km' }]
          : []),
        { label: '专项训练课次', tone: 'amber', icon: CalendarDays, amount: String(training.summary.sessionCount), unit: '课次' },
        { label: '专项训练负荷', tone: 'red', icon: Target, amount: value(training.summary.load), unit: 'AU' },
      ]
    : [];
  function renderAnalysis(active: TrainingTab) {
    if (active === 'plan')
      return (
        <>
          <SpecialWeekPlan
            key={weekRevision}
            week={startOfWeek(date)}
            setWeek={calendar.setDate}
            project={project}
            teamId={teamId}
            teamName={teamName}
            onNavigationGuardChange={registerGuard}
            onPlanSaved={() => {
              setPlanRefresh((value) => value + 1);
            }}
          />
          <WeekPlanAnalyticsPanel
            project={project}
            teamId={teamId}
            teamName={teamName}
            from={from}
            to={to}
            refresh={planRefresh}
          />
        </>
      );
    if (active === 'champion')
      return (
        <>
          <TeamChampionModel
            teams={teams}
            teamError={teamError}
            canEditEntry={canEditEntry}
            key={project + ':' + teamId}
            project={project}
            teamId={teamId}
            from={from}
            to={to}
            kind="special"
            athleteId={selectedAthleteId}
            athletes={roster}
          />
          {hasProjectReference && <SpecialChampionModel key={project} project={project} />}
        </>
      );
    if (active === 'ability')
      return (
        <>
          {canEditEntry && (
            <ChartCard
              title="专项测试成绩录入"
              description="按当前日期回填同类型历史值，保存逐指标覆盖原记录；无原记录的指标填写后新增"
              actions={
                <button data-action="edit"
                  type="button"
                  className="secondary-button physical-test-entry-button"
                  disabled={!roster.length}
                  title={roster.length ? '录入专项测试成绩' : '当前范围内没有可录入的运动员'}
                  onClick={() => setEntryOpen(true)}
                >
                  <Plus size={15} />
                  在线录入专项测试成绩
                </button>
              }
            >
              {entryNotice ? (
                <p className="special-entry-notice">{entryNotice}</p>
              ) : (
                <p className="special-entry-hint">
                  在弹窗中选择运动员与测试日期后，会自动回填该日期「专项测试」的历史成绩；保存按指标覆盖原值，保留原导入来源与批次。
                </p>
              )}
            </ChartCard>
          )}
          {selectedAthlete && (hasProjectReference || payload?.specialTestComparison?.athlete) && (
            <ChartCard title="专项测试表现" description="当前周期最新专项测试与团队均值对照">
              {payload?.specialTestComparison?.athlete ? (
                <p>
                  {payload.specialTestComparison.athlete.testDate} ·{' '}
                  {payload.specialTestComparison.athlete.distanceM}m
                  {hasProjectReference && ` · ${payload.specialTestComparison.athlete.boatClass}`} ·
                  成绩 {value(payload.specialTestComparison.athlete.bestMs / 1000, 2)}s · 团队均值{' '}
                  {value(
                    payload.specialTestComparison.teamAverage === null
                      ? null
                      : payload.specialTestComparison.teamAverage / 1000,
                    2
                  )}
                  s · 差异{' '}
                  {value(
                    payload.specialTestComparison.deltaMs === null
                      ? null
                      : payload.specialTestComparison.deltaMs / 1000,
                    2
                  )}
                  s
                </p>
              ) : (
                empty('当前周期暂无可对照的专项测试成绩')
              )}
            </ChartCard>
          )}
          {!selectedAthlete && current?.payload && (
            <ChartCard title="专项测试表现">
              <SpecialTeamTests project={project} teamId={teamId} from={from} to={to} />
            </ChartCard>
          )}
          {selectedAthlete &&
            !hasProjectReference &&
            !payload?.specialTestComparison?.athlete &&
            empty('当前周期暂无可对照的专项测试成绩')}
        </>
      );
    return (
      <>
        {training && (
          <section className="special-analysis-grid" aria-label="实际专项训练分析">
            <ChartCard title="专项训练课占比" description="按统一训练内容字典统计专项课次">
              <>
                <EChart
                  option={contentOption(training, !training.content.length)}
                  label="专项训练内容课次分布"
                  isPlaceholder={!training.content.length}
                />
                {!!training.content.length && (
                  <div className="table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>训练内容</th>
                          <th>课次数</th>
                          <th>占比</th>
                        </tr>
                      </thead>
                      <tbody>
                        {training.content.map((row) => (
                          <tr key={row.name}>
                            <td>{row.name}</td>
                            <td>{row.count}</td>
                            <td>{value(row.percentage)}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            </ChartCard>
            <ChartCard
              title="实际周训练量变化"
              description="自然周按周一归组；边界周仅含所选周期，缺失不补零，部分缺失按已记录值合计"
            >
              <EChart
                option={specialWeeklyOption(training.days, from, to)}
                label="每周实际专项训练量"
                isPlaceholder={
                  !training.days.some((day) => day.durationMin !== null || day.distanceKm !== null)
                }
              />
            </ChartCard>
            {selectedAthlete && teamTraining && (
              <ChartCard
                title="个人与队伍平均对照"
                description="同周期内各运动员有效累计值的均值；缺失者不计入分母"
              >
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>指标</th>
                        <th>个人</th>
                        <th>队伍均值</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <th>时长（h）</th>
                        <td>
                          {value(
                            training.summary.durationMin === null
                              ? null
                              : training.summary.durationMin / 60
                          )}
                        </td>
                        <td>
                          {value(mean('durationMin') === null ? null : mean('durationMin')! / 60)}
                        </td>
                      </tr>
                      {hasRecordedDistance && (
                        <tr>
                          <th>距离（km）</th>
                          <td>{value(training.summary.distanceKm)}</td>
                          <td>{value(mean('distanceKm'))}</td>
                        </tr>
                      )}
                      <tr>
                        <th>SRPE负荷（AU）</th>
                        <td>{value(training.summary.load)}</td>
                        <td>{value(mean('load'))}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </ChartCard>
            )}
          </section>
        )}
        {teamTrainingStats && (
          <Suspense fallback={<ContentState kind="loading" title="正在打开队伍训练统计" />}>
            <TeamTrainingStats
              key={`${project}:${teamTrainingStats.teamId}:${date}`}
              project={project}
              teamId={teamTrainingStats.teamId}
              initialDate={date}
              focusOnOpen={teamTrainingStats.focus && Boolean(current)}
            />
          </Suspense>
        )}
      </>
    );
  }

  return (
    <PageContainer className="professional-overview training-dashboard-page special-dashboard-page">
      <PageHeader variant="dashboard" className="overview-page-heading" title="专项训练" />
      <TrainingHeader
        key={project + ':' + teamId}
        athletes={roster}
        selectedAthlete={selected}
        onSelect={setSelectedAthleteId}
        renderFilters={renderFilters}
        toolbar={calendar.toolbar}
        calendar={calendar.renderCalendar(null, {
          planned: planned?.key === planKey ? planned.dates : new Set(),
          recorded: new Set(
            dayView && weekly?.key === actualKey ? weekly.dates : training?.days.map((d) => d.date)
          ),
        })}
      />
      {!current ? (
        <ContentState
          kind="loading"
          title="正在同步专项训练数据"
          icon={<Activity className="spin" />}
        />
      ) : current.error ? (
        <ContentState
          kind="error"
          title="专项训练数据加载失败"
          description={current.error}
          action={
            <button className="secondary-button" onClick={() => setRetry((count) => count + 1)}>
              重试
            </button>
          }
        />
      ) : (
        training && (
          <section className="training-dashboard-metrics" aria-label="专项重要数据">
            {metricItems.map((item) => (
              <AppCard key={item.label} variant="compact" className="training-dashboard-metric" data-tone={item.tone}>
                <span><item.icon size={16} aria-hidden="true" />{item.label}</span>
                <strong>
                  {item.amount}
                  <small>{item.unit}</small>
                </strong>
                {selectedAthlete && teamTraining && (
                  <em>{`团队口径 ${item.label === '专项训练时长' ? value(teamTraining.summary.durationMin === null ? null : teamTraining.summary.durationMin / 60) : item.label === '专项训练距离' ? value(teamTraining.summary.distanceKm) : item.label === '专项训练课次' ? teamTraining.summary.sessionCount : value(teamTraining.summary.load)}${item.unit ? ` ${item.unit}` : ''}`}</em>
                )}
              </AppCard>
            ))}
          </section>
        )
      )}
      <TrainingTabs
        label="专项"
        analysisTab={tab}
        setAnalysisTab={(next) => {
          if (next !== tab && (!guard.current || guard.current())) setTab(next);
        }}
        renderAnalysis={renderAnalysis}
      />
      {entryOpen && (
        <PhysicalTestEntryDialog
          athletes={roster}
          metrics={entryMetrics}
          project={project}
          teamName={teamName}
          defaultAthleteId={selectedAthleteId}
          from={from}
          to={to}
          testType="专项测试"
          onClose={() => setEntryOpen(false)}
          onSaved={(result) => {
            const athleteName =
              roster.find((item) => item.id === result.athleteId)?.name ?? '运动员';
            setEntryNotice(
              `已保存 ${athleteName} ${result.testDate} 的 ${result.metricCodes.length} 项专项测试成绩。`
            );
            setRetry((count) => count + 1);
          }}
        />
      )}
    </PageContainer>
  );
}

function SpecialTeamTests({
  project,
  teamId,
  from,
  to,
}: Pick<Props, 'project' | 'teamId'> & { from: string; to: string }) {
  const key = JSON.stringify([project, teamId, from, to]);
  const [data, setData] = useState<{
    key: string;
    events?: Awaited<ReturnType<typeof api.specialTests>>['events'];
  }>();
  useEffect(() => {
    let active = true;
    api.specialTests(from, to, project, undefined, teamId).then(
      ({ events }) => {
        if (active) setData({ key, events });
      },
      () => {
        if (active) setData({ key });
      }
    );
    return () => {
      active = false;
    };
  }, [project, from, to, teamId, key]);
  if (data?.key !== key) return <ContentState kind="loading" title="正在读取专项测试" />;
  if (!data.events) return <ContentState kind="error" title="专项测试读取失败" />;
  if (!data.events.some((event) => event.results.length)) return empty('当前周期暂无专项测试成绩');
  return (
    <div className="table-scroll">
      <table className="data-table">
        <thead>
          <tr>
            <th>日期</th>
            <th>项目</th>
            <th>参测人员</th>
            <th>最好成绩（秒）</th>
          </tr>
        </thead>
        <tbody>
          {data.events.flatMap((event) =>
            event.results.map((row) => (
              <tr key={event.id + ':' + row.id}>
                <td>{event.testDate}</td>
                <td>
                  {event.boatClass} {event.distanceM} m
                  {event.dataQuality === 'unverified' && ' · 待核实'}
                </td>
                <td>{row.memberNames.join('、') || row.crewName}</td>
                <td>{value(row.bestMs / 1000, 3)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
