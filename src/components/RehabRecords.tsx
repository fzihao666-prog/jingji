import { ClipboardPlus, Upload, UserPlus } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { formatAthleteNumber } from '../../shared/athlete-number';
import { currentTrainingDate } from '../../shared/training-years';
import { rehabFileBytes, rehabFileLimit, type RehabRecord } from '../../shared/rehab-records';
import { api } from '../api';
import type { Athlete, InjuryRecord, ProjectTeam } from '../types';
import { AppCard, SectionHeader } from './PageLayout';
import { RehabImport } from './RehabImport';
import './RehabRecords.css';

type Roster = Pick<Athlete, 'id' | 'name' | 'teamId' | 'birthDate' | 'gender'>;
type Props = {
  project: string;
  athletes: Roster[];
  teams?: ProjectTeam[];
  teamId?: number | null;
  athlete?: Roster;
  from?: string;
  to?: string;
  initialInjuryId?: number;
  onCreated?: (athlete: Athlete) => void;
};

const sideName: Record<string, string> = {
  left: '左侧',
  right: '右侧',
  bilateral: '双侧',
  center: '中间',
  unspecified: '侧别未填写',
};

function injuryLabel(name: string, part: string | null, side: string | null) {
  return [name, part, side && sideName[side]].filter(Boolean).join(' · ');
}

type DialogState =
  { type: 'athlete' } | { type: 'import' } | { type: 'record'; existing?: RehabRecord };

export function RehabRecords({
  project,
  athletes,
  teams,
  teamId,
  athlete,
  from,
  to,
  initialInjuryId,
  onCreated,
}: Props) {
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [search, setSearch] = useState('');
  const [start, setStart] = useState(from ?? '');
  const [end, setEnd] = useState(to ?? '');
  const [injury, setInjury] = useState(initialInjuryId ? String(initialInjuryId) : '');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<Awaited<ReturnType<typeof api.rehabRecords>>>();
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [opened, setOpened] = useState<number>();
  const [injuries, setInjuries] = useState<InjuryRecord[]>([]);

  const athleteId = athlete?.id;
  useEffect(() => {
    if (!athleteId) return;
    const controller = new AbortController();
    api
      .injuryRecords(athleteId)
      .then(({ records }) => {
        if (!controller.signal.aborted)
          setInjuries(records.filter((item) => item.recordType === 'formal'));
      })
      .catch(() => {});
    return () => controller.abort();
  }, [athleteId]);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ project, page: String(page), search });
    if (teamId) query.set('teamId', String(teamId));
    if (athleteId) query.set('athleteId', String(athleteId));
    if (start) query.set('from', start);
    if (end) query.set('to', end);
    if (injury) query.set('injury', injury);
    setData(undefined);
    setError('');
    api
      .rehabRecords(query, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((reason: Error) => {
        if (!controller.signal.aborted) setError(reason.message);
      });
    return () => controller.abort();
  }, [project, teamId, athleteId, start, end, injury, page, search, revision]);

  function handleCreated(created: Athlete) {
    onCreated?.(created);
    setFeedback(`已创建运动员：${created.name}（${formatAthleteNumber(created.id)}）`);
  }

  return (
    <AppCard className="rehab-records">
      <SectionHeader title="康复记录" />
      <div className="rehab-actions">
        <button
          type="button"
          className="primary-button"
          onClick={() => setDialog({ type: 'record' })}
        >
          <ClipboardPlus size={16} aria-hidden="true" />
          记录康复
        </button>
        {teams && (
          <button
            type="button"
            className="secondary-button"
            disabled={!teams.length}
            onClick={() => setDialog({ type: 'athlete' })}
          >
            <UserPlus size={16} aria-hidden="true" />
            新增运动员
          </button>
        )}
        {teams && (
          <button
            type="button"
            className="secondary-button"
            disabled={!teams.length}
            onClick={() => setDialog({ type: 'import' })}
          >
            <Upload size={16} aria-hidden="true" />
            批量导入
          </button>
        )}
      </div>
      {teams && !athletes.length && (
        <p>
          {teams.length ? '当前范围暂无队员，可直接新增运动员。' : '当前项目没有已授权的队伍。'}
        </p>
      )}
      {feedback && <p role="status">{feedback}</p>}
      <div className="rehab-filters">
        {!athlete && (
          <label>
            运动员
            <input
              type="search"
              placeholder="姓名或编号"
              value={search}
              maxLength={80}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </label>
        )}
        <label>
          起始日期
          <input
            type="date"
            value={start}
            onChange={(event) => {
              setStart(event.target.value);
              setPage(1);
            }}
          />
        </label>
        <label>
          结束日期
          <input
            type="date"
            value={end}
            onChange={(event) => {
              setEnd(event.target.value);
              setPage(1);
            }}
          />
        </label>
        {athlete && (
          <label>
            伤病筛选
            <select
              value={injury}
              onChange={(event) => {
                setInjury(event.target.value);
                setPage(1);
              }}
            >
              <option value="">全部记录</option>
              <option value="daily">日常恢复</option>
              {injuries.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.onsetDate} {injuryLabel(item.injuryName, item.bodyPart, item.side)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {error ? (
        <p role="alert">
          {error}{' '}
          <button
            type="button"
            className="secondary-button"
            onClick={() => setRevision((value) => value + 1)}
          >
            重试
          </button>
        </p>
      ) : !data ? (
        <p role="status">正在读取康复记录…</p>
      ) : (
        <>
          <p>
            {data.total} 人次 · {data.people} 人
          </p>
          {!data.records.length && <p>暂无符合条件的康复记录</p>}
          {data.records.map((row) => (
            <details
              className="rehab-history-item"
              key={row.id}
              open={opened === row.id || undefined}
              onToggle={(event) => {
                if (!event.currentTarget.open && opened === row.id) setOpened(undefined);
              }}
            >
              <summary>
                <strong>
                  {row.serviceDate} · {row.athleteName} ·
                  {row.injuryName
                    ? injuryLabel(row.injuryName, row.injuryPart, row.injurySide)
                    : '日常恢复'}
                </strong>
                <span>{row.treatment || row.assessment || '附件记录'}</span>
                <small>
                  {row.author}
                  {row.attachments.length ? ` · 附件 ${row.attachments.length} 个` : ''}
                </small>
              </summary>
              <RehabDetail row={row} onEdit={() => setDialog({ type: 'record', existing: row })} />
            </details>
          ))}
          {data.total > data.pageSize && (
            <div className="rehab-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                上一页
              </button>
              <span>第 {page} 页</span>
              <button
                type="button"
                className="secondary-button"
                disabled={page * data.pageSize >= data.total}
                onClick={() => setPage(page + 1)}
              >
                下一页
              </button>
            </div>
          )}
        </>
      )}
      {dialog?.type === 'athlete' && teams && (
        <RehabDialog title="新增运动员" onClose={() => setDialog(null)}>
          {(setBusy) => (
            <AthleteEntry
              teams={teams}
              teamId={teamId}
              athletes={athletes}
              setBusy={setBusy}
              onSelect={(existing) => {
                setSearch(formatAthleteNumber(existing.id));
                setPage(1);
                setDialog(null);
              }}
              onCreated={(created) => {
                handleCreated(created);
                setDialog(null);
              }}
            />
          )}
        </RehabDialog>
      )}
      {dialog?.type === 'import' && teams && (
        <RehabDialog title="批量导入康复记录" wide onClose={() => setDialog(null)}>
          {(setBusy) => (
            <RehabImport
              project={project}
              teams={teams}
              initialTeamId={teamId}
              setDialogBusy={setBusy}
              onImported={() => setRevision((value) => value + 1)}
            />
          )}
        </RehabDialog>
      )}
      {dialog?.type === 'record' && (
        <RehabDialog
          title={dialog.existing ? '更正康复记录' : '记录康复'}
          onClose={() => setDialog(null)}
        >
          {(setBusy) => (
            <RecordEntry
              athletes={athletes}
              athlete={athlete}
              teams={teams}
              teamId={teamId}
              initialInjuryId={initialInjuryId}
              existing={dialog.existing}
              onCreated={handleCreated}
              setBusy={setBusy}
              onSaved={(id, date, keepOpen) => {
                if (!keepOpen) setDialog(null);
                setFeedback('康复记录已保存');
                setOpened(id);
                setPage(1);
                setSearch('');
                setInjury('');
                if (start && date < start) setStart(date);
                if (end && date > end) setEnd(date);
                setRevision((value) => value + 1);
              }}
            />
          )}
        </RehabDialog>
      )}
    </AppCard>
  );
}

function RehabDialog({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  wide?: boolean;
  onClose: () => void;
  children: (setBusy: (busy: boolean) => void) => ReactNode;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const element = modal.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={modal}
      className={wide ? 'rehab-dialog rehab-import-dialog' : 'rehab-dialog'}
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header>
        <h2 id={heading}>{title}</h2>
        <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>
          关闭
        </button>
      </header>
      {children(setBusy)}
    </dialog>
  );
}

function AthleteEntry({
  teams,
  teamId,
  athletes,
  onCreated,
  onSelect,
  inRecord = false,
  setBusy,
}: {
  teams: ProjectTeam[];
  teamId?: number | null;
  athletes: Roster[];
  onCreated: (athlete: Athlete) => void;
  onSelect?: (athlete: Roster) => void;
  inRecord?: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const [selectedTeam, setSelectedTeam] = useState(
    teamId ?? (teams.length === 1 ? teams[0].id : 0)
  );
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const request = useRef<{ key: string; id: string }>(null);
  const team = teams.find((candidate) => candidate.id === selectedTeam);
  const matches = athletes.filter(
    (candidate) => candidate.name === name.trim() && candidate.teamId === selectedTeam
  );

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!team || saving) return;
    const key = JSON.stringify([team.id, name.trim()]);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    setBusy(true);
    setSaving(true);
    setError('');
    try {
      const { id } = await api.createAthlete({
        name: name.trim(),
        team: team.name,
        project: team.project,
        rehabRequestId: request.current.id,
      });
      const { athletes: updated } = await api.athletes();
      const created = updated.find((candidate) => candidate.id === id);
      if (!created) throw new Error('档案已保存，暂未能刷新队员名单，请重试。');
      onCreated(created);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '建档失败，请重试。');
    } finally {
      setSaving(false);
      setBusy(false);
    }
  }

  return (
    <form className="rehab-form" onSubmit={create}>
      <label>
        队伍
        <select
          required
          value={selectedTeam || ''}
          disabled={saving}
          onChange={(event) => setSelectedTeam(Number(event.target.value))}
        >
          <option value="">请选择队伍</option>
          {teams.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        姓名
        <input
          required
          minLength={2}
          maxLength={20}
          autoFocus
          value={name}
          disabled={saving}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      {matches.length > 0 && (
        <div className="rehab-actions">
          <span>本队已有同名档案</span>
          {matches.map((item) => (
            <span key={item.id}>
              {item.name} · {formatAthleteNumber(item.id)}
              {item.birthDate ? ` · ${item.birthDate}` : ''}
              {onSelect && (
                <button
                  type="button"
                  className="table-link"
                  disabled={saving}
                  onClick={() => onSelect(item)}
                >
                  使用该档案
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="primary-button" disabled={!team || saving}>
        {saving ? '正在建档…' : matches.length ? '仍然新建' : inRecord ? '建档并继续' : '保存档案'}
      </button>
    </form>
  );
}

const acceptedFiles = '.jpg,.jpeg,.png,.webp,.pdf';
const valueOf = (value: number | null | undefined) => (value == null ? '' : String(value));

function RecordEntry({
  athletes,
  athlete,
  teams,
  teamId,
  initialInjuryId,
  existing,
  setBusy,
  onCreated,
  onSaved,
}: {
  athletes: Roster[];
  athlete?: Roster;
  teams?: ProjectTeam[];
  teamId?: number | null;
  initialInjuryId?: number;
  existing?: RehabRecord;
  setBusy: (busy: boolean) => void;
  onCreated: (athlete: Athlete) => void;
  onSaved: (id: number, date: string, keepOpen: boolean) => void;
}) {
  const [selected, setSelected] = useState(existing?.athleteId ?? athlete?.id ?? 0);
  const [added, setAdded] = useState<Roster[]>([]);
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [injuries, setInjuries] = useState<InjuryRecord[]>([]);
  const [injuryId, setInjuryId] = useState(existing?.injuryId ?? initialInjuryId ?? 0);
  const [injuryLoading, setInjuryLoading] = useState(false);
  const [injuryError, setInjuryError] = useState('');
  const [date, setDate] = useState(existing?.serviceDate ?? currentTrainingDate());
  const [files, setFiles] = useState<File[]>([]);
  const [preview, setPreview] = useState<{ url: string; name: string }>();
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<string>(null);
  const members = [
    ...athletes,
    ...added.filter((item) => !athletes.some((member) => member.id === item.id)),
  ];
  const query = search.trim().toUpperCase();
  const options = members.filter(
    (item) =>
      item.id === selected ||
      item.name.toUpperCase().includes(query) ||
      formatAthleteNumber(item.id).includes(query)
  );

  useEffect(() => {
    if (!selected) return;
    let active = true;
    setInjuryLoading(true);
    setInjuryError('');
    api
      .injuryRecords(selected)
      .then(({ records }) => {
        if (active) setInjuries(records.filter((item) => item.recordType === 'formal'));
      })
      .catch(() => {
        if (active) setInjuryError('伤病列表暂未加载，可继续记录日常恢复。');
      })
      .finally(() => {
        if (active) setInjuryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selected]);

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview]
  );

  function select(member: Roster) {
    setSelected(member.id);
    setInjuries([]);
    setInjuryId(0);
    setAdding(false);
    setSearch('');
    request.current = null;
  }

  function queue(incoming: File[]) {
    setError('');
    const combined = [...files, ...incoming];
    if (
      combined.length + (existing?.attachments.length ?? 0) > rehabFileLimit ||
      incoming.some(
        (file) => file.size > rehabFileBytes || !/\.(jpe?g|png|webp|pdf)$/i.test(file.name)
      )
    ) {
      setError('每条记录最多保留 4 个 JPG、PNG、WebP 或 PDF 附件，每个不超过 6 MB。');
      return;
    }
    setFiles(combined);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || saving) return;
    const form = event.currentTarget;
    const formData = new FormData(form);
    const text = (key: string) => String(formData.get(key) ?? '').trim();
    const number = (key: string) => (text(key) === '' ? null : Number(text(key)));
    const keepOpen =
      (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'continue';
    request.current ??= crypto.randomUUID();
    setSaving(true);
    setBusy(true);
    setError('');
    try {
      const saved = await api.saveRehabRecord(
        selected,
        {
          requestId: request.current,
          recordId: existing?.id,
          revision: existing?.revision,
          injuryId: injuryId || null,
          serviceDate: date,
          treatment: text('treatment'),
          assessment: text('assessment'),
          minutes: number('minutes'),
          painBefore: number('painBefore'),
          painAfter: number('painAfter'),
          condition: text('condition'),
          reviewDate: text('reviewDate') || null,
        },
        files
      );
      if (keepOpen) {
        form.reset();
        setFiles([]);
        setPreview(undefined);
        request.current = null;
      }
      onSaved(saved.id, date, keepOpen);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '记录保存失败，请重试。');
    } finally {
      setSaving(false);
      setBusy(false);
    }
  }

  return (
    <>
      {!athlete && !existing && (
        <div className="rehab-filters">
          <label>
            查找运动员
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              disabled={saving || creating}
              placeholder="姓名或编号"
            />
          </label>
          <label>
            运动员
            <select
              value={selected || ''}
              disabled={saving || creating}
              onChange={(event) => {
                const member = members.find((item) => item.id === Number(event.target.value));
                if (member) select(member);
              }}
            >
              <option value="" disabled>
                请选择运动员
              </option>
              {options.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} · {formatAthleteNumber(item.id)}
                </option>
              ))}
            </select>
          </label>
          {teams && (
            <button
              type="button"
              className="secondary-button"
              disabled={!teams.length || saving || creating}
              onClick={() => setAdding((value) => !value)}
            >
              {adding ? '收起建档' : '新增运动员'}
            </button>
          )}
        </div>
      )}
      {adding && teams && (
        <AthleteEntry
          teams={teams}
          teamId={teamId}
          athletes={members}
          setBusy={(value) => {
            setCreating(value);
            setBusy(value);
          }}
          inRecord
          onSelect={select}
          onCreated={(created) => {
            setAdded((items) => [...items, created]);
            select(created);
            onCreated(created);
          }}
        />
      )}
      <form className="rehab-form" onSubmit={submit}>
        <fieldset disabled={saving || creating}>
          <div className="rehab-filters">
            <label>
              服务日期
              <input
                type="date"
                required
                max={currentTrainingDate()}
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </label>
            <label>
              关联伤病
              <select
                disabled={!selected || injuryLoading}
                value={injuryId}
                onChange={(event) => setInjuryId(Number(event.target.value))}
              >
                <option value={0}>日常恢复</option>
                {injuryId > 0 && !injuries.some((item) => item.id === injuryId) && (
                  <option value={injuryId}>{existing?.injuryName || '当前伤病'}</option>
                )}
                {injuries.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.onsetDate} {injuryLabel(item.injuryName, item.bodyPart, item.side)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {injuryError && <p role="status">{injuryError}</p>}
          <label>
            治疗内容
            <textarea
              name="treatment"
              rows={4}
              maxLength={12000}
              defaultValue={existing?.treatment}
            />
          </label>
          <label>
            当次评估
            <textarea
              name="assessment"
              rows={2}
              maxLength={8000}
              defaultValue={existing?.assessment}
            />
          </label>
          <details>
            <summary>时长、疼痛和复查</summary>
            <div className="rehab-filters">
              <label>
                时长（分钟）
                <input
                  type="number"
                  name="minutes"
                  min={0}
                  max={1440}
                  defaultValue={valueOf(existing?.minutes)}
                />
              </label>
              <label>
                治疗前疼痛
                <input
                  type="number"
                  name="painBefore"
                  min={0}
                  max={10}
                  defaultValue={valueOf(existing?.painBefore)}
                />
              </label>
              <label>
                治疗后疼痛
                <input
                  type="number"
                  name="painAfter"
                  min={0}
                  max={10}
                  defaultValue={valueOf(existing?.painAfter)}
                />
              </label>
              <label>
                下次复查
                <input type="date" name="reviewDate" defaultValue={existing?.reviewDate ?? ''} />
              </label>
              <label>
                测量条件
                <input name="condition" maxLength={300} defaultValue={existing?.condition} />
              </label>
            </div>
          </details>
          <label
            className="rehab-upload"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              if (!saving && !creating) queue(Array.from(event.dataTransfer.files));
            }}
          >
            上传图片或 PDF
            <input
              type="file"
              multiple
              accept={acceptedFiles}
              onChange={(event) => {
                queue(Array.from(event.target.files ?? []));
                event.target.value = '';
              }}
            />
          </label>
          {files.length > 0 && (
            <ul className="rehab-files">
              {files.map((file, index) => (
                <li key={index}>
                  <span>{file.name}</span>
                  {file.type.startsWith('image/') && (
                    <button
                      type="button"
                      className="table-link"
                      onClick={() =>
                        setPreview({ url: URL.createObjectURL(file), name: file.name })
                      }
                    >
                      预览
                    </button>
                  )}
                  <button
                    type="button"
                    className="table-link"
                    onClick={() => {
                      setFiles(files.filter((_, itemIndex) => itemIndex !== index));
                      setPreview(undefined);
                    }}
                  >
                    移除
                  </button>
                </li>
              ))}
            </ul>
          )}
          {preview && <img className="rehab-preview" src={preview.url} alt={preview.name} />}
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className="rehab-actions">
          <button
            className="primary-button"
            type="submit"
            disabled={!selected || saving || creating}
          >
            {saving ? '正在保存…' : '保存记录'}
          </button>
          {!existing && (
            <button
              className="secondary-button"
              type="submit"
              value="continue"
              disabled={!selected || saving || creating}
            >
              保存并继续
            </button>
          )}
        </div>
      </form>
    </>
  );
}

function RehabDetail({ row, onEdit }: { row: RehabRecord; onEdit: () => void }) {
  const [preview, setPreview] = useState<{ url: string; name: string }>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview]
  );

  async function open(file: RehabRecord['attachments'][number], view: boolean) {
    setError('');
    setLoading(true);
    try {
      const blob = await api.rehabAttachment(row.athleteId, file.id, file.mime === 'image/jpeg');
      if (!active.current) return;
      const url = URL.createObjectURL(blob);
      if (view) {
        setPreview({ url, name: file.name });
      } else {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = file.name;
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (reason) {
      if (active.current) setError(reason instanceof Error ? reason.message : '附件读取失败。');
    } finally {
      if (active.current) setLoading(false);
    }
  }

  return (
    <div className="rehab-detail">
      {row.treatment && (
        <p className="rehab-text">
          <strong>治疗内容</strong> {row.treatment}
        </p>
      )}
      {row.assessment && (
        <p className="rehab-text">
          <strong>当次评估</strong> {row.assessment}
        </p>
      )}
      <p>
        疼痛（前 / 后） {row.painBefore ?? '—'} / {row.painAfter ?? '—'}
        {row.minutes !== null && ` · 时长 ${row.minutes} 分钟`}
        {row.reviewDate && ` · 下次复查 ${row.reviewDate}`}
      </p>
      {row.condition && <p>测量条件 {row.condition}</p>}
      {row.revision > 1 && <p>最近更正人 {row.updatedBy}</p>}
      {row.attachments.length > 0 && (
        <ul className="rehab-files">
          {row.attachments.map((file) => (
            <li key={file.id}>
              <span>{file.name}</span>
              {file.mime === 'image/jpeg' && (
                <button
                  type="button"
                  className="table-link"
                  disabled={loading}
                  onClick={() => void open(file, true)}
                >
                  预览
                </button>
              )}
              <button
                type="button"
                className="table-link"
                disabled={loading}
                onClick={() => void open(file, false)}
              >
                下载
              </button>
            </li>
          ))}
        </ul>
      )}
      {preview && <img className="rehab-preview" src={preview.url} alt={preview.name} />}
      {error && <p role="alert">{error}</p>}
      <button type="button" className="secondary-button" onClick={onEdit}>
        更正或补传
      </button>
    </div>
  );
}
