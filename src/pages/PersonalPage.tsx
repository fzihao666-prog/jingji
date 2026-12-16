import { Pencil, Save } from 'lucide-react';
import { ageAtBirthMonth } from '../../shared/age';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { api } from '../api';
import { AppCard, ContentState, PageContainer, PageHeader } from '../components/PageLayout';
import type { Athlete, Project, User } from '../types';
import { previousProfilePeriod, type ProfileResult } from './athlete-profile-snapshot';
import { AthleteProfileSnapshot } from './AthleteProfileSnapshot';
import { AthleteSelectorBar } from './AthleteSelectorBar';
import { BodyCompositionDialog } from './BodyCompositionDialog';
import { FmsEditDialog } from './FmsEditDialog';

const BodyCompositionModelOverview = lazy(() =>
  import('../components/AthleteProfileCharts').then((module) => ({
    default: module.BodyCompositionModelOverview,
  }))
);
const InjuryRecoveryModule = lazy(() =>
  import('../components/InjuryRecoveryModule').then((module) => ({
    default: module.InjuryRecoveryModule,
  }))
);
const AthleteBiochemistryModule = lazy(() =>
  import('./AthleteBiochemistryModule').then((module) => ({
    default: module.AthleteBiochemistryModule,
  }))
);
const TrainingReport = lazy(() =>
  import('../components/TrainingReport').then((module) => ({ default: module.TrainingReport }))
);
const AthleteAbilityCard = lazy(() =>
  import('../components/AthleteAbilityCard').then((module) => ({
    default: module.AthleteAbilityCard,
  }))
);
const FmsPersonalChart = lazy(() =>
  import('../components/TrainingAnalysisCharts').then((module) => ({
    default: module.FmsPersonalChart,
  }))
);
type Props = {
  filters?: ReactNode;
  user: User;
  athletes: Athlete[];
  from: string;
  to: string;
  athleteId: number | null;
  teamId: number | null;
  refreshKey: number;
  onAthleteChange: (athleteId: number | null) => void;
  onEditProfile?: (athlete: Athlete) => void;
  project: Project;
  onChanged: () => void;
};

type PeriodScope = {
  id: number;
  from: string;
  to: string;
  project: Project;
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
      (data) => {
        if (active) setResponse({ scope, result: { status: 'ready', data } });
      },
      () => {
        if (active) setResponse({ scope, result: { status: 'error' } });
      }
    );
    return () => {
      active = false;
    };
  }, [scope, load]);
  if (scope === null) return { status: 'idle' };
  return response && response.scope === scope ? response.result : { status: 'loading' };
}

const loadOverview = ({ id, from, to, project }: PeriodScope) =>
  api.personalOverview(id, from, to, project);

export function PersonalPage(props: Props) {
  const [reportAthleteId, setReportAthleteId] = useState<number | null>(null);
  const [fmsEditorId, setFmsEditorId] = useState<number | null>(null);
  const canSwitchAthlete = props.user.role !== 'ATL';
  const canEditProfile = canSwitchAthlete && props.user.role !== 'OBS';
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
    if (canSwitchAthlete && !selectedId && preferredId !== fallbackId) onAthleteChange(fallbackId);
  }, [canSwitchAthlete, selectedId, preferredId, fallbackId, onAthleteChange]);

  const reportRef = useRef<HTMLDetailsElement>(null);

  const [positionDraft, setPositionDraft] = useState('');
  const [positionSaving, setPositionSaving] = useState(false);
  const [positionMessage, setPositionMessage] = useState('');
  const canEditOwnPosition =
    props.user.role === 'ATL' && selectedAthlete?.id === props.user.athleteId;
  const [injuryRevision, setInjuryRevision] = useState(0);
  const { from, to, project, refreshKey } = props;
  const periodScope = useMemo(() => {
    return selectedId && previousProfilePeriod(from, to) ? { id: selectedId, from, to, project } : null;
  }, [selectedId, from, to, project]);
  const overviewScope = useMemo(
    () => (periodScope ? { ...periodScope, refreshKey, injuryRevision } : null),
    [periodScope, refreshKey, injuryRevision]
  );
  const overview = useProfileData(overviewScope, loadOverview);
  const profileMeasurements = overview.data?.overview.measurements ?? [];
  const bodyCompositionHistory = overview.data?.overview.profiles.find(
    (profile) => profile.athleteId === selectedId
  )?.bodyCompositionHistory;
  const bodyCompositionLoading = overview.status === 'loading';
  const bodyCompositionError = overview.status === 'error';
  const [bodyCompositionEditor, setBodyCompositionEditor] = useState<string | null>(null);
  const bodyCompositionEditorKey = `${selectedId}:${project}`;
  const canEditBodyComposition =
    props.user.role !== 'OBS' && (props.user.role !== 'ATL' || selectedId === props.user.athleteId);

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
        age: ageAtBirthMonth(selectedAthlete.birthDate || selectedAthlete.birthMonth, latestRecord.measurementDate),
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
      <div className="personal-page-sticky-header">
        <PageHeader
          title="运动员档案"
          className="personal-page-heading"
          filters={props.filters}
          actions={
            selectedAthlete && (
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  const report = reportRef.current;
                  if (!report) return;
                  setReportAthleteId(selectedAthlete.id);
                  report.open = true;
                  report.scrollIntoView({ block: 'start' });
                  report.querySelector('summary')?.focus({ preventScroll: true });
                }}
              >
                训练报告
              </button>
            )
          }
        />

        {canSwitchAthlete && (
          <AthleteSelectorBar
            key={`${project}:${props.teamId ?? ''}`}
            athletes={roster}
            selected={selectedAthlete}
            onChange={onAthleteChange}
          />
        )}
      </div>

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
            age={ageAtBirthMonth(selectedAthlete.birthDate || selectedAthlete.birthMonth, to)}
            asOf={to}
            onEdit={props.onEditProfile}
            overview={overview}
            positionEditor={
              canEditOwnPosition && (
                <form className="profile-position-editor" onSubmit={savePosition}>
                  <label>
                    <span className="visually-hidden">位置 / 号位</span>
                    <input
                      value={positionDraft}
                      onChange={(event) => setPositionDraft(event.target.value)}
                      maxLength={40}
                      placeholder="填写位置或号位"
                      aria-invalid={positionMessage.includes('失败')}
                      aria-describedby="position-message"
                    />
                  </label>
                  <button
                    type="submit"
                    className="primary-button"
                    disabled={
                      positionSaving ||
                      positionDraft === (selectedAthlete.athletePosition?.trim() || '')
                    }
                  >
                    <Save size={16} aria-hidden="true" />
                    {positionSaving ? '保存中' : '保存'}
                  </button>
                  <small id="position-message" role="status">
                    {positionMessage}
                  </small>
                </form>
              )
            }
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
          <section
            id="profile-test-records"
            tabIndex={-1}
            className="personal-profile-section personal-test-section"
            aria-label="测试模块"
          >
            <div className="functional-test-grid">
              <AppCard variant="chart" className="professional-panel body-composition-profile-card">
                <header className="personal-analysis-card-heading">
                  <div>
                    <span>
                      <h3>身体成分</h3>
                      <p>身体组成、肌肉量与节段分布</p>
                    </span>
                  </div>
                  {canEditBodyComposition && (
                    <button
                      type="button"
                      className="primary-button"
                      aria-disabled={bodyCompositionLoading}
                      onClick={() => {
                        if (!bodyCompositionLoading)
                          setBodyCompositionEditor(bodyCompositionEditorKey);
                      }}
                    >
                      <Pencil size={16} aria-hidden="true" />
                      修改档案
                    </button>
                  )}
                </header>
                {canEditBodyComposition && bodyCompositionEditor === bodyCompositionEditorKey && (
                  <BodyCompositionDialog
                    key={bodyCompositionEditorKey}
                    athlete={selectedAthlete}
                    history={bodyCompositionHistory ?? []}
                    defaultDate={to}
                    onClose={() => setBodyCompositionEditor(null)}
                    onSaved={props.onChanged}
                  />
                )}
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
              <div className="personal-ability-row">
                <AppCard
                  variant="chart"
                  className="professional-panel analysis-feature-panel personal-fms-card"
                >
                  <header className="personal-analysis-card-heading">
                    <h3>功能动作筛查（FMS）</h3>
                    <div className="fms-card-actions">
                      <strong>
                        {overview.status === 'loading' ? '读取中' : `${fmsMeasurementCount} 项有效`}
                      </strong>
                      {canEditProfile && (
                        <button
                          type="button"
                          className="primary-button"
                          onClick={() => setFmsEditorId(selectedAthlete.id)}
                        >
                          <Pencil size={14} aria-hidden="true" />
                          录入/编辑
                        </button>
                      )}
                    </div>
                  </header>
                  {canEditProfile && fmsEditorId === selectedAthlete.id && (
                    <FmsEditDialog
                      key={selectedAthlete.id}
                      athleteId={selectedAthlete.id}
                      athleteName={selectedAthlete.name}
                      onClose={() => setFmsEditorId(null)}
                      onSaved={props.onChanged}
                    />
                  )}
                  {overview.status === 'loading' ? (
                    <div className="professional-chart-empty">正在读取个人FMS测试…</div>
                  ) : overview.status === 'error' ? (
                    <ContentState
                      kind="error"
                      title="FMS测试读取失败"
                      description="请刷新页面重试。"
                    />
                  ) : (
                  <DeferredProfileContent
                    label="功能动作筛查"
                    className="personal-fms-content"
                  >
                    <FmsPersonalChart measurements={profileMeasurements} />
                  </DeferredProfileContent>
                  )}
                </AppCard>
                {(['fitness', 'special'] as const).map(kind => (
                  <DeferredProfileContent
                    key={kind}
                    label={kind === 'fitness' ? '体能雷达图' : '专项能力雷达图'}
                    className="personal-ability-slot"
                  >
                    <AthleteAbilityCard
                      key={selectedAthlete.id}
                      profile
                      kind={kind}
                      onResultsSaved={props.onChanged}
                      refreshKey={props.refreshKey}
                      athleteId={selectedAthlete.id}
                      teamId={selectedAthlete.teamId ?? null}
                      from={props.from}
                      to={props.to}
                    />
                  </DeferredProfileContent>
                ))}
              </div>
            </div>
          </section>

          {props.user.role !== 'OBS' && (
            <DeferredProfileContent label="生理生化指标">
              <AthleteBiochemistryModule
                key={bodyCompositionEditorKey}
                athleteId={selectedAthlete.id}
                canEdit={canEditBodyComposition}
              />
            </DeferredProfileContent>
          )}

          {props.user.role !== 'OBS' && (
            <div id="profile-injury-records" tabIndex={-1} role="region" aria-label="伤病与恢复">
              <DeferredProfileContent label="伤病与恢复">
                <InjuryRecoveryModule
                  key={selectedAthlete.id}
                  athlete={selectedAthlete}
                  user={props.user}
                  asOfDate={props.to}
                  onSaved={() => setInjuryRevision((revision) => revision + 1)}
                />
              </DeferredProfileContent>
            </div>
          )}
        </>
      )}
    </PageContainer>
  );
}

/** 保留分区标题与占位，滚动接近时再加载图表；键盘和读屏用户也可主动展开。 */
function DeferredProfileContent({
  children,
  label,
  className,
}: {
  children: ReactNode;
  label: string;
  className?: string;
}) {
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
