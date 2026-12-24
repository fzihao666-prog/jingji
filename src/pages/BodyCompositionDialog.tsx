import { Save } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { bodyCompositionFields } from '../../shared/body-composition';
import { api } from '../api';
import type { Athlete, BodyCompositionRecord } from '../types';
import './BodyCompositionDialog.css';

type Metric = (typeof bodyCompositionFields)[number][0];
type Changes = Partial<Record<Metric | 'note', string>>;

type Props = {
  athlete: Athlete;
  history: BodyCompositionRecord[];
  defaultDate: string;
  onClose: () => void;
  onSaved: () => void;
};

export function BodyCompositionDialog({ athlete, history, defaultDate, onClose, onSaved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [date, setDate] = useState(history[0]?.measurementDate ?? defaultDate);
  const [drafts, setDrafts] = useState<Record<string, Changes>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const record = history.find((entry) => entry.measurementDate === date);
  const draft = drafts[date] ?? {};

  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);

  function dismiss() {
    dialog.current?.close();
    onClose();
  }

  function edit(key: keyof Changes, value: string) {
    setError('');
    setDrafts((current) => ({ ...current, [date]: { ...current[date], [key]: value } }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const input: Partial<BodyCompositionRecord> & { measurementDate: string } = {
      measurementDate: date,
    };
    for (const [key] of bodyCompositionFields) {
      const value = draft[key];
      if (value === undefined) continue;
      const metric = value === '' ? null : Number(value);
      if (metric !== (record?.[key] ?? null)) input[key] = metric;
    }
    if (draft.note !== undefined && draft.note.trim() !== (record?.note ?? '')) {
      input.note = draft.note.trim();
    }
    if (Object.keys(input).length === 1) {
      setError('请修改至少一项身体成分指标或备注。');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.saveBodyComposition(athlete.id, input);
      dismiss();
      onSaved();
    } catch (error) {
      setError(error instanceof Error ? error.message : '身体成分保存失败，请重试。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="body-composition-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) dismiss();
      }}
    >
      <form onSubmit={save}>
        <header>
          <h2 id={titleId}>修改身体成分</h2>
          <p>{athlete.name}</p>
        </header>
        <div className="body-composition-dialog-scroll">
          <fieldset className="body-composition-dialog-fields" disabled={saving}>
            <label>
              测量日期
              <input
                type="date"
                required
                value={date}
                onChange={(event) => {
                  setDate(event.target.value);
                  setError('');
                }}
              />
            </label>
            {bodyCompositionFields.map(([key, , min, max, label]) => (
              <label key={key}>
                {label}
                <input
                  type="number"
                  step="any"
                  min={draft[key] === undefined ? undefined : min}
                  max={draft[key] === undefined ? undefined : max}
                  value={draft[key] ?? record?.[key] ?? ''}
                  onChange={(event) => edit(key, event.target.value)}
                />
              </label>
            ))}
            <label className="body-composition-dialog-note">
              备注
              <textarea
                maxLength={300}
                rows={2}
                value={draft.note ?? record?.note ?? ''}
                onChange={(event) => edit('note', event.target.value)}
              />
            </label>
          </fieldset>
        </div>
        <footer>
          <p role="alert">{error}</p>
          <div className="body-composition-dialog-actions">
            <button type="button" className="secondary-button" disabled={saving} onClick={dismiss}>
              取消
            </button>
            <button data-action="save" type="submit" className="primary-button" disabled={saving}>
              <Save size={16} aria-hidden="true" />
              {saving ? '保存中…' : '保存'}
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
