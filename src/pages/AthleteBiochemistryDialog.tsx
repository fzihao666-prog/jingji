import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  biochemistryMetrics, referenceUnits,
  type BiochemistryRecord, type BiochemistryReference, type ReferenceMetric,
} from '../../shared/athlete-biochemistry';
import { api } from '../api';
import './BodyCompositionDialog.css';

export type BiochemistryAction =
  | { kind: 'record'; record?: BiochemistryRecord }
  | { kind: 'delete'; record: BiochemistryRecord }
  | { kind: 'reference'; metric: ReferenceMetric; reference?: BiochemistryReference };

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
    : action.kind === 'delete' ? '删除检测记录' : '配置参考范围';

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
    const removeReference = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'remove';
    setSaving(true);
    setError('');
    try {
      const result = action.kind === 'delete' ? await api.deleteAthleteBiochemistry(athleteId, action.record.id)
        : action.kind === 'record' ? await api.saveAthleteBiochemistry(athleteId, {
          date: string('date'), testosterone: number('testosterone'), cortisol: number('cortisol'),
          urea: number('urea'), hemoglobin: number('hemoglobin'), ck: number('ck'), note: string('note'),
        }, action.record?.id)
        : removeReference ? await api.deleteAthleteBiochemistryReference(athleteId, action.metric)
        : await api.saveAthleteBiochemistryReference(athleteId, {
          metric: action.metric, unit: string('unit'), lower: number('lower'), upper: number('upper'),
          institution: string('institution'), population: string('population'),
        });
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
          {action.kind === 'reference' && <>
            <legend>{biochemistryMetrics.find(([key]) => key === action.metric)?.[1]}</legend>
            <label>检测机构<input name="institution" required maxLength={120} defaultValue={action.reference?.institution} /></label>
            <label>适用人群<input name="population" required maxLength={120} defaultValue={action.reference?.population} /></label>
            <label>单位<select name="unit" defaultValue={action.reference?.unit}>
              {referenceUnits[action.metric].map((unit) => <option key={unit}>{unit}</option>)}
            </select></label>
            <label>下限<input name="lower" type="number" min="0" step="any" defaultValue={action.reference?.lower ?? ''} /></label>
            <label>上限<input name="upper" type="number" min="0" step="any" defaultValue={action.reference?.upper ?? ''} /></label>
          </>}
          {action.kind === 'delete' && <p className="body-composition-dialog-note">确定删除 {action.record.date} 的这条检测记录？</p>}
        </fieldset>
        {error && <p role="alert" className="biochemistry-dialog-error">{error}</p>}
        <footer>
          <button type="button" className="secondary-button" disabled={saving} onClick={dismiss}>取消</button>
          <button type="submit" className="primary-button" disabled={saving}>{saving ? '处理中…' : action.kind === 'delete' ? '确认删除' : '保存'}</button>
          {action.kind === 'reference' && action.reference &&
            <button type="submit" formNoValidate value="remove" className="secondary-button" disabled={saving}>移除参考范围</button>}
        </footer>
      </form>
    </dialog>
  );
}
