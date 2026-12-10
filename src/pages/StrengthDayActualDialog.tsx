import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { StrengthActualSet } from '../../shared/strength-day-plan';
import { formatNumber } from '../utils';
import type { StrengthDayPlanAction } from './StrengthDayPlanTable';

type ActualFields = { actualReps: string; actualWeightKg: string };

function numberOrNull(value: string) {
  return value === '' ? null : Number(value);
}

export function StrengthDayActualDialog({ name, date, actions, actualDurationMin, onSave, onClose }: {
  name: string;
  date: string;
  actions: StrengthDayPlanAction[];
  actualDurationMin?: number | null;
  onSave: (sets: StrengthActualSet[], actualDurationMin: number | null) => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [fields, setFields] = useState(() => Object.fromEntries(
    actions.flatMap((action) => action.sets.map((set) => [set.id, {
      actualReps: String(set.actualReps ?? ''),
      actualWeightKg: String(set.actualWeightKg ?? ''),
    }]))
  ) as Record<string, ActualFields>);
  const [saving, setSaving] = useState(false);
  const [duration, setDuration] = useState(String(actualDurationMin ?? ''));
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

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const actualDurationMinValue = duration === '' ? null : Number(duration);
    if (actualDurationMinValue !== null && (!Number.isSafeInteger(actualDurationMinValue) || actualDurationMinValue < 0 || actualDurationMinValue > 1439)) {
      setError('完工用时应为 0—1439 分钟的整数，未记录时可留空。');
      return;
    }
    const sets = Object.entries(fields).map(([id, values]) => ({
      id,
      actualReps: numberOrNull(values.actualReps),
      actualWeightKg: numberOrNull(values.actualWeightKg),
    }));
    if (sets.some(({ actualReps, actualWeightKg }) =>
      (actualReps !== null && (!Number.isSafeInteger(actualReps) || actualReps < 0))
      || (actualWeightKg !== null && (!Number.isFinite(actualWeightKg) || actualWeightKg < 0))
      || !Number.isFinite((actualReps ?? 0) * (actualWeightKg ?? 0)))) {
      setError('请核对实际次数和重量。次数应为非负整数。');
      return;
    }
    setSaving(true);
    try {
      await onSave(sets, actualDurationMinValue);
      dismiss();
    } catch (error) {
      setError(error instanceof Error ? error.message : '保存实际完成情况失败，请重试。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} className="strength-plan-dialog" aria-labelledby={titleId} onCancel={(event) => {
      event.preventDefault();
      if (!saving) dismiss();
    }}>
      <form onSubmit={save}>
        <header>
          <h2 id={titleId}>记录实际完成</h2>
          <p>{date} · {name}</p>
          <label className="strength-plan-duration-field">完工用时
            <input type="number" min={0} max={1439} step={1} value={duration}
              onChange={(event) => setDuration(event.target.value)} disabled={saving} />
            <span>分钟</span>
          </label>
        </header>
        <div className="strength-plan-dialog-body">
          {actions.map((action) => (
            <fieldset key={action.id} disabled={saving}>
              <legend>{action.name}</legend>
              {action.sets.map((set, index) => {
                const values = fields[set.id];
                const actualLoad = values.actualReps !== '' && values.actualWeightKg !== ''
                  ? Number(values.actualReps) * Number(values.actualWeightKg)
                  : null;
                return (
                  <div key={set.id} className="strength-plan-group strength-actual-group" role="group" aria-label={`第 ${index + 1} 组`}>
                    <div><strong>第 {index + 1} 组</strong>
                      <span>计划 {formatNumber(set.plannedReps)} 次 · {formatNumber(set.plannedWeightKg, 2)} kg</span>
                    </div>
                    <label>实际次数
                      <input type="number" min={0} step={1} value={values.actualReps}
                        onChange={(event) => edit(set.id, 'actualReps', event.target.value)} />
                    </label>
                    <label>实际重量（kg）
                      <input type="number" min={0} step="any" value={values.actualWeightKg}
                        onChange={(event) => edit(set.id, 'actualWeightKg', event.target.value)} />
                    </label>
                    <div>实际负荷<strong>{actualLoad === null || !Number.isFinite(actualLoad) ? '—' : `${formatNumber(actualLoad, 2)} kg`}</strong></div>
                  </div>
                );
              })}
            </fieldset>
          ))}
        </div>
        <footer>
          {error && <p role="alert">{error}</p>}
          <div className="strength-plan-dialog-actions">
            <button type="button" className="secondary-button" disabled={saving} onClick={dismiss}>取消</button>
            <button type="submit" className="primary-button" disabled={saving}>{saving ? '保存中…' : '保存'}</button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
