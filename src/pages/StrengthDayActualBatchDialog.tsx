import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CheckSquare, ChevronDown, ChevronRight, Copy, Search, UserRound } from 'lucide-react';
import type { Project } from '../types';
import type { StrengthActualSet, StrengthCompletionStatus, StrengthDayPlan } from '../../shared/strength-day-plan';
import { STRENGTH_COMPLETION_STATUSES } from '../../shared/strength-day-plan';
import { api } from '../api';
import { hasRecordedActual } from './StrengthDayActualDialog';
import './StrengthDayActualBatchDialog.css';

type Entry = Pick<StrengthDayPlan, 'actions' | 'actual' | 'actualDurationMin' | 'completionStatus' | 'actualNote' | 'version'> & {
  athleteId: number;
  athleteName: string;
};
type Draft = Entry & { status: StrengthCompletionStatus; note: string; selected: boolean };

function initialStatus(entry: Entry): StrengthCompletionStatus {
  if (entry.completionStatus) return entry.completionStatus;
  const planned = entry.actions.flatMap(action => action.sets);
  const actual = new Map(entry.actual.map(set => [set.id, set]));
  if (!entry.actual.some(set => set.actualReps != null || set.actualWeightKg != null || set.durationMin != null || set.rpe != null)) return '完成';
  return planned.length > 0 && planned.every(set => {
    const value = actual.get(set.id);
    return value?.actualReps != null && value.actualWeightKg != null;
  }) ? '完成' : '部分完成';
}

function draftOf(entry: Entry): Draft {
  const actual = new Map(entry.actual.map(set => [set.id, set]));
  return {
    ...entry,
    status: initialStatus(entry),
    note: entry.actualNote ?? '',
    selected: !hasRecordedActual(entry),
    actual: entry.actions.flatMap(action => action.sets.map(set => actual.get(set.id) ?? {
      id: set.id, actualReps: null, actualWeightKg: null, durationMin: null, rpe: null,
    })),
  };
}

function actualSummary(sets: StrengthActualSet[]) {
  const loads = sets.flatMap(set => set.actualReps == null || set.actualWeightKg == null ? [] : [set.actualReps * set.actualWeightKg]);
  return loads.length ? `已录 ${loads.length} 组 · ${loads.reduce((sum, load) => sum + load, 0).toFixed(2)} kg` : '实际负荷 —';
}

function num(value: string) {
  return value === '' ? null : Number(value);
}

export function StrengthDayActualBatchDialog({ project, date, entries, onClose, onSaved }: {
  project: Project;
  date: string;
  entries: Entry[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [drafts, setDrafts] = useState<Record<number, Draft>>(() => Object.fromEntries(entries.map(entry => [entry.athleteId, draftOf(entry)])));
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    dialog.current?.showModal();
    return () => dialog.current?.close();
  }, []);

  const visible = useMemo(() => entries.filter(entry => entry.athleteName.includes(search.trim())), [entries, search]);
  const selected = visible.filter(entry => drafts[entry.athleteId]?.selected);
  const recorded = entries.filter(hasRecordedActual);
  const unrecorded = visible.filter(entry => !hasRecordedActual(entry));
  const clearSelection = selected.length > 0 && unrecorded.every(entry => drafts[entry.athleteId].selected);
  const progress = entries.length ? Math.round(recorded.length / entries.length * 100) : 0;

  function update(id: number, change: Partial<Draft>) {
    setDrafts(current => ({ ...current, [id]: { ...current[id], selected: true, ...change } }));
  }

  function updateSet(id: number, setId: string, field: keyof StrengthActualSet, value: string) {
    setDrafts(current => ({
      ...current,
      [id]: { ...current[id], selected: true, actual: current[id].actual.map(set => set.id === setId ? { ...set, [field]: num(value) } : set) },
    }));
  }

  function setPlan(id: number) {
    const draft = drafts[id];
    update(id, {
      status: '完成',
      actual: draft.actions.flatMap(action => action.sets.map(set => ({
        id: set.id, actualReps: set.plannedReps, actualWeightKg: set.plannedWeightKg,
        durationMin: draft.actual.find(value => value.id === set.id)?.durationMin ?? null,
        rpe: draft.actual.find(value => value.id === set.id)?.rpe ?? null,
      }))),
    });
  }

  function markAbsent(ids: number[]) {
    for (const id of ids) update(id, { status: '未参加' });
  }

  async function save() {
    const submitted = new Set(selected.map(entry => entry.athleteId));
    const omitted = entries.some(entry => {
      if (submitted.has(entry.athleteId)) return false;
      const draft = drafts[entry.athleteId];
      const original = draftOf(entry);
      return draft.status !== original.status || draft.note !== original.note
        || JSON.stringify(draft.actual) !== JSON.stringify(original.actual);
    });
    if (omitted && !confirm('有已修改的运动员未包含在本次保存中，继续将放弃这些修改。仍要保存吗？')) return;
    if (selected.some(entry => hasRecordedActual(entry) && entry.completionStatus !== '未参加'
      && drafts[entry.athleteId].status === '未参加')
      && !confirm('保存未参加将清除对应运动员本次实际组次和时长，继续吗？')) return;
    setSaving(true); setError(''); setNotice('');
    try {
      await api.saveStrengthDayActualBatch(project, date, selected.map(entry => {
        const draft = drafts[entry.athleteId];
        return { athleteId: entry.athleteId, version: draft.version, status: draft.status, note: draft.note,
          sets: draft.actual, actualDurationMin: draft.status === '未参加' ? null : draft.actualDurationMin ?? null };
      }));
      setNotice(`已保存 ${selected.length} 人的实际完成`);
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '批量保存失败，请重试。');
    } finally { setSaving(false); }
  }

  return <dialog ref={dialog} className="strength-plan-dialog strength-batch-dialog" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}>
    <header>
      <h2 id={titleId}>体能训练实际完成</h2>
      <p>{date} · 批量录入</p>
      <div className="strength-batch-progress"><strong>已录入 {recorded.length} / {entries.length} 人 · {progress}%</strong><span><i style={{ width: `${progress}%` }} /></span></div>
    </header>
    <div className="strength-batch-toolbar">
      <label className="strength-batch-search"><Search size={16} aria-hidden="true" /><span className="sr-only">搜索运动员</span><input aria-label="搜索运动员" value={search} onChange={event => setSearch(event.target.value)} placeholder="搜索运动员" /></label>
      <button type="button" className="secondary-button" disabled={!clearSelection && !unrecorded.length} onClick={() => {
        for (const entry of clearSelection ? selected : unrecorded) update(entry.athleteId, { selected: !clearSelection });
      }}>
        <CheckSquare size={16} aria-hidden="true" />{clearSelection ? '取消全选' : '全选未录入'}
      </button>
      <button type="button" className="secondary-button" disabled={!selected.length} onClick={() => selected.forEach(entry => setPlan(entry.athleteId))}><Copy size={16} aria-hidden="true" />按计划完成</button>
      <button type="button" className="secondary-button" disabled={!selected.length} onClick={() => markAbsent(selected.map(entry => entry.athleteId))}>批量标记未参加</button>
    </div>
    <div className="strength-batch-body" role="region" aria-label="运动员实际完成批量录入">
      {visible.map(entry => {
        const draft = drafts[entry.athleteId];
        const planned = entry.actions.flatMap(action => action.sets);
        const actual = draft.actual;
        const isExpanded = expanded.has(entry.athleteId);
        return <section key={entry.athleteId} className={`strength-batch-athlete${draft.selected ? ' is-selected' : ''}`}>
          <div className="strength-batch-athlete-head">
            <label><input type="checkbox" checked={draft.selected} onChange={event => update(entry.athleteId, { selected: event.target.checked })} /><UserRound size={17} aria-hidden="true" /><strong>{entry.athleteName}</strong></label>
            <span>计划 {planned.length} 组 · {planned.reduce((sum, set) => sum + set.plannedReps * set.plannedWeightKg, 0).toFixed(2)} kg</span>
            <span>{draft.status === '未参加' ? '未参加' : actualSummary(actual)}</span>
            <select aria-label={`${entry.athleteName}完成状态`} value={draft.status} onChange={event => update(entry.athleteId, { status: event.target.value as StrengthCompletionStatus })}>{STRENGTH_COMPLETION_STATUSES.map(status => <option key={status}>{status}</option>)}</select>
            <button type="button" className="secondary-button" aria-expanded={isExpanded} onClick={() => setExpanded(current => { const next = new Set(current); next.has(entry.athleteId) ? next.delete(entry.athleteId) : next.add(entry.athleteId); return next; })}>{isExpanded ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}明细</button>
          </div>
          {isExpanded && <div className="strength-batch-detail">
            {draft.status !== '未参加' && <table><thead><tr><th>动作 / 组次</th><th>计划次数</th><th>实际次数</th><th>计划重量（kg）</th><th>实际重量（kg）</th></tr></thead><tbody>{entry.actions.flatMap(action => action.sets.map((set, index) => {
              const value = actual.find(item => item.id === set.id)!;
              return <tr key={set.id}><th>{action.name} · 第 {index + 1} 组</th><td>{set.plannedReps}</td><td><input aria-label={`${entry.athleteName}${action.name}第${index + 1}组实际次数`} type="number" min="0" value={value.actualReps ?? ''} onChange={event => updateSet(entry.athleteId, set.id, 'actualReps', event.target.value)} /></td><td>{set.plannedWeightKg}</td><td><input aria-label={`${entry.athleteName}${action.name}第${index + 1}组实际重量`} type="number" min="0" step="any" value={value.actualWeightKg ?? ''} onChange={event => updateSet(entry.athleteId, set.id, 'actualWeightKg', event.target.value)} /></td></tr>;
            }))}</tbody></table>}
            <label className="strength-batch-note">备注<input aria-label={`${entry.athleteName}备注`} maxLength={300} value={draft.note} onChange={event => update(entry.athleteId, { note: event.target.value })} /></label>
          </div>}
        </section>;
      })}
      {!visible.length && <p role="status">没有匹配的运动员。</p>}
    </div>
    <footer>
      {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
      <span className="strength-batch-selected">{search.trim() ? '搜索结果已选' : '已选'} {selected.length} 人</span>
      <button type="button" className="secondary-button" disabled={saving} onClick={onClose}>取消</button>
      <button type="button" className="primary-button" disabled={saving || !selected.length} onClick={() => void save()}>{saving ? '保存中…' : `批量保存实际完成（${selected.length}）`}</button>
    </footer>
  </dialog>;
}
