import {
  ChevronRight,
  Download,
  FileDown,
  FileSpreadsheet,
  Pencil,
  Plus,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { projectLabel } from '../../shared/projects';
import type { TeamPlan, TeamPlanInput, TeamPlanSession } from '../../shared/team-plan';
import {
  emptyPlanWeek,
  naturalWeek,
  planPhaseWeekText,
  planWeekdays,
  planWeekPeriod,
  planWeekPeriods,
  planWeekSlotKey,
  planWeekSlotLabel,
  planWeekTextLimits,
  weekDate,
  type PlanWeekPeriod,
} from '../../shared/team-plan-week';
import { ApiRequestError, api } from '../api';
import { ChartCard } from '../components/PageLayout';
import { TemplatePreviewDialog } from '../components/TemplatePreviewDialog';
import type { Project } from '../types';
import {
  pointsAtPreview,
  SpecialWeekPlanHoverPreview,
  weekPlanPreviewPosition,
  type WeekPlanHover,
} from './SpecialWeekPlanHoverPreview';
import { SpecialWeekPlanSlotDialog, WeekPlanSessionDetails } from './SpecialWeekPlanSlotDialog';
import {
  getWeekPlanImportChanges,
  prepareWeekPlanImport,
  weekPlanHasChanges,
} from './special-week-plan-editing';
import { WeekActualPanel } from './WeekActualPanel';
import './SpecialWeekPlan.css';

type WeekResult = Awaited<ReturnType<typeof api.teamPlanWeek>>;
type CurrentEdit = {
  input: TeamPlanInput;
  original: TeamPlanInput;
  base?: TeamPlan;
  imported?: boolean;
};
type Cell = { date: string; label: string; period: PlanWeekPeriod };
const showWeekPlanImport = false;

type Props = {
  athleteId?:number|null;
  onActualSaved?: () => void;
  view?:PlanView;
  project: Project;
  teamId: number | null;
  teamName?: string;
  week: string;
  setWeek: (week: string) => void;
  onNavigationGuardChange?: (guard: (() => boolean) | null) => void;
  onPlanSaved?: (plan: TeamPlan) => void;
};

const message = (error: unknown) => (error instanceof Error ? error.message : '操作失败，请重试。');

import { activePlan, planSessions, type PlanView } from './plan-session-text';
import { PlanSession, PlanMode } from './PlanSession';
import {PlanDuration} from './PlanDuration';
import {toIsoDate} from '../utils';

export function SpecialWeekPlan(props: Props) {
  if (props.teamId !== null) {
    return (
      <WeekPlanCard key={`${props.project}:${props.teamId}`} {...props} teamId={props.teamId} />
    );
  }
  return (
    <ChartCard title="训练计划" className="special-week-plan">
      <p className="week-plan-muted">选择队伍后查看周计划。</p>
    </ChartCard>
  );
}

function WeekPlanCard({
  project,
  teamId,
  teamName, week, setWeek, view='special',
  onNavigationGuardChange,
  onPlanSaved,
  athleteId,onActualSaved,
}: Props & { teamId: number }) {
  const [progress,setProgress]=useState<import("../../shared/week-actual").WeekActual>();
  const [actualId, setActualId] = useState('');
  const [result, setResult] = useState<(WeekResult & { week: string }) | null>(null);
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [edit, setEdit] = useState<CurrentEdit>();
  const [cell, setCell] = useState<Cell>();
  const [hover, setHover] = useState<WeekPlanHover>();
  const hoverPanel = useRef<HTMLDivElement>(null);
  const closeHover = useCallback((anchor?: HTMLButtonElement) => {
    setHover((current) => (!anchor || current?.anchor === anchor ? undefined : current));
  }, []);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportView,setExportView]=useState<PlanView>(view)
  const [compact, setCompact] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const templateButton = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const focusPoint = useRef<HTMLInputElement>(null);
  const cellTrigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const coachOptionsId = useId();

  useEffect(() => {
    const controller = new AbortController();
    api
      .teamPlanWeek({ project, teamId, week }, controller.signal)
      .then((payload) => {
        if (!controller.signal.aborted) setResult({ ...payload, week });
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setLoadError(message(failure));
      });
    return () => controller.abort();
  }, [project, teamId, week, reload]);

  const dirty = !!edit && weekPlanHasChanges(edit.original, edit.input);
  const canSave = dirty || (!!edit?.base && edit.base.status !== 'published');
  const importChanges = edit?.imported
    ? getWeekPlanImportChanges(edit.original, edit.input)
    : undefined;
  const allowNavigation = useCallback(
    () => !busy && (!dirty || window.confirm('周计划尚未保存，确定放弃修改吗？')),
    [busy, dirty]
  );
  useEffect(() => {
    onNavigationGuardChange?.(allowNavigation);
    return () => onNavigationGuardChange?.(null);
  }, [onNavigationGuardChange, allowNavigation]);
  useEffect(() => {
    if (!dirty && !busy) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, busy]);

  const loaded = result?.week === week ? result : undefined;
  const planned = activePlan(loaded?.plans ?? []);
  const editable = activePlan(loaded?.plans ?? [], true);
  const hasConflict = (loaded?.plans.length ?? 0) > 0 && !planned;
  const canEdit = !!loaded?.canEdit && !hasConflict && !loadError;
  const displayed = edit?.input ?? planned;
  const weekInfo = displayed?.data.week ?? emptyPlanWeek();
  const phaseWeekText = planPhaseWeekText(weekInfo.phaseWeek);
  const coaching = loaded?.coachNames ?? [];
  const end = weekDate(week, 6);
  const days = planWeekdays.map((label, index) => ({ label, date: weekDate(week, index) }));
  const sessions = planSessions(displayed?.data.sessions ?? [],edit?'all':view);
  const unassigned = sessions.filter((session) => !planWeekPeriod(session.period));

  const editing = Boolean(edit);
  const canRecord = !editing && view === 'special' && canEdit && planned?.status === 'published' && sessions.length > 0;
  useEffect(() => {
    if (editing) focusPoint.current?.focus();
  }, [editing]);

  function closeCell() {
    setCell(undefined);
    window.requestAnimationFrame(() => cellTrigger.current?.focus());
  }

  function begin() {
    closeHover();
    const defaultWeek = { ...emptyPlanWeek(), coach: coaching.length === 1 ? coaching[0] : '' };
    setError('');
    const input: TeamPlanInput = {
      title: editable?.title ?? '',
      startDate: week,
      endDate: end,
      data: editable
        ? { ...editable.data, week: editable.data.week ?? defaultWeek }
        : { goal: '', focus: '', overrides: [], sessions: [], week: defaultWeek },
    };
    setEdit({ base: editable, input, original: input });
  }

  async function copyPrevious(){
    setBusy(true);setError('')
    try{
      const prior=activePlan((await api.teamPlanWeek({project,teamId,week:weekDate(week,-7)})).plans)
      if(!prior||prior.status!=='published')throw Error('上周没有可复制的已生效计划。')
      const info=prior.data.week??emptyPlanWeek()
      const slots=Object.fromEntries(Object.entries(info.slots).map(([key,value])=>[weekDate(key.slice(0,10),7)+key.slice(10),value]))
      const input:TeamPlanInput={title:prior.title,startDate:week,endDate:end,data:{...prior.data,overrides:[],week:{...info,slots,countsTowardExecution:undefined},sessions:prior.data.sessions.map(({statsSource,...s})=>({...s,id:crypto.randomUUID(),date:weekDate(s.date,7)}))}}
      setEdit({input,original:{...input,title:'',data:{goal:'',focus:'',sessions:[],overrides:[],week:emptyPlanWeek()}}})
    }catch(err){setError(message(err))}finally{setBusy(false)}
  }
  function retry() {
    setResult(null);
    setLoadError('');
    setReload((value) => value + 1);
  }

  function saved(plan: TeamPlan) {
    onPlanSaved?.(plan);
    setEdit(undefined);
    setStale(false);
    window.requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
    if (plan.startDate !== week) setWeek(plan.startDate);
    setResult(
      (previous) =>
        previous && {
          ...previous,
          plans: [plan, ...previous.plans.filter((item) => item.rootId !== plan.rootId)],
        }
    );
    setReload((value) => value + 1);
  }

  async function save() {
    if (!edit || !canSave || busy || stale || !form.current?.reportValidity()) return;
    if (!edit.input.title.trim()) {
      focusPoint.current?.setCustomValidity('请填写周计划名称。');
      focusPoint.current?.reportValidity();
      return;
    }
    closeHover();
    setBusy(true);
    setError('');
    try {
      const { plan } = await api.saveTeamPlanWeek(teamId, edit.input, edit.base);
      saved(plan);
    } catch (failure) {
      setError(message(failure));
      if (
        failure instanceof ApiRequestError &&
        failure.status === 409 &&
        /刷新/.test(failure.serverMessage)
      )
        setStale(true);
    } finally {
      setBusy(false);
    }
  }

  function closeTemplate() {
    setTemplateOpen(false);
    window.requestAnimationFrame(() => templateButton.current?.focus());
  }

  async function download() {
    setError('');
    try {
      await api.downloadTeamPlanWeek({ project, teamId, week });
    } catch (failure) {
      setError(message(failure));
    }
  }

  async function preview(file: File) {
    setBusy(true);
    setError('');
    try {
      const { input, conflicts } = await api.previewTeamPlanWeek({ project, teamId, week }, file);
      const targetWeek = input.startDate;
      const snapshot = await api.teamPlanWeek({ project, teamId, week: targetWeek });
      if (!snapshot.canEdit) throw new Error('无权维护当前队伍计划。');
      if (
        snapshot.plans.length !== conflicts.length ||
        !conflicts.every((item) =>
          snapshot.plans.some((plan) => plan.id === item.id && plan.revision === item.revision)
        )
      )
        throw new Error('该周计划刚刚发生变化，请重新上传预览。');
      const base = activePlan(snapshot.plans, true);
      if (snapshot.plans.length && !base) throw new Error('该周有多份计划，请先处理冲突。');
      const original: TeamPlanInput = base
        ? {
            title: base.title,
            startDate: base.startDate,
            endDate: base.endDate,
            data: base.data,
          }
        : {
            title: '',
            startDate: input.startDate,
            endDate: input.endDate,
            data: { goal: '', focus: '', sessions: [], overrides: [], week: emptyPlanWeek() },
          };
      setResult({ ...snapshot, week: targetWeek });
      setWeek(targetWeek);
      setLoadError('');
      setEdit({ base, imported: true, original, input: prepareWeekPlanImport(input, original) });
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  function applySlot(next: TeamPlanSession[], slot?: 'rest') {
    if (!edit || !cell) return;
    const key = planWeekSlotKey(cell.date, cell.period);
    const slots = { ...weekInfo.slots };
    if (slot) slots[key] = slot;
    else delete slots[key];
    const removed = new Set(
      sessions
        .filter(
          (item) =>
            item.date === cell.date &&
            planWeekPeriod(item.period) === cell.period &&
            !next.some((saved) => saved.id === item.id)
        )
        .map((item) => item.id)
    );
    const updated = sessions.filter(item=>item.date!==cell.date||planWeekPeriod(item.period)!==cell.period);
    const byId = new Map(next.map((item) => [item.id, item]));
    const previousById = new Map(sessions.map((item) => [item.id, item]));
    const overrides = edit.input.data.overrides.flatMap((item) => {
      if (removed.has(item.sessionId)) return [];
      const session = byId.get(item.sessionId);
      if (!session) return [item];
      const changes = { ...item.changes };
      const previous = previousById.get(item.sessionId);
      // 主课改用 RPE 时，保留个人调整原先的强度分区及其体系。
      if (
        previous?.intensitySystem &&
        !session.intensitySystem &&
        changes.intensity !== undefined &&
        changes.intensitySystem === undefined
      )
        changes.intensitySystem = previous.intensitySystem;
      if (
        previous &&
        previous.intensity !== session.intensity &&
        changes.intensitySystem &&
        changes.intensity === undefined
      )
        changes.intensity = previous.intensity;
      for (const field of Object.keys(changes) as Array<keyof typeof changes>) {
        if (changes[field] === session[field]) delete changes[field];
      }
      return Object.keys(changes).length ? [{ ...item, changes }] : [];
    });
    setEdit({
      ...edit,
      input: {
        ...edit.input,
        data: {
          ...edit.input.data,
          week: { ...weekInfo, slots },
          sessions: [...updated, ...next],
          overrides,
        },
      },
    });
    closeCell();
  }

  async function downloadPlan(format: 'pdf' | 'xlsx' | 'docx' | 'md') {
    if (!planned) return;
    setExportOpen(false);
    closeHover();
    setBusy(true);
    setError('');
    try {
      const { exportWeekPlan } = await import('../pdf/exportWeekPlan');
      await exportWeekPlan({...planned,data:{...planned.data,sessions:planSessions(planned.data.sessions,exportView)}}, [projectLabel(project), teamName].filter(Boolean).join(' · '), week, format);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  const actions = edit ? (
    <div className="week-plan-actions week-plan-header-actions">
      <button
        type="button"
        className="secondary-button"
        disabled={busy}
        onClick={() => {
          if (!allowNavigation()) return;
          setEdit(undefined);
          setError('');
          if (stale) retry();
          setStale(false);
        }}
      >
        取消
      </button>
      <button data-action="save"
        type="button"
        className="primary-button"
        disabled={busy || stale || !canSave}
        onClick={() => void save()}
      >
        保存
      </button>
    </div>
  ) : planned || canEdit ? (
    <div className="week-plan-actions week-plan-header-actions">
      {planned && (
        <button type="button" className="primary-button export-excel-button" disabled={busy} aria-haspopup="dialog"
          onClick={() => { closeHover(); setExportOpen(true); }}>
          <FileDown size={16} aria-hidden />
          导出
        </button>
      )}
      {canEdit && <>
      {!editable && <button type="button" className="secondary-button" disabled={busy} onClick={()=>void copyPrevious()}>复制上周</button>}
      {showWeekPlanImport && <button
        ref={templateButton}
        type="button"
        className="secondary-button"
        aria-haspopup="dialog"
        disabled={busy}
        onClick={() => {
          closeHover();
          setTemplateOpen(true);
        }}
      >
        <FileSpreadsheet size={16} aria-hidden />
        模板
      </button>}
      <button type="button" className="primary-button" data-action="edit" disabled={busy} onClick={begin}>
        {planned ? <Pencil size={16} aria-hidden /> : <Plus size={16} aria-hidden />}
        {planned ? '编辑计划' : '新建计划'}
      </button>
      </>}
    </div>
  ) : null;

  return (
    <ChartCard title={view==='all'&&!edit?<span className="week-title" tabIndex={-1} ref={heading}>{planned?.title||'队伍周计划'}{planned&&<span className="week-plan-status" data-published>已生效</span>}</span>:view==='all'?'队伍周计划':edit?'编辑整队周计划':'训练计划'} className="special-week-plan" actions={view==='all'&&!edit?<div className="week-plan-actions"><PlanMode compact={compact} onChange={setCompact}/>{actions}</div>:actions}>
      {!loaded && !loadError && <p role="status">正在读取周计划…</p>}
      {loadError && (
        <div className="week-plan-actions">
          <p role="alert">{loadError}</p>
          <button type="button" className="secondary-button" onClick={retry}>
            重试
          </button>
        </div>
      )}
      {error && (
        <div className="week-plan-actions">
          <p role="alert">{error}</p>
          {stale && (
            <button data-action="danger"
              type="button"
              className="secondary-button"
              onClick={() => {
                if (!allowNavigation()) return;
                setEdit(undefined);
                setError('');
                setStale(false);
                retry();
              }}
            >
              放弃修改并刷新
            </button>
          )}
        </div>
      )}
      <div role="status">{busy ? '正在处理周计划…' : ''}</div>
      {hasConflict && <p role="alert">本周有多份队伍计划，请先在队伍训练计划中处理冲突。</p>}

      {(view!=='all'||edit)&&<div className="week-plan-heading">
        <PlanMode compact={compact} onChange={setCompact} />
        <h3 ref={heading} tabIndex={-1}>
          {edit
            ? edit.imported
              ? 'Excel 导入预览'
              : '编辑周计划'
            : displayed?.title || (loaded && !hasConflict ? '本周暂无计划' : '')}
        </h3>
        {((!edit && planned) || (edit && dirty)) && (
          <span
            className="week-plan-status"
            data-published={!edit}
          >
            {edit && dirty ? '未保存' : '已生效'}
          </span>
        )}
      </div>}
      <div className="week-plan-meta">
        {view!=='all'&&<><span>
          {week} 至 {end}
        </span>
        <span>自然周 第{naturalWeek(week)}周</span>
        <span>
          {projectLabel(project)}
          {teamName && ` · ${teamName}`}
        </span></>}
        {!edit && (
          <>
            {(weekInfo.phase || phaseWeekText) && (
              <span className="week-plan-meta-item week-plan-phase">
                <span>阶段</span>
                <strong>
                  {weekInfo.phase}
                  {weekInfo.phase && phaseWeekText && ' '}
                  {phaseWeekText}
                </strong>
              </span>
            )}
            {weekInfo.location && (
              <span className="week-plan-meta-item">
                <span>地点</span>
                <strong>{weekInfo.location}</strong>
              </span>
            )}
            {weekInfo.coach && (
              <span className="week-plan-meta-item">
                <span>教练</span>
                <strong>{weekInfo.coach}</strong>
              </span>
            )}
          </>
        )}
      </div>
      {edit ? (
        <form
          ref={form}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <fieldset className="week-plan-fields" disabled={busy}>
            <label className="week-plan-field-wide">
              周计划名称
              <input
                type="text"
                ref={focusPoint}
                required
                maxLength={planWeekTextLimits.title}
                value={edit.input.title}
                onChange={(event) => {
                  event.target.setCustomValidity('');
                  setEdit({ ...edit, input: { ...edit.input, title: event.target.value } });
                }}
              />
            </label>
            {(
              [
                { field: 'phase', label: '训练阶段', limit: planWeekTextLimits.phase },
                { field: 'location', label: '地点', limit: planWeekTextLimits.location },
                { field: 'coach', label: '教练', limit: planWeekTextLimits.coach },
              ] as const
            ).map(({ field, label, limit }) => (
              <label key={field}>
                {label}
                <input
                  value={weekInfo[field]}
                  maxLength={limit}
                  list={field === 'coach' && coaching.length ? coachOptionsId : undefined}
                  onChange={(event) =>
                    setEdit({
                      ...edit,
                      input: {
                        ...edit.input,
                        data: {
                          ...edit.input.data,
                          week: {
                            ...weekInfo,
                            [field]: event.target.value,
                          },
                        },
                      },
                    })
                  }
                />
              </label>
            ))}
            <datalist id={coachOptionsId}>
              {coaching.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <label>
              阶段周次
              <input
                type="text"
                maxLength={planWeekTextLimits.phaseWeek}
                placeholder="例如第一周"
                value={phaseWeekText}
                onChange={(event) =>
                  setEdit({
                    ...edit,
                    input: {
                      ...edit.input,
                      data: {
                        ...edit.input.data,
                        week: {
                          ...weekInfo,
                          phaseWeek: event.target.value || null,
                        },
                      },
                    },
                  })
                }
              />
            </label>
            <label className="week-plan-field-wide">
              本周重点
              <textarea
                rows={2}
                maxLength={planWeekTextLimits.focus}
                value={edit.input.data.focus}
                onChange={(event) =>
                  setEdit({
                    ...edit,
                    input: {
                      ...edit.input,
                      data: { ...edit.input.data, focus: event.target.value },
                    },
                  })
                }
              />
            </label>
          </fieldset>
        </form>
      ) : (
        displayed?.data.focus && (
          <p className="week-plan-text">
            <strong>本周重点</strong> {displayed.data.focus}
          </p>
        )
      )}

      {importChanges && (
        <div className="week-plan-import-summary" role="status">
          {dirty ? (
            <>
              {!!importChanges.metadata.length && (
                <p>基本信息变更 · {importChanges.metadata.join('、')}</p>
              )}
              {!!Object.keys(importChanges.slots).length && (
                <p>变更的时段已在周表中标出，保存后生效。</p>
              )}
              {!!importChanges.removedOverrides && (
                <p>保存后将移除 {importChanges.removedOverrides} 项个人调整。</p>
              )}
            </>
          ) : (
            <p>导入内容与现有计划一致。</p>
          )}
        </div>
      )}
      {canRecord && planned && <WeekActualPanel athleteId={athleteId} progress={setProgress} key={planned.id+":" +athleteId} plan={planned} sessions={sessions}
        active={actualId} select={setActualId} onSaved={onActualSaved} />}
      {(loaded || edit) && (
        <div className="week-plan-scroll" role="region" aria-label="周训练安排表" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th scope="col">时段</th>
                {days.map(({ label, date }) => (
                  <th scope="col" key={date} aria-current={date===toIsoDate(new Date())?'date':undefined}>
                    {label}
                    <small>{date.slice(5).replace('-', '/')}</small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {planWeekPeriods.map(({ code, label }) => (
                <tr key={code} data-period={code}>
                  <th scope="row">{label}</th>
                  {days.map((day) => {
                    const arranged = sessions.filter(
                      (item) => item.date === day.date && planWeekPeriod(item.period) === code
                    );
                    const summary = arranged.length > 0;
                    const slotKey = planWeekSlotKey(day.date, code);
                    const slot = weekInfo.slots[slotKey];
                    const change = importChanges?.slots[slotKey];
                    const renderCell = (items: TeamPlanSession[]) => (
                          <button
                            type="button"
                            className="week-plan-cell"
                            disabled={busy}
                            onPointerEnter={(event) => {
                              if (
                                event.pointerType !== 'mouse' ||
                                pointsAtPreview(hoverPanel.current, event.nativeEvent)
                              )
                                return;
                              if (!compact || !arranged.length || busy || cell) {
                                closeHover();
                                return;
                              }
                              const anchor = event.currentTarget;
                              const { clientWidth, clientHeight } = document.documentElement;
                              setHover({
                                anchor,
                                sessions: items,
                                label: `${day.label} ${label} · ${day.date}`,
                                position: weekPlanPreviewPosition(
                                  anchor.getBoundingClientRect(),
                                  clientWidth,
                                  clientHeight
                                ),
                              });
                            }}
                            onClick={(event) => {
                              closeHover();
                              cellTrigger.current = event.currentTarget;
                              setCell({
                                date: day.date,
                                label: `${day.label} ${label} · ${day.date}`,
                                period: code,
                              });
                            }}
                          >
                            <span data-empty={!summary}>{summary ? items.map(item => (
                              <PlanSession key={item.id} session={item} compact={compact} />
                            )) : slot === 'rest' ? planWeekSlotLabel(slot) : (
                              <>
                                <span aria-hidden="true">—</span>
                                <span className="visually-hidden">未安排</span>
                              </>
                            )}</span>
                            {change && (
                              <small className="week-plan-import-change" data-change={change}>
                                {change}
                              </small>
                            )}
                          </button>
                    );
                    return (
                      <td
                        key={day.date}
                        data-scheduled={!!summary}
                        data-rest={!summary && slot === 'rest'}
                      >
                        {canRecord && summary ? arranged.map((item, index) => {
                          const registered = new Set(progress?.records
                            .filter(row => row.sessionId === item.id && row.date === item.date)
                            .map(row => row.athleteId));
                          return (
                            <div className="week-plan-recordable" key={item.id}>
                              {renderCell([item])}
                              <div className="week-plan-actions">
                                <button
                                  type="button"
                                  className="week-actual-link"
                                  title={day.date + ' ' + label + ' 第' + (index + 1) + '项 ' + item.content}
                                  onClick={() => {
                                    closeHover();
                                    setActualId(item.id);
                                  }}
                                >
                                  录入实际完成
                                  {progress && <span>{registered.size}/{progress.athletes.length}</span>}
                                  <ChevronRight size={14} aria-hidden />
                                </button>
                              </div>
                            </div>
                          );
                        }) : edit || summary ? renderCell(arranged) : (
                          <span className="week-plan-empty-cell">
                            {slot === 'rest' ? planWeekSlotLabel(slot) : '—'}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {view==='all' && loaded && !hasConflict && <PlanDuration sessions={sessions} week={week} slots={weekInfo.slots}/>}
      {!!unassigned.length && (
        <details>
          <summary>未分配到四时段的既有训练（{unassigned.length}）</summary>
          {unassigned.map((item) => (
            <div key={item.id}>
              <h4>
                {item.date}
                {item.period && ` · ${item.period}`}
              </h4>
              <WeekPlanSessionDetails session={item} />
            </div>
          ))}
        </details>
      )}
      {exportOpen && planned && (
        <TemplatePreviewDialog title="导出周训练计划" busy={false} closeLabel="关闭" onClose={() => setExportOpen(false)}>
          <label>导出内容 <select value={exportView} onChange={e=>setExportView(e.target.value as PlanView)}>
<option value="all">全部训练计划</option><option value="special">仅专项（含恢复）</option><option value="physical">仅体能</option>
</select></label>
<div className="week-plan-template-actions week-plan-export-options">
            {([['pdf', 'PDF'], ['xlsx', 'Excel'], ['docx', 'Word'], ['md', 'Markdown']] as const).map(([format, label]) => (
              <button key={format} type="button" className="secondary-button" onClick={() => void downloadPlan(format)}>
                <Download size={16} aria-hidden />
                {label} (.{format})
              </button>
            ))}
          </div>
        </TemplatePreviewDialog>
      )}
      {showWeekPlanImport && templateOpen && (
        <TemplatePreviewDialog
          title="训练计划模板"
          busy={false}
          closeLabel="关闭"
          onClose={closeTemplate}
        >
          <div className="week-plan-actions week-plan-template-actions">
            <button data-action="file"
              type="button"
              className="secondary-button"
              onClick={() => {
                closeTemplate();
                void download();
              }}
            >
              <Download size={16} aria-hidden />
              下载模板
            </button>
            <input
              hidden
              ref={fileInput}
              type="file"
              accept=".xlsx"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                setTemplateOpen(false);
                void preview(file).finally(() => {
                  window.requestAnimationFrame(() => templateButton.current?.focus());
                });
              }}
            />
            <button data-action="file"
              type="button"
              className="secondary-button"
              onClick={() => fileInput.current?.click()}
            >
              <Upload size={16} aria-hidden />
              上传 Excel
            </button>
          </div>
        </TemplatePreviewDialog>
      )}
      {hover && !cell && (
        <SpecialWeekPlanHoverPreview hover={hover} panel={hoverPanel} onClose={closeHover} />
      )}
      {cell && (
        <SpecialWeekPlanSlotDialog
          project={project} teamId={teamId} library={loaded?.library}
          onLibrary={library=>setResult(old=>old?{...old,library}:old)}
          title={cell.label} teamName={teamName}
          date={cell.date}
          period={cell.period}
          sessions={sessions.filter(
            (item) => item.date === cell.date && planWeekPeriod(item.period) === cell.period
          )}
          status={weekInfo.slots[planWeekSlotKey(cell.date, cell.period)]}
          onClose={closeCell}
          onSave={edit ? applySlot : undefined}
        />
      )}
    </ChartCard>
  );
}
