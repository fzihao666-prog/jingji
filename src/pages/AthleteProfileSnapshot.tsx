import {
  Activity,
  AlertCircle,
  Building2,
  CalendarCheck,
  ChartNoAxesCombined,
  Clock3,
  Dumbbell,
  FlaskConical,
  HeartPulse,
  Layers3,
  MapPin,
  Trophy,
  UserRound,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import { lazy, Suspense, useId, useState, type CSSProperties, type ReactNode } from 'react';
import { formatAthleteNumber } from '../../shared/athlete-number';
import { projectLabel } from '../../shared/projects';
import { trainingPeriodSummary } from '../../shared/training-period-summary';
import { AppCard, SectionHeader } from '../components/PageLayout';
import ProtectedAthletePhoto from '../components/ProtectedAthletePhoto';
import type {
  Athlete,
  AthleteRadarModelsPayload,
  BodyCompositionRecord,
  InjuryStatus,
  OverviewPayload,
  ProfileComparisonPayload,
  ProfileTrainingStatusPayload,
  TrainingRecord,
  WellnessTrend,
} from '../types';
import { formatNumber } from '../utils';
import {
  profilePeriodChange,
  profileTestHighlights,
  type ProfileResult,
} from './athlete-profile-snapshot';
import './AthleteProfileSnapshot.css';

const OriginMap = lazy(() =>
  import('../components/BirthplaceMapOverview').then((module) => ({
    default: module.BirthplaceMapOverview,
  }))
);

const healthLabels: Record<InjuryStatus, { text: string; tone: string }> = {
  healthy: { text: '健康', tone: 'normal' },
  observation: { text: '观察中', tone: 'attention' },
  restricted: { text: '限制训练', tone: 'attention' },
  rehab: { text: '康复中', tone: 'attention' },
  suspended: { text: '暂停训练', tone: 'alert' },
};
const recordedHealthLabels: Partial<Record<string, { text: string; tone: string }>> = {
  观察: healthLabels.observation,
  训练受限: healthLabels.restricted,
  康复中: healthLabels.rehab,
};
const competitiveLabels = { peak: '巅峰', good: '良好', build: '建设', adjust: '调整' };
const trainingCategories = [
  ['special', '专项'],
  ['physical', '体能'],
  ['recovery', '恢复'],
  ['unclassified', '未分类'],
] as const;
const sideLabels: Record<string, string> = { left: '左', right: '右', bilateral: '双侧' };
const wellnessFields = [
  { key: 'sleepHours', label: '睡眠时长', unit: '小时' },
  { key: 'morningPulse', label: '晨脉', unit: '次/分' },
  { key: 'fatigue', label: '疲劳', unit: '分' },
] as const;

type Row = { key?: string; label: string; value: ReactNode };
type ProfileComparison = {
  comparison: ProfileComparisonPayload;
  trainingStatus: ProfileTrainingStatusPayload;
};

function display(value: string | number | null | undefined) {
  return typeof value === 'number' ? String(value) : value?.trim() || '未记录';
}

function quantity(value: number | null, unit: string, digits = 1) {
  return value === null ? '未记录' : `${formatNumber(value, digits)} ${unit}`;
}

function dataMessage(status: ProfileResult<unknown>['status'], empty = '暂无数据') {
  if (status === 'loading') return '读取中…';
  if (status === 'error') return '读取失败';
  return empty;
}

function signed(value: number, digits = 1) {
  return `${value > 0 ? '+' : ''}${formatNumber(value, digits)}`;
}

function Card({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <AppCard variant="compact" className="profile-summary-card">
      <h3>
        <Icon size={18} aria-hidden="true" />
        {title}
      </h3>
      {children}
    </AppCard>
  );
}

function Rows({ rows }: { rows: Row[] }) {
  return (
    <dl className="profile-summary-rows">
      {rows.map(({ key, label, value }) => (
        <div key={key ?? label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Metric({
  label,
  icon: Icon,
  value,
  unit,
  note,
}: {
  label: string;
  icon: LucideIcon;
  value: string | null;
  unit?: string;
  note?: string;
}) {
  return (
    <div className="profile-key-metric">
      <dt>
        <Icon size={16} aria-hidden="true" />
        {label}
      </dt>
      <dd>
        <strong className={value === null ? 'profile-key-missing' : undefined}>
          {value ?? note}
        </strong>
        {value !== null && unit && <span> {unit}</span>}
        {value !== null && note && <small>{note}</small>}
      </dd>
    </div>
  );
}

function signedPeriod(value: number | null, status: ProfileResult<unknown>['status']) {
  return value === null ? dataMessage(status, '暂无可比周期') : `较上一周期 ${signed(value)}%`;
}

export function AthleteProfileSnapshot({
  athlete,
  observer,
  from,
  to,
  age,
  experience,
  positionEditor,
  body,
  overview,
  previous,
  wellness,
  tests,
  team,
}: {
  athlete: Athlete;
  observer: boolean;
  from: string;
  to: string;
  age: number | null;
  experience: string | null;
  positionEditor?: ReactNode;
  body: ProfileResult<{ history: BodyCompositionRecord[] }>;
  overview: ProfileResult<{ overview: OverviewPayload }>;
  previous: ProfileResult<{ records: TrainingRecord[] }>;
  wellness: ProfileResult<{ trends: WellnessTrend[] }>;
  tests: ProfileResult<AthleteRadarModelsPayload>;
  team: ProfileResult<ProfileComparison>;
}) {
  const [mapOpen, setMapOpen] = useState(false);
  const mapId = useId();
  const overviewData = overview.data?.overview;
  const profile = overviewData?.profiles.find((item) => item.athleteId === athlete.id);
  const origin = observer || profile?.originIsDemo ? '' : athlete.originUnit?.trim();
  const canViewMap =
    !observer && !profile?.originIsDemo && !!profile?.province && profile.province !== '未设置';
  const injuryRow = !observer
    ? overviewData?.injuries.find((item) => item.athleteId === athlete.id)
    : undefined;
  const injury = injuryRow && !injuryRow.isDemo ? injuryRow : undefined;
  const recordedHealth =
    !observer && overviewData && !injuryRow
      ? recordedHealthLabels[athlete.healthStatus]
      : undefined;
  const health = injury ? healthLabels[injury.status] : recordedHealth;
  const competition =
    profile?.competitiveLevel && !profile.isDemo
      ? competitiveLabels[profile.competitiveLevel]
      : dataMessage(overview.status, '未记录');
  const event = athlete.eventItem?.trim() || athlete.currentEvent?.trim();
  const projectEvent = [projectLabel(athlete.project), event].filter(Boolean).join(' · ');
  const teamName = athlete.teamId ? athlete.team?.trim() : undefined;
  const coach = athlete.coaches?.trim() || athlete.headCoaches?.trim();
  // 下方身体成分模块也使用同一接口的最新测量。
  const latestBody = body.data?.history[0];
  const best =
    athlete.bestResult?.trim() && athlete.bestResultEvent?.trim()
      ? [athlete.bestResultEvent, athlete.bestResult, athlete.bestResultDate]
          .filter(Boolean)
          .join(' · ')
      : null;
  const current = trainingPeriodSummary(overviewData?.records ?? []);
  const prior = trainingPeriodSummary(previous.data?.records ?? []);
  const loadChange = profilePeriodChange(
    current.totalSrpe,
    prior.totalSrpe,
    current.loadSampleCount === current.sessions && prior.loadSampleCount === prior.sessions
  );
  const durationChange = profilePeriodChange(
    current.totalDurationMin,
    prior.totalDurationMin,
    current.durationSampleCount === current.sessions && prior.durationSampleCount === prior.sessions
  );
  const sessionChange = profilePeriodChange(current.sessions, prior.sessions, true);
  const testMetrics = profileTestHighlights(tests.data);
  const lastTest = testMetrics[0];
  const wellnessMetrics = wellnessFields.map((field) => {
    const points = (
      wellness.data?.trends.find((trend) => trend.key === field.key)?.points ?? []
    ).flatMap(({ date, personalValue }) =>
      personalValue !== null && Number.isFinite(personalValue)
        ? [{ date, value: personalValue }]
        : []
    );
    const mean = points.length
      ? points.reduce((sum, { value }) => sum + value, 0) / points.length
      : null;
    return { ...field, points, mean };
  });
  const latestWellnessDate = wellnessMetrics
    .flatMap(({ points }) => points.map(({ date }) => date))
    .sort()
    .at(-1);
  const recentWellness = wellnessMetrics
    .flatMap(({ label, points, unit }) => {
      const point = points.find(({ date }) => date === latestWellnessDate);
      return point ? [`${label} ${quantity(point.value, unit)}`] : [];
    })
    .join(' · ');
  const teamDuration = team.data?.comparison.items.find((item) => item.key === 'trainingDuration');
  const teamLoads =
    team.data?.trainingStatus.cards.flatMap((card) => {
      const load = card.metrics.find((metric) => metric.key === 'load');
      return load ? [{ ...load, label: `${card.title}负荷` }] : [];
    }) ?? [];
  const comparisons = [teamDuration, ...teamLoads].flatMap((metric) =>
    metric &&
    metric.personalValue !== null &&
    metric.teamMean !== null &&
    (metric.teamSampleCount ?? 0) >= 2
      ? [{ ...metric, personalValue: metric.personalValue, teamMean: metric.teamMean }]
      : []
  );
  const trainingNote =
    current.sessions === null
      ? dataMessage(overview.status)
      : `${current.sessions} 次实际训练${current.totalDurationMin === null ? '' : ` · ${quantity(current.totalDurationMin / 60, '小时')}`}${loadChange === null ? '' : ` · 负荷 ${signedPeriod(loadChange, previous.status)}`}`;

  return (
    <div className="profile-first-screen">
      <p className="visually-hidden" role="status">
        {overview.status === 'loading'
          ? '正在读取运动员综合快照'
          : overview.status === 'error'
            ? '运动员综合快照读取失败'
            : overview.status === 'ready'
              ? `${athlete.name}的综合快照已更新`
              : ''}
      </p>
      <section className="profile-snapshot" aria-label="运动员综合快照">
        <div className="profile-identity">
          <div className="profile-photo">
            <ProtectedAthletePhoto
              athlete={athlete}
              alt={`${athlete.name}的头像`}
              fallback={<UserRound size={40} aria-hidden="true" />}
            />
          </div>
          <div>
            <div className="profile-identity-name">
              <h2>{athlete.name}</h2>
              <span>
                <span className="visually-hidden">运动员编号 </span>
                {athlete.athleteNumber || formatAthleteNumber(athlete.id)}
              </span>
            </div>
            <ul className="profile-identity-list">
              <li>
                <Activity size={16} aria-hidden="true" />
                {projectEvent}
              </li>
              {teamName && (
                <li>
                  <UsersRound size={16} aria-hidden="true" />
                  {teamName}
                </li>
              )}
              {origin && (
                <li>
                  <Building2 size={16} aria-hidden="true" />
                  {origin}（输送单位）
                </li>
              )}
              {coach && (
                <li>
                  <UserRound size={16} aria-hidden="true" />
                  {coach}
                </li>
              )}
            </ul>
          </div>
        </div>
        <div className="profile-current-status">
          <h3>当前状态</h3>
          <dl>
            <div>
              <dt>训练</dt>
              <dd
                data-tone={['在训', '集训'].includes(athlete.athleteStatus) ? 'normal' : undefined}
              >
                {display(athlete.athleteStatus)}
              </dd>
            </div>
            {!observer && (
              <div>
                <dt>健康</dt>
                <dd data-tone={health?.tone}>
                  {health?.text ?? dataMessage(overview.status, '未记录')}
                </dd>
              </div>
            )}
            <div>
              <dt>技术等级</dt>
              <dd>{display(athlete.technicalLevel)}</dd>
            </div>
            <div>
              <dt>竞技状态</dt>
              <dd>{competition}</dd>
            </div>
            <div>
              <dt>专项特长</dt>
              <dd>{display(athlete.specialties)}</dd>
            </div>
          </dl>
        </div>
        <div className="profile-period-metrics">
          <div className="profile-period-heading">
            <h3>
              <CalendarCheck size={17} aria-hidden="true" />
              本周期关键指标
            </h3>
            <span>{overview.status === 'idle' ? '请选择有效日期范围' : `${from} 至 ${to}`}</span>
          </div>
          <dl className="profile-key-metrics">
            <Metric
              label="训练负荷"
              icon={Dumbbell}
              value={current.totalSrpe === null ? null : formatNumber(current.totalSrpe, 1)}
              unit="AU"
              note={
                current.totalSrpe === null
                  ? dataMessage(overview.status)
                  : signedPeriod(loadChange, previous.status)
              }
            />
            <Metric
              label="训练课次"
              icon={Layers3}
              value={current.sessions === null ? null : formatNumber(current.sessions)}
              unit="次"
              note={
                current.sessions === null
                  ? dataMessage(overview.status)
                  : signedPeriod(sessionChange, previous.status)
              }
            />
            <Metric
              label="训练时长"
              icon={Clock3}
              value={
                current.totalDurationMin === null
                  ? null
                  : formatNumber(current.totalDurationMin / 60, 1)
              }
              unit="小时"
              note={
                current.totalDurationMin === null
                  ? dataMessage(overview.status)
                  : signedPeriod(durationChange, previous.status)
              }
            />
            <Metric
              label="最近测试"
              icon={FlaskConical}
              value={lastTest?.date.slice(5) ?? null}
              note={lastTest?.category ?? dataMessage(tests.status)}
            />
          </dl>
        </div>
      </section>

      <div className="profile-card-grid">
        <Card title="基础信息" icon={UserRound}>
          <Rows
            rows={[
              {
                label: '年龄 / 性别',
                value: `${age === null ? '未记录' : `${age} 岁`} / ${display(athlete.gender)}`,
              },
              {
                label: '身高 / 体重',
                value:
                  body.status !== 'ready' ? (
                    dataMessage(body.status)
                  ) : (
                    <>
                      {quantity(latestBody?.heightCm ?? null, 'cm')} /{' '}
                      {quantity(latestBody?.weightKg ?? null, 'kg')}
                      {latestBody && <small>{latestBody.measurementDate}</small>}
                    </>
                  ),
              },
              { label: '出生日期', value: display(athlete.birthDate) },
              { label: '训练年限', value: display(experience) },
              {
                label: '开始训练',
                value: display(athlete.startSportDate || athlete.trainingStartYear),
              },
            ]}
          />
        </Card>
        <Card title="组织与角色" icon={Building2}>
          <Rows
            rows={[
              { label: '所属队伍', value: display(teamName) },
              { label: '代表单位', value: display(athlete.representativeUnit) },
              { label: '负责教练', value: display(coach) },
              { label: '项目 / 小项', value: projectEvent },
              { label: '位置 / 号位', value: display(athlete.athletePosition) },
            ]}
          />
          {positionEditor}
          {canViewMap && (
            <button
              className="secondary-button profile-map-button"
              type="button"
              aria-expanded={mapOpen}
              aria-controls={mapId}
              onClick={() => setMapOpen(!mapOpen)}
            >
              <MapPin size={16} aria-hidden="true" />
              输送单位地图
            </button>
          )}
        </Card>
        <Card title="竞技与成绩" icon={Trophy}>
          <Rows
            rows={[
              { label: '技术等级', value: display(athlete.technicalLevel) },
              { label: '竞技状态', value: competition },
              { label: '档案最佳成绩', value: best ?? '未记录' },
              { label: '最近比赛', value: '暂无数据' },
            ]}
          />
        </Card>
        <Card title="近期摘要" icon={Activity}>
          <ul className="profile-recent-list">
            <li>
              <Dumbbell size={16} aria-hidden="true" />
              <div>
                <strong>训练</strong>
                <span>{trainingNote}</span>
              </div>
            </li>
            <li>
              <FlaskConical size={16} aria-hidden="true" />
              <div>
                <strong>测试</strong>
                <span>
                  {lastTest ? `${lastTest.date} · ${lastTest.label}` : dataMessage(tests.status)}
                </span>
              </div>
            </li>
            <li>
              <HeartPulse size={16} aria-hidden="true" />
              <div>
                <strong>恢复</strong>
                <span>
                  {latestWellnessDate
                    ? `${latestWellnessDate} · ${recentWellness}`
                    : dataMessage(wellness.status)}
                </span>
              </div>
            </li>
            {!observer && (
              <li>
                <AlertCircle size={16} aria-hidden="true" />
                <div>
                  <strong>关注事项</strong>
                  <span>
                    {injury && injury.status !== 'healthy'
                      ? [
                          injury.injuryName,
                          health?.text,
                          injury.reviewDate ? `复查 ${injury.reviewDate}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : (recordedHealth?.text ?? dataMessage(overview.status, '暂无已记录事项'))}
                  </span>
                </div>
              </li>
            )}
          </ul>
        </Card>
      </div>

      {canViewMap && (
        <div id={mapId} className="profile-origin-map" hidden={!mapOpen}>
          {mapOpen && (
            <Suspense fallback={<p role="status">正在读取输送单位地图…</p>}>
              <OriginMap profiles={[profile]} individual asOf={to} />
            </Suspense>
          )}
        </div>
      )}

      <section className="profile-insights" aria-label="本周期快速洞察">
        <SectionHeader
          title="本周期快速洞察"
          icon={<ChartNoAxesCombined size={20} aria-hidden="true" />}
        />
        <div className="profile-card-grid">
          <Card title="训练摘要" icon={Dumbbell}>
            <p className="profile-card-meta">实际时长构成</p>
            {current.totalDurationMin === null ? (
              <p className="profile-card-empty">{dataMessage(overview.status)}</p>
            ) : (
              <Rows
                rows={trainingCategories.flatMap(([key, label]) => {
                  const value = current.durationByCategory[key];
                  return value === null ? [] : [{ label, value: quantity(value / 60, '小时') }];
                })}
              />
            )}
          </Card>
          <Card title="状态摘要" icon={HeartPulse}>
            <p className="profile-card-meta">周期实测日均值</p>
            <Rows
              rows={wellnessMetrics.map(({ label, mean, unit, points }) => ({
                label,
                value:
                  mean === null ? (
                    dataMessage(wellness.status)
                  ) : (
                    <>
                      {quantity(mean, unit)} <small>· {points.length} 天</small>
                    </>
                  ),
              }))}
            />
          </Card>
          <Card title="测试摘要" icon={FlaskConical}>
            {testMetrics.length ? (
              <Rows
                rows={testMetrics.slice(0, 3).map((metric) => ({
                  key: metric.key,
                  label: [metric.label, metric.context, sideLabels[metric.side]]
                    .filter(Boolean)
                    .join(' · '),
                  value: (
                    <>
                      {quantity(metric.value, metric.unit, 2)}
                      <small>
                        {metric.date}
                        {metric.difference === null
                          ? ''
                          : ` · 较 ${metric.previousDate} ${signed(metric.difference, 2)} ${metric.unit}`}
                      </small>
                    </>
                  ),
                }))}
              />
            ) : (
              <p className="profile-card-empty">{dataMessage(tests.status)}</p>
            )}
          </Card>
          <Card title="队内对比" icon={UsersRound}>
            {comparisons.length ? (
              <ul className="profile-comparison">
                {comparisons.map((metric) => {
                  const maximum = Math.max(metric.personalValue, metric.teamMean);
                  const barWidth = (value: number) =>
                    ({
                      '--profile-bar-width': `${maximum > 0 ? (value / maximum) * 100 : 0}%`,
                    }) as CSSProperties;
                  return (
                    <li key={metric.label}>
                      <strong>{metric.label}</strong>
                      <small>{metric.teamSampleCount} 人参与队均</small>
                      <div>
                        <span>个人</span>
                        <i style={barWidth(metric.personalValue)} aria-hidden="true" />
                        <b>{quantity(metric.personalValue, metric.unit)}</b>
                      </div>
                      <div>
                        <span>队均</span>
                        <i style={barWidth(metric.teamMean)} aria-hidden="true" />
                        <b>{quantity(metric.teamMean, metric.unit)}</b>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="profile-card-empty">{dataMessage(team.status, '暂无可比数据')}</p>
            )}
          </Card>
        </div>
      </section>
    </div>
  );
}
