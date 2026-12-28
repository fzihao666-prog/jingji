import { useEffect, useRef, useState } from 'react';
import { Upload, X } from 'lucide-react';
import type { AbilityEntry, AbilityKind, AbilityModel } from '../../shared/ability-model';
import { api, type BatchEntryQuery } from '../api';
import type { Athlete } from '../types';
import { toIsoDate } from '../utils';

type Entry = AbilityEntry & { athleteId: number };
type Props = {
  model: AbilityModel;
  teamId: number;
  members: Athlete[];
  kind: AbilityKind;
  from: string;
  to: string;
  onSaved: () => void;
};
type Draft = Record<number, Record<string, string>>;
export function changedResults(entries: Entry[], draft: Draft, excluded: Set<number>) {
  return entries.flatMap(({ athleteId, token, fields }) => {
    if (excluded.has(athleteId)) return [];
    const changes = fields.flatMap(({ key, value, issue, min, max, label }) => {
      const raw = draft[athleteId]?.[key]?.trim();
      if (issue || !raw) return [];
      const next = Number(raw);
      if (!Number.isFinite(next) || (min != null && next < min) || (max != null && next > max))
        throw Error('请核对「' + label + '」的取值范围。');
      return value === next ? [] : [{ key, value: next }];
    });
    return changes.length ? [{ athleteId, token, changes }] : [];
  });
}

export function TeamChampionUpload(props: Props) {
  const [open, setOpen] = useState(false);
  const title = props.kind === 'special' ? '批量上传专项测试' : '批量上传体能测试';
  return (
    <>
      <button className="primary-button" type="button" onClick={() => setOpen(true)}>
        <Upload size={16} aria-hidden />
        {title}
      </button>
      {open && <EntryDialog {...props} title={title} close={() => setOpen(false)} />}
    </>
  );
}

function EntryDialog({
  model,
  teamId,
  members,
  kind,
  from,
  to,
  onSaved,
  title,
  close,
}: Props & { title: string; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const today = toIsoDate(new Date());
  const [query, setQuery] = useState<BatchEntryQuery>({
    teamId,
    modelId: model.id,
    revision: model.revision,
    kind,
    from,
    to,
    date: today < from || today > to ? to : today,
    attempt: 1,
  });
  const [entries, setEntries] = useState<Entry[]>();
  const [draft, setDraft] = useState<Draft>({});
  const [excluded, setExcluded] = useState(new Set<number>());
  const [preview, setPreview] = useState<ReturnType<typeof changedResults>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ids = members.map((a) => a.id).join(',');
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setEntries(undefined);
    setError('');
    setPreview(undefined);
    setDraft({});
    if (
      !query.date ||
      query.date < from ||
      query.date > to ||
      !Number.isInteger(query.attempt) ||
      query.attempt < 1 ||
      query.attempt > 10000
    ) {
      setError('请选择周期内的测试日期和有效试次。');
      return;
    }
    api
      .batchEntries(query, ids.split(',').map(Number), controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setEntries(result.entries);
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : '读取测试成绩失败。');
      });
    return () => controller.abort();
  }, [query, ids, from, to]);
  function discard() {
    return !Object.keys(draft).length || window.confirm('放弃本次未保存的成绩？');
  }
  function cancel() {
    if (!busy && discard()) close();
  }
  const fields = entries?.[0]?.fields ?? [];
  const locked = busy || !!preview;
  async function submit() {
    if (!entries || busy) return;
    setError('');
    try {
      if (!preview) {
        const rows = changedResults(entries, draft, excluded);
        if (!rows.length) throw Error('请至少为一名已勾选的运动员填写一项新成绩。');
        setPreview(rows);
        return;
      }
      setBusy(true);
      await api.saveBatchEntries(query, preview);
      close();
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试。');
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="physical-champion-upload-dialog"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="physical-champion-upload-head">
          <div>
            <h2>{title}</h2>
            <p>
              {members[0]?.team} · {model.name}
            </p>
          </div>
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={cancel}
            aria-label="关闭"
          >
            <X size={16} aria-hidden />
          </button>
        </div>
        <div className="physical-champion-upload-filters">
          <label>
            测试日期
            <input
              type="date"
              min={from}
              max={to}
              required
              disabled={locked}
              value={query.date}
              onChange={(e) => {
                if (discard()) setQuery({ ...query, date: e.target.value });
              }}
            />
          </label>
          {(query.attempt !== 1 || entries?.some((e) => e.multipleAttempts)) && (
            <label>
              试次
              <input
                type="number"
                min={1}
                max={10000}
                required
                disabled={locked}
                value={query.attempt || ''}
                onChange={(e) => {
                  if (discard()) setQuery({ ...query, attempt: Number(e.target.value) });
                }}
              />
            </label>
          )}
        </div>
        <div
          className="physical-champion-upload-table-wrap"
          role="region"
          aria-label={title + '录入表'}
          tabIndex={0}
        >
          {fields.length ? (
            <table className="physical-champion-upload-table">
              <thead>
                <tr>
                  <th>选择</th>
                  <th>运动员</th>
                  {fields.map((f) => (
                    <th key={f.key} title={f.protocol}>
                      {f.label}
                      <small>{f.unit}</small>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {entries?.map(({ athleteId, fields }, index) => {
                  const member = members[index];
                  const name = member.athleteNumber
                    ? member.name + ' · ' + member.athleteNumber
                    : member.name;
                  const selected = !excluded.has(athleteId);
                  const row = preview?.find((r) => r.athleteId === athleteId);
                  if (preview && !row) return null;
                  return (
                    <tr key={athleteId}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={'选择' + name}
                          checked={selected}
                          disabled={locked}
                          onChange={() => {
                            const next = new Set(excluded);
                            if (selected) next.add(athleteId);
                            else next.delete(athleteId);
                            setExcluded(next);
                          }}
                        />
                      </td>
                      <th scope="row">{name}</th>
                      {fields.map((f) => {
                        const change = row?.changes.find((c) => c.key === f.key);
                        return (
                          <td key={f.key}>
                            {preview ? (
                              change ? (
                                <strong>
                                  {f.value ?? '—'} → {change.value}
                                </strong>
                              ) : (
                                '—'
                              )
                            ) : f.issue ? (
                              <small>{f.issue}</small>
                            ) : (
                              <input
                                aria-label={name + f.label}
                                type="number"
                                step="any"
                                min={f.min}
                                max={f.max}
                                disabled={!selected || busy}
                                value={draft[athleteId]?.[f.key] ?? f.value ?? ''}
                                onChange={(e) =>
                                  setDraft({
                                    ...draft,
                                    [athleteId]: { ...draft[athleteId], [f.key]: e.target.value },
                                  })
                                }
                              />
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p>{entries ? '当前试次没有可录入的指标。' : error ? '' : '正在读取成绩…'}</p>
          )}
        </div>
        {preview ? (
          <div className="physical-champion-upload-preview" role="status">
            待保存 {preview.length} 名运动员的 {preview.reduce((n, r) => n + r.changes.length, 0)}{' '}
            项变更，箭头左侧为原成绩。
          </div>
        ) : (
          <p className="physical-champion-upload-note">
            仅保存勾选行中有变化的成绩。留空保留原记录，填 0 保存为实际成绩 0。
          </p>
        )}
        {error && (
          <p role="alert" className="physical-champion-upload-error">
            {error}
          </p>
        )}
        <div className="physical-champion-upload-actions">
          <button
            className="secondary-button"
            type="button"
            disabled={busy}
            onClick={
              preview
                ? () => {
                    setPreview(undefined);
                    setError('');
                  }
                : cancel
            }
          >
            {preview ? '返回修改' : '取消'}
          </button>
          <button className="primary-button" type="submit" disabled={busy || !fields.length}>
            {busy ? '正在保存…' : preview ? '确认保存' : '预览成绩'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
