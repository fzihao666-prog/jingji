import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { biochemistryMetrics, type BiochemistryRecord } from '../../shared/athlete-biochemistry';
import { api } from '../api';
import './BodyCompositionDialog.css';

export type BiochemistryAction =
  | { kind: 'record'; record?: BiochemistryRecord }
  | { kind: 'delete'; record: BiochemistryRecord };

export function AthleteBiochemistryDialog({ athleteId, action, onClose, onSaved }: {
  athleteId: number;
  action: BiochemistryAction;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [today] = useState(() => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const title = action.kind === 'record' ? (action.record ? '编辑检测记录' : '新增检测记录')
    : '删除检测记录';

  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);

  function dismiss() {
    dialog.current?.close();
    onClose();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const fields = new FormData(event.currentTarget);
    const string = (key: string) => String(fields.get(key) ?? '');
    const number = (key: string) => string(key) === '' ? null : Number(string(key));
    setSaving(true);
    setError('');
    try {
      const result = action.kind === 'delete' ? await api.deleteAthleteBiochemistry(athleteId, action.record.id)
        : await api.saveAthleteBiochemistry(athleteId, {
          date: string('date'), testosterone: number('testosterone'), cortisol: number('cortisol'),
          urea: number('urea'), hemoglobin: number('hemoglobin'), ck: number('ck'), note: string('note'),
        }, action.record?.id);
      dialog.current?.close();
      onSaved(result.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作失败，请重试。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} className="body-composition-dialog" aria-labelledby={titleId} onCancel={(event) => {
      event.preventDefault();
      if (!saving) dismiss();
    }}>
      <form onSubmit={save}>
        <header><h2 id={titleId}>{title}</h2></header>
        <fieldset disabled={saving} className="body-composition-dialog-fields">
          {action.kind === 'record' && <>
            <label>检测日期<input type="date" required name="date" defaultValue={action.record?.date ?? today} /></label>
            {biochemistryMetrics.map(([key, name, unit]) => (
              <label key={key}>{name}（{unit}）
                <input name={key} type="number" min="0" step="any" defaultValue={action.record?.[key] ?? ''} />
              </label>
            ))}
            <label className="body-composition-dialog-note">备注
              <textarea name="note" rows={3} maxLength={500} defaultValue={action.record?.note} />
            </label>
          </>}
          {action.kind === 'delete' && <p className="body-composition-dialog-note">确定删除 {action.record.date} 的这条检测记录？</p>}
        </fieldset>
        {error && <p role="alert" className="biochemistry-dialog-error">{error}</p>}
        <footer>
          <button type="button" className="secondary-button" disabled={saving} onClick={dismiss}>取消</button>
          <button data-action={action.kind === 'delete' ? 'danger' : 'save'} type="submit" className="primary-button" disabled={saving}>{saving ? '处理中…' : action.kind === 'delete' ? '确认删除' : '保存'}</button>
        </footer>
      </form>
    </dialog>
  );
}
