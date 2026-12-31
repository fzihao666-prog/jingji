import { Activity, AlertTriangle, BarChart3, CalendarPlus, CalendarX, CheckCircle2, ClipboardCheck, Eye, HeartPulse, Hourglass, Pencil, UserRound } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { StrengthDayPlan } from '../../shared/strength-day-plan';
import { api } from '../api';
import type { Project } from '../types';
import { formatNumber } from '../utils';
import { buildPagerItems, pageRange } from '../utils/pagination';
import { hasRecordedActual, StrengthDayActualDialog } from './StrengthDayActualDialog';
import { StrengthDayPlanDialog } from './StrengthDayPlanDialog';
import { StrengthDayActualBatchDialog } from './StrengthDayActualBatchDialog';
import { withActual } from './StrengthDayPlanTable';
import type { useStrengthPeriodSummary } from './StrengthPeriodSummary';
import { strengthWorkbenchRows, type WorkbenchFilter } from './strength-workbench';
import './StrengthWorkbench.css';

const cards = [
  ['expected', '今日应训练', Activity, 'blue'],
  ['planned', '已有计划', ClipboardCheck, 'blue'],
  ['completed', '已完成训练', CheckCircle2, 'green'],
  ['incomplete', '未完成计划', AlertTriangle, 'amber'],
  ['unplanned', '尚未制定计划', CalendarX, 'amber'],
  ['injury', '伤病或训练限制', HeartPulse, 'red'],
  ['missing', '缺少实际记录', Hourglass, 'amber'],
] as const;

const injuryLabels = { observation: '观察中', restricted: '限制训练', rehab: '康复中', suspended: '暂停训练' };
const pageSize = 5;
type Mode = 'plan' | 'actual' | 'compare';
type Target = { id: number; name: string };
const amount = (value: number | null, unit: string) =>
  value === null ? '—' : `${formatNumber(value, 2)} ${unit}`;

function Comparison({ name, date, plan, canRecord, onRecord, onClose }: {
  name: string; date: string; plan: StrengthDayPlan; canRecord: boolean;
  onRecord: () => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);
  return <dialog ref={dialog} className="strength-plan-dialog" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header><h2 id={titleId}>查看计划与实际</h2><p>{name} · {date}</p></header>
    <div className="strength-plan-dialog-body table-scroll" tabIndex={0} role="region" aria-label="逐组对照">
      <table className="data-table">
        <thead><tr><th scope="col">动作</th><th scope="col">组次</th><th scope="col">计划</th>
          <th scope="col">实际</th><th scope="col">差异</th></tr></thead>
        <tbody>{withActual(plan).flatMap(action => action.sets.map((set, index) => {
          const reps = set.actualReps === null ? null : set.actualReps - set.plannedReps;
          const weight = set.actualWeightKg === null ? null : set.actualWeightKg - set.plannedWeightKg;
          const difference = [
            reps ? `次数 ${reps > 0 ? '+' : ''}${reps}` : '',
            weight ? `重量 ${weight > 0 ? '+' : ''}${formatNumber(weight, 2)} kg` : '',
            reps === null || weight === null ? '待补录' : '',
          ].filter(Boolean);
          return <tr key={set.id} className={difference.length ? 'strength-workbench-difference' : undefined}>
            <th scope="row">{action.name}</th><td>{index + 1}</td>
            <td>{amount(set.plannedReps, '次')} × {amount(set.plannedWeightKg, 'kg')}</td>
            <td>{amount(set.actualReps, '次')} × {amount(set.actualWeightKg, 'kg')}</td>
            <td>{difference.join(' · ') || '一致'}</td>
          </tr>;
        }))}</tbody>
      </table>
    </div>
    <footer className="strength-plan-dialog-actions">
      <button type="button" className="secondary-button" onClick={onClose}>关闭</button>
      {canRecord && <button type="button" className="primary-button" data-action="edit" onClick={onRecord}>
        <Pencil size={16} aria-hidden="true" />记录实际
      </button>}
    </footer>
  </dialog>;
}

export function StrengthWorkbench({ project, teamName, date, summary, onSaved }: {
  project: Project; teamName?: string; date: string;
  summary: ReturnType<typeof useStrengthPeriodSummary>; onSaved: () => void;
}) {
  const heading = useId();
  const [filter, setFilter] = useState<WorkbenchFilter | null>('unplanned');
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState<{ member: Target; mode: Mode; plan: StrengthDayPlan; canRecord: boolean }>();
  const [batchOpen, setBatchOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState('');
  const request = useRef<AbortController | null>(null);
  const activeButton = useRef<HTMLButtonElement | null>(null);
  const headingElement = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const { result, error, retry } = summary;
  const members = result?.workbench;
  const rows = members ? strengthWorkbenchRows(members, result.entries) : [];
  const batchEntries = result?.entries.filter(entry => entry.date === date && entry.status === '在训' && entry.actions.length > 0).map(entry => ({
    ...entry,
    athleteName: members?.find(member => member.id === entry.athleteId)?.name ?? String(entry.athleteId),
  })) ?? [];
  const visible = filter === null ? rows : rows.filter(row => row.matches[filter]);
  const pager = pageRange(page, pageSize, visible.length);

  async function open(member: Target, mode: Mode, button: HTMLButtonElement) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    trigger.current = button;
    setPending(true);
    setActionError('');
    try {
      const plan = await api.strengthDayPlan(member.id, project, date, controller.signal);
      if (controller.signal.aborted) return;
      const canRecord = rows.some(row => row.id === member.id && row.matches.planned);
      if (mode !== 'plan' && !plan.actions.length) {
        setActionError('当日计划已变更，请重试读取名单。');
        retry();
        return;
      }
      setEditor({ member, mode, plan, canRecord });
    } catch (failure) {
      if (!controller.signal.aborted) setActionError(failure instanceof Error ? failure.message : '读取计划失败，请重试。');
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  function close() {
    setEditor(undefined);
    requestAnimationFrame(() => {
      if (trigger.current?.isConnected) trigger.current.focus();
      else (activeButton.current ?? headingElement.current)?.focus();
    });
  }

  function saved() {
    trigger.current = null;
    onSaved();
  }

  return <section className="strength-workbench" aria-labelledby={heading}>
    <header className="strength-workbench-heading">
      <BarChart3 size={22} aria-hidden="true" /><h2 id={heading} ref={headingElement} tabIndex={-1}>今日训练工作台</h2>
      <span>{teamName ?? '全部授权运动员'}</span>
      {batchEntries.length > 0 && <button type="button" className="primary-button strength-workbench-batch-button" onClick={() => setBatchOpen(true)}>批量录入实际</button>}
    </header>
    <div className="strength-workbench-cards">
      {cards.map(([key, label, Icon, tone]) => (
        <button key={key} type="button" data-stat={key} data-tone={tone} aria-pressed={filter === key}
          ref={filter === key ? activeButton : undefined}
          onClick={() => { setFilter(filter === key ? null : key); setPage(1); }}>
          <span><Icon size={16} aria-hidden="true" />{label}</span>
          <strong>{members ? formatNumber(rows.filter(row => row.matches[key]).length) : '—'}</strong>
        </button>
      ))}
    </div>
    <div className="strength-workbench-list">
      <div className="strength-workbench-list-heading">
        <span role="status">{error ? '名单读取失败' : !members ? '正在读取运动员名单…'
          : `${cards.find(([key]) => key === filter)?.[1] ?? '全部运动员'} · ${formatNumber(visible.length)} 人`}</span>
        {error ? <button type="button" className="secondary-button" onClick={retry}>重试</button>
          : filter !== null && <button type="button" className="secondary-button info-button"
            onClick={() => { setFilter(null); setPage(1); }}>查看全部</button>}
      </div>
      {actionError && <p className="message-banner" role="alert">{actionError}</p>}
      {pending && <p role="status" className="strength-workbench-message">正在读取计划…</p>}
      {members && !visible.length && <p className="strength-workbench-message">当前筛选下没有运动员。</p>}
      {visible.length > 0 && <>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="今日训练运动员名单">
          <table className="data-table strength-workbench-table">
            <thead><tr><th scope="col">运动员</th><th scope="col">今日计划</th>
              <th scope="col">实际记录</th><th scope="col">伤病或限制</th><th scope="col">操作</th></tr></thead>
            <tbody>{visible.slice(pager.start - 1, pager.end).map(row => {
              const planned = row.setCount > 0;
              const planAction = planned ? '编辑计划' : '添加计划';
              const actual = row.completionStatus === '未参加' ? '未参加'
                : row.completionStatus === '部分完成' ? `部分完成（已录 ${row.recordedCount}/${row.setCount} 组）`
                : row.matches.completed ? `已达成（${row.recordedCount} 组）`
                : row.matches.incomplete ? `次数未达计划（${row.recordedCount} 组）`
                : planned && row.recordedCount === row.setCount ? `已录（${row.recordedCount} 组）`
                : row.hasActualInput ? `已录 ${row.recordedCount}/${row.setCount} 组 · 待补录`
                : row.hasPhysicalSession ? planned ? '有训练记录 · 计划组待补录' : '有训练记录'
                : planned ? '待录入' : '—';
              return <tr key={row.id}>
                <th scope="row"><span className="strength-workbench-member"><UserRound size={18} aria-hidden="true" />
                  <span>{row.name}{!row.matches.expected && <small>{row.status}</small>}</span>
                </span></th>
                <td>{planned ? `已制定（${row.setCount} 组）` : '—'}</td>
                <td>{actual}</td>
                <td>{row.injuryStatus ? <span className="strength-workbench-injury">{injuryLabels[row.injuryStatus]}</span> : '—'}</td>
                <td><div className="strength-workbench-actions">
                  {row.matches.expected && <button type="button" className={planned ? 'secondary-button edit-button' : 'primary-button'} data-action="edit"
                    aria-label={`${row.name}：${planAction}`} title={planAction}
                    onClick={event => void open(row, 'plan', event.currentTarget)}>
                    <CalendarPlus size={16} aria-hidden="true" />
                  </button>}
                  {row.matches.planned && <button data-action="edit" type="button" className="secondary-button"
                    aria-label={`${row.name}：记录实际`} title="记录实际"
                    onClick={event => void open(row, 'actual', event.currentTarget)}>
                    <Pencil size={16} aria-hidden="true" />
                  </button>}
                  {planned && <button type="button" className="secondary-button info-button"
                    aria-label={`${row.name}：查看计划与实际`} title="查看计划与实际"
                    onClick={event => void open(row, 'compare', event.currentTarget)}>
                    <Eye size={16} aria-hidden="true" />
                  </button>}
                </div></td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        {pager.pageCount > 1 && <nav className="strength-workbench-pages" aria-label="运动员名单分页">
          {buildPagerItems(pager.current, pager.pageCount).map((item, index) => item.type === 'page'
            ? <button type="button" key={item.page} className="secondary-button"
                aria-label={`第 ${item.page} 页`} aria-current={item.current ? 'page' : undefined}
                onClick={() => setPage(item.page)}>{item.page}</button>
            : <span key={`ellipsis-${index}`} aria-hidden="true">…</span>)}
        </nav>}
      </>}
    </div>
    {editor?.mode === 'plan' && <StrengthDayPlanDialog name={editor.member.name} date={date}
      actions={editor.plan.actions} plannedDurationMin={editor.plan.plannedDurationMin} onClose={close} onSave={async (actions, plannedDurationMin) => {
        await api.saveStrengthDayPlan(editor.member.id, project, date, { actions, plannedDurationMin, version: editor.plan.version });
        saved();
      }} />}
    {editor?.mode === 'actual' && <StrengthDayActualDialog name={editor.member.name} date={date}
      completionStatus={editor.plan.completionStatus} actualNote={editor.plan.actualNote}
      actions={withActual(editor.plan)} actualDurationMin={editor.plan.actualDurationMin} readOnly={hasRecordedActual(editor.plan)} onClose={close} onSave={async (sets, actualDurationMin, completion, note) => {
        await api.saveStrengthDayActual(editor.member.id, project, date, editor.plan.version, sets, actualDurationMin, completion, note);
        saved();
      }} />}
    {editor?.mode === 'compare' && <Comparison name={editor.member.name} date={date} plan={editor.plan}
      canRecord={editor.canRecord} onClose={close} onRecord={() => setEditor({ ...editor, mode: 'actual' })} />}
    {batchOpen && <StrengthDayActualBatchDialog project={project} date={date} entries={batchEntries}
      onClose={() => setBatchOpen(false)} onSaved={() => { setBatchOpen(false); onSaved(); }} />}
  </section>;
}
