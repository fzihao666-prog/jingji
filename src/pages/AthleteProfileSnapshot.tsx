import { MapPin } from 'lucide-react';
import { lazy, Suspense, useId, useState, type ReactNode } from 'react';
import { formatAthleteNumber } from '../../shared/athlete-number';
import { projectLabel } from '../../shared/projects';
import { trainingPeriodSummary } from '../../shared/training-period-summary';
import { AppCard } from '../components/PageLayout';
import ProtectedAthletePhoto from '../components/ProtectedAthletePhoto';
import type { Athlete, InjuryStatus, OverviewPayload, TrainingRecord } from '../types';
import { formatNumber } from '../utils';
import { profilePeriodChange, type ProfileResult } from './athlete-profile-snapshot';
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
type Row = { label: string; value: ReactNode };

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

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <AppCard variant="compact" className="profile-summary-card">
      <h3>{title}</h3>
      {children}
    </AppCard>
  );
}

function Rows({ rows }: { rows: Row[] }) {
  return (
    <dl className="profile-summary-rows">
      {rows.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Metric({
  label,
  value,
  unit,
  note,
}: {
  label: string;
  value: string | null;
  unit?: string;
  note?: string;
}) {
  return (
    <div className="profile-key-metric">
      <dt>{label}</dt>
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
  overview,
  previous,
}: {
  athlete: Athlete;
  observer: boolean;
  from: string;
  to: string;
  age: number | null;
  experience: string | null;
  positionEditor?: ReactNode;
  overview: ProfileResult<{ overview: OverviewPayload }>;
  previous: ProfileResult<{ records: TrainingRecord[] }>;
}) {
  const [mapOpen, setMapOpen] = useState(false);
  const mapId = useId();
  const overviewData = overview.data?.overview;
  const profile = overviewData?.profiles.find((item) => item.athleteId === athlete.id);
  const origin = observer || profile?.originIsDemo ? '' : athlete.originUnit?.trim();
  const canViewMap =
    !observer && !profile?.originIsDemo && !!profile?.province && profile.province !== '未设置';
  const injury = !observer
    ? overviewData?.injuries.find((item) => item.athleteId === athlete.id && !item.isDemo)
    : undefined;
  const health = injury ? healthLabels[injury.status] : undefined;
  const event = athlete.eventItem?.trim();
  const projectEvent = [projectLabel(athlete.project), event].filter(Boolean).join(' · ');
  const teamName = athlete.teamId ? athlete.team?.trim() : undefined;
  const coach = athlete.coaches?.trim() || athlete.headCoaches?.trim();
  const measurements = profile?.recordedAnthropometrics;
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
              fallback={<span aria-hidden="true">{athlete.name.slice(0, 1)}</span>}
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
              <li>{projectEvent}</li>
              {origin && <li>{origin}（输送单位）</li>}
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
                <dt>伤病记录</dt>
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
              <dt>专项特长</dt>
              <dd>{display(athlete.specialties)}</dd>
            </div>
          </dl>
        </div>
        <div className="profile-period-metrics">
          <div className="profile-period-heading">
            <h3>本周期关键指标</h3>
            <span>{overview.status === 'idle' ? '请选择有效日期范围' : `${from} 至 ${to}`}</span>
          </div>
          <dl className="profile-key-metrics">
            <Metric
              label="训练负荷"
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
          </dl>
        </div>
      </section>

      <div className="profile-card-grid">
        <Card title="基础信息">
          <Rows
            rows={[
              {
                label: '年龄 / 性别',
                value: `${age === null ? '未记录' : `${age} 岁`} / ${display(athlete.gender)}`,
              },
              ...(
                [
                  ['身高', measurements?.height, 'cm'],
                  ['体重', measurements?.weight, 'kg'],
                ] as const
              ).map(([label, measurement, unit]) => ({
                label,
                value: measurement ? (
                  <>
                    {quantity(measurement.value, unit)} <small>{measurement.date}</small>
                  </>
                ) : (
                  dataMessage(overview.status, '未记录')
                ),
              })),
              {
                label: '开始运动',
                value: athlete.startSportDate ? (
                  <>
                    {athlete.startSportDate}
                    {experience && <small>训练 {experience}</small>}
                  </>
                ) : (
                  display(athlete.trainingStartYear)
                ),
              },
            ]}
          />
        </Card>
        <Card title="组织与角色">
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
        <Card title="竞技与成绩">
          <Rows
            rows={[
              { label: '备战赛事', value: display(athlete.currentEvent) },
              { label: '备战阶段', value: display(athlete.trainingPhase) },
              { label: '档案最好成绩', value: best ?? '未记录' },
            ]}
          />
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
    </div>
  );
}
