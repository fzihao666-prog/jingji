import { StrengthPlanMissingAthletes } from '../components/StrengthPlanMissingAthletes';
import type { StrengthDayPlanImportPreview } from '../../shared/strength-day-plan';
import { TestTemplatePanel } from '../components/TestTemplatePanel';
import { CollectionProgress } from '../components/CollectionProgress';
import { TeamTrainingImport } from '../components/TeamTrainingImport';
import { EnodeImport } from '../components/EnodeImport';
import { importStatistics, type ImportStatistics } from '../../shared/import-statistics';
import { isImportException, importReviewGroups, selectImportReviewRecord, importSessionChoices } from '../../shared/import-conflict-review';
import { ImportConflictReview } from '../components/ImportConflictReview';
import { ImportSourceRowEditor } from '../components/ImportSourceRowEditor';
import { BODY_TEMPLATE_FIELDS } from '../../shared/data-import-template';
import type { ImportDraftCleanupPreview } from '../../shared/import-draft-cleanup';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Database,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileWarning,
  RefreshCw,
  Save,
  Search,
  UploadCloud,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { dataImportPersonKey, importPersonNeedsConfirmation, normalizeImportPersonName, UNMATCHED_IMPORT_PERSON } from '../../shared/data-import-person';
import { createPortal } from 'react-dom';
import { api } from '../api';
import type {
  Athlete,
  DataImportBatch,
  DataImportAthleteCandidate,
  DataImportBatchSummary,
  DataImportItem,
  Project,
  ProjectTeam,
  User,
} from '../types';
import './DataImportPage.css';
import { PageContainer, PageHeader } from '../components/PageLayout';
import { projectLabel } from '../../shared/projects';
import { readImportReviewPosition, writeImportReviewPosition } from '../utils/import-review-position';

function ImportCountSummary({ counts }: { counts: ImportStatistics }) {
  return <details className="data-import-count-summary">
    <summary>查看完整统计与计数说明</summary>
    <p>新增{counts.newCount} · 更新{counts.updateCount} · 无变化{counts.unchangedCount} · 排除{counts.excludedCount} · 未填报{counts.unfilledRows} · 阻断错误{counts.errorCount}</p>
    <small>未填报按源行统计，其余按业务记录统计；一行可拆为多条记录。自动合并来源{counts.mergedCount}条，单独列示。</small>
  </details>;
}

type Props = {
  user: User;
  focusTrainingImport?: boolean;
  initialTeamId?: number;
  project: Project;
  projects: Project[];
  onProjectChange: (project: Project) => void;
  athletes: Athlete[];
  onChanged: () => void;
  onViewEnode: () => void;
  onViewTeamTraining: (teamId: number, date: string | null,plan?:boolean) => void;
  onViewTestResults: (athleteId: number, teamId: number, date: string) => void;
  onNavigationGuardChange?: (guard: (() => boolean) | null) => void;
};

type Correction = {
  id: number;
  eventDate?: string;
  valueNum?: number | null;
  actualReps?: number | null;
  actualWeightKg?: number | null;
  payload?: Record<string, unknown>;
  sourceCells?: Record<string, string | number | null>;
  metricCode?: string;
  side?: DataImportItem['side'];
  resolution?: '' | 'skip' | 'update';
};

type AthleteCorrection = {
  id: number;
  name?: string;
  team?: string;
  gender?: string;
  matchedAthleteId?: number | null;
  excluded?: boolean;
  confirmed?: boolean;
};

type TemplateKind = 'profile' | 'daily-training';

const ITEM_LABELS: Record<DataImportItem['itemType'], string> = {
  athlete_profile: '运动员档案',
  wellness: '恢复状态',
  training_session: '训练课次',
  training_set: '训练组次',
  test_measurement: '测试成绩',
  body_measurement: '身体测量',
  injury_record: '伤病记录',
  competitive_state: '竞技状态',
  scoring_rule: '评分规则',
  invalid_row: '错误行',
};

const STATUS_LABELS: Record<DataImportBatch['status'], string> = {
  reviewing: '待确认',
  committed: '已入库',
  failed: '失败',
  rolled_back: '已撤销',
};

const PAGE_SIZE = 50;

function numberOrUndefined(value: string): number | null | undefined {
  if (value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function payloadNumber(payload: Record<string, unknown>, key: string): string {
  const value = payload[key];
  return value === null || value === undefined ? '' : String(value);
}

function SourceMeasurement({ value }: { value: unknown }) {
  if (!value || typeof value !== 'object' || !('sourceUnit' in value) || !('standardUnit' in value)
      || !('sourceValue' in value) || typeof value.sourceValue !== 'string'
      || typeof value.sourceUnit !== 'string' || value.sourceUnit === value.standardUnit) return null;
  return <small>原值 {value.sourceValue} {value.sourceUnit} → 标准单位 {String(value.standardUnit)}</small>;
}

function templateBodyField(item: DataImportItem) {
  const column = item.payload.testTemplateColumn;
  return column && typeof column === 'object' && 'bodyField' in column ? column.bodyField : undefined;
}

export function DataImportPage({ user, focusTrainingImport, initialTeamId, project, projects, onProjectChange, athletes, onChanged, onNavigationGuardChange, onViewEnode, onViewTeamTraining, onViewTestResults }: Props) {
  const positionKey = `jingji:import-review:${user.id}:${project}`;
  const reviewRef = useRef<HTMLElement>(null);
  const reviewScrollRef = useRef<HTMLDivElement>(null);
  const reviewScrollTop = useRef(0);
  const reviewEntryRef = useRef<HTMLButtonElement>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [metrics, setMetrics] = useState<Array<{ code: string; label: string; unit: string }>>([]);
  const [mobileIndex, setMobileIndex] = useState(0);
  const [isCompact, setIsCompact] = useState(() => window.matchMedia('(max-width: 720px)').matches);
  const trainingCard = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focusTrainingImport) trainingCard.current?.scrollIntoView({ block: 'center' });
  }, [focusTrainingImport]);
  const [teamTrainingBusy, setTeamTrainingBusy] = useState(false);
  const [enodeBusy, setEnodeBusy] = useState(false);
  const navigationState = useRef({ unsaved: false, busy: false });
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [templateTeam, setTemplateTeam] = useState('');
  const [testTemplateOpen, setTestTemplateOpen] = useState(false);
  const testTemplateOpener = useRef<HTMLButtonElement>(null);
  const historyScopeRef = useRef({ project, team: templateTeam });
  historyScopeRef.current = { project, team: templateTeam };
  const [templateTeamsProject, setTemplateTeamsProject] = useState<Project | null>(null);
  const [teams, setTeams] = useState<ProjectTeam[]>([]);
  const [batch, setBatch] = useState<DataImportBatch | null>(null);
  const [batches, setBatches] = useState<DataImportBatchSummary[]>([]);
  const [busy, setBusy] = useState<
    'analyze' | 'save' | 'commit' | 'load' | 'template' | 'discard' | 'cleanup' | 'errors' | ''
  >('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [reviewRevision, setReviewRevision] = useState(0);
  const [savingReviewGroups, setSavingReviewGroups] = useState<Set<number>>(new Set());
  const [pendingSelections, setPendingSelections] = useState<Set<number>>(new Set());
  const [filter, setFilter] = useState<'exception' | 'duplicate' | 'overwrite' | 'all'>(
    'exception'
  );
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [reviewGroupPage, setReviewGroupPage] = useState(0);
  const correctionQueue = useRef(Promise.resolve());
  const knownRevisions = useRef(new Map<string, number>());
  const expectedRevision = (current: DataImportBatch) => knownRevisions.current.get(current.id) ?? current.revision;
  const rememberRevision = (current: DataImportBatch) => {
    knownRevisions.current.set(current.id, Math.max(knownRevisions.current.get(current.id) ?? 0, current.revision));
  };
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const [corrections, setCorrections] = useState<Map<number, Correction>>(new Map());
  const [athleteCorrections, setAthleteCorrections] = useState<Map<number, AthleteCorrection>>(
    new Map()
  );
  const [reviewOpen, setReviewOpen] = useState(false);
  const [personDialogOpen, setPersonDialogOpen] = useState(false);
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [strengthPreview, setStrengthPreview] = useState<(StrengthDayPlanImportPreview & {
    file: File; project: Project;
  }) | null>(null);
  const strengthConfirmDialog = useRef<HTMLDialogElement>(null);
  const strengthConfirmTrigger = useRef<HTMLButtonElement>(null);
  const [strengthConfirmError, setStrengthConfirmError] = useState('');
  const [duplicateDialogOpen, setDuplicateDialogOpen] = useState(false);
  const [result, setResult] = useState<{
    message: string;
    createdAthletes: number;
    linkedAthletes: number;
    createdRecords: number;
    updatedRecords: number;
    skipped: number;
    receipt?: ImportStatistics;
    filledProfileFields: number;
    overwrittenProfileFields: number;
  } | null>(null);

  const [cleanupPreview, setCleanupPreview] = useState<(ImportDraftCleanupPreview & { project: Project }) | null>(null);
  const cleanupProjectRef = useRef(project);
  cleanupProjectRef.current = project;

  const previewExpiredDrafts = async () => {
    if (busy || hasUnsavedChanges) return;
    setBusy('cleanup');
    setError('');
    setCleanupPreview(null);
    try {
      const preview = await api.expiredImportDrafts(project);
      if (cleanupProjectRef.current !== project) return;
      const drafts = preview.drafts.filter(item => item.id !== batch?.id);
      setCleanupPreview({ ...preview, project, drafts });
      if (!drafts.length) setMessage('没有可清理的过期草稿；当前打开的批次不会加入清理。');
    } catch (error) { if (cleanupProjectRef.current === project) setError(error instanceof Error ? error.message : '预览失败。'); }
    finally { setBusy(current => current === 'cleanup' ? '' : current); }
  };
  const cleanupExpiredDrafts = async () => {
    if (busy || hasUnsavedChanges || cleanupPreview?.project !== project || !cleanupPreview.drafts.length) return;
    if (!window.confirm(`确定永久删除预览中的${cleanupPreview.drafts.length}个过期草稿及暂存明细？此操作无法恢复，正式数据和已入库批次不受影响。`)) return;
    setBusy('cleanup');
    setError('');
    try {
      const result = await api.cleanupExpiredImportDrafts(project, cleanupPreview.drafts.map(({ id, revision }) => ({ id, revision })));
      if (cleanupProjectRef.current !== project) return;
      setBatches(current => current.filter(item => !result.deletedIds.includes(item.id)));
      setCleanupPreview(null);
      setMessage(result.message);
    } catch (error) {
      if (cleanupProjectRef.current === project) { setCleanupPreview(null); setError(error instanceof Error ? error.message : '清理失败，请重新预览。'); }
    } finally { setBusy(current => current === 'cleanup' ? '' : current); }
  };

  const refreshBatches = useCallback(async () => {
    try {
      const list = await api.dataImportBatches(project, templateTeam);
      if (historyScopeRef.current.project === project && historyScopeRef.current.team === templateTeam) setBatches(list.batches);
    } catch (nextError) {
      if (historyScopeRef.current.project === project && historyScopeRef.current.team === templateTeam) setError(nextError instanceof Error ? nextError.message : '导入记录加载失败。');
    }
  }, [project, templateTeam]);

  useEffect(() => {
    if (templateTeamsProject !== project) return;
    setBatches([]);
    void refreshBatches();
  }, [project, templateTeamsProject, refreshBatches]);

  useEffect(() => {
    let cancelled = false;
    setStrengthPreview(null);
    setTemplateTeamsProject(null);
    setTemplateTeam('');
    setTeams([]);
    setMetrics([]);
    void api.dataImportMetrics(project).then(result => { if (!cancelled) setMetrics(result.metrics); })
      .catch(error => { if (!cancelled) setError(error instanceof Error ? error.message : '测试项目加载失败。'); });
    setBatch(null);
    setReviewOpen(false);
    setBatches([]);
    setSaveFailed(false);
    setFile(null);
    setPendingSelections(new Set());
    setCorrections(new Map());
    setAthleteCorrections(new Map());
    setMessage('');
    setError('');
    setResult(null);
    setPersonDialogOpen(false);
    setConfirmDialogOpen(false);
    setDuplicateDialogOpen(false);
    void api
      .adminTeams()
      .then((list) => {
        if (cancelled) return;
        const available = list.teams.filter((team) => team.project === project);
        setTeams(available);
        const initialTeam = available.find((team) => team.id === initialTeamId);
        setTemplateTeam(initialTeam?.name ?? (available.length === 1 ? available[0].name : ''));
        setTemplateTeamsProject(project);
      })
      .catch((nextError) => {
        if (!cancelled) setError(nextError instanceof Error ? nextError.message : '队伍列表加载失败。');
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, initialTeamId]);

  const startReview = (next: DataImportBatch, confirmIfReady = false) => {
    setCleanupPreview(null);
    rememberRevision(next);
    const savedPosition = readImportReviewPosition(positionKey);
    const restoring = !confirmIfReady && savedPosition?.batchId === next.id ? savedPosition : null;
    setReviewGroupPage(restoring?.reviewGroupPage ?? 0);
    setFilter(restoring?.filter ?? (next.status === 'committed' ? 'all' : 'exception'));
    setQuery(restoring?.query ?? '');
    setBatch(next);
    setCorrections(new Map());
    setAthleteCorrections(new Map());
    setPage(restoring?.page ?? 0);
    setMobileIndex(0);
    setSaveFailed(false);
    setResult(null);
    const unresolved = next.athleteCandidates.filter(
      (candidate) => importPersonNeedsConfirmation(candidate, next.items)
    );
    const readyToConfirm = confirmIfReady && next.status === 'reviewing' && !unresolved.length &&
      next.errorCount === 0 && next.items.some(item =>
        (item.quality === 'valid' || item.quality === 'warning') &&
        item.resolution !== 'skip' && !item.payload.valueAutoMerged
      );
    if (batch?.id !== next.id) reviewScrollTop.current = 0;
    setReviewOpen(next.status === 'reviewing');
    setPersonDialogOpen(next.status === 'reviewing' && unresolved.length > 0);
    setDuplicateDialogOpen(false);
    setConfirmDialogOpen(readyToConfirm);
    if (next.status === 'committed') {
      setMessage(`该文件已完成入库：写入${next.importedCount}条、跳过${next.skippedCount}条；无需再次确认人员或提交。当前显示历史导入结果。`);
    } else if (next.status === 'reviewing') {
      setMessage(unresolved.length
        ? `已识别${next.itemCount}条候选数据；还有${unresolved.length}名人员待确认，请完成人员确认后校对数据。`
        : readyToConfirm ? '' : `已识别${next.itemCount}条候选数据，请校对后确认导入。`);
    } else {
      setMessage('该历史批次当前不能提交，请检查批次状态后重新上传文件。');
    }
  };

  const analyze = async (options?: { reparse?: boolean }) => {
    if (!file || !templateTeam || templateTeamsProject !== project) return;
    if (hasUnsavedChanges && !window.confirm('当前批次有未保存修改，上传其他文件会丢失这些修改。是否继续？')) return;
    setStrengthPreview(null);
    setStrengthConfirmError('');
    setBusy('analyze');
    setError('');
    setMessage('');
    try {
      const info = await api.analyzeDataImport(file, project, undefined, { ...options, team: templateTeam, expectedRevision: options?.reparse && batch ? expectedRevision(batch) : undefined });
      if ('strengthDayPlan' in info) {
        setStrengthPreview({ file, project, ...info.strengthDayPlan });
        return;
      }
      if (info.batch.status === 'committed') {
        startReview(info.batch);
        await refreshBatches();
        return;
      }
      if (info.batch.status === 'reviewing' && info.batch.summary.duplicateFile && !options?.reparse) {
        rememberRevision(info.batch);
        setBatch(info.batch);
        setReviewOpen(false);
        setPersonDialogOpen(false);
        setConfirmDialogOpen(false);
        setDuplicateDialogOpen(true);
        setMessage('该文件已上传过，可继续上次校对，或按当前参数重新解析。');
        await refreshBatches();
        return;
      }
      startReview(info.batch, true);
      await refreshBatches();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '文件解析失败。');
    } finally {
      setBusy('');
    }
  };

  const downloadTemplate = async (kind: TemplateKind) => {
    setBusy('template');
    setError('');
    setMessage('');
    try {
      await api.downloadDataImportTemplate(kind, project, templateTeam || undefined);
      setMessage(kind === 'daily-training' ? '每日训练模板已开始下载。' : '分用途模板已开始下载（含已有人员预填）。');
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '模板下载失败。');
    } finally {
      setBusy('');
    }
  };

  const downloadErrors = async () => {
    if (!batch) return;
    setBusy('errors');
    try {
      await api.downloadDataImportErrorReport(batch.id, batch.filename);
      setMessage('问题清单已开始下载，包含工作表、行号与错误原因。');
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '问题清单导出失败。');
    } finally {
      setBusy('');
    }
  };

  const refreshPendingMatches = async (draft: DataImportBatch) =>
    draft.status === 'reviewing' && draft.athleteCandidates.some(candidate =>
      candidate.status === 'pending' && !candidate.excluded && !candidate.matchedAthleteId && candidate.team)
      ? (await api.updateDataImportAthletes(draft.id, [], expectedRevision(draft), true)).batch
      : draft;

  const loadBatch = async (id: string) => {
    if (hasUnsavedChanges && !window.confirm('当前批次有未保存修改，切换批次会丢失这些修改。是否继续？')) return;
    setBusy('load');
    setError('');
    setMessage('');
    try {
      const info = await api.dataImportBatch(id);
      startReview(await refreshPendingMatches(info.batch));
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '批次加载失败。');
    } finally {
      setBusy('');
    }
  };

  const discardBatch = async (item: DataImportBatchSummary) => {
    if (busy || item.status !== 'reviewing') return;
    if (
      !window.confirm(
        `确定放弃提交“${item.filename}”？该批次及相关暂存数据将被永久删除，无法恢复。`
      )
    )
      return;
    setBusy('discard');
    setError('');
    setMessage('');
    try {
      const info = await api.discardDataImport(item.id, project);
      setBatches((current) => current.filter((entry) => entry.id !== item.id));
      if (batch?.id === item.id) {
        setBatch(null);
        setCorrections(new Map());
        setAthleteCorrections(new Map());
        setFile(null);
        if (fileRef.current) fileRef.current.value = '';
      }
      setMessage(info.message);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '放弃提交失败。');
    } finally {
      setBusy('');
    }
  };

  const patchItem = (itemId: number, patch: Omit<Correction, 'id'>) => {
    setBatch((current) =>
      current
        ? {
            ...current,
            items: current.items.map((item) =>
              item.id === itemId ? { ...item, ...patch, payload: patch.payload ? { ...item.payload, ...patch.payload } : item.payload } : item
            ),
          }
        : current
    );
    setCorrections((current) => {
      const next = new Map(current);
      const prior = next.get(itemId) || { id: itemId };
      next.set(itemId, {
        ...prior,
        ...patch,
        payload: patch.payload ? { ...(prior.payload || {}), ...patch.payload } : prior.payload,
        sourceCells: patch.sourceCells ? { ...(prior.sourceCells || {}), ...patch.sourceCells } : prior.sourceCells,
      });
      return next;
    });
  };

  const sourceCorrectionId = (item: DataImportItem) => {
    const source = item.payload.sourceRow as { rowIndex?: number } | undefined;
    return batch?.items.find(entry => entry.sourceSheet === item.sourceSheet && source?.rowIndex !== undefined &&
      (entry.payload.sourceRow as { rowIndex?: number } | undefined)?.rowIndex === source.rowIndex)?.id ?? item.id;
  };

  const patchAthleteCandidate = (candidateId: number, patch: Omit<AthleteCorrection, 'id'>) => {
    setBatch((current) =>
      current
        ? {
            ...current,
            athleteCandidates: current.athleteCandidates.map((candidate) =>
              candidate.id === candidateId ? { ...candidate, ...patch } : candidate
            ),
          }
        : current
    );
    setAthleteCorrections((current) => {
      const next = new Map(current);
      next.set(candidateId, {
        ...(next.get(candidateId) || { id: candidateId }),
        ...patch,
      });
      return next;
    });
  };

  const teamSuggestions = (candidate: DataImportAthleteCandidate) => {
    const matches = [...candidate.suggested, ...athletes.filter(athlete => athlete.project === candidate.project)]
      .filter(entry => entry.team === candidate.team &&
        normalizeImportPersonName(entry.name) === normalizeImportPersonName(candidate.name));
    return [...new Map(matches.map(entry => [entry.id, entry])).values()];
  };

  const needsIdentityChoice = (candidate: DataImportAthleteCandidate) =>
    teamSuggestions(candidate).length > 1 ||
    candidate.messages.some(message => message === UNMATCHED_IMPORT_PERSON || message.includes('系统运动员编号') || message.includes('档案已停用'));

  const canBulkCreatePerson = (candidate: DataImportAthleteCandidate) =>
    Boolean(candidate.team) && !candidate.matchedAthleteId &&
    !candidate.messages.some(message => message.includes('系统运动员编号') || message.includes('档案已停用')) &&
    teamSuggestions(candidate).length === 0;

  const personBadge = (candidate: DataImportAthleteCandidate) => {
    if (candidate.excluded) return '已排除';
    if (candidate.status === 'created') return '新建';
    return canBulkCreatePerson(candidate) ? '待建档' : '';
  };


  const saveCorrections = async (
    overrideAthlete?: Map<number, AthleteCorrection>,
    overrideItems?: Map<number, Correction>
  ) => {
    const athleteMap = overrideAthlete ?? athleteCorrections;
    const itemMap = overrideItems ?? corrections;
    if (!batch || busyRef.current) return null;
    busyRef.current = 'save';
    setBusy('save');
    setError('');
    setSaveFailed(false);
    try {
      let currentBatch = batch;
      if (athleteMap.size) {
        const changes = [...athleteMap.values()];
        for (let offset = 0; offset < changes.length; offset += 500) {
          const group = changes.slice(offset, offset + 500);
          currentBatch = (await api.updateDataImportAthletes(batch.id, group, expectedRevision(currentBatch))).batch;
          rememberRevision(currentBatch);
          setBatch(currentBatch);
          setAthleteCorrections(current => {
            const remaining = new Map(current);
            for (const correction of group) remaining.delete(correction.id);
            return remaining;
          });
        }
      }
      if (itemMap.size || !athleteMap.size)
        currentBatch = (await api.updateDataImportItems(batch.id, [...itemMap.values()], undefined, expectedRevision(currentBatch))).batch;
      rememberRevision(currentBatch);
      setBatch(currentBatch);
      setCorrections(new Map());
      setAthleteCorrections(new Map());
      setMessage('校对内容已保存，服务端已按最终数据重新校验并检测重复。');
      return currentBatch;
    } catch (nextError) {
      setSaveFailed(true);
      setError(nextError instanceof Error ? nextError.message : '校对内容保存失败。');
      return null;
    } finally {
      setBusy('');
    }
  };

  // 连续编辑串行保存；只把最新一轮响应用于页面，避免旧响应覆盖正在输入的值。
  useEffect(() => {
    const batchId = batch?.id;
    if (!batchId || !corrections.size || athleteCorrections.size || [...corrections.values()].some(item => item.sourceCells)) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      correctionQueue.current = correctionQueue.current.then(async () => {
        if (cancelled) return;
        setBusy('save');
        setSaveFailed(false);
        try {
          const info = await api.updateDataImportItems(batchId, [...corrections.values()], undefined, expectedRevision(batch));
          rememberRevision(info.batch);
          if (!cancelled) {
            setBatch(info.batch);
            setCorrections(new Map());
            setError('');
          }
        } catch (error) {
          if (!cancelled) { setSaveFailed(true); setError(error instanceof Error ? error.message : '自动校验失败，请重试保存。'); }
        } finally {
          setBusy(current => current === 'save' ? '' : current);
        }
      });
    }, 600);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [corrections, athleteCorrections.size, batch]);

  const hasUnsavedChanges = corrections.size > 0 || athleteCorrections.size > 0 || pendingSelections.size > 0;
  navigationState.current = { unsaved: hasUnsavedChanges, busy: enodeBusy || teamTrainingBusy || Boolean(busy) || savingReviewGroups.size > 0 };
  useEffect(() => {
    onNavigationGuardChange?.(() => {
      if (navigationState.current.busy) {
        setError('正在处理导入，请等待完成后再离开。');
        return false;
      }
      return !navigationState.current.unsaved || window.confirm('当前导入有未保存修改，离开会丢失这些修改。确定离开？');
    });
    return () => onNavigationGuardChange?.(null);
  }, [onNavigationGuardChange]);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 720px)');
    const update = () => setIsCompact(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (!batch || batch.project !== project) return;
    writeImportReviewPosition(positionKey, { batchId: batch.id, filter, query, page, reviewGroupPage, selectedPersonId: null });
  }, [positionKey, project, batch, filter, query, page, reviewGroupPage]);
  useEffect(() => { setMobileIndex(0); }, [filter, query, page]);
  useEffect(() => {
    if (!hasUnsavedChanges && !enodeBusy && !teamTrainingBusy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasUnsavedChanges, enodeBusy, teamTrainingBusy]);

  useEffect(() => {
    if (!message || error) return;
    const timer = window.setTimeout(() => setMessage(''), 3250);
    return () => window.clearTimeout(timer);
  }, [message, error]);

  const showReview = reviewOpen && Boolean(batch) && !personDialogOpen &&
    !confirmDialogOpen && !duplicateDialogOpen;

  const closeReview = useCallback(() => {
    if (navigationState.current.busy) return;
    if (navigationState.current.unsaved) {
      setError('请先保存校对修改，再关闭弹窗。');
      return;
    }
    setReviewOpen(false);
  }, []);

  useEffect(() => {
    if (showReview && reviewScrollRef.current) reviewScrollRef.current.scrollTop = reviewScrollTop.current;
    if (!showReview && !personDialogOpen && !confirmDialogOpen && !duplicateDialogOpen) return;
    const previous = document.activeElement;
    const dialog = document.querySelector<HTMLElement>('.data-import-dialog-backdrop [role="dialog"]');
    if (!dialog) return;
    const focusable = () => [...dialog.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, a[href], [tabindex="0"]'
    )].filter(element => element.getClientRects().length > 0);
    (showReview ? dialog : focusable()[0] ?? dialog).focus({ preventScroll: true });
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (showReview) closeReview();
        else if (!busyRef.current) {
          setPersonDialogOpen(false);
          setConfirmDialogOpen(false);
          setDuplicateDialogOpen(false);
        }
      }
      if (event.key !== 'Tab') return;
      const elements = focusable();
      const first = elements[0], last = elements.at(-1);
      if (!first) {
        event.preventDefault();
      } else if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    dialog.addEventListener('keydown', handleKey);
    return () => {
      dialog.removeEventListener('keydown', handleKey);
      if (showReview && reviewEntryRef.current) reviewEntryRef.current.focus({ preventScroll: true });
      else if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [showReview, personDialogOpen, confirmDialogOpen, duplicateDialogOpen, closeReview]);

  const unconfirmedPersons = useMemo(() => {
    if (!batch) return [];
    return batch.athleteCandidates.filter(
      (candidate) => importPersonNeedsConfirmation(candidate, batch.items)
    );
  }, [batch]);

  const commit = async () => {
    if (batch?.items.some(item => pendingSelections.has(item.id))) { setError('选择尚未保存，请等待保存完成；保存失败时请重新点击要采用的值。'); return; }
    if (!batch) return;
    setError('');
    setMessage('');
    let currentBatch = batch;
    if (corrections.size || athleteCorrections.size) {
      const saved = await saveCorrections();
      if (!saved) return;
      currentBatch = saved;
    }
    const stillUnconfirmed = currentBatch.athleteCandidates.filter(
      (candidate) => importPersonNeedsConfirmation(candidate, currentBatch.items)
    );
    if (stillUnconfirmed.length) {
      setError(`还有${stillUnconfirmed.length}名运动员未完成人员确认，请先处理。`);
      setPersonDialogOpen(true);
      return;
    }
    if (currentBatch.errorCount > 0) {
      setError(
        `还有 ${currentBatch.errorCount} 条错误。请按列表中的位置和原因修正后再提交。`
      );
      return;
    }
    setConfirmDialogOpen(true);
  };

  const doCommit = async () => {
    if (!batch) return;
    setBusy('commit');
    try {
      const info = await api.commitDataImport(batch.id, 'update', expectedRevision(batch));
      rememberRevision(info.batch);
      setBatch(info.batch);
      setConfirmDialogOpen(false);
      setReviewOpen(false);
      setMessage(info.message);
      setResult({
        message: info.message,
        createdAthletes: info.createdAthletes,
        linkedAthletes: info.linkedAthletes,
        createdRecords: info.createdRecords,
        updatedRecords: info.updatedRecords,
        skipped: info.skipped,
        receipt: info.receipt,
        filledProfileFields: info.filledProfileFields,
        overwrittenProfileFields: info.overwrittenProfileFields,
      });
      await refreshBatches();
      onChanged();
    } catch (nextError) {
      setConfirmDialogOpen(false);
      setError(nextError instanceof Error ? nextError.message : '正式入库失败。');
    } finally {
      setBusy('');
    }
  };

  const peopleToReview = personDialogOpen ? batch?.athleteCandidates.filter(candidate =>
    !candidate.matchedAthleteId && (unconfirmedPersons.includes(candidate) || athleteCorrections.has(candidate.id))
  ) ?? [] : [];
  const bulkCreatePeople = peopleToReview.filter(candidate =>
    !candidate.excluded && !candidate.confirmed && canBulkCreatePerson(candidate)
  );

  const confirmAndContinue = async () => {
    if (!batch) return;
    const bulkCreateIds = new Set(bulkCreatePeople.map(candidate => candidate.id));
    const nextMap = new Map(athleteCorrections);
    for (const candidate of unconfirmedPersons) {
      const create = bulkCreateIds.has(candidate.id);
      if (!candidate.matchedAthleteId && !create && (!candidate.team || needsIdentityChoice(candidate))) continue;
      nextMap.set(candidate.id, {
        ...(nextMap.get(candidate.id) || { id: candidate.id }),
        ...(create ? { matchedAthleteId: null } : {}),
        confirmed: true,
      });
    }
    const pendingFix = unconfirmedPersons.find(candidate =>
      !candidate.matchedAthleteId && !bulkCreateIds.has(candidate.id) &&
      (!candidate.team || needsIdentityChoice(candidate))
    );
    if (pendingFix) {
      setError(`请在名单中处理“${pendingFix.name}”的${pendingFix.team ? '档案匹配' : '所属队伍'}。`);
      return;
    }
    if (!nextMap.size) {
      setReviewOpen(true);
      setPersonDialogOpen(false);
      return;
    }
    const saved = await saveCorrections(nextMap);
    if (!saved) return;
    if (bulkCreatePeople.length) {
      startReview(saved, true);
      return;
    }
    setReviewOpen(true);
    setPersonDialogOpen(false);
    setMessage('运动员信息已保存，请继续数据校对。');
  };

  const reviewGroups = useMemo(() => importReviewGroups(batch?.items || []), [batch]);
  const pendingReviewGroups = reviewGroups.filter(group => group.some(isImportException));
  const bulkReviewGroups = pendingReviewGroups.filter(group => !group.some(item =>
    item.payload.valueReviewDecision || importSessionChoices(item).length > 1
  ));
  const recordCount = Math.max(0, ...bulkReviewGroups.map(group => group.length));
  const visibleReviewGroups = filter === 'exception' ? pendingReviewGroups
    : filter === 'overwrite' ? reviewGroups.filter(group => group.some(item => item.conflict?.fields.some(field => field.overwrites)))
    : reviewGroups;
  const matchingReviewGroups = visibleReviewGroups.filter(group => !query.trim() || group.some(item => `${item.rawAthleteName} ${item.athleteName} ${item.eventDate} ${item.metricLabel} ${item.metricCode} ${item.testType} ${item.exerciseName}`.includes(query.trim())));
  const reviewGroupPages = Math.max(1, Math.ceil(matchingReviewGroups.length / 8));
  const currentReviewPage = Math.min(reviewGroupPage, reviewGroupPages - 1);
  const reviewGroupIds = useMemo(() => new Set(reviewGroups.flatMap(group => group.map(item => item.id))), [reviewGroups]);
  // 本次导入将新建的测试指标：方向决定它能否参与评分和冠军标准，必须在入库前定好。
  const pendingNewMetrics = useMemo(() => {
    const groups = new Map<string, { code: string; label: string; unit: string; count: number; itemId: number; direction: string }>();
    for (const item of batch?.items || []) {
      if (item.itemType !== 'test_measurement' || !item.payload.newTestField || item.payload.testTemplateColumn) continue;
      if (item.quality === 'skipped' || item.resolution === 'skip') continue;
      const direction = typeof item.payload.newTestFieldDirection === 'string' ? item.payload.newTestFieldDirection : 'neutral';
      const existing = groups.get(item.metricCode);
      if (existing) { existing.count += 1; continue; }
      groups.set(item.metricCode, {
        code: item.metricCode,
        label: item.metricLabel || item.metricCode,
        unit: item.unit || '',
        count: 1,
        itemId: item.id,
        direction,
      });
    }
    return [...groups.values()];
  }, [batch]);
  const handleValueReview = async (updates: Correction[], bulk = false) => {
    const targetId = updates[0]?.id;
    const scoped = !bulk && updates.length > 0 && updates.every(update => update.id === targetId && update.payload?.valueReview);
    if (bulk) setBusy('save');
    const current = corrections.size || athleteCorrections.size ? await saveCorrections() : batch;
    if (!current) { if (bulk) setBusy(''); return; }
    if (scoped) setSavingReviewGroups(previous => new Set(previous).add(targetId));
    else setBusy('save');
    setError('');
    try {
      const result = await api.updateDataImportItems(current.id, updates, scoped ? targetId : undefined, expectedRevision(current));
      rememberRevision(result.batch);
      setBatch(previous => {
        if (!previous || previous.id !== current.id) return previous;
        if (!result.partial) return result.batch;
        const updated = new Map(result.batch.items.map(item => [item.id, item]));
        const items = previous.items.map(item => updated.get(item.id) || item);
        const active = items.filter(item => item.quality !== 'skipped' && item.itemType !== 'invalid_row');
        return { ...previous, revision: result.batch.revision, items,
          validCount: items.filter(item => item.quality === 'valid').length,
          warningCount: items.filter(item => item.quality === 'warning').length,
          errorCount: items.filter(item => item.quality === 'error').length,
          counts: { ...previous.counts,
            newCount: active.filter(item => !item.conflict?.exists).length,
            duplicateCount: active.filter(item => item.conflict?.exists).length,
            overwriteCount: active.filter(item => item.conflict?.fields.some(field => field.overwrites)).length,
            invalidCount: items.filter(item => item.itemType === 'invalid_row' || item.quality === 'error').length,
          },
        };
      });
      setPendingSelections(previous => new Set([...previous].filter(id => !updates.some(update => update.id === id))));
      if (bulk) setReviewRevision(previous => previous + 1);
      setMessage(bulk ? `已将所选记录应用到全部 ${updates.length} 组待审查数据；缺少的冲突字段仍需选择。` : '选择已保存。');
    } catch (error) {
      setError(error instanceof Error ? error.message : '选择保存失败，请重新点击要采用的值。');
    } finally {
      if (scoped) setSavingReviewGroups(previous => new Set([...previous].filter(id => id !== targetId)));
      else setBusy('');
    }
  };

  const filteredItems = useMemo(() => {
    if (!batch) return [];
    const needle = query.trim().toLowerCase();
    return batch.items
      .filter((item) => {
        if ((reviewGroupIds.has(item.id) && item.quality !== 'error') || item.payload.valueAutoMerged) return false;
        if (filter !== 'all' && item.payload.valueAutoMergeSources && item.quality === 'valid' && !item.conflict?.fields.some(field => field.overwrites)) return false;
        if (filter === 'exception' && !isImportException(item))
          return false;
        if (filter === 'duplicate' && !item.conflict?.exists) return false;
        if (filter === 'overwrite' && !item.conflict?.fields.some(field => field.overwrites))
          return false;
        if (!needle) return true;
        return [
          item.rawAthleteName,
          item.athleteName,
          item.exerciseName,
          item.metricLabel,
          item.sourceSheet,
          item.sourceAddress,
        ].some((value) => value.toLowerCase().includes(needle));
      })
      .sort((a, b) => {
        const rank = (item: DataImportItem) =>
          item.itemType === 'invalid_row' || item.quality === 'error'
            ? 0
            : item.quality === 'warning'
              ? 1
              : item.conflict?.fields.some(field => field.overwrites) ? 2 : item.conflict?.exists ? 3 : 4;
        return rank(a) - rank(b);
      });
  }, [batch, filter, query, reviewGroupIds]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages - 1);
  const pageItems = filteredItems.slice(currentPage * PAGE_SIZE, currentPage * PAGE_SIZE + PAGE_SIZE);
  const compactIndex = Math.min(mobileIndex, Math.max(0, pageItems.length - 1));
  const displayedItems = isCompact ? pageItems.slice(compactIndex, compactIndex + 1) : pageItems;
  const goToErrors = () => {
    setFilter('exception');
    setQuery('');
    setPage(0);
    setReviewGroupPage(0);
    setMobileIndex(0);
    reviewScrollRef.current?.scrollTo({ top: 0 });
    reviewRef.current?.focus({ preventScroll: true });
  };

  const renderReviewIssue = (item: DataImportItem) => {
    const errors = item.messages.filter(message => message.startsWith('错误：'));
    const reasons = errors.length ? errors : item.messages;
    const source = `${item.sourceSheet}!`;
    const reasonId = `import-issue-${item.id}`;
    const hasCellLocation = reasons.some(message => message.replace(/^(错误|警告)：/, '').startsWith(source));
    const canEditSource = batch?.status === 'reviewing' && item.payload.sourceRow && !item.payload.sourceRowOutdated && !item.payload.valueReviewDecision;
    return (
      <div className="data-import-issue">
        <strong>{item.sourceSheet}{!hasCellLocation && ` · ${item.sourceAddress}`}</strong>
        {reasons.length > 0 && <ul id={reasonId}>
          {Array.from(new Set(reasons)).map(message => {
            const raw = message.replace(/^(错误|警告)：/, '');
            const located = raw.startsWith(source) ? /^([A-Z]+\d+)\s+(.+)$/.exec(raw.slice(source.length)) : null;
            const description = located?.[2] ?? raw;
            const reason = canEditSource ? description.replace(/；请修正原文件后重新上传.*$/, '') : description;
            return <li key={message}>{located && <strong>{located[1]}{'\u3000'}</strong>}{reason}</li>;
          })}
        </ul>}
        {batch?.status === 'reviewing' && item.quality === 'error' && <ImportSourceRowEditor
          item={item}
          metrics={metrics}
          disabled={Boolean(busy) || Boolean(item.payload.valueReviewDecision) || corrections.get(item.id)?.resolution !== undefined}
          describedBy={reasons.length ? reasonId : undefined}
          pending={corrections.get(sourceCorrectionId(item))?.sourceCells}
          onChange={sourceCells => patchItem(sourceCorrectionId(item), { sourceCells })}
          onSave={() => void saveCorrections()}
        />}
      </div>
    );
  };

  const summaryPreview = useMemo(() => {
    if (!batch) return null;
    const importable = batch.items.filter(
      (item) => (item.quality === 'valid' || item.quality === 'warning') && item.resolution !== 'skip' && !item.payload.valueAutoMerged && item.itemType !== 'invalid_row'
    );
    const excludedKeys = new Set(
      batch.athleteCandidates.filter((candidate) => candidate.excluded).map((c) => c.normalizedName)
    );
    const active = importable.filter((item) => !excludedKeys.has(dataImportPersonKey(item)));
    const createPersons = batch.athleteCandidates.filter(
      (candidate) =>
        candidate.status === 'pending' && !candidate.excluded && !candidate.matchedAthleteId &&
        active.some(item => dataImportPersonKey(item) === candidate.normalizedName)
    );
    const linkPersons = batch.athleteCandidates.filter(
      (candidate) =>
        (candidate.status === 'pending' && candidate.matchedAthleteId) ||
        candidate.status === 'matched'
    );
    const statistics = importStatistics(batch.items, excludedKeys, batch.summary.unfilledRows || 0);
    const { newCount: newRecords, updateCount: updateRecords } = statistics;
    const skipRecords = statistics.unchangedCount + statistics.excludedCount + statistics.mergedCount;
    const overwriteFields = active.reduce(
      (sum, item) => sum + (item.conflict?.fields.filter((field) => field.overwrites).length || 0),
      0
    );
    return {
      createPersons: createPersons.length,
      linkPersons: linkPersons.length,
      statistics,
      newRecords,
      updateRecords,
      skipRecords,
      overwriteFields,
    };
  }, [batch]);

  const selectedTeam = templateTeamsProject === project
    ? teams.find(team => team.name === templateTeam)
    : undefined;

  const currentStrengthPreview = strengthPreview?.file === file &&
    strengthPreview.project === project && strengthPreview.teamId === selectedTeam?.id
    ? strengthPreview : null;

  const missingStrengthAthletes = currentStrengthPreview?.missingAthletes;
  useEffect(() => {
    const dialog = strengthConfirmDialog.current;
    if (missingStrengthAthletes?.length && dialog && !dialog.open) dialog.showModal();
  }, [missingStrengthAthletes]);

  const commitStrengthPlan = async () => {
    if (!currentStrengthPreview || busy) return;
    setBusy('commit');
    setError('');
    setStrengthConfirmError('');
    setMessage('');
    try {
      const result = await api.importStrengthDayPlan(
        currentStrengthPreview.project, currentStrengthPreview.teamId, currentStrengthPreview.file,
        currentStrengthPreview.missingAthletes?.map(person => person.name),
      );
      if ('missingAthletes' in result) {
        setStrengthPreview({ ...currentStrengthPreview, missingAthletes: result.missingAthletes });
        return;
      }
      const { imported, sets, createdAthletes = 0 } = result;
      strengthConfirmDialog.current?.close();
      setStrengthPreview(null);
      setFile(null);
      setMessage(`${createdAthletes ? `已为 ${createdAthletes} 名运动员建档，` : ''}已导入 ${imported} 份每日计划，共 ${sets} 组。`);
      onChanged();
    } catch (failure) {
      const reason = failure instanceof Error ? failure.message : '训练计划导入失败。';
      if (strengthConfirmDialog.current?.open) setStrengthConfirmError(reason);
      else setError(reason);
    } finally {
      setBusy('');
    }
  };

  const committedTeamId = batch?.summary.teamId;
  const committedTest = batch?.status === 'committed' && batch.summary.testTemplateId
    ? batch.items.find(item => item.athleteId && item.committedEntityType === 'test_measurement')
    : undefined;

  return (
    <PageContainer className="data-import-page">
      <PageHeader
        title="数据导入"
      />
      <section className="data-import-template-panel data-import-scope" aria-label="导入范围">
        <label className="data-import-template-team">
          <span>项目</span>
          <select value={project} disabled={Boolean(busy)} onChange={event => {
            const nextProject = projects.find(item => item === event.target.value);
            if (nextProject) onProjectChange(nextProject);
          }}>
            {projects.map(item => <option key={item} value={item}>{projectLabel(item)}</option>)}
          </select>
        </label>
        <label className="data-import-template-team">
          <span>队伍</span>
          <select
            value={templateTeamsProject === project ? templateTeam : ''}
            disabled={Boolean(busy) || teamTrainingBusy || templateTeamsProject !== project}
            onChange={(event) => {
              setStrengthPreview(null);
              setTemplateTeam(event.target.value);
            }}
          >
            <option value="">{templateTeamsProject !== project ? '正在加载队伍…' : teams.length ? '请选择队伍' : '暂无授权队伍'}</option>
            {teams.map((team) => <option key={team.id} value={team.name}>{team.name}</option>)}
          </select>
        </label>
      </section>
      <section className="data-import-template-panel" aria-labelledby="data-import-template-title">
        <h2 id="data-import-template-title">模板下载</h2>
        <div className="data-import-hero-actions">
          <button ref={testTemplateOpener} type="button" className="data-import-template" aria-haspopup="dialog"
            disabled={Boolean(busy) || !selectedTeam} onClick={() => setTestTemplateOpen(true)}>
            <FileSpreadsheet size={19} aria-hidden />
            <div>
              <strong>测试成绩模板</strong>
              <span>选择测试项目，保存并下载 Excel</span>
            </div>
          </button>
          <button data-action="file"
            type="button"
            className="data-import-template"
            disabled={Boolean(busy) || templateTeamsProject !== project || !templateTeam}
            onClick={() => downloadTemplate('profile')}
          >
            <Download size={19} />
            <div>
              <strong>{busy === 'template' ? '正在准备模板…' : '基础数据模板'}</strong>
              <span>运动员档案、体能与专项测试、功能筛查</span>
            </div>
          </button>
          <button data-action="file"
            type="button"
            className="data-import-template"
            disabled={Boolean(busy) || templateTeamsProject !== project || !templateTeam}
            onClick={() => downloadTemplate('daily-training')}
          >
            <Download size={16} aria-hidden />
            <div>
              <strong>每日训练模板</strong>
              <span>训练内容、强度、次数、组数、时长与 RPE</span>
            </div>
          </button>
        </div>
      </section>
      {selectedTeam && <TestTemplatePanel
        open={testTemplateOpen} ownerId={user.id} teamId={selectedTeam.id}
        key={`${user.id}:${project}:${selectedTeam.id}`} project={project} team={selectedTeam.name}
        onClose={() => {
          setTestTemplateOpen(false);
          requestAnimationFrame(() => testTemplateOpener.current?.focus());
        }}
      />}
      {selectedTeam && <CollectionProgress key={`${project}:${selectedTeam.id}`} project={project} team={selectedTeam.name} lastCommit={batch?.status === 'committed' ? batch.id : undefined} />}
      <div className="data-import-grid">
        <div className="data-import-sources">
          <section className="data-import-upload-card" aria-label="Excel 导入">
            <div className="data-import-card-heading">
              <FileSpreadsheet size={20} />
              <div>
                <strong>Excel 导入</strong>
                <span>支持 XLS / XLSX，单文件不超过 80MB。每日训练须填写实际训练日期</span>
              </div>
            </div>
            {!currentStrengthPreview && <ol className="data-import-steps" aria-label="Excel 导入进度">
              {['上传并检查', '确认运动员', '数据校对与确认导入', '导入结果'].map((label, index) => {
                const current = !batch ? 0 : batch.status === 'committed' ? 3 : unconfirmedPersons.length ? 1 : 2;
                return <li key={label} aria-current={index === current ? 'step' : undefined}>
                  <span>{index + 1}</span>{label}{index === 1 && batch && !unconfirmedPersons.length ? '（已自动通过）' : ''}
                </li>;
              })}
            </ol>}
            <button
              type="button"
              className="data-import-drop"
              disabled={Boolean(busy)}
              onClick={() => fileRef.current?.click()}
            >
              <UploadCloud size={28} />
              <strong>{file ? file.name : '选择 Excel 文件'}</strong>
              <span>
                {file
                  ? `${(file.size / 1024 / 1024).toFixed(2)} MB`
                  : '上传后先识别运动员，再校对业务数据'}
              </span>
            </button>
            <input
              ref={fileRef}
              className="visually-hidden"
              type="file"
              accept=".xls,.xlsx"
              aria-label="Excel文件"
              disabled={Boolean(busy)}
              onChange={(event) => {
                setStrengthPreview(null);
                setFile(event.target.files?.[0] || null);
                event.target.value = '';
              }}
            />
            {currentStrengthPreview ? <>
              <p role="status">已识别体能训练计划，共 {currentStrengthPreview.plans} 份每日计划、{currentStrengthPreview.sets} 组。</p>
              <button type="button" className="primary-button" ref={strengthConfirmTrigger}
                aria-haspopup={missingStrengthAthletes?.length ? 'dialog' : undefined}
                disabled={Boolean(busy) || teamTrainingBusy || enodeBusy}
                onClick={() => {
                  if (missingStrengthAthletes?.length) strengthConfirmDialog.current?.showModal();
                  else void commitStrengthPlan();
                }}>
                <FileCheck2 size={16} aria-hidden="true" />
                {busy === 'commit' ? '导入中…' : missingStrengthAthletes?.length ? '查看待建档人员' : '确认导入'}
              </button>
            </> : (
              <button
                className="data-import-primary"
                disabled={!file || !templateTeam || templateTeamsProject !== project || Boolean(busy) || teamTrainingBusy || enodeBusy}
                onClick={() => void analyze()}
              >
                {busy === 'analyze' ? (
                  <RefreshCw className="spin" size={17} />
                ) : (
                  <FileCheck2 size={17} />
                )}
                上传并检查
              </button>
            )}
          </section>

          <section className="data-import-upload-card data-import-device-card" aria-label="Enode 设备导入">
            <div className="data-import-card-heading">
              <div><strong>Enode 设备导入</strong><span>支持动作测量、每日状态和训练 RPE</span></div>
            </div>
            <EnodeImport key={project} project={project} onChanged={onChanged} onBusyChange={setEnodeBusy} disabled={Boolean(busy) || teamTrainingBusy} onView={onViewEnode} />
          </section>
          <section ref={trainingCard} className="data-import-upload-card data-import-device-card" aria-label="队伍训练统计导入">
            <div className="data-import-card-heading">
              <div><strong>队伍训练统计</strong><span>下载模板填写每日训练分项，导入后可按周、月、年查看统计。</span></div>
            </div>
            <TeamTrainingImport key={`${project}:${selectedTeam?.id ?? ''}`} project={project} team={selectedTeam}
              disabled={Boolean(busy) || enodeBusy}
              onBusyChange={setTeamTrainingBusy} onView={onViewTeamTraining} />
          </section>
        </div>

        <section className="data-import-history-card">
          <div className="data-import-card-heading">
            <Clock3 size={20} />
            <div>
              <strong>最近导入批次</strong>
              <span>当前项目：{projectLabel(project)}{templateTeam ? ` · ${templateTeam}` : ''}</span>
            </div>
            <button type="button" disabled={Boolean(busy) || hasUnsavedChanges} title={hasUnsavedChanges ? '请先保存当前校对' : '预览过期草稿，不会立即删除'} onClick={() => void previewExpiredDrafts()}>清理过期草稿</button>
          </div>
          {cleanupPreview?.project === project && <section aria-label="过期草稿清理预览">
            <p>创建超过{cleanupPreview.retentionDays}天、且最近{cleanupPreview.retentionDays}天未保存校对的本人草稿，共{cleanupPreview.drafts.length}批。仅显示当前项目授权范围，每次最多200批；当前打开的批次不参与。缺少最后编辑时间的历史已校对草稿会保留。</p>
            {cleanupPreview.drafts.length > 0 && <details open><summary>查看待清理草稿及暂存条数</summary><ul>{cleanupPreview.drafts.map(item => <li key={item.id}>{item.filename} · 创建于{new Date(item.createdAt.endsWith('Z') ? item.createdAt : `${item.createdAt}Z`).toLocaleString('zh-CN')} · 暂存{item.itemCount}条</li>)}</ul></details>}
            <p>确认后永久删除草稿及暂存明细；已入库批次和正式数据会保留。数据库空闲空间可供后续复用，文件大小不一定立即缩小。</p>
            <button data-action="danger" type="button" disabled={Boolean(busy) || hasUnsavedChanges || !cleanupPreview.drafts.length} onClick={() => void cleanupExpiredDrafts()}>确认清理{cleanupPreview.drafts.length}个草稿</button>
            <button data-action="neutral" type="button" disabled={Boolean(busy)} onClick={() => setCleanupPreview(null)}>取消清理</button>
          </section>}
          <div className="data-import-history-list">
            {!batches.length && <p className="data-import-empty">当前项目还没有导入记录。</p>}
            {batches.map((item) => (
              <div key={item.id} className="data-import-history-row">
                <button
                  type="button"
                  className={batch?.id === item.id ? 'active' : ''}
                  onClick={() => void loadBatch(item.id)}
                  disabled={Boolean(busy)}
                  aria-label={`查看导入批次：${item.filename}，导入人：${item.importerName || '未记录'}`}
                >
                  <span className={`batch-state ${item.status}`}>
                    {STATUS_LABELS[item.status as DataImportBatch['status']] || item.status}
                  </span>
                  <strong title={item.filename}>{item.filename}</strong>
                  <small>
                    导入人：{item.importerName || '未记录'} · {item.itemCount}条 · 错误{item.errorCount} ·{' '}
                    {new Date(item.createdAt).toLocaleString('zh-CN')}
                  </small>
                </button>
                {item.status === 'reviewing' && (
                  <button data-action="danger"
                    type="button"
                    className="data-import-discard"
                    disabled={Boolean(busy)}
                    onClick={() => void discardBatch(item)}
                    aria-label={`放弃提交导入批次：${item.filename}`}
                  >
                    放弃提交
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      {Boolean(missingStrengthAthletes?.length) && (
        <dialog className="data-import-dialog data-import-confirm-dialog data-import-strength-confirm-dialog"
          ref={strengthConfirmDialog} aria-labelledby="data-import-strength-confirm-title"
          onCancel={event => { if (busy) event.preventDefault(); }}
          onClose={() => strengthConfirmTrigger.current?.focus()}>
          <header>
            <h2 id="data-import-strength-confirm-title">确认建档并导入计划</h2>
          </header>
          <div className="data-import-strength-confirm-body">
            <StrengthPlanMissingAthletes people={missingStrengthAthletes ?? []} />
            {strengthConfirmError && <p role="alert">{strengthConfirmError}</p>}
          </div>
          <footer className="data-import-confirm-actions">
            <button type="button" className="secondary-button" disabled={Boolean(busy)}
              onClick={() => strengthConfirmDialog.current?.close()}>取消</button>
            <button type="button" className="primary-button" disabled={Boolean(busy)}
              onClick={() => void commitStrengthPlan()}>
              <FileCheck2 size={16} aria-hidden="true" />
              {busy === 'commit' ? '导入中…' : '确认建档并导入'}
            </button>
          </footer>
        </dialog>
      )}

      {createPortal(
        <div className="data-import-notifications" aria-live="polite" aria-atomic="true">
          {!showReview && (message || error) && (
            <div key={error ? `error:${error}` : message}
              className={`data-import-message ${error ? 'error' : 'success'}`}
              role={error ? 'alert' : 'status'}>
              {error ? <AlertTriangle size={20} aria-hidden="true" /> : <CheckCircle2 size={20} aria-hidden="true" />}
              <span>{error || message}</span>
              {error && (
                <button
                  type="button"
                  className="data-import-message-close"
                  aria-label="关闭提示"
                  onClick={() => { setError(''); setMessage(''); }}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>,
        document.body
      )}

      {result && (
        <section className="data-import-result">
          <div className="data-import-card-heading">
            <CheckCircle2 size={20} />
            <div>
              <strong>导入完成</strong>
              <span>{result.message}</span>
            </div>
          </div>
          {result.receipt && <ImportCountSummary counts={result.receipt} />}
          <div className="data-import-summary">
            <div>
              <span>新建运动员</span>
              <strong>{result.createdAthletes}</strong>
              <small>最小建档，无登录账号</small>
            </div>
            <div>
              <span>关联已有</span>
              <strong>{result.linkedAthletes}</strong>
              <small>非空数据按本次导入更新</small>
            </div>
            <div>
              <span>新增记录</span>
              <strong>{result.createdRecords}</strong>
              <small>业务数据新写入</small>
            </div>
            <div className="warning">
              <span>更新记录</span>
              <strong>{result.updatedRecords}</strong>
              <small>
                补全{result.filledProfileFields}项 / 覆盖{result.overwrittenProfileFields}项字段
              </small>
            </div>
            <div>
              <span>未写入合计</span>
              <strong>{result.skipped}</strong>
              <small>保留数据库原值</small>
            </div>
          </div>
        </section>
      )}

      {batch && (
        <>
          {batch.status === 'reviewing' && <section className="data-import-summary data-import-main-summary" aria-label="本次导入概况">
            <div className={batch.errorCount || unconfirmedPersons.length ? 'danger' : ''}>
              <span>待处理</span>
              <strong>{batch.errorCount}条错误 · {unconfirmedPersons.length}名人员</strong>
              <small>完成后即可确认导入</small>
            </div>
            <div><span>新增记录</span><strong>{summaryPreview?.newRecords ?? 0}</strong><small>新建运动员{summaryPreview?.createPersons ?? 0}名</small></div>
            <div><span>更新记录</span><strong>{summaryPreview?.updateRecords ?? 0}</strong><small>空白保留原值，真实0正常写入</small></div>
          </section>}
          {batch.status === 'reviewing' && summaryPreview && <ImportCountSummary counts={summaryPreview.statistics} />}
          {batch.status === 'committed' && !result && batch.summary.receipt && <section className="data-import-result"><h2>入库回执</h2><ImportCountSummary counts={batch.summary.receipt} /></section>}

          <section className="data-import-sheet-audit">
            <div className="data-import-card-heading">
              <FileCheck2 size={20} />
              <div>
                <strong>工作表识别结果</strong>
                <span>展示哪些工作表会入库、哪些被安全忽略</span>
              </div>
              <button data-action="file"
                type="button"
                className="data-import-outline"
                disabled={Boolean(busy)}
                onClick={() => void downloadErrors()}
              >
                <FileWarning size={16} />
                {busy === 'errors' ? '正在导出…' : '下载问题清单'}
              </button>
            </div>
            <div className="sheet-audit-grid">
              {batch.summary.recognizedSheets.map((sheet) => (
                <article key={`ok-${sheet.name}`}>
                  <CheckCircle2 size={16} />
                  <div>
                    <strong>{sheet.name}</strong>
                    <span>
                      {sheet.type} · {sheet.items}条
                    </span>
                    <small>{sheet.note}</small>
                  </div>
                </article>
              ))}
              {batch.summary.ignoredSheets.map((sheet) => (
                <article className="ignored" key={`ignore-${sheet.name}`}>
                  <AlertTriangle size={16} />
                  <div>
                    <strong>{sheet.name}</strong>
                    <span>未进入正式数据</span>
                    <small>{sheet.reason}</small>
                  </div>
                </article>
              ))}
            </div>
          </section>

          <div className="data-import-review-entry">
            <button ref={reviewEntryRef} type="button" className="primary-button" disabled={Boolean(busy) || enodeBusy}
              onClick={() => {
                setReviewOpen(true);
                if (batch.status === 'reviewing' && unconfirmedPersons.length) setPersonDialogOpen(true);
              }}>
              <FileCheck2 size={16} aria-hidden="true" />
              {batch.status === 'reviewing' ? '继续校对' : batch.summary.testTemplateId ? '查看导入成绩' : '查看记录'}
            </button>
            {committedTest && committedTeamId && <button type="button" className="secondary-button"
              onClick={() => {
                if (committedTest.athleteId)
                  onViewTestResults(committedTest.athleteId, committedTeamId, committedTest.eventDate);
              }}>
              查看{committedTest.athleteName || committedTest.rawAthleteName}的档案
            </button>}
          </div>

          {showReview && (
            <div className="data-import-dialog-backdrop data-import-review-backdrop">
              <section ref={reviewRef} className="data-import-dialog data-import-review data-import-review-dialog"
                role="dialog" aria-modal="true" aria-labelledby="data-import-review-title" tabIndex={-1}>
            <div className="data-import-review-head">
              <div>
                <h2 id="data-import-review-title">数据校对</h2>
                <p>
                  查看错误位置和原因，修改后重新校验。
                  {unconfirmedPersons.length > 0 && (
                    <strong className="data-import-gate">
                      还有{unconfirmedPersons.length}名运动员待确认，
                      <button type="button" onClick={() => setPersonDialogOpen(true)}>
                        打开人员确认
                      </button>
                    </strong>
                  )}
                </p>
              </div>
              <div className="data-import-review-actions">
                <label className="data-import-search">
                  <Search size={15} />
                  <input
                    value={query}
                    onChange={(event) => {
                      setQuery(event.target.value);
                      setPage(0);
                      setReviewGroupPage(0);
                    }}
                    aria-label="搜索姓名、动作或指标"
                    placeholder="搜索姓名、动作或指标"
                  />
                </label>
                <button
                  type="button"
                  disabled={Boolean(busy) || batch.status !== 'reviewing'}
                  onClick={() => setPersonDialogOpen(true)}
                >
                  <Users size={16} aria-hidden="true" />
                  运动员名单
                </button>
                <button type="button" className="data-import-icon-button" aria-label="关闭数据校对"
                  disabled={navigationState.current.busy} onClick={closeReview}>
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            </div>
            <p role="status" aria-live="polite" className="data-import-save-status">
              {busy === 'save' ? '正在保存修改并重新校验…' : saveFailed ? '保存失败，请修改后重试。' : hasUnsavedChanges ? '尚有未保存修改；校验完成后才能确认最终数量。' : '当前校对已保存；正常数据无需逐行确认。'}
            </p>
            {error && <p className="data-import-inline-error" role="alert">{error}</p>}
            {batch.status === 'reviewing' && pendingNewMetrics.length > 0 && (
              <section className="data-import-new-metrics" aria-label="本次导入新建的测试指标">
                <h3>本次导入将新建 {pendingNewMetrics.length} 个测试指标</h3>
                <p>
                  成绩方向决定该指标能否参与评分和冠军标准。选择「不评价」的指标导入后无法在能力模型中设置冠军标准，只能另建有方向的指标。
                </p>
                <ul>
                  {pendingNewMetrics.map((metric) => (
                    <li key={metric.code}>
                      <span>
                        {metric.label}
                        {metric.unit ? `（${metric.unit}）` : ''}
                        <small>{metric.count} 条记录</small>
                      </span>
                      <label>
                        <span>成绩方向</span>
                        <select
                          aria-label={`${metric.label}的成绩方向`}
                          value={metric.direction}
                          disabled={Boolean(busy)}
                          onChange={(event) =>
                            patchItem(metric.itemId, { payload: { newTestFieldDirection: event.target.value } })
                          }
                        >
                          <option value="neutral">不评价</option>
                          <option value="higher_better">越大越好</option>
                          <option value="lower_better">越小越好</option>
                        </select>
                      </label>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <div className="data-import-filters">
              {(
                [
                  ['exception', `待处理 ${batch.items.filter(isImportException).length}`],
                  ['duplicate', `重复 ${batch.counts.duplicateCount}`],
                  ['overwrite', `将更新 ${batch.counts.overwriteCount}`],
                  ['all', `全部 ${batch.itemCount}`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={filter === key}
                  className={filter === key ? 'active' : ''}
                  onClick={() => {
                    setFilter(key);
                    setPage(0);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="data-import-review-scroll" ref={reviewScrollRef}
              onScroll={event => { reviewScrollTop.current = event.currentTarget.scrollTop; }}>
            {isCompact && pageItems.length > 0 && <nav className="data-import-compact-navigation" aria-label="逐条校对">
              <button type="button" disabled={compactIndex === 0} onClick={() => setMobileIndex(compactIndex - 1)}>上一条</button>
              <span>本页第{compactIndex + 1} / {pageItems.length}条</span>
              <button type="button" disabled={compactIndex >= pageItems.length - 1} onClick={() => setMobileIndex(compactIndex + 1)}>下一条</button>
            </nav>}
            <div className="data-import-table-wrap">
              <table className="data-import-table data-import-review-table">
                <colgroup>
                  <col style={{ width: '5%' }} />
                  <col style={{ width: '6%' }} />
                  <col style={{ width: '11%' }} />
                  <col style={{ width: '10%' }} />
                  <col style={{ width: '9%' }} />
                  <col style={{ width: '24%' }} />
                  <col style={{ width: '9%' }} />
                  <col style={{ width: '26%' }} />
                </colgroup>
                <thead>
                  <tr>
                    <th>状态</th>
                    <th>类型</th>
                    <th>运动员</th>
                    <th>日期</th>
                    <th>动作/指标</th>
                    <th>数值（最终入库值）</th>
                    <th>重复处理</th>
                    <th>问题与修改</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedItems.map((item) => (
                    batch.status === 'reviewing' && item.quality === 'error' && item.payload.sourceRow && !item.payload.sourceRowOutdated && !item.payload.valueReviewDecision ? (
                      <tr key={item.id} className="error">
                        <td colSpan={8} className="data-import-error-row">
                          <div className="data-import-error-heading">
                            <span className="quality-pill error">待修正</span>
                            <strong>{item.athleteName || item.rawAthleteName || '未填写姓名'}</strong>
                            <span>{ITEM_LABELS[item.itemType]}</span>
                          </div>
                          {renderReviewIssue(item)}
                          <label className="data-import-error-action">
                            <span>处理方式</span>
                            <select disabled={Boolean(busy) || Boolean(corrections.get(sourceCorrectionId(item))?.sourceCells)} value={item.resolution}
                              onChange={event => patchItem(item.id, { resolution: event.target.value === 'skip' ? 'skip' : '' })}>
                              <option value="">修正后导入</option>
                              <option value="skip">排除此条记录</option>
                            </select>
                          </label>
                        </td>
                      </tr>
                    ) : (
                    <tr key={item.id} className={item.quality}>
                      <td>
                        <span className={`quality-pill ${item.quality}`}>
                          {item.itemType === 'invalid_row'
                            ? '错误行'
                            : item.quality === 'valid'
                              ? '通过'
                              : item.quality === 'warning'
                                ? '复核'
                                : item.quality === 'error'
                                  ? '错误'
                                  : '跳过'}
                        </span>
                      </td>
                      <td>{ITEM_LABELS[item.itemType]}</td>
                      <td>
                        {item.itemType === 'scoring_rule' || item.itemType === 'invalid_row' ? (
                          <span>{item.itemType === 'invalid_row' ? item.rawValue.slice(0, 16) : '规则数据'}</span>
                        ) : (
                          <span>
                            {item.athleteName || item.rawAthleteName}
                            <small>{item.athleteId ? item.athleteTeam : '待完成人员确认'}</small>
                          </span>
                        )}
                      </td>
                      <td>
                        {item.itemType === 'scoring_rule' || item.itemType === 'invalid_row' ? (
                          '—'
                        ) : (
                          <input
                            disabled={Boolean(busy) || batch.status !== 'reviewing' || Boolean(item.payload.valueReviewDecision) || Boolean(item.payload.sourceRow) && !item.payload.sourceRowOutdated}
                            type="date"
                            aria-label="记录日期"
                            value={item.eventDate}
                            onChange={(event) =>
                              patchItem(item.id, {
                                eventDate: event.target.value,
                              })
                            }
                          />
                        )}
                      </td>
                      <td>
                        {item.itemType === 'test_measurement' && !item.payload.testTemplateColumn && batch.status === 'reviewing' && !item.payload.valueReviewDecision && (!item.payload.sourceRow || item.payload.sourceRowOutdated) ? <label>
                          <span>测试项目</span>
                          <select value={item.metricCode} disabled={Boolean(busy)} onChange={event => patchItem(item.id, { metricCode: event.target.value })}>
                            {!metrics.some(metric => metric.code === item.metricCode) && <option value={item.metricCode}>{item.metricLabel || '请选择有效项目'}</option>}
                            {metrics.map(metric => <option key={metric.code} value={metric.code}>{metric.label}{metric.unit ? `（${metric.unit}）` : ''}</option>)}
                          </select>
                        </label> : <strong>{item.exerciseName || item.metricLabel || '—'}</strong>}
                        {typeof item.payload.sourceMetricName === 'string' && item.payload.sourceMetricName && (
                          <small>Excel 原字段 · {item.payload.sourceMetricName}</small>
                        )}
                        {item.itemType === 'test_measurement' && !item.metricCode && <small>待匹配标准指标</small>}
                        {item.standardProjectName && <small>标准项目：{item.standardProjectName}</small>}
                        {!item.standardProjectName && typeof item.payload.rawTestProjectName === 'string' && (
                          <small>{item.payload.rawTestProjectName}</small>
                        )}
                        {item.itemType === 'training_set' && importSessionChoices(item).length > 1 && <label>
                          <span>所属课次</span>
                          <select aria-label={`${item.exerciseName}所属课次`} disabled={Boolean(busy) || batch.status !== 'reviewing'}
                            value={Number(item.payload.sessionOrder) || ''}
                            onChange={event => void handleValueReview([{ id: item.id, payload: { sessionOrder: Number(event.target.value) } }])}>
                            <option value="">请选择课次</option>
                            {importSessionChoices(item).map(choice => <option key={choice.sessionOrder} value={choice.sessionOrder}>第 {choice.sessionOrder} 课 · {choice.label}</option>)}
                          </select>
                        </label>}

                        {item.side !== 'center' && (
                          <small>
                            {item.side === 'left' ? '左侧' : item.side === 'right' ? '右侧' : '双侧'}
                          </small>
                        )}
                      </td>
                      <td>
                        {item.itemType === 'training_set' ? (
                          <div className="training-value-inputs">
                            <input
                              disabled={Boolean(busy) || batch.status !== 'reviewing' || Boolean(item.payload.sourceRow) && !item.payload.sourceRowOutdated}
                              type="number"
                              step="0.1"
                              value={item.actualWeightKg ?? ''}
                              onChange={(event) => {
                                const value = numberOrUndefined(event.target.value);
                                if (value === undefined) return;
                                patchItem(item.id, { actualWeightKg: value });
                              }}
                            />
                            <span>kg ×</span>
                            <input
                              disabled={Boolean(busy) || batch.status !== 'reviewing' || Boolean(item.payload.sourceRow) && !item.payload.sourceRowOutdated}
                              type="number"
                              step="1"
                              value={item.actualReps ?? ''}
                              onChange={(event) => {
                                const value = numberOrUndefined(event.target.value);
                                if (value === undefined) return;
                                patchItem(item.id, { actualReps: value });
                              }}
                            />
                            <span>次</span>
                          </div>
                        ) : item.itemType === 'scoring_rule' ? (
                          <span>
                            {item.valueNum ?? '—'} {item.unit}
                          </span>
                        ) : item.itemType === 'invalid_row' ? (
                          <span>—</span>
                        ) : item.itemType === 'body_measurement' &&
                          item.metricCode === 'body_composition' ? (
                          <div className="training-value-inputs body-measurement-inputs">
                            {BODY_TEMPLATE_FIELDS.filter(([, field]) => templateBodyField(item) ? field === templateBodyField(item) : field !== 'armSpanCm' && (item.payload[field] != null || ['heightCm', 'weightKg', 'bodyFatPct', 'skeletalMuscleKg'].includes(field))).map(([header, field]) => (
                              <label key={field}>
                                <span>{header}</span>
                                <input
                                  disabled={Boolean(busy) || batch.status !== 'reviewing' || Boolean(item.payload.valueReviewDecision) || Boolean(item.payload.sourceRow) && !item.payload.sourceRowOutdated}
                                  aria-label={`${item.rawAthleteName} ${item.sourceAddress} ${header}`}
                                  type="number"
                                  step="any"
                                  value={payloadNumber(item.payload, field)}
                                  onChange={(event) => {
                                    const value = numberOrUndefined(event.target.value);
                                    if (value === undefined) return;
                                    patchItem(item.id, { payload: { [field]: value } });
                                  }}
                                />
                              </label>
                            ))}
                          </div>
                        ) : item.itemType === 'wellness' ? (
                          <div className="training-value-inputs">
                            <input
                              disabled={Boolean(busy) || batch.status !== 'reviewing' || Boolean(item.payload.sourceRow) && !item.payload.sourceRowOutdated}
                              type="number"
                              step="0.1"
                              placeholder="睡眠h"
                              value={payloadNumber(item.payload, 'sleepHours')}
                              onChange={(event) => {
                                const value = numberOrUndefined(event.target.value);
                                if (value === undefined) return;
                                patchItem(item.id, { payload: { sleepHours: value } });
                              }}
                            />
                            <input
                              disabled={Boolean(busy) || batch.status !== 'reviewing' || Boolean(item.payload.sourceRow) && !item.payload.sourceRowOutdated}
                              type="number"
                              step="1"
                              placeholder="晨脉"
                              value={payloadNumber(item.payload, 'morningPulse')}
                              onChange={(event) => {
                                const value = numberOrUndefined(event.target.value);
                                if (value === undefined) return;
                                patchItem(item.id, { payload: { morningPulse: value } });
                              }}
                            />
                          </div>
                        ) : item.itemType === 'training_session' ? (
                          <div className="training-value-inputs">
                            <input
                              disabled={Boolean(busy) || batch.status !== 'reviewing' || Boolean(item.payload.sourceRow) && !item.payload.sourceRowOutdated}
                              type="number"
                              step="1"
                              placeholder="时长min"
                              value={item.valueNum ?? ''}
                              onChange={(event) => {
                                const value = numberOrUndefined(event.target.value);
                                if (value === undefined) return;
                                patchItem(item.id, { valueNum: value });
                              }}
                            />
                            <input
                              disabled={Boolean(busy) || batch.status !== 'reviewing' || Boolean(item.payload.sourceRow) && !item.payload.sourceRowOutdated}
                              type="number"
                              step="0.1"
                              placeholder="距离km"
                              value={payloadNumber(item.payload, 'distanceKm')}
                              onChange={(event) => {
                                const value = numberOrUndefined(event.target.value);
                                if (value === undefined) return;
                                patchItem(item.id, { payload: { distanceKm: value } });
                              }}
                            />
                          </div>
                        ) : (
                          <div className="metric-value-input">
                            <input
                              disabled={Boolean(busy) || batch.status !== 'reviewing' || Boolean(item.payload.sourceRow) && !item.payload.sourceRowOutdated}
                              type="number"
                              step="0.1"
                              value={item.valueNum ?? ''}
                              onChange={(event) => {
                                const value = numberOrUndefined(event.target.value);
                                if (value === undefined) return;
                                patchItem(item.id, { valueNum: value });
                              }}
                            />
                            <span>{item.unit}</span>
                          </div>
                        )}
                        <SourceMeasurement value={item.payload.sourceMeasurement} />
                      </td>
                      <td>
                        {item.conflict?.exists ? (
                          <select
                            disabled={Boolean(busy) || batch.status !== 'reviewing'}
                            value={item.resolution === 'skip' ? 'skip' : ''}
                            onChange={(event) =>
                              patchItem(item.id, {
                                resolution: event.target.value as '' | 'skip' | 'update',
                              })
                            }
                            aria-label={`重复处理：${item.rawAthleteName}`}
                          >
                            <option value="">按本次导入更新</option>
                            <option value="skip">跳过此行（不写入）</option>
                          </select>
                        ) : item.itemType === 'invalid_row' || item.quality === 'error' || item.resolution === 'skip' ? (
                          <select
                            disabled={Boolean(busy) || batch.status !== 'reviewing'}
                            value={item.resolution}
                            onChange={(event) =>
                              patchItem(item.id, {
                                resolution: event.target.value as '' | 'skip' | 'update',
                              })
                            }
                            aria-label="错误行处理"
                          >
                            <option value="">未处理（阻止提交）</option>
                            <option value="skip">排除此行</option>
                          </select>
                        ) : (
                          <span className="data-import-new-tag">新增</span>
                        )}
                      </td>
                      <td>
                        {item.messages.length > 0 && renderReviewIssue(item)}
                        {item.quality !== 'error' && Boolean(item.conflict?.fields.some(field => field.oldValue !== field.newValue)) && (
                          <details className="import-source-details">
                            <summary>查看将更新的字段</summary>
                            <ul>
                              {item.conflict?.fields.filter(field => field.oldValue !== field.newValue).map(field => (
                                <li key={field.field}>{field.label}：{field.oldValue || '空'} → {field.newValue}</li>
                              ))}
                            </ul>
                          </details>
                        )}
                        {item.quality !== 'error' && !item.messages.length && !item.conflict?.fields.some(field => field.oldValue !== field.newValue) && <span>—</span>}
                        {batch.status === 'reviewing' && item.quality !== 'error' && Boolean(item.payload.sourceRow) && !item.payload.sourceRowOutdated && <ImportSourceRowEditor
                          item={item}
                          metrics={metrics}
                          disabled={Boolean(busy) || Boolean(item.payload.valueReviewDecision)}
                          pending={corrections.get(sourceCorrectionId(item))?.sourceCells}
                          onChange={sourceCells => patchItem(sourceCorrectionId(item), { sourceCells })}
                          onSave={() => void saveCorrections()}
                        />}
                      </td>
                    </tr>
                  )))}
                  {!pageItems.length && (
                    <tr>
                      <td colSpan={8} className="data-import-empty">
                        {matchingReviewGroups.length ? '请在下方处理重复记录或选择课次。' : filter === 'exception' && !batch.errorCount ? '没有待处理记录，可切换到“全部”查看数据。' : '当前筛选条件下没有数据。'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <footer className="data-import-pagination">
              <small>
                共{filteredItems.length}条 · 第{currentPage + 1}/{totalPages}页 · 每页{PAGE_SIZE}条
              </small>
              <div>
                <button
                  type="button"
                  disabled={currentPage <= 0}
                  onClick={() => setPage(currentPage - 1)}
                  aria-label="上一页"
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  disabled={currentPage >= totalPages - 1}
                  onClick={() => setPage(currentPage + 1)}
                  aria-label="下一页"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </footer>
            {matchingReviewGroups.length > 0 && <div className="import-value-review-groups">
              <div className="import-value-review-heading">
                <h3>处理重复记录与课次 · {matchingReviewGroups.length} 组</h3>
                {recordCount > 0 && <div className="import-value-review-actions" role="group" aria-label="全选待审查记录">
                  <span>全选：</span>
                  {Array.from({ length: recordCount }, (_, index) => <button
                    key={index} type="button"
                    disabled={Boolean(busy) || savingReviewGroups.size > 0 || batch.items.some(item => pendingSelections.has(item.id)) || batch.status !== 'reviewing'}
                    title={`将记录 ${index + 1} 应用到所有页面的待审查组；缺少该记录的组保持不变`}
                    onClick={() => {
                      const updates = selectImportReviewRecord(bulkReviewGroups, index);
                      if (updates.length) void handleValueReview(updates, true);
                    }}
                  >记录 {index + 1}</button>)}
                </div>}
              </div>
              {matchingReviewGroups.slice(currentReviewPage * 8, (currentReviewPage + 1) * 8).map(group => <ImportConflictReview
                key={`${reviewRevision}-${group.map(item => item.id).join('-')}-${Boolean(group.find(item => item.payload.valueReviewDecision))}`}
                items={group} disabled={Boolean(busy) || group.some(item => savingReviewGroups.has(item.id)) || batch.status !== 'reviewing'}
                onSeparateTrainingSession={id => void handleValueReview([{ id, payload: { separateTrainingSession: true } }])}
                onStartTimeChange={(id, startTime) => void handleValueReview([{ id, payload: { startTime } }])}
                onAssignSession={(id, sessionOrder) => void handleValueReview([{ id, payload: { sessionOrder } }])}
                onPending={id => setPendingSelections(current => new Set(current).add(id))}
                onMerge={(targetId, memberIds, values, includeDatabase) => void handleValueReview([...(group.some(item => item.payload.valueReviewDecision) ? [{ id: targetId, payload: { valueReview: { action: 'reopen' } } }] : []), { id: targetId, payload: { valueReview: { action: 'merge', memberIds, values, includeDatabase } } }])}
                onDraft={(id, choices, manual) => void handleValueReview([{ id, payload: { valueReview: { action: 'draft', choices, manual } } }])}
                onExclude={id => void handleValueReview([{ id, resolution: 'skip' }])}
                onSplit={dates => void handleValueReview(dates)}
              />)}
              {reviewGroupPages > 1 && <nav className="import-value-review-heading" aria-label="数据冲突审查分页">
                <button type="button" disabled={currentReviewPage === 0 || Boolean(busy)} onClick={() => setReviewGroupPage(currentReviewPage - 1)}>上一组页</button>
                <span>第 {currentReviewPage + 1} / {reviewGroupPages} 页 · 每页 8 组</span>
                <button type="button" disabled={currentReviewPage >= reviewGroupPages - 1 || Boolean(busy)} onClick={() => setReviewGroupPage(currentReviewPage + 1)}>下一组页</button>
              </nav>}
            </div>}
            </div>
            {batch.status === 'reviewing' && <footer className="data-import-commit-bar">
              <div className="data-import-next-actions" aria-live="polite">
                <strong>{batch.errorCount || unconfirmedPersons.length ? `还需处理：${unconfirmedPersons.length}名人员、${batch.errorCount}条错误` : hasUnsavedChanges ? '修改待保存，校验后可确认导入' : '校对完成，可以确认导入'}</strong>
                {unconfirmedPersons.length > 0 && <button type="button" disabled={Boolean(busy)} onClick={() => setPersonDialogOpen(true)}>去确认人员</button>}
                {batch.errorCount > 0 && <button type="button" onClick={goToErrors}>去修正错误</button>}
                {saveFailed && <button data-action="save" type="button" disabled={Boolean(busy)} onClick={() => void saveCorrections()}>重试保存</button>}
              </div>
              <div>
                <button data-action="save"
                  type="button"
                  className="secondary-button"
                  disabled={Boolean(busy) || batch.status !== 'reviewing'}
                  title="重新校验当前草稿并刷新数据库差异"
                  onClick={() => void saveCorrections()}
                >
                  <Save size={16} aria-hidden="true" />
                  {busy === 'save' ? '正在重新校验…' : '保存校对'}
                  {corrections.size + athleteCorrections.size
                    ? `（${corrections.size + athleteCorrections.size}）`
                    : ''}
                </button>
                <button
                  type="button"
                  className="primary-button"
                  disabled={
                    Boolean(busy) ||
                    batch.status !== 'reviewing' ||
                    batch.errorCount > 0 ||
                    batch.items.some(item => pendingSelections.has(item.id)) ||
                    unconfirmedPersons.length > 0
                  }
                  onClick={() => void commit()}
                >
                  <Database size={16} aria-hidden="true" />
                  {hasUnsavedChanges ? '校验后确认导入' : '确认导入'}
                </button>
              </div>
            </footer>}
              </section>
            </div>
          )}
        </>
      )}

      {duplicateDialogOpen && batch?.status === 'reviewing' && (
        <div
          className="data-import-dialog-backdrop"
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setDuplicateDialogOpen(false);
          }}
        >
          <section className="data-import-dialog" role="dialog" aria-modal="true" aria-label="该文件已上传过">
            <header>
              <div>
                <span>DUPLICATE FILE</span>
                <h2>该文件已上传过</h2>
                <p>
                  “{batch.filename}”已有导入批次。可继续上次校对，或按当前项目和队伍重新解析。
                </p>
              </div>
              <button
                type="button"
                className="data-import-icon-button"
                onClick={() => setDuplicateDialogOpen(false)}
                aria-label="关闭"
              >
                <X size={19} />
              </button>
            </header>
            <div className="data-import-dialog-actions">
              <button
                type="button"
                className="data-import-primary"
                disabled={Boolean(busy)}
                onClick={() => void loadBatch(batch.id)}
              >
                继续上次校对
              </button>
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => {
                  setDuplicateDialogOpen(false);
                  void analyze({ reparse: true });
                }}
              >
                重新解析文件
              </button>
            </div>
          </section>
        </div>
      )}

      {personDialogOpen && batch && (
        <div
          className="data-import-dialog-backdrop"
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget && !busy) setPersonDialogOpen(false);
          }}
        >
          <section
            className="data-import-dialog data-import-person-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="data-import-person-title"
          >
            <header>
              <div>
                <h2 id="data-import-person-title">确认待处理人员</h2>
                {bulkCreatePeople.length > 0 &&
                  <p>标记为「待建档」的 {bulkCreatePeople.length} 名运动员将在确认导入时一起建档。</p>}
              </div>
              <button
                type="button"
                className="data-import-icon-button"
                onClick={() => setPersonDialogOpen(false)}
                disabled={Boolean(busy)}
                aria-label="关闭人员确认"
              >
                <X size={19} />
              </button>
            </header>
            <div className="data-import-person-body">
              <div className="data-import-person-list" tabIndex={0} role="region" aria-label="待处理人员">
                <table>
                  <thead><tr><th scope="col">姓名</th><th scope="col">项目</th><th scope="col">所属队伍</th></tr></thead>
                  <tbody>
                    {peopleToReview.map(candidate => {
                      const pending = batch.status === 'reviewing' && candidate.status === 'pending' &&
                        (!candidate.excluded || athleteCorrections.has(candidate.id));
                      const draft = athleteCorrections.get(candidate.id);
                      const chooseTeam = !batch.summary.team && pending && (!candidate.team || draft?.team !== undefined);
                      const chooseAthlete = pending && candidate.team && needsIdentityChoice(candidate) &&
                        (!candidate.matchedAthleteId || draft?.matchedAthleteId !== undefined);
                      const unmatched = candidate.messages.includes(UNMATCHED_IMPORT_PERSON);
                      const suggestions = !chooseAthlete ? [] : unmatched
                        ? athletes.filter(athlete => athlete.project === candidate.project && athlete.team === candidate.team)
                        : teamSuggestions(candidate);
                      const badge = personBadge(candidate);
                      return (
                        <tr key={candidate.id}>
                          <th scope="row">{candidate.name}{badge && <span className="person-state pending">{badge}</span>}</th>
                          <td>{candidate.project}</td>
                          <td>
                            {chooseTeam ? (
                              <select aria-label={`${candidate.name}所属队伍`} disabled={Boolean(busy)} value={candidate.team}
                                onChange={event => patchAthleteCandidate(candidate.id, { team: event.target.value, matchedAthleteId: null, confirmed: false })}>
                                <option value="" disabled>请选择所属队伍</option>
                                {teams.map(team => <option key={team.id} value={team.name}>{team.name}</option>)}
                              </select>
                            ) : candidate.team || '—'}
                            {chooseAthlete && (
                              <div className="data-import-person-exception">
                                <p className="data-import-person-hint">{candidate.messages[0] || '请确认对应的运动员档案。'}</p>
                                <select aria-label={`${candidate.name}对应档案`} disabled={Boolean(busy)} value={candidate.excluded ? 'exclude' : candidate.matchedAthleteId ?? (candidate.confirmed ? 'new' : '')}
                                  onChange={event => {
                                    const value = event.target.value;
                                    patchAthleteCandidate(candidate.id, {
                                      matchedAthleteId: value === 'new' || value === 'exclude' ? null : Number(value),
                                      excluded: value === 'exclude',
                                      confirmed: value !== 'exclude',
                                    });
                                  }}>
                                  <option value="" disabled>选择对应档案</option>
                                  {(unmatched || candidate.messages.some(message => message.includes('系统运动员编号'))) && (
                                    <option value="new">新建运动员档案</option>
                                  )}
                                  <option value="exclude">排除此人记录</option>
                                  {(suggestions.length ? suggestions : candidate.suggested).map(entry => (
                                    <option key={entry.id} value={entry.id}>{[entry.name, entry.team, entry.gender, entry.birthDate].filter(Boolean).join(' · ')}</option>
                                  ))}
                                </select>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {!peopleToReview.length && <tr><td colSpan={3}>没有需要处理的人员。</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
            <footer className="data-import-dialog-actions">
              <button type="button" className="secondary-button" disabled={Boolean(busy)} onClick={() => setPersonDialogOpen(false)}>
                关闭
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={Boolean(busy) || batch.status !== 'reviewing'}
                onClick={() => void confirmAndContinue()}
              >
                <Users size={16} aria-hidden="true" />
                {bulkCreatePeople.length ? '确认建档并继续' : '继续校对'}
              </button>
            </footer>
          </section>
        </div>
      )}

      {confirmDialogOpen && batch && summaryPreview && (
        <div
          className="data-import-dialog-backdrop"
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget && !busy) setConfirmDialogOpen(false);
          }}
        >
          <section
            className="data-import-dialog data-import-confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="data-import-confirm-title"
            tabIndex={-1}
          >
            <header>
              <h2 id="data-import-confirm-title">确认导入</h2>
            </header>
            <dl className="data-import-confirm-counts">
              <div><dt>新建运动员</dt><dd>{summaryPreview.createPersons}</dd></div>
              <div><dt>新增记录</dt><dd>{summaryPreview.newRecords}</dd></div>
              <div><dt>更新记录</dt><dd>{summaryPreview.updateRecords}</dd></div>
            </dl>
            <footer className="data-import-confirm-actions">
              <button type="button" className="secondary-button" disabled={Boolean(busy)} onClick={() => setConfirmDialogOpen(false)}>
                取消
              </button>
              <button type="button" className="secondary-button" disabled={Boolean(busy)}
                onClick={() => {
                  if (filter === 'exception' && !batch.errorCount) {
                    setFilter('all');
                    setPage(0);
                    setReviewGroupPage(0);
                  }
                  setReviewOpen(true);
                  setConfirmDialogOpen(false);
                }}>
                查看校对
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={Boolean(busy)}
                onClick={() => void doCommit()}
              >
                {busy ? '正在导入…' : summaryPreview.createPersons ? '确认建档并导入' : '确认导入'}
              </button>
            </footer>
          </section>
        </div>
      )}
    </PageContainer>
  );
}
