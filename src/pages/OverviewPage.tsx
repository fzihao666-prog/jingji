import { Activity, ArrowRight, Clock3, Dumbbell, HeartPulse, Target, Users, type LucideIcon } from 'lucide-react';
import { currentTrainingDate } from '../../shared/training-years';
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { api } from '../api';
import type {
  Athlete,
  OverviewMeasurement,
  OverviewPayload,
  Project,
  StrengthTest,
  TrainingRecord,
  User,
} from '../types';
import { formatNumber } from '../utils';
import { ROLE_META } from '../../shared/access';
import { projectLabel } from '../../shared/projects';
import { previousPeriodRange, type OverviewPeriod } from './overview-period';
import {
  FmsTeamChart,
  InjuryAssessmentChart,
  TrainingVolumeDashboard,
} from '../components/TrainingAnalysisCharts';
import { TrainingVolumeTrend } from '../components/TrainingVolumeTrend';
import { AthleteProfileOverview } from '../components/AthleteProfileCharts';
import {
  AppCard,
  ContentState,
  PageContainer,
  PageHeader,
  SectionHeader,
} from '../components/PageLayout';

type Props = {
  filters?: ReactNode;
  teamId?: number | null;
  records: TrainingRecord[];
  athletes: Athlete[];
  from: string;
  to: string;
  athleteId: number | null;
  loading: boolean;
  onRangeChange: (from: string, to: string) => void;
  onAthleteChange: (athleteId: number | null) => void;
  project: Project;
  projects: Project[];
  onProjectChange: (project: Project) => void;
  user: User;
  period?: OverviewPeriod;
  onOpenRehab?: () => void;
};

type CardSize = 'metric' | 'third' | 'half' | 'wide' | 'full';

const defaultOrder = [
  'duration',
  'distance',
  'srpe',
  'rpe',
  'acute-load',
  'recovery-time',
  'athlete-profile',
  'fms-analysis',
  'injury-analysis',
  'training-load-analysis',
  'training-volume-trend',
  'recovery',
];

const cardMeta: Record<string, { title: string; size: CardSize }> = {
  duration: { title: '训练时长', size: 'metric' },
  distance: { title: '疲劳指数', size: 'metric' },
  srpe: { title: '专项计划负荷', size: 'metric' },
  rpe: { title: '运动员总数', size: 'metric' },
  'acute-load': { title: '体能计划负荷', size: 'metric' },
  'recovery-time': { title: '损伤情况', size: 'metric' },
  'athlete-profile': { title: '身体与年龄画像', size: 'full' },
  'fms-analysis': { title: '功能动作筛查(FMS)', size: 'half' },
  'injury-analysis': { title: '运动损伤评估', size: 'half' },
  'training-load-analysis': { title: '训练量统计', size: 'full' },
  'training-volume-trend': { title: '训练量趋势分析', size: 'full' },
};

export function OverviewPage(props: Props) {
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState('');
  const isSelfOverview = props.user.role === 'ATL';
  const isIndividualOverview = isSelfOverview;
  // 日期、项目和运动员只由应用级筛选栏维护，所有训练页面读取同一份状态。
  const overviewAthleteId = isSelfOverview ? props.user.athleteId : null;
  useEffect(() => {
    if (props.athleteId !== overviewAthleteId) props.onAthleteChange(overviewAthleteId);
  }, [overviewAthleteId, props.athleteId, props.onAthleteChange]);

  useEffect(() => {
    let active = true;
    setOverviewLoading(true);
    setOverviewError('');
    api
      .overview(props.from, props.to, overviewAthleteId, props.project, props.teamId ?? null)
      .then((current) => {
        if (!active) return;
        setOverview(current.overview);
      })
      .catch((error) => {
        if (!active) return;
        setOverview(null);
        setOverviewError(error instanceof Error ? error.message : '统一总览数据读取失败');
      })
      .finally(() => {
        if (active) setOverviewLoading(false);
      });
    return () => {
      active = false;
    };
  }, [props.from, props.to, overviewAthleteId, props.project, props.teamId]);

  const period = props.period ?? 'custom';
  const previousRange = useMemo(
    () => previousPeriodRange(period, { from: props.from, to: props.to }),
    [period, props.from, props.to]
  );
  const [previousOverview, setPreviousOverview] = useState<OverviewPayload | null>(null);
  const [previousLoading, setPreviousLoading] = useState(false);
  useEffect(() => {
    if (!previousRange) {
      setPreviousOverview(null);
      setPreviousLoading(false);
      return;
    }
    let active = true;
    setPreviousLoading(true);
    api
      .overview(
        previousRange.from,
        previousRange.to,
        overviewAthleteId,
        props.project,
        props.teamId ?? null
      )
      .then((result) => {
        if (active) setPreviousOverview(result.overview);
      })
      .catch(() => {
        if (active) setPreviousOverview(null);
      })
      .finally(() => {
        if (active) setPreviousLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    previousRange,
    overviewAthleteId,
    props.project,
    props.teamId,
  ]);

  const analysisRecords = overview?.records ?? props.records;
  const trainingOverview = overview;
  const athleteProfiles = overview?.profiles ?? [];
  const measurementMap = useMemo(
    () => new Map((overview?.measurements || []).map((item) => [item.code, item])),
    [overview]
  );
  const plan = overview?.plan?.summary;
  const displayTrainingDuration = plan?.totalDurationMin ?? null;
  const physicalTimeLabel = isIndividualOverview ? '体能' : '体能人均';
  const planValue = (value?: number | null) => value == null ? '—' : formatNumber(value, 1);
  const fatigueSummary = useMemo(() => {
    const athleteDays = new Map<string, number>();
    for (const record of analysisRecords) {
      if (typeof record.fatigueIndex !== 'number' || !Number.isFinite(record.fatigueIndex))
        continue;
      const key = `${record.athleteId}:${record.date}`;
      if (!athleteDays.has(key)) athleteDays.set(key, record.fatigueIndex);
    }
    const values = [...athleteDays.values()];
    const averageValue = values.length
      ? values.reduce((sum, value) => sum + value, 0) / values.length
      : null;
    return {
      average: averageValue,
      validDays: values.length,
      highDays: values.filter((value) => value >= 6).length,
    };
  }, [analysisRecords]);
  const scopeAthleteCount =
    overview?.meta.athleteCount ??
    (new Set(analysisRecords.map((record) => record.athleteId)).size || props.athletes.length);
  const injurySummary = useMemo(() => {
    const injuries = overview?.injuries || [];
    const counts = { healthy: 0, observation: 0, restricted: 0, rehab: 0, suspended: 0 };
    for (const injury of injuries) counts[injury.status] += 1;
    counts.healthy += Math.max(0, scopeAthleteCount - injuries.length);
    const active = counts.observation + counts.restricted + counts.rehab + counts.suspended;
    const limited = counts.restricted + counts.rehab + counts.suspended;
    return { ...counts, active, limited };
  }, [overview?.injuries, scopeAthleteCount]);
  const measurementSampleCount = Math.max(
    0,
    ...(overview?.measurements || []).map((item) => item.sampleCount)
  );
  const selectedAthlete = props.athletes.find((athlete) => athlete.id === overviewAthleteId);

  const scopeLabel = isIndividualOverview
    ? `${selectedAthlete?.name || '本人'} · 个人纵向`
    : `${ROLE_META[props.user.role].label}权限范围 · ${scopeAthleteCount}人`;

  const renderShell = (id: string, content: ReactNode) => {
    const meta = cardMeta[id];
    if (!meta) return null;
    const size = id === 'fms-analysis' && props.user.role === 'OBS' ? 'full' : meta.size;
    return (
      <div key={id} className={`overview-card-shell card-size-${size}`}>
        {content}
      </div>
    );
  };

  const cards: Record<string, ReactNode> = {
    duration: (
      <Metric
        tone="blue"
        icon={Clock3}
        label="计划训练时长"
        value={
          displayTrainingDuration === null ? '—' : planValue(displayTrainingDuration)
        }
        unit={displayTrainingDuration === null ? '' : '分钟'}
        note={`${physicalTimeLabel} ${planValue(plan?.physicalDurationMin)} · 专项 ${planValue(plan?.specialDurationMin)} 分钟`}
      />
    ),
    distance: (
      <Metric
        tone="amber"
        icon={Activity}
        label="疲劳指数"
        value={fatigueSummary.average === null ? '—' : formatNumber(fatigueSummary.average, 1)}
        unit={fatigueSummary.average === null ? '' : '分'}
        note={
          fatigueSummary.average === null
            ? '暂无疲劳记录'
            : `有效 ${fatigueSummary.validDays}人日 · 偏高 ${fatigueSummary.highDays}人日`
        }
      />
    ),
    srpe: (
      <Metric
        tone="red"
        icon={Target}
        label="专项计划负荷"
        value={planValue(plan?.specialLoadAu)}
        unit="AU"
        note="逐项计划分钟 × 计划 RPE"
      />
    ),
    rpe: (
      <Metric
        tone="blue"
        icon={Users}
        label={isIndividualOverview ? '当前运动员' : '运动员总数'}
        value={formatNumber(scopeAthleteCount)}
        unit="人"
        note={
          isIndividualOverview ? '个人视图 · 本人数据' : `${projectLabel(props.project)} · 权限范围内全部运动员`
        }
      />
    ),
    'acute-load': (
      <Metric
        tone="amber"
        icon={Dumbbell}
        label="体能计划负荷"
        value={planValue(plan?.physicalLoadKg)}
        unit="kg"
        note="逐组计划重量 × 次数"
      />
    ),
    'recovery-time': (
      <Metric
        tone={injurySummary.active ? 'red' : 'green'}
        icon={HeartPulse}
        label="损伤情况"
        value={formatNumber(injurySummary.active)}
        unit="人"
        note={
          injurySummary.active
            ? `观察 ${injurySummary.observation}人 · 受限/康复/停训 ${injurySummary.limited}人`
            : '当前无活动性损伤'
        }
      />
    ),
    'athlete-profile': (
      <AppCard
        variant="chart"
        className={`professional-panel athlete-profile-panel${isIndividualOverview ? '' : ' team-profile-dashboard'}`}
      >
        <PanelHeading
          title={isIndividualOverview ? '个人身体与年龄画像' : '基本信息'}
          subtitle={
            isIndividualOverview
              ? `${scopeLabel} · 年龄 · 身高 · 体重`
              : `当前队伍 · ${athleteProfiles.length}名运动员 · 身体基础数据`
          }
        />
        <AthleteProfileOverview
          profiles={athleteProfiles}
          individual={isIndividualOverview}
          asOf={currentTrainingDate()}
        />
      </AppCard>
    ),
    'fms-analysis': (
      <AppCard
        variant="chart"
        className="professional-panel analysis-feature-panel fms-analysis-panel"
      >
        <PanelHeading
          title="功能动作筛查(FMS)"
          subtitle={`${isIndividualOverview ? '个人FMS' : `最近一次团队测试 · n=${measurementSampleCount || '—'}`} · 标准七项21分制`}
        />
        <FmsTeamChart measurements={overview?.measurements || []} />
        <p className="analysis-method-note">
          每个动作按0–3分计，团队柱为最近一次测试的单项平均分；2分表示动作模式基本达标，低于2分列入纠正训练。七项齐全时汇总为21分制队均，14分仅作复查参考，不单独用于判断损伤风险。
        </p>
      </AppCard>
    ),
    'injury-analysis': (
      <AppCard variant="chart" className="professional-panel analysis-feature-panel">
        {props.onOpenRehab ? (
          <div className="training-analytics-heading-row">
            <PanelHeading title="运动损伤评估" subtitle={`${scopeLabel} · 最新伤病记录 · 训练可用性`} />
            <button type="button" className="secondary-button" onClick={props.onOpenRehab}>查看康复</button>
          </div>
        ) : <PanelHeading title="运动损伤评估" subtitle={`${scopeLabel} · 最新伤病记录 · 训练可用性`} />}
        <InjuryAssessmentChart
          injuries={overview?.injuries || []}
          athleteCount={scopeAthleteCount}
        />
        <p className="analysis-method-note">
          按每名运动员最新记录统计健康、观察、受限、康复和停训状态，不能替代医学诊断。
        </p>
      </AppCard>
    ),
    'training-load-analysis': (
      <AppCard variant="chart" className="professional-panel analysis-feature-panel">
        <div className="training-analytics-heading-row">
          <PanelHeading
            title="训练量统计"
            subtitle="整体投入 · 专项 · 体能"
          />
        </div>
        {overviewError ? (
          <ContentState kind="error" title="训练量数据读取失败" description={overviewError} />
        ) : overviewLoading && !overview ? (
          <ContentState
            kind="loading"
            className="professional-chart-empty"
            title="正在按队伍汇总训练量…"
          />
        ) : (
          <TrainingVolumeDashboard
            plan={overview?.plan}
            individual={isIndividualOverview}
            from={props.from}
            to={props.to}
            period={period}
            data={
              trainingOverview?.trainingAnalytics || {
                summary: {
                  totalDurationMin: null,
                  testDurationMin: null,
                  recoveryDurationMin: null,
                  specialDurationMin: null,
                  specialDistanceKm: null,
                  specialLoad: null,
                  specialSessionCount: 0,
                  physicalDurationMin: null,
                  physicalLoad: null,
                  physicalSessionCount: 0,
                  rpeAverage: null,
                  rpeHighest: null,
                  rpeLowest: null,
                },
                days: [],
              }
            }
          />
        )}
      </AppCard>
    ),
    'training-volume-trend': (
      <AppCard variant="chart" className="professional-panel analysis-feature-panel">
        <TrainingVolumeTrend
          current={overview?.trainingAnalytics ?? null}
          previous={previousOverview?.trainingAnalytics ?? null}
          from={props.from}
          to={props.to}
          period={period}
          loading={overviewLoading || previousLoading}
        />
      </AppCard>
    ),
  };

  // 观察员不展示损伤模块（服务端会整体剔除这些字段），
  // 指标卡片单独成行，按实际数量均分，避免固定 6 列时留空位。
  const hiddenForObserver = new Set(['recovery-time', 'injury-analysis']);
  const visibleCardIds = defaultOrder.filter(
    (id) => cardMeta[id] && (props.user.role !== 'OBS' || !hiddenForObserver.has(id))
  );
  const metricCardIds = visibleCardIds.filter((id) => cardMeta[id].size === 'metric');
  const panelCardIds = visibleCardIds.filter((id) => cardMeta[id].size !== 'metric');

  return (
    <PageContainer className="professional-overview">
      <PageHeader
        variant="dashboard"
        className="overview-page-heading"
        title={
          isSelfOverview ? '我的训练总览' : isIndividualOverview ? '运动员训练总览' : '训练总览'
        }
        supportingContent={
          <div
            className="overview-principle"
            role="note"
            aria-label="有训练就要有数据，有数据就要有统计，有统计就要有分析，有分析就要对标对表"
          >
            <div className="overview-principle-flow" aria-hidden="true">
              <span>
                有训练就要有<strong>数据</strong>
              </span>
              <ArrowRight />
              <span>
                有数据就要有<strong>统计</strong>
              </span>
              <ArrowRight />
              <span>
                有统计就要有<strong>分析</strong>
              </span>
              <ArrowRight />
              <span>
                有分析就要<strong>对标对表</strong>
              </span>
            </div>
          </div>
        }
      />
      {props.filters && <div className="overview-sticky-filters">{props.filters}</div>}
      {props.loading || (overviewLoading && !overview) ? (
        <PageSkeleton />
      ) : overviewError ? (
        <ContentState kind="error" title="训练总览数据读取失败" description={overviewError} />
      ) : (
        <section className="professional-dashboard-grid">
          {metricCardIds.length > 0 && (
            <div className="overview-metric-row">
              {metricCardIds.map((id) => renderShell(id, cards[id]))}
            </div>
          )}
          {panelCardIds.map((id) => renderShell(id, cards[id]))}
        </section>
      )}
    </PageContainer>
  );
}

function PanelHeading({
  title,
  subtitle,
  icon,
}: {
  title: string;
  subtitle: string;
  icon?: ReactNode;
}) {
  return (
    <SectionHeader
      className="professional-heading"
      title={title}
      description={subtitle}
      icon={icon && <span className="analysis-title-icon">{icon}</span>}
    />
  );
}

function Metric({
  tone,
  icon: Icon,
  label,
  value,
  unit,
  note,
}: {
  tone: 'blue' | 'amber' | 'green' | 'red';
  icon: LucideIcon;
  label: string;
  value: string;
  unit: string;
  note: string;
}) {
  return (
    <article className="overview-metric" data-tone={tone}>
      <span>
        <Icon size={16} aria-hidden="true" />
        {label}
      </span>
      <strong>
        {value}
        {unit && <small>{unit}</small>}
      </strong>
      <p>{note}</p>
    </article>
  );
}

function measurementValue(measurements: Map<string, OverviewMeasurement>, code: string) {
  const value = measurements.get(code)?.value;
  return typeof value === 'number' ? value : null;
}

function MovementMatrix({
  latest,
  measurements,
}: {
  latest?: StrengthTest;
  measurements: Map<string, OverviewMeasurement>;
}) {
  const score = (code: string) => {
    const value = measurementValue(measurements, code);
    return value === null ? null : `${formatNumber(value, 0)}分`;
  };
  const rows = [
    { label: '深蹲', detail: '踝、膝、髋与躯干整体控制', value: score('fms_deep_squat') },
    { label: '跨栏步', detail: '单腿支撑、髋膝踝控制', value: score('fms_hurdle_step') },
    { label: '直线弓步蹲', detail: '分腿姿态下稳定和控制', value: score('fms_inline_lunge') },
    {
      label: '肩部灵活性',
      detail: '肩胛胸廓和肩关节活动度',
      value: score('fms_shoulder_mobility'),
    },
    {
      label: '主动直腿上抬',
      detail: '髋关节灵活性和骨盆控制',
      value: score('fms_active_straight_leg_raise'),
    },
    {
      label: '躯干稳定俯卧撑',
      detail: '反伸抗力和躯干稳定',
      value: score('fms_trunk_stability_pushup'),
    },
    { label: '旋转稳定性', detail: '多平面核心控制和对称性', value: score('fms_rotary_stability') },
    {
      label: '单腿蹲对称',
      detail: '膝内扣与左右功能控制',
      value: symmetryLabel(
        latest?.metrics.leftSingleLegSquatReps,
        latest?.metrics.rightSingleLegSquatReps
      ),
    },
    {
      label: '柔韧能力',
      detail: '坐位体前屈',
      value:
        typeof latest?.metrics.sitReachCm === 'number'
          ? `${latest.metrics.sitReachCm.toFixed(1)} cm`
          : null,
    },
  ];
  return (
    <div className="movement-matrix">
      {rows.map((row) => (
        <div key={row.label} className={row.value ? 'available' : 'missing'}>
          <i />
          <span>
            <strong>{row.label}</strong>
            <small>{row.detail}</small>
          </span>
          <b>{row.value || '待采集'}</b>
        </div>
      ))}
    </div>
  );
}

function symmetryLabel(left?: number, right?: number) {
  if (typeof left !== 'number' || typeof right !== 'number' || Math.max(left, right) <= 0)
    return null;
  return `差异 ${((Math.abs(left - right) / Math.max(left, right)) * 100).toFixed(1)}%`;
}

function PageSkeleton() {
  return (
    <div className="page-skeleton">
      <div />
      <div />
      <div />
      <div />
      <section />
    </div>
  );
}
