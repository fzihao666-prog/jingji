import { rehabImportLabels, type RehabImportValues } from '../../shared/rehab-records';
import { Download, Upload } from 'lucide-react';
import { useId, useState } from 'react';
import { formatAthleteNumber } from '../../shared/athlete-number';
import type {
  RehabImportEdit,
  RehabImportPreview,
  RehabImportReceipt,
  RehabImportRow,
} from '../../shared/rehab-records';
import { api } from '../api';
import type { ProjectTeam } from '../types';

const pageSize = 15;
const statusLabels = {
  ready: '可提交',
  error: '待修正',
  duplicate: '已提交',
  imported: '本次已导入',
};

export function RehabImport({
  project,
  teams,
  initialTeamId,
  setDialogBusy,
  onImported,
}: {
  project: string;
  teams: ProjectTeam[];
  initialTeamId?: number | null;
  setDialogBusy: (value: boolean) => void;
  onImported: () => void;
}) {
  const fileId = useId();
  const [teamId, setTeamId] = useState(initialTeamId ?? (teams.length === 1 ? teams[0].id : 0));
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<RehabImportPreview>();
  const [receipt, setReceipt] = useState<RehabImportReceipt>();
  const [edits, setEdits] = useState<Record<number, RehabImportEdit>>({});
  const [dirty, setDirty] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const rows = preview?.rows ?? [];
  const ready = rows.filter((row) => row.status === 'ready');
  const people = new Map(preview?.people.map((person) => [person.id, person]));
  const selectedRows = new Set(selected);
  const injuriesByAthlete = new Map<number, RehabImportPreview['injuries']>();
  for (const item of preview?.injuries ?? []) {
    const items = injuriesByAthlete.get(item.athleteId) ?? [];
    items.push(item);
    injuriesByAthlete.set(item.athleteId, items);
  }

  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setDialogBusy(true);
    setError('');
    try {
      await task();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '处理失败，请重试。');
    } finally {
      setBusy(false);
      setDialogBusy(false);
    }
  }

  function selectFile(next: File | undefined) {
    setFile(next);
    setPreview(undefined);
    setReceipt(undefined);
    setEdits({});
    setDirty(false);
    setSelected([]);
    setError('');
    setPage(1);
  }

  function validate() {
    if (!file || !teamId) return;
    void run(async () => {
      const next = await api.previewRehabImport(project, teamId, file, Object.values(edits));
      setPreview(next);
      setReceipt(undefined);
      setSelected(next.rows.filter((row) => row.status === 'ready').map((row) => row.row));
      setDirty(false);
    });
  }

  function save() {
    if (!file || !teamId || dirty) return;
    const choices = ready.flatMap((row) =>
      selectedRows.has(row.row) && row.athleteId
        ? [{ row: row.row, athleteId: row.athleteId, injuryId: row.injuryId }]
        : []
    );
    if (!choices.length) return;
    void run(async () => {
      const result = await api.commitRehabImport(
        project,
        teamId,
        file,
        Object.values(edits),
        choices
      );
      setPreview(result);
      setReceipt(result);
      setSelected([]);
      if (result.created) onImported();
    });
  }

  function edit(row: RehabImportRow, change: Partial<Omit<RehabImportEdit, 'row'>>) {
    setEdits((current) => ({
      ...current,
      [row.row]: {
        ...current[row.row],
        ...change,
        row: row.row,
        values: change.values
          ? { ...current[row.row]?.values, ...change.values }
          : current[row.row]?.values,
      },
    }));
    setDirty(true);
  }

  return (
    <div className="rehab-import">
      <div className="rehab-filters">
        <label>
          导入队伍
          <select
            value={teamId || ''}
            disabled={busy}
            onChange={(event) => {
              setTeamId(Number(event.target.value));
              selectFile(undefined);
            }}
          >
            <option value="">请选择队伍</option>
            {teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="secondary-button"
          disabled={!teamId || busy}
          onClick={() => void run(() => api.downloadRehabImportTemplate(project, teamId))}
        >
          <Download size={16} aria-hidden="true" />
          下载模板
        </button>
      </div>
      <div className="rehab-actions">
        <label htmlFor={fileId}>康复记录 XLSX</label>
        <input
          key={teamId}
          id={fileId}
          type="file"
          accept=".xlsx"
          disabled={!teamId || busy}
          onChange={(event) => selectFile(event.target.files?.[0])}
        />
        <button
          type="button"
          className="secondary-button"
          disabled={!file || !teamId || busy}
          onClick={validate}
        >
          <Upload size={16} aria-hidden="true" />
          {preview ? '重新校验' : '上传并预览'}
        </button>
      </div>
      {busy && <p role="status">正在处理…</p>}
      {error && <p role="alert">{error}</p>}
      {receipt && (
        <p role="status">
          已导入 {receipt.created} 条，重复跳过 {receipt.duplicates} 条，未写入 {receipt.unwritten}{' '}
          条。
        </p>
      )}
      {preview && (
        <>
          <div className="rehab-actions">
            <p>
              共 {rows.length} 行 · 可提交 {ready.length} 行 · 待修正{' '}
              {rows.filter((row) => row.status === 'error').length} 行
            </p>
            <button
              type="button"
              className="secondary-button"
              disabled={!ready.length || busy || dirty}
              onClick={() => setSelected(ready.map((row) => row.row))}
            >
              选中全部可提交行
            </button>
          </div>
          {dirty && <p role="status">校对内容已修改，请重新校验后提交。</p>}
          <div className="rehab-import-table" tabIndex={0} role="region" aria-label="导入预览">
            <table>
              <caption className="sr-only">康复记录导入预览</caption>
              <thead>
                <tr>
                  <th scope="col">提交</th>
                  <th scope="col">源行</th>
                  <th scope="col">运动员</th>
                  <th scope="col">日期及内容</th>
                  <th scope="col">关联伤病</th>
                  <th scope="col">校验结果</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice((page - 1) * pageSize, page * pageSize).map((row) => {
                  const completed = row.status === 'imported' || row.status === 'duplicate';
                  const correction = completed ? undefined : edits[row.row];
                  const athleteId = correction?.athleteId ?? row.athleteId;
                  const injuryId =
                    correction?.injuryId === undefined ? row.injuryId : correction.injuryId;
                  const invalidInjury = correction?.injuryId === undefined && row.invalidInjury;
                  const injuries =
                    athleteId !== null ? (injuriesByAthlete.get(athleteId) ?? []) : [];
                  const unknownInjury =
                    injuryId !== null && !injuries.some((item) => item.id === injuryId);
                  const person = athleteId ? people.get(athleteId) : undefined;
                  return (
                    <tr key={row.row}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selectedRows.has(row.row)}
                          disabled={row.status !== 'ready' || busy || dirty}
                          aria-label={`提交第 ${row.row} 行`}
                          onChange={(event) =>
                            setSelected(
                              event.target.checked
                                ? [...selected, row.row]
                                : selected.filter((item) => item !== row.row)
                            )
                          }
                        />
                      </td>
                      <td>{row.row}</td>
                      <td>
                        <small>
                          {[row.sourceName, row.sourceNumber].filter(Boolean).join(' · ') ||
                            '源表未填姓名或编号'}
                        </small>
                        {completed ? (
                          <div>{person?.name}</div>
                        ) : (
                          <select
                            aria-label={`第 ${row.row} 行运动员`}
                            value={athleteId ?? ''}
                            disabled={busy}
                            onChange={(event) =>
                              edit(row, { athleteId: Number(event.target.value) })
                            }
                          >
                            <option value="" disabled>
                              请选择运动员
                            </option>
                            {preview.people.map((item) => (
                              <option key={item.id} value={item.id}>
                                {[item.name, formatAthleteNumber(item.id), item.birthDate]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td>
                        {row.serviceDate || '—'}
                        <small>{row.summary}</small>
                        {!completed && (
                          <details className="rehab-import-values">
                            <summary>修改本行内容</summary>
                            <ImportValues
                              values={{ ...row.values, ...correction?.values }}
                              disabled={busy}
                              onChange={(values) => edit(row, { values })}
                            />
                          </details>
                        )}
                      </td>
                      <td>
                        {completed ? (
                          (injuries.find((item) => item.id === injuryId)?.label ??
                          (person && !injuryId ? '日常恢复' : '—'))
                        ) : (
                          <select
                            aria-label={`第 ${row.row} 行关联伤病`}
                            value={invalidInjury ? 'invalid' : (injuryId ?? '')}
                            disabled={!athleteId || busy}
                            onChange={(event) =>
                              edit(row, {
                                injuryId: event.target.value ? Number(event.target.value) : null,
                              })
                            }
                          >
                            <option value="">日常恢复</option>
                            {invalidInjury && (
                              <option value="invalid" disabled>
                                原伤病记录编号无效
                              </option>
                            )}
                            {unknownInjury && (
                              <option value={injuryId} disabled>
                                原编号 {injuryId}（待核对）
                              </option>
                            )}
                            {injuries.map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.label} · #{item.id}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td>
                        <strong>{statusLabels[row.status]}</strong>
                        {row.errors.map((message, index) => (
                          <small key={index}>{message}</small>
                        ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="rehab-actions">
            {rows.length > pageSize && (
              <>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={page <= 1 || busy}
                  onClick={() => setPage(page - 1)}
                >
                  上一页
                </button>
                <span>第 {page} 页</span>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={page * pageSize >= rows.length || busy}
                  onClick={() => setPage(page + 1)}
                >
                  下一页
                </button>
              </>
            )}
            <button
              type="button"
              className="primary-button"
              disabled={busy || dirty || !selected.length}
              onClick={save}
            >
              提交选中 {selected.length} 行
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function ImportValues({
  values,
  disabled,
  onChange,
}: {
  values: RehabImportValues;
  disabled: boolean;
  onChange: (patch: Partial<RehabImportValues>) => void;
}) {
  const long = { treatment: 12000, assessment: 8000, condition: 300 };
  return (
    <div className="rehab-form">
      {(Object.keys(rehabImportLabels) as Array<keyof RehabImportValues>).map((key) => (
        <label key={key}>
          {rehabImportLabels[key]}
          {key === 'treatment' || key === 'assessment' ? (
            <textarea
              rows={2}
              maxLength={long[key]}
              value={values[key]}
              disabled={disabled}
              onChange={(event) => onChange({ [key]: event.target.value })}
            />
          ) : (
            <input
              type="text"
              maxLength={key === 'condition' ? long.condition : 24}
              value={values[key]}
              disabled={disabled}
              onChange={(event) => onChange({ [key]: event.target.value })}
            />
          )}
        </label>
      ))}
    </div>
  );
}
