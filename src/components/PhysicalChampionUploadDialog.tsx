import { useEffect, useMemo, useRef, useState } from 'react';
import type { Athlete, DataImportBatch, Project } from '../types';
import { api } from '../api';
import {
  PHYSICAL_CHAMPION_DIMENSIONS,
  type PhysicalChampionPayload,
} from '../../shared/physical-champion';

type Dimension = {
  key: string;
  label: string;
  unit: string;
  metricCode: string;
  measurementUnit: string;
  protocol: string;
  weightRelative: boolean;
};

type Props = {
  open: boolean;
  project: Project;
  defaultDate: string;
  teamId: number | null | undefined;
  teamName?: string;
  athletes: Athlete[];
  group: PhysicalChampionPayload['groups'][number];
  onClose: () => void;
  onCompleted: () => void;
};

function dimensionsFor(group: Props['group']): Dimension[] {
  const references = new Map(group.references.map((reference) => [reference.key, reference]));
  return (group.modelDimensions ?? group.references.map((reference) => ({
    id: reference.id,
    revision: reference.revision,
    key: reference.key,
    label: reference.label,
    unit: reference.unit,
    value: reference.value,
    estimated: reference.sourceType === 'estimated',
  }))).flatMap((model) => {
    const reference = references.get(model.key);
    const defaultDimension = PHYSICAL_CHAMPION_DIMENSIONS.find((item) => item.key === model.key);
    const metricCode = reference?.measurementCodes[0] ?? defaultDimension?.codes[0];
    const protocol = reference?.protocol ?? defaultDimension?.protocol;
    const measurementUnit = reference?.measurementUnit ?? defaultDimension?.measurementUnit;
    if (!metricCode || !protocol || !measurementUnit) return [];
    return [{
      key: model.key,
      label: model.label,
      unit: model.unit,
      metricCode,
      measurementUnit,
      protocol,
      weightRelative: reference?.weightRelative ?? defaultDimension?.weightRelative ?? false,
    }];
  });
}

export function PhysicalChampionUploadDialog({
  open,
  project,
  defaultDate,
  teamId,
  teamName,
  athletes,
  group,
  onClose,
  onCompleted,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dimensions = useMemo(() => dimensionsFor(group), [group]);
  const [date, setDate] = useState(defaultDate);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [values, setValues] = useState<Record<number, Record<string, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<DataImportBatch | null>(null);
  const hasRelative = dimensions.some((dimension) => dimension.weightRelative);

  useEffect(() => {
    if (!open) return;
    setDate(defaultDate);
    setSelected(new Set(athletes.map((athlete) => athlete.id)));
    setValues({});
    setError('');
    setPreview(null);
    if (!dialog.current?.open) dialog.current?.showModal();
  }, [open, defaultDate, athletes]);

  function close() {
    if (busy) return;
    dialog.current?.close();
    onClose();
  }

  function updateValue(athleteId: number, key: string, next: string) {
    setValues((current) => ({
      ...current,
      [athleteId]: { ...(current[athleteId] ?? {}), [key]: next },
    }));
  }

  async function previewUpload() {
    if (!teamId) {
      setError('请先在页面顶部选择队伍。');
      return;
    }
    const rows = athletes
      .filter((athlete) => selected.has(athlete.id))
      .map((athlete) => {
        const source = values[athlete.id] ?? {};
        const rowValues = dimensions.flatMap((dimension) => {
          const raw = source[dimension.key]?.trim() ?? '';
          if (!raw) return [];
          const value = Number(raw);
          if (!Number.isFinite(value) || value < 0) throw new Error(`${athlete.name}的${dimension.label}必须填写非负数字。`);
          return [{ metricCode: dimension.metricCode, value, unit: dimension.measurementUnit, protocol: dimension.protocol }];
        });
        const rawWeight = source.__weight?.trim() ?? '';
        const parsedWeight = rawWeight ? Number(rawWeight) : null;
        if (rawWeight && (parsedWeight === null || !Number.isFinite(parsedWeight) || parsedWeight <= 0))
          throw new Error(`${athlete.name}的测试体重必须填写大于0的数字。`);
        return { athleteId: athlete.id, values: rowValues, weightKg: parsedWeight };
      })
      .filter((row) => row.values.length > 0 || row.weightKg !== null);
    if (!rows.length) {
      setError('请至少填写一名运动员的一项成绩。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api.previewPhysicalChampionUpload({
        project,
        groupId: group.id,
        teamId,
        date,
        rows,
      });
      setPreview(result.batch);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '上传预览失败，请重试。');
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!preview || preview.errorCount > 0 || preview.counts.personPending > 0 || preview.counts.personAmbiguous > 0) return;
    setBusy(true);
    setError('');
    try {
      await api.commitDataImport(preview.id, 'update', preview.revision);
      onCompleted();
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '确认导入失败，请重试。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} className="physical-champion-upload-dialog" onCancel={(event) => { event.preventDefault(); close(); }}>
      <form onSubmit={(event) => { event.preventDefault(); void previewUpload(); }}>
        <div className="physical-champion-upload-head">
          <div>
            <h2>批量上传体能测试</h2>
            <p>当前冠军模型：{group.label}</p>
          </div>
          <button className="secondary-button" type="button" onClick={close} aria-label="关闭批量上传">
            关闭
          </button>
        </div>
        <div className="physical-champion-upload-filters">
          <label>
            队伍
            <input readOnly value={teamName || '请先选择队伍'} aria-invalid={!teamId} />
          </label>
          <label>
            上传日期
            <input type="date" required value={date} disabled={busy} onChange={(event) => setDate(event.target.value)} />
          </label>
        </div>
        <div className="physical-champion-upload-table-wrap" role="region" aria-label="运动员体能测试批量录入表" tabIndex={0}>
          <table className="physical-champion-upload-table">
            <thead>
              <tr>
                <th scope="col">选择</th>
                <th scope="col">运动员</th>
                {hasRelative && <th scope="col">测试体重<small>kg</small></th>}
                {dimensions.map((dimension) => <th scope="col" key={dimension.key}>{dimension.label}<small>{dimension.unit}</small></th>)}
              </tr>
            </thead>
            <tbody>
              {athletes.map((athlete) => {
                const source = values[athlete.id] ?? {};
                return (
                  <tr key={athlete.id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`选择${athlete.name}`}
                        checked={selected.has(athlete.id)}
                        disabled={busy}
                        onChange={(event) => setSelected((current) => {
                          const next = new Set(current);
                          if (event.target.checked) next.add(athlete.id); else next.delete(athlete.id);
                          return next;
                        })}
                      />
                    </td>
                    <th scope="row">{athlete.name}</th>
                    {hasRelative && <td><input aria-label={`${athlete.name}测试体重`} type="number" min="0" step="any" value={source.__weight ?? ''} disabled={busy} onChange={(event) => updateValue(athlete.id, '__weight', event.target.value)} /></td>}
                    {dimensions.map((dimension) => <td key={dimension.key}><input aria-label={`${athlete.name}${dimension.label}`} type="number" min="0" step="any" value={source[dimension.key] ?? ''} disabled={busy} onChange={(event) => updateValue(athlete.id, dimension.key, event.target.value)} /></td>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="physical-champion-upload-note">空白表示未测，不按 0 处理；相对力量指标需要填写同次测试体重。</p>
        {preview && (
          <div className="physical-champion-upload-preview" role="status">
            <strong>预览结果</strong>
            <span>共 {preview.itemCount} 项，合格 {preview.validCount} 项，错误 {preview.errorCount} 项。</span>
            {preview.items.filter((item) => item.messages.length).slice(0, 5).map((item) => <p key={item.id}>{item.messages.join('；')}</p>)}
          </div>
        )}
        {error && <p className="physical-champion-upload-error" role="alert">{error}</p>}
        <div className="physical-champion-upload-actions">
          <button className="secondary-button" type="button" disabled={busy} onClick={close}>取消</button>
          {preview ? (
            <button className="primary-button" type="button" disabled={busy || preview.errorCount > 0 || preview.counts.personPending > 0 || preview.counts.personAmbiguous > 0} onClick={() => void commit()}>
              {busy ? '导入中…' : '确认导入'}
            </button>
          ) : (
            <button className="primary-button" type="submit" disabled={busy || !teamId || !athletes.length}>
              {busy ? '预览中…' : '上传并预览'}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
