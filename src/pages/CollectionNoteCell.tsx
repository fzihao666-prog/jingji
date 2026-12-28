import { Check, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api';

type Props = {
  athleteId: number;
  category: 'basic' | 'fitness' | 'fms';
  day: string;
  note: string;
  onSave: (note: string) => void;
  onError: (message: string) => void;
};

export function CollectionNoteCell({
  athleteId,
  category,
  day,
  note,
  onSave,
  onError,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(note);
  const [busy, setBusy] = useState(false);
  useEffect(() => setValue(note), [note]);

  async function save() {
    const text = value.trim();
    if (busy) return;
    if (text === note.trim()) {
      setEditing(false);
      return;
    }
    setBusy(true);
    try {
      await api.saveCollectionNote({ athleteId, category, day, note: text });
      onSave(text);
      setEditing(false);
    } catch {
      onError('备注保存失败，请重试。');
    } finally {
      setBusy(false);
    }
  }

  if (!editing)
    return (
      <span
        className="collection-note collection-note-display"
        title="双击填写备注"
        onDoubleClick={() => setEditing(true)}
      >
        <span className="collection-note-text">{note || '—'}</span>
      </span>
    );

  return (
    <span
      className="collection-note collection-note-edit"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || busy) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          setValue(note);
          setEditing(false);
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          void save();
        }
      }}
    >
      <input
        autoFocus
        aria-label="备注"
        maxLength={500}
        value={value}
        disabled={busy}
        onChange={(e) => setValue(e.target.value)}
      />
      <button
        type="button"
        className="primary-button"
        data-action="save"
        aria-label="保存备注"
        disabled={busy}
        onClick={() => void save()}
      >
        <Check size={16} aria-hidden />
      </button>
      <button
        type="button"
        className="secondary-button"
        aria-label="取消编辑"
        disabled={busy}
        onClick={() => {
          setValue(note);
          setEditing(false);
        }}
      >
        <X size={16} aria-hidden />
      </button>
    </span>
  );
}
