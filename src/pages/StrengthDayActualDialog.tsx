import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { StrengthActualSet, StrengthDayPlan } from '../../shared/strength-day-plan';
import { strengthActualDuration, STRENGTH_COMPLETION_STATUSES, type StrengthCompletionStatus } from '../../shared/strength-day-plan';
import { formatNumber } from '../utils';
import type { StrengthDayPlanAction } from './StrengthDayPlanTable';

type ActualFields = { actualReps: string; actualWeightKg: string; durationMin: string; rpe: string };
type EditableField = `reps:${string}` | `weight:${string}` | `duration:${string}` | `rpe:${string}`;

function groupSrpe(durationMin: number | null, rpe: number | null) {
  return durationMin !== null && rpe !== null ? durationMin * rpe : null;
}

function numberOrNull(value: string) {
  return value === '' ? null : Number(value);
}

export function hasRecordedActual(plan: Pick<StrengthDayPlan, 'actual' | 'actualDurationMin' | 'completionStatus'>) {
  return plan.completionStatus === '未参加' || plan.completionStatus === '部分完成' || plan.actualDurationMin != null || plan.actual.some((set) =>
    set.actualReps !== null || set.actualWeightKg !== null || set.durationMin != null || set.rpe != null);
}

export function StrengthDayActualDialog({ name, date, actions, actualDurationMin, completionStatus = '完成', actualNote = '', readOnly = false, onSave, onClose }: {
  name: string;
  date: string;
  actions: StrengthDayPlanAction[];
  actualDurationMin?: number | null;
  completionStatus?: StrengthCompletionStatus;
  actualNote?: string;
  readOnly?: boolean;
  onSave: (sets: StrengthActualSet[], actualDurationMin: number | null, completion: StrengthCompletionStatus, note: string) => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [completion, setCompletion] = useState(completionStatus);
  const [note, setNote] = useState(actualNote);
  const absent = completion === '未参加';
  const titleId = useId();
  const [fields, setFields] = useState(() => Object.fromEntries(
    actions.flatMap((action) => action.sets.map((set) => [set.id, {
      actualReps: String(set.actualReps ?? ''),
      actualWeightKg: String(set.actualWeightKg ?? ''),
      durationMin: String(set.durationMin ?? ''),
      rpe: String(set.rpe ?? ''),
    }]))
  ) as Record<string, ActualFields>);
  const [saving, setSaving] = useState(false);
  const [editingFields, setEditingFields] = useState<Set<EditableField>>(new Set());
  const [error, setError] = useState('');

  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);

  function dismiss() {
    dialog.current?.close();
    onClose();
  }

  function edit(id: string, key: keyof ActualFields, value: string) {
    setFields((current) => ({ ...current, [id]: { ...current[id], [key]: value } }));
  }

  function startEditing(field: EditableField) {
    setEditingFields((current) => new Set(current).add(field));
  }

  function canEdit(field: EditableField) {
    return !readOnly || editingFields.has(field);
  }

  function displayField(field: EditableField, value: string, label: string, onChange: (value: string) => void) {
    if (canEdit(field)) return <input aria-label={label} type="number" min={0}
      max={field.startsWith('duration:') ? 1439 : field.startsWith('rpe:') ? 10 : undefined}
      step={field.startsWith('weight:') || field.startsWith('rpe:') ? 'any' : 1}
      value={value} onChange={(event) => onChange(event.target.value)} disabled={saving} />;
    return <button type="button" className="strength-actual-readonly" title="双击或按回车修改"
      onDoubleClick={() => startEditing(field)} onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          startEditing(field);
        }
      }}>{value === '' ? '—' : value}</button>;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const sets = Object.entries(fields).map(([id, values]) => ({
      id,
      actualReps: numberOrNull(values.actualReps),
      actualWeightKg: numberOrNull(values.actualWeightKg),
      durationMin: numberOrNull(values.durationMin),
      rpe: numberOrNull(values.rpe),
    }));
    if (!absent && sets.some(({ actualReps, actualWeightKg, durationMin, rpe }) =>
      (actualReps !== null && (!Number.isSafeInteger(actualReps) || actualReps < 0))
      || (actualWeightKg !== null && (!Number.isFinite(actualWeightKg) || actualWeightKg < 0))
      || !Number.isFinite((actualReps ?? 0) * (actualWeightKg ?? 0))
      || (durationMin !== null && (!Number.isSafeInteger(durationMin) || durationMin < 0 || durationMin > 1439))
      || (rpe !== null && (!Number.isFinite(rpe) || rpe < 0 || rpe > 10)))) {
      setError('请核对实际次数、重量、时间与 RPE。次数和时间为非负整数，时间不超过 1439 分钟，RPE 为 0—10。');
      return;
    }
    if (absent && completionStatus !== '未参加' && readOnly && !confirm('保存未参加将清除该运动员本次实际组次和时长，继续吗？')) return;
    const totalDurationMin = absent ? null : strengthActualDuration(sets, actions.flatMap(action => action.sets), actualDurationMin ?? null);
    setSaving(true);
    try {
      await onSave(sets, totalDurationMin, completion, note);
      dismiss();
    } catch (error) {
      setError(error instanceof Error ? error.message : '保存实际完成情况失败，请重试。');
    } finally {
      setSaving(false);
    }
  }

  const recordedDurations = Object.values(fields).map((values) => numberOrNull(values.durationMin))
    .filter((value): value is number => value !== null);
  const totalDuration = absent ? null : recordedDurations.length
    ? recordedDurations.reduce((sum, value) => sum + value, 0)
    : actualDurationMin ?? null;

  return (
    <dialog ref={dialog} className="strength-plan-dialog" aria-labelledby={titleId} onCancel={(event) => {
      event.preventDefault();
      if (!saving) dismiss();
    }}>
      <form onSubmit={save}>
        <header>
          <h2 id={titleId}>{readOnly ? '查看实际完成' : '记录实际完成'}</h2>
          <p>{date} · {name}</p>
          <div className="strength-plan-duration-field"><span>总完成时间</span>
            <strong aria-label="总完成时间（自动汇总）">{totalDuration === null ? '—' : totalDuration}</strong>
            <span>分钟（自动汇总）</span>
          </div>
          <div className="strength-actual-meta">
            <label>完成状态<select disabled={saving} value={completion} onChange={event => setCompletion(event.target.value as StrengthCompletionStatus)}>
              {STRENGTH_COMPLETION_STATUSES.map(status => <option key={status}>{status}</option>)}
            </select></label>
            <label>运动员备注<input disabled={saving} maxLength={300} value={note} onChange={event => setNote(event.target.value)} /></label>
          </div>
        </header>
        <div className="strength-plan-dialog-body">
          {!absent && actions.map((action) => (
            <fieldset key={action.id} disabled={saving}>
              <legend>{action.name}</legend>
              {action.sets.map((set, index) => {
                const values = fields[set.id];
                const actualLoad = values.actualReps !== '' && values.actualWeightKg !== ''
                  ? Number(values.actualReps) * Number(values.actualWeightKg)
                  : null;
                const durationMin = numberOrNull(values.durationMin);
                const rpe = numberOrNull(values.rpe);
                const srpe = groupSrpe(durationMin, rpe);
                return (
                  <div key={set.id} className="strength-plan-group strength-actual-group" role="group" aria-label={`第 ${index + 1} 组`}>
                    <div><strong>第 {index + 1} 组</strong>
                      <span>计划 {formatNumber(set.plannedReps)} 次 · {formatNumber(set.plannedWeightKg, 2)} kg</span>
                    </div>
                    <label>实际次数
                      {displayField(`reps:${set.id}`, values.actualReps, `第 ${index + 1} 组实际次数`, (value) => edit(set.id, 'actualReps', value))}
                    </label>
                    <label>实际重量（kg）
                      {displayField(`weight:${set.id}`, values.actualWeightKg, `第 ${index + 1} 组实际重量（kg）`, (value) => edit(set.id, 'actualWeightKg', value))}
                    </label>
                    <label>完成时间（分钟）
                      {displayField(`duration:${set.id}`, values.durationMin, `第 ${index + 1} 组完成时间（分钟）`, (value) => edit(set.id, 'durationMin', value))}
                    </label>
                    <label>RPE（0—10）
                      {displayField(`rpe:${set.id}`, values.rpe, `第 ${index + 1} 组 RPE`, (value) => edit(set.id, 'rpe', value))}
                    </label>
                    <div>实际负荷<strong>{actualLoad === null || !Number.isFinite(actualLoad) ? '—' : `${formatNumber(actualLoad, 2)} kg`}</strong></div>
                    <div>组 SRPE（AU）<strong aria-label={`第 ${index + 1} 组 SRPE`}>{srpe === null || !Number.isFinite(srpe) ? '—' : formatNumber(srpe, 2)}</strong></div>
                  </div>
                );
              })}
            </fieldset>
          ))}
        </div>
        <footer>
          {error && <p role="alert">{error}</p>}
          <div className="strength-plan-dialog-actions">
            <button type="button" className="secondary-button" disabled={saving} onClick={dismiss}>{readOnly ? '关闭' : '取消'}</button>
            {!readOnly || editingFields.size > 0 || completion !== completionStatus || note !== actualNote ? <button data-action="save" type="submit" className="primary-button" disabled={saving}>{saving ? '保存中…' : '保存'}</button> : null}
          </div>
        </footer>
      </form>
    </dialog>
  );
}
