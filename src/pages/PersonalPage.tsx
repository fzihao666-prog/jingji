import type { EChartsOption } from 'echarts';
import { Save } from 'lucide-react';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import type { ProfilePhysiologyRecord } from '../../shared/profile-physiology';
import { api } from '../api';
import { EnodeTrends } from '../components/EnodeTrends';
import { AppCard, ContentState, PageContainer, PageHeader } from '../components/PageLayout';
import { sortTrendRows, TREND_CONNECTS_NULLS } from '../components/trend-connection';
import type {
  Athlete,
  Project,
  StrengthTest,
  TrainingRecord,
  User,
  WellnessTrend,
} from '../types';
import { formatNumber } from '../utils';
import { AthleteProfileSnapshot } from './AthleteProfileSnapshot';
import { AthleteSelectorBar } from './AthleteSelectorBar';
import { previousProfilePeriod, type ProfileResult } from './athlete-profile-snapshot';
import './ProfilePhysiology.css';

const CustomTestTrendCard = lazy(() =>
  import('../components/CustomTestTrendCard').then(module => ({ default: module.CustomTestTrendCard }))
);
const ProjectFactVerification = lazy(() =>
  import('../components/ProjectFactVerification').then((module) => ({
    default: module.ProjectFactVerification,
  }))
);
const TrainingSessionEntry = lazy(() =>
  import('../components/TrainingSessionEntry').then((module) => ({
    default: module.TrainingSessionEntry,
  }))
);
const ProjectSpecialTraining = lazy(() =>
  import('../components/ProjectSpecialTraining').then((module) => ({
    default: module.ProjectSpecialTraining,
  }))
);
const BodyCompositionModelOverview = lazy(() =>
  import('../components/AthleteProfileCharts').then((module) => ({
    default: module.BodyCompositionModelOverview,
  }))
);
const AthleteRadarComparison = lazy(() =>
  import('../components/AthleteRadarComparison').then((module) => ({
    default: module.AthleteRadarComparison,
  }))
);
const EChart = lazy(() =>
  import('../components/EChart').then((module) => ({ default: module.EChart }))
);
const InjuryRecoveryModule = lazy(() =>
  import('../components/InjuryRecoveryModule').then((module) => ({
    default: module.InjuryRecoveryModule,
  }))
);
const ProfileTrainingStatus = lazy(() =>
  import('../components/ProfileTrainingStatus').then((module) => ({
    default: module.ProfileTrainingStatus,
  }))
);
const TrainingReport = lazy(() =>
  import('../components/TrainingReport').then((module) => ({ default: module.TrainingReport }))
);
const StrengthProfileModule = lazy(() =>
  import('../components/StrengthProfileModule').then((module) => ({
    default: module.StrengthProfileModule,
  }))
);
const AthleteAbilityCard = lazy(() =>
  import('../components/AthleteAbilityCard').then(module => ({ default: module.AthleteAbilityCard }))
);
const FmsPersonalChart = lazy(() =>
  import('../components/TrainingAnalysisCharts').then((module) => ({
    default: module.FmsPersonalChart,
  }))
);
// 仅控制运动员档案的模块展示，保留原组件、数据处理和其他页面功能。
const PROFILE_MODULE_VISIBILITY = {
  dailyTraining: false,
  recentTestPerformance: false,
  specialTest: false,
  physicalTest: false,
  trainingStatus: false,
  physiologyAndRecovery: false,
  enodeDailyStatus: false,
  trainingRecords: false,
  projectSpecial: false,
};

function daysBetweenInclusive(from: string, to: string) {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  const start = Date.UTC(fy, fm - 1, fd);
  const end = Date.UTC(ty, tm - 1, td);
  return Math.round((end - start) / 86400000) + 1;
}

function getLoadPeriodLabel(from: string, to: string) {
  const days = daysBetweenInclusive(from, to);
  if (days <= 1) return '日负荷';
  if (days <= 7) return '周负荷';
  if (days >= 28 && days <= 31) return '月负荷';
  return '周期负荷';
}
type Props = {
  focusImportedTests?: boolean;
  filters?: ReactNode;
  user: User;
  records: TrainingRecord[];
  athletes: Athlete[];
  from: string;
  to: string;
  athleteId: number | null;
  teamId: number | null;
  refreshKey: number;
  onAthleteChange: (athleteId: number | null) => void;
  project: Project;
  onChanged: () => void;
  onEditProfile?: (athlete: Athlete) => void;
  onImportRecords?: (athlete: Athlete) => void;
};

type PeriodScope = {
  id: number;
  from: string;
  to: string;
  project: Project;
  previous: { from: string; to: string };
};

function useProfileData<Scope, Data>(
  scope: Scope | null,
  load: (scope: Scope) => Promise<Data>
): ProfileResult<Data> {
  const [response, setResponse] = useState<{ scope: Scope; result: ProfileResult<Data> }>();
  useEffect(() => {
    if (scope === null) return;
    let active = true;
    load(scope).then(
      (data) => { if (active) setResponse({ scope, result: { status: 'ready', data } }); },
      () => { if (active) setResponse({ scope, result: { status: 'error' } }); }
    );
    return () => { active = false; };
  }, [scope, load]);
  if (scope === null) return { status: 'idle' };
  return response && response.scope === scope ? response.result : { status: 'loading' };
}

const loadOverview = ({ id, from, to, project }: PeriodScope) =>
  api.personalOverview(id, from, to, project);
const loadWellness = ({ id, from, to, project }: PeriodScope) =>
  api.wellnessTrends(id, from, to, project);
const loadComparison = ({ id, from, to, project }: PeriodScope) =>
  api.profileComparison(id, from, to, project);
const emptyStrengthTests: StrengthTest[] = [];
const loadStrength = ({ id }: { id: number }) => api.strengthTests(id);
const loadRadar = ({ id, from, to }: PeriodScope) => api.radarModels(id, from, to);
const loadPreviousTraining = ({ id, project, previous }: PeriodScope) =>
  api.records(previous.from, previous.to, id, project);

function ageAtDate(birthDate: string | null, date: string) {
  if (!birthDate) return null;
  const birth = new Date(`${birthDate}T12:00:00`);
  const target = new Date(`${date}T12:00:00`);
  if (!Number.isFinite(birth.getTime()) || !Number.isFinite(target.getTime())) return null;
  let age = target.getFullYear() - birth.getFullYear();
  if (
    target.getMonth() < birth.getMonth() ||
    (target.getMonth() === birth.getMonth() && target.getDate() < birth.getDate())
  )
    age -= 1;
  return age >= 0 ? age : null;
}

function trainingExperience(startDate: string, date: string) {
  const start = new Date(`${startDate}T12:00:00`);
  const target = new Date(`${date}T12:00:00`);
  if (
    !startDate ||
    !Number.isFinite(start.getTime()) ||
    !Number.isFinite(target.getTime()) ||
    start > target
  )
    return null;
  let months =
    (target.getFullYear() - start.getFullYear()) * 12 + target.getMonth() - start.getMonth();
  if (target.getDate() < start.getDate()) months -= 1;
  const years = Math.floor(Math.max(months, 0) / 12);
  const remainingMonths = Math.max(months, 0) % 12;
  return remainingMonths ? `${years}年${remainingMonths}个月` : `${years}年`;
}

export function PersonalPage(props: Props) {
  const [reportAthleteId, setReportAthleteId] = useState<number | null>(null);
  const canSwitchAthlete = props.user.role !== 'ATL';
  const roster = useMemo(
    () => [...props.athletes].sort((left, right) => left.id - right.id),
    [props.athletes]
  );
  const preferredId = canSwitchAthlete ? props.athleteId : props.user.athleteId;
  const selectedAthlete = roster.find((athlete) => athlete.id === preferredId) ?? null;
  const selectedId = selectedAthlete?.id;
  const fallbackId = roster[0]?.id ?? null;
  const { onAthleteChange } = props;
  useEffect(() => {
    if (canSwitchAthlete && !selectedId && preferredId !== fallbackId)
      onAthleteChange(fallbackId);
  }, [canSwitchAthlete, selectedId, preferredId, fallbackId, onAthleteChange]);

  const reportRef = useRef<HTMLDetailsElement>(null);
  const importedTestsRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (props.focusImportedTests && selectedId) {
      importedTestsRef.current?.scrollIntoView({ block: 'start' });
      importedTestsRef.current?.focus({ preventScroll: true });
    }
  }, [props.focusImportedTests, selectedId]);

  const selectedRecords = useMemo(
    () =>
      selectedAthlete
        ? props.records.filter((record) => record.athleteId === selectedAthlete.id)
        : [],
    [props.records, selectedAthlete]
  );
  const [positionDraft, setPositionDraft] = useState('');
  const [positionSaving, setPositionSaving] = useState(false);
  const [positionMessage, setPositionMessage] = useState('');
  const canEditOwnPosition =
    props.user.role === 'ATL' && selectedAthlete?.id === props.user.athleteId;
  const [injuryRevision, setInjuryRevision] = useState(0);
  const [testRevision, setTestRevision] = useState(0);
  const { from, to, project, refreshKey } = props;
  const periodScope = useMemo(() => {
    const previous = previousProfilePeriod(from, to);
    return selectedId && previous ? { id: selectedId, from, to, project, previous } : null;
  }, [selectedId, from, to, project]);
  const radarScope = useMemo(
    () => periodScope ? { ...periodScope, testRevision } : null,
    [periodScope, testRevision]
  );
  const strengthScope = useMemo(() => selectedId ? { id: selectedId } : null, [selectedId]);
  const overviewScope = useMemo(
    () => periodScope ? { ...periodScope, refreshKey, injuryRevision } : null,
    [periodScope, refreshKey, injuryRevision]
  );
  const trainingScope = useMemo(
    () => periodScope ? { ...periodScope, refreshKey } : null,
    [periodScope, refreshKey]
  );
  const overview = useProfileData(overviewScope, loadOverview);
  const previousTraining = useProfileData(trainingScope, loadPreviousTraining);
  const comparison = useProfileData(trainingScope, loadComparison);
  const wellness = useProfileData(trainingScope, loadWellness);
  const radar = useProfileData(radarScope, loadRadar);
  const strength = useProfileData(strengthScope, loadStrength);
  const [strengthEdit, setStrengthEdit] = useState<{ scope: { id: number }; tests: StrengthTest[] }>();
  const recentStrength = strengthEdit && strengthEdit.scope === strengthScope
    ? strengthEdit.tests
    : strength.data?.tests;
  const profileMeasurements = overview.data?.overview.measurements ?? [];
  const physiologyRecords = overview.data?.overview.physiologyRecords ?? [];
  const bodyCompositionHistory = overview.data?.overview.profiles.find(
    (profile) => profile.athleteId === selectedId
  )?.bodyCompositionHistory;
  const bodyCompositionLoading = overview.status === 'loading';
  const bodyCompositionError = overview.status === 'error';
  const testScope = `${selectedId}:${project}:${from}:${to}`;

  useEffect(() => {
    setPositionDraft(selectedAthlete?.athletePosition?.trim() || '');
    setPositionMessage('');
  }, [selectedId, selectedAthlete?.athletePosition]);

  const savePosition = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedAthlete || !canEditOwnPosition) return;
    setPositionSaving(true);
    setPositionMessage('');
    try {
      await api.updateAthletePosition(selectedAthlete.id, positionDraft);
      props.onChanged();
      setPositionMessage('位置/号位已保存。');
    } catch (error) {
      setPositionMessage(error instanceof Error ? error.message : '位置/号位保存失败。');
    } finally {
      setPositionSaving(false);
    }
  };

  const fmsMeasurementCount = profileMeasurements.filter(
    (item) => item.domain === 'fms' && item.value !== null
  ).length;
  const bodyCompositionProfiles = useMemo(() => {
    if (!selectedAthlete || !bodyCompositionHistory?.length) return [];

    const latestRecord = bodyCompositionHistory[0];

    return [
      {
        athleteId: selectedAthlete.id,
        athleteName: selectedAthlete.name,
        project: selectedAthlete.project,
        team: selectedAthlete.team,
        gender: selectedAthlete.gender,
        age: ageAtDate(selectedAthlete.birthDate, latestRecord.measurementDate),
        bodyMeasurementDate: latestRecord.measurementDate,
        heightCm: latestRecord.heightCm,
        weightKg: latestRecord.weightKg,
        bodyFatPct: latestRecord.bodyFatPct,
        skeletalMuscleKg: latestRecord.skeletalMuscleKg,
        muscleMassKg: latestRecord.muscleMassKg,
        upperLimbMuscleKg: latestRecord.upperLimbMuscleKg,
        lowerLimbMuscleKg: latestRecord.lowerLimbMuscleKg,
        trunkMuscleKg: latestRecord.trunkMuscleKg,
        tricepsSkinfoldMm: latestRecord.tricepsSkinfoldMm,
        abdominalSkinfoldMm: latestRecord.abdominalSkinfoldMm,
        thighSkinfoldMm: latestRecord.thighSkinfoldMm,
        calfSkinfoldMm: latestRecord.calfSkinfoldMm,
        visceralFatLevel: latestRecord.visceralFatLevel,
        basalMetabolismKcal: latestRecord.basalMetabolismKcal,
        totalBodyWaterKg: latestRecord.totalBodyWaterKg,
        ecwTbwRatio: latestRecord.ecwTbwRatio,
        phaseAngleDeg: latestRecord.phaseAngleDeg,
        visceralFatAreaCm2: latestRecord.visceralFatAreaCm2,
        leftArmLeanKg: latestRecord.leftArmLeanKg,
        rightArmLeanKg: latestRecord.rightArmLeanKg,
        trunkLeanKg: latestRecord.trunkLeanKg,
        leftLegLeanKg: latestRecord.leftLegLeanKg,
        rightLegLeanKg: latestRecord.rightLegLeanKg,
        bodyCompositionHistory,
      },
    ];
  }, [bodyCompositionHistory, selectedAthlete]);
  const bodyCompositionStatus = !selectedAthlete
    ? '未选择运动员。'
    : bodyCompositionLoading
      ? '正在读取身体成分。'
      : bodyCompositionError
        ? '身体成分读取失败，当前显示空状态。'
        : bodyCompositionHistory?.length
          ? '身体成分已更新。'
          : '暂无身体成分记录。';

  return (
    <PageContainer className="personal-page">
      <PageHeader
        title="运动员档案"
        className="personal-page-heading"
        filters={props.filters}
        actions={selectedAthlete && (
          <button type="button" className="secondary-button" onClick={() => {
            const report = reportRef.current;
            if (!report) return;
            setReportAthleteId(selectedAthlete.id);
            report.open = true;
            report.scrollIntoView({ block: 'start' });
            report.querySelector('summary')?.focus({ preventScroll: true });
          }}>
            训练报告
          </button>
        )}
      />

      {canSwitchAthlete && (
        <AthleteSelectorBar
          key={`${project}:${props.teamId ?? ''}`}
          athletes={roster}
          selected={selectedAthlete}
          onChange={onAthleteChange}
          onEdit={props.onEditProfile}
        />
      )}

      {!selectedAthlete ? (
        <ContentState
          kind="empty"
          className="personal-empty"
          title="请选择运动员"
          description={
            canSwitchAthlete
              ? '请从队伍中选择需要查看的运动员。'
              : '当前账号暂无可展示的运动员档案。'
          }
        />
      ) : (
        <>
          <AthleteProfileSnapshot
            key={selectedAthlete.id}
            athlete={selectedAthlete}
            observer={props.user.role === 'OBS'}
            from={from}
            to={to}
            age={ageAtDate(selectedAthlete.birthDate, to)}
            experience={trainingExperience(selectedAthlete.startSportDate, to)}
            overview={overview}
            previous={previousTraining}
            wellness={wellness}
            tests={radar}
            team={comparison}
            positionEditor={canEditOwnPosition && (
              <form className="profile-position-editor" onSubmit={savePosition}>
                <label>
                  <span className="visually-hidden">位置 / 号位</span>
                  <input value={positionDraft} onChange={(event) => setPositionDraft(event.target.value)}
                    maxLength={40} placeholder="填写位置或号位"
                    aria-invalid={positionMessage.includes('失败')}
                    aria-describedby="position-message" />
                </label>
                <button type="submit" className="primary-button" disabled={positionSaving ||
                  positionDraft === (selectedAthlete.athletePosition?.trim() || '')}>
                  <Save size={16} aria-hidden="true" />{positionSaving ? '保存中' : '保存'}
                </button>
                <small id="position-message" role="status">{positionMessage}</small>
              </form>
            )}
          />

          <details
            ref={reportRef}
            key={`report-${selectedAthlete.id}`}
            className="personal-profile-section"
            onToggle={(event) => {
              if (event.currentTarget.open) setReportAthleteId(selectedAthlete.id);
            }}
          >
            <summary>训练报告 · 周 / 月 / 自选日期</summary>
            {reportAthleteId === selectedAthlete.id && (
              <Suspense fallback={<p role="status">正在加载训练报告…</p>}>
                <TrainingReport
                  key={selectedAthlete.id}
                  athleteId={selectedAthlete.id}
                  athleteName={selectedAthlete.name}
                  initialDate={props.to}
                  readOnly={props.user.role === 'OBS'}
                />
              </Suspense>
            )}
          </details>
          <section id="profile-test-records" tabIndex={-1} className="personal-profile-section personal-test-section" aria-label="测试模块">

            <div className="functional-test-grid">
              <AppCard variant="chart" className="professional-panel body-composition-profile-card">
                <header className="personal-analysis-card-heading">
                  <div>
                    <span>
                      <h3>身体成分</h3>
                      <p>身体组成、肌肉量与节段分布</p>
                    </span>
                  </div>
                </header>
                <section aria-busy={bodyCompositionLoading} aria-label="身体成分">
                  <p className="visually-hidden" aria-live="polite">
                    {bodyCompositionStatus}
                  </p>
                  {bodyCompositionLoading ? (
                    <div className="professional-chart-empty">正在读取身体成分…</div>
                  ) : bodyCompositionError ? (
                    <ContentState
                      kind="error"
                      title="身体成分暂不可用"
                      description="读取身体成分记录失败，请稍后重试。"
                    />
                  ) : (
                    <DeferredProfileContent label="身体成分">
                      <BodyCompositionModelOverview profiles={bodyCompositionProfiles} individual />
                    </DeferredProfileContent>
                  )}
                </section>
              </AppCard>
              <AppCard
                variant="chart"
                className="professional-panel analysis-feature-panel personal-fms-card"
              >
                <header className="personal-analysis-card-heading">
                  <div>
                    <span>
                      <h3>功能动作筛查（FMS）</h3>
                    </span>
                  </div>
                  <strong>
                    {overview.status === 'loading' ? '读取中' : `${fmsMeasurementCount} 项有效`}
                  </strong>
                </header>
                {overview.status === 'loading' ? (
                  <div className="professional-chart-empty">正在读取个人FMS测试…</div>
                ) : overview.status === 'error' ? (
                  <ContentState
                    kind="error"
                    title="FMS测试读取失败"
                    description="请刷新页面重试。"
                  />
                ) : (
                  <DeferredProfileContent label="功能动作筛查">
                    <FmsPersonalChart measurements={profileMeasurements} />
                  </DeferredProfileContent>
                )}
              </AppCard>
              <DeferredProfileContent label="多要素雷达图" className="personal-ability-slot">
                <AthleteAbilityCard athleteId={selectedAthlete.id} teamId={selectedAthlete.teamId ?? null}
                  from={props.from} to={props.to} />
              </DeferredProfileContent>
              {selectedAthlete.teamId && props.user.role !== 'OBS' && props.user.role !== 'ATL' && (
                <section className="personal-imported-test-results" ref={importedTestsRef} tabIndex={-1} aria-label="导入测试成绩">
                  <DeferredProfileContent label="导入测试成绩">
                    <CustomTestTrendCard key={testScope} athleteId={selectedAthlete.id}
                      athleteName={selectedAthlete.name} project={props.project}
                      teamId={selectedAthlete.teamId} from={props.from} to={props.to} />
                  </DeferredProfileContent>
                </section>
              )}
              <AppCard
                variant="chart"
                className="professional-panel analysis-feature-panel athlete-radar-card"
              >
                <header className="personal-analysis-card-heading">
                  <div>
                    <span>
                      <h3>专项测试</h3>
                      <p>当前周期实测成绩与正式参考标准对照</p>
                    </span>
                  </div>
                </header>
                <DeferredProfileContent label="专项测试">
                  <AthleteRadarComparison
                    title="专项测试"
                    model={radar.data?.special ?? null}
                    loading={radar.status === 'loading'}
                  />
                </DeferredProfileContent>
              </AppCard>
              <AppCard
                variant="chart"
                className="professional-panel analysis-feature-panel athlete-radar-card"
              >
                <header className="personal-analysis-card-heading">
                  <div>
                    <span>
                      <h3>体能测试</h3>
                      <p>当前周期体能成绩、趋势与正式参考标准对照</p>
                    </span>
                  </div>
                </header>
                <DeferredProfileContent label="体能测试">
                  <AthleteRadarComparison
                    title="体能测试"
                    model={radar.data?.physical ?? null}
                    loading={radar.status === 'loading'}
                  />
                </DeferredProfileContent>
              )}
              {PROFILE_MODULE_VISIBILITY.specialTest && (
                <AppCard
                  variant="chart"
                  className="professional-panel analysis-feature-panel athlete-radar-card"
                >
                  <header className="personal-analysis-card-heading">
                    <div>
                      <span>
                        <h3>专项测试</h3>
                        <p>当前周期实测成绩与正式参考标准对照</p>
                      </span>
                    </div>
                  </header>
                  <DeferredProfileContent label="专项测试">
                    <AthleteRadarComparison
                      title="专项测试"
                      model={radarModels?.special ?? null}
                      loading={radarModelsLoading}
                    />
                  </DeferredProfileContent>
                </AppCard>
              )}
              {PROFILE_MODULE_VISIBILITY.physicalTest && (
                <AppCard
                  variant="chart"
                  className="professional-panel analysis-feature-panel athlete-radar-card"
                >
                  <header className="personal-analysis-card-heading">
                    <div>
                      <span>
                        <h3>体能测试</h3>
                        <p>当前周期体能成绩、趋势与正式参考标准对照</p>
                      </span>
                    </div>
                  </header>
                  <DeferredProfileContent label="体能测试">
                    <AthleteRadarComparison
                      title="体能测试"
                      model={radarModels?.physical ?? null}
                      loading={radarModelsLoading}
                    />
                  </DeferredProfileContent>
                </AppCard>
              )}
            </div>
            {PROFILE_MODULE_VISIBILITY.trainingStatus && (
              <ProfileSection
                title="训练情况"
                subtitle="与同项目、同队且在当前授权范围内的团队平均对照；所有数据跟随页面总周期。"
              >
                <ProfileTrainingStatus
                  trainingStatus={trainingStatus}
                  loading={trainingStatusLoading}
                />
              </ProfileSection>
            )}
          </section>

          {PROFILE_MODULE_VISIBILITY.physiologyAndRecovery && (
            <ProfileSection
              title="生理生化与恢复状态"
              subtitle="生理生化读取当前运动员在所选周期内的有效检测记录；恢复趋势跟随同一周期。"
            >
              <ProfileTrainingStatus
                trainingStatus={comparison.data?.trainingStatus ?? null}
                loading={comparison.status === 'loading'}
              />
            </ProfileSection>
          </section>

          <ProfileSection
            title="生理生化与恢复状态"
            subtitle="生理生化读取当前运动员在所选周期内的有效检测记录；恢复趋势跟随同一周期。"
          >
            <ProfilePhysiologyRecords
              records={physiologyRecords}
              from={props.from}
              to={props.to}
              loading={overview.status === 'loading'}
              error={overview.status === 'error'}
            />
            <WellnessTrendCards
              trends={wellness.data?.trends ?? []}
              loading={wellness.status === 'loading'}
              error={wellness.status === 'error'}
              from={props.from}
              to={props.to}
            />
            <EnodeTrends
              key={`enode-wellness:${selectedAthlete.id}:${selectedAthlete.project}:${props.from}:${props.to}`}
              athleteId={selectedAthlete.id}
              project={selectedAthlete.project}
              from={props.from}
              to={props.to}
              kind="wellness"
            />
            {props.user.role !== 'OBS' && (
              <div id="profile-injury-records" tabIndex={-1} role="region" aria-label="伤病与恢复">
                <InjuryRecoveryModule
                  key={selectedAthlete.id}
                  athlete={selectedAthlete}
                  user={props.user}
                  asOfDate={props.to}
                  onSaved={() => setInjuryRevision((revision) => revision + 1)}
                />
              </div>
            )}
            <StrengthProfileModule
              key={selectedAthlete.id}
              athlete={selectedAthlete}
              user={props.user}
              preloaded={{
                tests: recentStrength ?? emptyStrengthTests,
                loading: !recentStrength && strength.status === 'loading',
                error: !recentStrength && strength.status === 'error',
              }}
              onTestsChanged={(tests) => {
                if (!strengthScope) return;
                setStrengthEdit({ scope: strengthScope, tests });
                setTestRevision((revision) => revision + 1);
              }}
            />
          </ProfileSection>
          <ProfileSection
            id="profile-training-records"
            title="训练记录"
            action={props.onImportRecords && (
              <button
                type="button"
                className="secondary-button"
                onClick={() => props.onImportRecords?.(selectedAthlete)}
              >
                导入或修正记录
              </button>
            )}
            subtitle={
              props.user.role === 'OBS'
                ? '训练课次与 RPE 趋势。'
                : '公共课次填写，按实际活动显示专项字段。'
            }
          >
            <EnodeTrends
              key={`enode-rpe:${selectedAthlete.id}:${selectedAthlete.project}:${props.from}:${props.to}`}
              athleteId={selectedAthlete.id}
              project={selectedAthlete.project}
              from={props.from}
              to={props.to}
              kind="sessionRpe"
            />
            {(props.user.role === 'ATL' ||
              ['SCC', 'REG', 'TD', 'DMD'].includes(props.user.role)) && (
              <>
                {props.user.role !== 'ATL' && (
                  <ProjectFactVerification
                    athleteId={selectedAthlete.id}
                    project={selectedAthlete.project}
                    mode={props.user.role === 'ATL' ? 'self' : 'coach'}
                    onSaved={props.onChanged}
                  />
                </>
              )}
            </ProfileSection>
          )}
          {PROFILE_MODULE_VISIBILITY.projectSpecial && (
            <ProfileSection
              title="项目专项"
              subtitle="按当前项目加载专项规则，公共内容沿用统一模块。"
            >
              <ProjectSpecialTraining project={selectedAthlete.project} records={selectedRecords} />
            </ProfileSection>
          )}
        </>
      )}
    </PageContainer>
  );
}

/** 保留分区标题与占位，滚动接近时再加载图表；键盘和读屏用户也可主动展开。 */
function DeferredProfileContent({ children, label, className }: { children: ReactNode; label: string; className?: string }) {
  const container = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const restoreFocus = useRef(false);
  const reveal = useCallback(() => {
    restoreFocus.current = Boolean(container.current?.contains(document.activeElement));
    setVisible(true);
  }, []);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    if (visible) {
      if (restoreFocus.current) element.focus({ preventScroll: true });
      return;
    }
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          reveal();
          observer.disconnect();
        }
      },
      { rootMargin: '320px' }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible, reveal]);
  const loading = (
    <div className="professional-chart-empty" role="status">
      正在加载{label}…
    </div>
  );
  return (
    <div ref={container} className={className} tabIndex={-1} role="group" aria-label={label}>
      {visible ? (
        <Suspense fallback={loading}>{children}</Suspense>
      ) : (
        <div className="professional-chart-empty">
          <button type="button" className="secondary-button" onClick={reveal}>
            显示{label}
          </button>
        </div>
      )}
    </div>
  );
}

function ProfileSection({
  id,
  title,
  subtitle,
  action,
  children,
}: {
  id?: string;
  title: string;
  subtitle: string;
  action?: ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section id={id} tabIndex={id ? -1 : undefined} className="personal-profile-section" aria-label={title}>
      <header className={`personal-profile-section-heading${action ? ' profile-module-heading' : ''}`}>
        <div>
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>
        {action}
      </header>
      <DeferredProfileContent label={title}>{children}</DeferredProfileContent>
    </section>
  );
}

function WellnessTrendCards({
  trends,
  loading,
  error,
  from,
  to,
}: {
  trends: WellnessTrend[];
  loading: boolean;
  error: boolean;
  from: string;
  to: string;
}) {
  const displayedTrends: WellnessTrend[] = trends.length
    ? trends
    : [
        { key: 'rpe', label: 'RPE', unit: '', points: [] },
        { key: 'sleepHours', label: '睡眠时长', unit: 'h', points: [] },
        { key: 'morningPulse', label: '晨脉', unit: 'bpm', points: [] },
        { key: 'weightKg', label: '体重', unit: 'kg', points: [] },
        { key: 'fatigue', label: '疲劳', unit: '', points: [] },
      ];
  const hasData = trends.some((trend) =>
    trend.points.some((point) => point.personalValue !== null)
  );
  const statusMessage = loading
    ? '正在读取恢复趋势。'
    : hasData
      ? '恢复趋势已更新。'
      : '暂无恢复趋势数据。';
  return (
    <div className="personal-wellness-status">
      <p className="visually-hidden" aria-live="polite">
        {statusMessage}
      </p>
      {loading ? (
        <AppCard variant="chart" className="professional-panel">
          <div className="professional-chart-empty">正在读取恢复趋势…</div>
        </AppCard>
      ) : (
        <section className="personal-wellness-grid" aria-label="恢复趋势">
          {error && (
            <ContentState kind="error" title="恢复趋势读取失败" description="请刷新页面重试。" />
          )}
          {!error &&
            displayedTrends.map((trend) => {
              const personalPoints = trend.points.filter(
                (point): point is typeof point & { personalValue: number } =>
                  point.personalValue !== null
              );
              const first = personalPoints[0];
              const latest = personalPoints.at(-1);
              const change =
                first && latest && first !== latest
                  ? latest.personalValue - first.personalValue
                  : null;
              const axisLabel = wellnessAxisLabel(trend);
              const hasTeamMean = trend.points.some((point) => point.teamMean !== null);
              return (
                <AppCard
                  key={trend.key}
                  variant="chart"
                  className="professional-panel personal-wellness-card"
                >
                  <header>
                    <h3>{wellnessTrendTitle(trend)}</h3>
                    <small>{trend.unit || '0–10 分'}</small>
                  </header>
                  {latest ? (
                    <>
                      <dl className="personal-wellness-summary">
                        <div>
                          <dt>最近记录</dt>
                          <dd>{wellnessValue(latest.personalValue, trend)}</dd>
                          <small>{latest.date}</small>
                        </div>
                        <div>
                          <dt>周期变化</dt>
                          <dd>
                            {change === null
                              ? '暂无对比'
                              : `${change > 0 ? '+' : ''}${wellnessValue(change, trend)}`}
                          </dd>
                          <small>{change === null ? '仅 1 次有效记录' : '首条至最近'}</small>
                        </div>
                      </dl>
                      <EChart
                        option={wellnessTrendOption(trend, from, to)}
                        label={`${trend.label}每日变化：当前运动员${hasTeamMean ? '与团队平均' : ''}；最近记录 ${wellnessValue(latest.personalValue, trend)}，${change === null ? '暂无周期对比' : `较首条记录变化 ${wellnessValue(change, trend)}`}。跨缺失日期连接前后真实记录。`}
                      />
                      <p className="personal-wellness-axis-note">横轴：日期 · 纵轴：{axisLabel}</p>
                      <div
                        className="personal-wellness-data visually-hidden"
                        role="region"
                        tabIndex={0}
                        aria-label={`${trend.label}按日期查看数值，按 Tab 键显示`}
                      >
                        <table>
                          <caption>{trend.label}每日数据</caption>
                          <thead>
                            <tr>
                              <th scope="col">日期</th>
                              <th scope="col">当前运动员</th>
                              <th scope="col">团队平均</th>
                            </tr>
                          </thead>
                          <tbody>
                            {trend.points.map((point) => (
                              <tr key={point.date}>
                                <td>{point.date}</td>
                                <td>
                                  {point.personalValue === null
                                    ? '暂无数据'
                                    : wellnessValue(point.personalValue, trend)}
                                </td>
                                <td>
                                  {point.teamMean === null
                                    ? '暂无可比数据'
                                    : wellnessValue(point.teamMean, trend)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  ) : (
                    <>
                      <EChart
                        option={wellnessTrendOption(trend, from, to)}
                        label={`${trend.label}趋势${hasTeamMean ? '，仅有团队平均记录' : ''}`}
                        isPlaceholder={!hasTeamMean}
                      />
                      {hasTeamMean && (
                        <p className="analysis-empty-note">暂无个人记录，图中显示团队平均</p>
                      )}
                    </>
                  )}
                </AppCard>
              );
            })}
        </section>
      )}
    </div>
  );
}

function wellnessTrendTitle(trend: WellnessTrend) {
  if (trend.key === 'rpe') return '训练主观强度（RPE）';
  if (trend.key === 'fatigue') return '恢复日报疲劳程度';
  return trend.label;
}

function wellnessAxisLabel(trend: WellnessTrend) {
  return `${trend.label}（${trend.unit || '分'}）`;
}

function wellnessValue(value: number, trend: WellnessTrend) {
  return `${formatNumber(value, 1)}${trend.unit ? ` ${trend.unit}` : ' 分'}`;
}

function wellnessTrendOption(trend: WellnessTrend, from: string, to: string): EChartsOption {
  const fromTime = Date.parse(`${from}T00:00:00Z`);
  const toTime = Date.parse(`${to}T00:00:00Z`);
  const points = sortTrendRows(trend.points, (point) => point.date);
  const hasTeamMean = points.some((point) => point.teamMean !== null);
  return {
    animation: false,
    useUTC: true,
    textStyle: { color: '#092b39' },
    legend: {
      top: 0,
      data: hasTeamMean ? ['当前运动员', '团队平均'] : ['当前运动员'],
      selectedMode: false,
      textStyle: { color: '#092b39' },
    },
    tooltip: {
      trigger: 'axis',
      renderMode: 'richText',
      confine: true,
      padding: [12, 16],
      textStyle: { fontSize: 12, lineHeight: 22 },
      valueFormatter: (value) => wellnessValue(Number(value), trend),
    },
    grid: {
      top: 44,
      right: 20,
      bottom: 40,
      left: 46,
      outerBoundsMode: 'same',
      outerBoundsContain: 'axisLabel',
    },
    xAxis: {
      type: 'time',
      min: fromTime === toTime ? fromTime - 43200000 : fromTime,
      max: fromTime === toTime ? toTime + 43200000 : toTime,
      name: '日期',
      nameLocation: 'middle',
      nameGap: 26,
      nameTextStyle: { color: '#092b39' },
      axisLabel: { formatter: '{MM}/{dd}', hideOverlap: true, color: '#092b39' },
    },
    yAxis: {
      type: 'value',
      name: trend.unit || '分',
      scale: true,
      ...(trend.key === 'rpe' || trend.key === 'fatigue' ? { min: 0, max: 10 } : {}),
      nameTextStyle: { color: '#092b39' },
      axisLabel: { color: '#092b39' },
      splitLine: { lineStyle: { color: '#e0e9e9' } },
    },
    series: [
      {
        id: trend.key,
        name: '当前运动员',
        type: 'line',
        connectNulls: TREND_CONNECTS_NULLS,
        symbol: 'circle',
        symbolSize: 7,
        lineStyle: { width: 3, color: '#176f7f' },
        itemStyle: { color: '#176f7f' },
        areaStyle: { color: 'rgb(23 111 127 / 10%)' },
        data: points.map((point) => [
          Date.parse(`${point.date}T00:00:00Z`),
          point.personalValue,
        ]),
      },
      ...(hasTeamMean
        ? [
            {
              id: `${trend.key}-team`,
              name: '团队平均',
              type: 'line' as const,
              connectNulls: TREND_CONNECTS_NULLS,
              symbol: 'emptyCircle',
              symbolSize: 6,
              lineStyle: { width: 2.5, type: 'dashed' as const, color: '#8a651e' },
              itemStyle: { color: '#8a651e' },
              data: points.map((point) => [
                Date.parse(`${point.date}T00:00:00Z`),
                point.teamMean,
              ]),
            },
          ]
        : []),
    ],
  };
}

function ProfilePhysiologyRecords({
  records,
  from,
  to,
  loading,
  error,
}: {
  records: ProfilePhysiologyRecord[];
  from: string;
  to: string;
  loading: boolean;
  error: boolean;
}) {
  const selectorId = useId();
  const [selectedKey, setSelectedKey] = useState('');
  const recordKey = (record: ProfilePhysiologyRecord) =>
    JSON.stringify([record.code, record.unit, record.protocol ?? '']);
  const metrics = records.filter(
    (record, index) => records.findIndex((item) => recordKey(item) === recordKey(record)) === index
  );
  const selected = metrics.find((record) => recordKey(record) === selectedKey) ?? metrics[0];
  const points = selected
    ? records
        .filter((record) => recordKey(record) === recordKey(selected))
        .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
    : [];
  const latest = points.at(-1);
  const first = points[0];
  const change = points.length > 1 && first && latest ? latest.value - first.value : null;
  const dateValue = (date: string) => Date.parse(`${date}T00:00:00Z`);
  const option: EChartsOption = {
    animation: false,
    useUTC: true,
    grid: {
      top: 40,
      left: 12,
      right: 20,
      bottom: 24,
      outerBoundsMode: 'same',
      outerBoundsContain: 'axisLabel',
    },
    tooltip: {
      trigger: 'axis',
      renderMode: 'richText',
      confine: true,
      padding: [12, 16],
      textStyle: { fontSize: 12, lineHeight: 22 },
      valueFormatter: (value) => `${formatNumber(Number(value), 2)} ${selected?.unit ?? ''}`,
    },
    xAxis: {
      type: 'time',
      min: dateValue(from),
      max: dateValue(to) + (from === to ? 86400000 : 0),
      splitNumber: 5,
      axisLabel: { formatter: '{MM}/{dd}', hideOverlap: true },
    },
    yAxis: {
      type: 'value',
      name: selected?.unit ?? '',
      scale: true,
      splitLine: { lineStyle: { type: 'dashed' } },
    },
    series: [
      {
        id: 'physiology',
        name: selected?.label ?? '生理生化',
        type: 'line',
        data: points.map((record) => [dateValue(record.date), record.value]),
        smooth: false,
        connectNulls: TREND_CONNECTS_NULLS,
        showSymbol: true,
        symbol: 'circle',
        symbolSize: 8,
        lineStyle: { width: 3 },
      },
    ],
  };
  return (
    <AppCard variant="chart" className="professional-panel">
      <h3>生理生化</h3>
      <p className="visually-hidden" role="status">
        {loading
          ? '正在读取生理生化检测记录。'
          : error
            ? '生理生化检测记录读取失败。'
            : records.length
              ? `已加载${records.length}项生理生化检测记录。`
              : '当前周期暂无有效生理生化检测记录。'}
      </p>
      {loading ? (
        <ContentState kind="loading" title="正在读取生理生化检测记录" />
      ) : error ? (
        <ContentState kind="error" title="生理生化数据读取失败" description="请刷新页面重试。" />
      ) : !records.length ? (
        <EChart option={option} label="生理生化检测趋势，暂无有效记录" isPlaceholder />
      ) : (
        <>
          <div className="profile-physiology-toolbar">
            <label htmlFor={selectorId}>趋势指标</label>
            <select
              id={selectorId}
              value={selected ? recordKey(selected) : ''}
              onChange={(event) => setSelectedKey(event.target.value)}
            >
              {metrics.map((record) => (
                <option key={recordKey(record)} value={recordKey(record)}>
                  {record.label} · {record.unit}
                  {metrics.some(
                    (item) => item.code === record.code && recordKey(item) !== recordKey(record)
                  )
                    ? ` · ${record.protocol || '未注明协议'}`
                    : ''}
                </option>
              ))}
            </select>
          </div>
          <dl className="personal-wellness-summary" aria-label="当前指标摘要">
            <div>
              <dt>最近检测</dt>
              <dd>{latest ? `${formatNumber(latest.value, 2)} ${latest.unit}` : '—'}</dd>
              <dd>{latest?.date}</dd>
            </div>
            <div>
              <dt>周期变化</dt>
              <dd>
                {change == null
                  ? '暂无对比'
                  : `${change > 0 ? '+' : ''}${formatNumber(change, 2)} ${selected?.unit}`}
              </dd>
              <dd>{points.length} 次有效检测</dd>
            </div>
          </dl>
          <EChart
            option={option}
            label={`${selected?.label}变化趋势，单位${selected?.unit}，${points.length}次检测。原始数值见下方检测记录。`}
          />
          <p className="personal-wellness-axis-note">
            横轴：检测日期 · 纵轴：{selected?.label}（{selected?.unit}）。
            {points.length === 1
              ? '当前周期仅一次检测，显示单点，暂无变化趋势。'
              : '连线用于观察检测节点间变化，不代表每日测量。'}
          </p>
          <details>
            <summary>查看检测记录（{records.length}项）</summary>
            <div
              className="personal-wellness-data profile-physiology-records"
              role="region"
              tabIndex={0}
              aria-label="生理生化检测记录，可横向滚动"
            >
              <table>
                <caption>当前运动员 · 所选周期内的有效检测记录</caption>
                <thead>
                  <tr>
                    <th scope="col">日期</th>
                    <th scope="col">指标</th>
                    <th scope="col">结果</th>
                    <th scope="col">单位</th>
                    <th scope="col">测试协议</th>
                    <th scope="col">来源</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((record) => (
                    <tr key={record.id}>
                      <th scope="row">{record.date}</th>
                      <td>{record.label}</td>
                      <td>{formatNumber(record.value, 2)}</td>
                      <td>{record.unit}</td>
                      <td>{record.protocol || '未注明'}</td>
                      <td>
                        {/synthetic|simulation|seed|demo|estimated/i.test(record.source)
                          ? '模拟补充'
                          : '已记录'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </AppCard>
  );
}
