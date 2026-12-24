import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { StrengthPlannedAction, StrengthPlannedSet } from '../../shared/strength-day-plan';
import { STRENGTH_CONTENT_ANALYSIS_CATEGORIES } from '../../shared/strength-training';
import { formatNumber } from '../utils';

type DraftSet = Omit<StrengthPlannedSet, 'plannedReps' | 'plannedWeightKg'> & {
  plannedReps: string;
  plannedWeightKg: string;
};
type DraftAction = Omit<StrengthPlannedAction, 'sets'> & { sets: DraftSet[] };

function newSet(): DraftSet {
  return { id: crypto.randomUUID(), plannedReps: '', plannedWeightKg: '' };
}

function newAction(): DraftAction {
  return { id: crypto.randomUUID(), name: '', sets: [newSet()] };
}

function load(set: DraftSet) {
  if (!set.plannedReps || !set.plannedWeightKg) return null;
  const result = Number(set.plannedReps) * Number(set.plannedWeightKg);
  return Number.isFinite(result) ? result : null;
}

export function StrengthDayPlanDialog({ name, date, actions, plannedDurationMin, onSave, onClose }: {
  name: string;
  date: string;
  actions: StrengthPlannedAction[];
  plannedDurationMin?: number | null;
  onSave: (actions: StrengthPlannedAction[], plannedDurationMin: number | null) => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const addAction = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [draft, setDraft] = useState<DraftAction[]>(() => actions.length ? actions.map((action) => ({
    ...action,
    sets: action.sets.map((set) => ({
      ...set, plannedReps: String(set.plannedReps), plannedWeightKg: String(set.plannedWeightKg),
    })),
  })) : [newAction()]);
  const [saving, setSaving] = useState(false);
  const [duration, setDuration] = useState(String(plannedDurationMin ?? ''));
  const [error, setError] = useState('');

  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);

  function editAction(id: string, edit: (action: DraftAction) => DraftAction) {
    setDraft((current) => current.map((action) => action.id === id ? edit(action) : action));
  }

  function dismiss() {
    dialog.current?.close();
    onClose();
  }

  function editSet(actionId: string, setId: string, field: 'plannedReps' | 'plannedWeightKg', value: string) {
    editAction(actionId, (action) => ({
      ...action,
      sets: action.sets.map((set) => set.id === setId ? { ...set, [field]: value } : set),
    }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const plannedDurationMinValue = duration === '' ? null : Number(duration);
    if (plannedDurationMinValue !== null && (!Number.isSafeInteger(plannedDurationMinValue) || plannedDurationMinValue < 0 || plannedDurationMinValue > 1439)) {
      setError('计划用时应为 0—1439 分钟的整数，未记录时可留空。');
      return;
    }
    if (draft.some((action) => !action.name.trim() || !action.sets.length || action.sets.some((set) => load(set) === null))) {
      setError('请填写动作名称，并为每个动作至少填写一组有效的次数和重量。');
      return;
    }
    if (!draft.length && !actions.length) {
      setError('请先添加一个动作。');
      return;
    }
    setSaving(true);
    try {
      await onSave(draft.map(({ id, name, category, sets }) => ({
        id, name: name.trim(), category,
        sets: sets.map((set) => ({ id: set.id, plannedReps: Number(set.plannedReps), plannedWeightKg: Number(set.plannedWeightKg) })),
      })), plannedDurationMinValue);
      dismiss();
    } catch (error) {
      setError(error instanceof Error ? error.message : '保存训练计划失败，请重试。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog className="strength-plan-dialog" ref={dialog} aria-labelledby={titleId} onCancel={(event) => {
      event.preventDefault();
      if (!saving) dismiss();
    }}>
      <form onSubmit={save}>
        <header>
          <h2 id={titleId}>{actions.length ? '编辑计划' : '添加计划'}</h2>
          <p>{date} · {name}</p>
          <label className="strength-plan-duration-field">计划用时
            <input type="number" min={0} max={1439} step={1} value={duration}
              onChange={(event) => setDuration(event.target.value)} disabled={saving} />
            <span>分钟</span>
          </label>
        </header>
        <div className="strength-plan-dialog-body">
          {draft.map((action, actionIndex) => (
            <fieldset key={action.id} disabled={saving}>
              <legend>第 {actionIndex + 1} 个动作</legend>
              <div className="strength-plan-action-heading">
                <label>训练分类
                  <select value={action.category ?? ''} onChange={(event) => {
                    const category = STRENGTH_CONTENT_ANALYSIS_CATEGORIES.find((item) => item === event.target.value);
                    editAction(action.id, (current) => ({ ...current, category }));
                  }}>
                    <option value="">未分类（可选）</option>
                    {STRENGTH_CONTENT_ANALYSIS_CATEGORIES.map((category) => <option key={category}>{category}</option>)}
                  </select>
                </label>
                <label>动作名称
                  <input type="text" required maxLength={120} value={action.name}
                    onChange={(event) => {
                      const name = event.target.value;
                      editAction(action.id, (current) => ({ ...current, name }));
                    }} />
                </label>
                <button data-action="danger" type="button" className="secondary-button" onClick={() => {
                  addAction.current?.focus();
                  setDraft((current) => current.filter((item) => item.id !== action.id));
                }}><Trash2 size={16} aria-hidden="true" />删除动作</button>
              </div>
              {!action.category && <small className="strength-plan-category-hint">未选择分类时，训练结构将计入「未分类」。</small>}
              {action.sets.map((set, index) => {
                const plannedLoad = load(set);
                return (
                  <div key={set.id} className="strength-plan-group" role="group" aria-label={`第 ${index + 1} 组`}>
                    <strong>第 {index + 1} 组</strong>
                    <label>计划次数
                      <input type="number" min={1} step={1} required value={set.plannedReps}
                        onChange={(event) => editSet(action.id, set.id, 'plannedReps', event.target.value)} />
                    </label>
                    <label>计划重量（kg）
                      <input type="number" min={0} step="any" required value={set.plannedWeightKg}
                        onChange={(event) => editSet(action.id, set.id, 'plannedWeightKg', event.target.value)} />
                    </label>
                    <div>计划负荷<strong>{plannedLoad === null ? '—' : `${formatNumber(plannedLoad, 2)} kg`}</strong></div>
                    <button data-action="danger" type="button" className="secondary-button" aria-label={`删除第 ${index + 1} 组`}
                      onClick={(event) => {
                        event.currentTarget.closest('fieldset')?.querySelector<HTMLButtonElement>('[data-add-group]')?.focus();
                        editAction(action.id, (current) => ({
                          ...current, sets: current.sets.filter((item) => item.id !== set.id),
                        }));
                      }}><Trash2 size={16} aria-hidden="true" />删除组</button>
                  </div>
                );
              })}
              <button data-action="edit" type="button" className="secondary-button" data-add-group onClick={() => editAction(action.id, (current) => ({
                ...current, sets: [...current.sets, newSet()],
              }))}><Plus size={16} aria-hidden="true" />添加组</button>
            </fieldset>
          ))}
          <button data-action="edit" ref={addAction} type="button" className="secondary-button" disabled={saving} onClick={() => setDraft((current) => [...current, newAction()])}>
            <Plus size={16} aria-hidden="true" />添加动作
          </button>
        </div>
        <footer>
          {error && <p role="alert">{error}</p>}
          <div className="strength-plan-dialog-actions">
            <button type="button" className="secondary-button" disabled={saving} onClick={dismiss}>取消</button>
            <button data-action="save" type="submit" className="primary-button" disabled={saving}>{saving ? '保存中…' : '完成并保存'}</button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
