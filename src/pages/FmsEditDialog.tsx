import { Save } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { FMS_TEMPLATE_METRICS } from '../../shared/data-import-template';
import { currentTrainingDate } from '../../shared/training-years';
import { fmsInputFields, type FmsInputKey, type FmsObservation } from '../../shared/fms-import';
import type { FmsEditSession, FmsEditValue, FmsMetricCode } from '../../shared/fms-edit';
import { api } from '../api';
import './FmsEditDialog.css';

const scores = [0, 1, 2, 3];
const newSessionId = 0;
const emptyAction: FmsEditValue = { kind: 'raw', observation: {} };

function editObservation(observation: FmsObservation, key: FmsInputKey, value: string) {
  const next = { ...observation };
  if (value === '') delete next[key];
  else if (key === 'score' || key === 'left' || key === 'right') next[key] = Number(value);
  else next[key] = value === '阳性' ? '阳性' : '阴性';
  return next;
}

export function FmsEditDialog({
  athleteId,
  athleteName,
  onClose,
  onSaved,
}: {
  athleteId: number;
  athleteName: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [sessions, setSessions] = useState<FmsEditSession[]>([]);
  const [selectedId, setSelectedId] = useState<number>();
  const [testDate, setTestDate] = useState(currentTrainingDate);
  const [drafts, setDrafts] = useState<Record<number, FmsEditSession['actions']>>({});
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const activeId = selectedId ?? sessions[0]?.id ?? newSessionId;
  const selected = sessions.find((item) => item.id === activeId);
  const changes = drafts[activeId] ?? {};
  const hasChanges = Object.keys(changes).length > 0;

  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    api.athleteFmsSessions(athleteId, controller.signal).then(
      ({ sessions: records }) => {
        if (controller.signal.aborted) return;
        setSessions(records);
        setLoading(false);
      },
      (reason: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(reason instanceof Error ? reason.message : 'FMS 记录读取失败。');
        setLoading(false);
      }
    );
    return () => controller.abort();
  }, [athleteId, loadAttempt]);

  function dismiss() {
    dialog.current?.close();
    onClose();
  }

  function edit(code: FmsMetricCode, value: FmsEditValue) {
    const original = selected?.actions[code];
    const hasChanged =
      value.kind === 'raw'
        ? fmsInputFields(code, '').some(
            ({ key }) =>
              value.observation[key] !==
              (original?.kind === 'raw' ? original.observation[key] : undefined)
          )
        : original?.kind === 'final' && value.score !== original.score;
    setDrafts((current) => {
      const next = { ...current[activeId] };
      if (hasChanged) next[code] = value;
      else delete next[code];
      return { ...current, [activeId]: next };
    });
    setError('');
    setNotice('');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || loadError || !hasChanges || saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const { session, message } = selected
        ? await api.updateAthleteFms(athleteId, selected.id, {
            revision: selected.revision,
            changes,
          })
        : await api.createAthleteFms(athleteId, { testDate, changes });
      setSessions((current) =>
        selected
          ? current.map((item) => (item.id === session.id ? session : item))
          : [...current, session].sort(
              (left, right) => right.testDate.localeCompare(left.testDate) || right.id - left.id
            )
      );
      setSelectedId(session.id);
      setDrafts((current) => ({ ...current, [activeId]: {} }));
      setNotice(message);
      onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'FMS 记录保存失败，请重试。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="fms-edit-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) dismiss();
      }}
    >
      <form onSubmit={save}>
        <header>
          <h2 id={titleId}>FMS 记录</h2>
          <p>{athleteName}</p>
        </header>
        <div className="fms-edit-scroll">
          {loading && <p role="status">正在读取 FMS 记录…</p>}
          {loadError && (
            <div>
              <p role="alert">{loadError}</p>
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  setLoadError('');
                  setLoading(true);
                  setLoadAttempt((attempt) => attempt + 1);
                }}
              >
                重试
              </button>
            </div>
          )}
          {!loading && !loadError && (
            <fieldset className="fms-edit-fields" disabled={saving}>
              {sessions.length > 0 && (
                <label>
                  测试场次
                  <select
                    value={activeId}
                    onChange={(event) => {
                      setSelectedId(Number(event.target.value));
                      setError('');
                      setNotice('');
                    }}
                  >
                    <option value={newSessionId}>新增场次</option>
                    {sessions.map((session) => (
                      <option key={session.id} value={session.id}>
                        {[
                          session.testDate,
                          session.protocol,
                          session.protocolVersion,
                          session.context,
                          `第 ${session.attempt} 次`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {!selected && (
                <label>
                  测试日期
                  <input
                    type="date"
                    required
                    value={testDate}
                    onChange={(event) => {
                      setTestDate(event.target.value);
                      setError('');
                      setNotice('');
                    }}
                  />
                </label>
              )}
              {FMS_TEMPLATE_METRICS.map(([, code, label]) => {
                if (selected?.unavailableActions.includes(code)) return null;
                const action = changes[code] ?? selected?.actions[code] ?? emptyAction;
                return (
                  <fieldset className="fms-edit-action" key={code}>
                    <legend>{label}</legend>
                    {action.kind === 'final' ? (
                      <label>
                        最终分
                        <select
                          value={action.score}
                          onChange={(event) =>
                            edit(code, { kind: 'final', score: Number(event.target.value) })
                          }
                        >
                          {scores.map((score) => (
                            <option key={score} value={score}>
                              {score} 分
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      fmsInputFields(code, label).map(({ key, header }) => (
                        <label key={key}>
                          {key === 'score' ? '动作评分' : header.slice(label.length + 1, -1)}
                          <select
                            value={action.observation[key] ?? ''}
                            onChange={(event) =>
                              edit(code, {
                                kind: 'raw',
                                observation: editObservation(
                                  action.observation,
                                  key,
                                  event.target.value
                                ),
                              })
                            }
                          >
                            <option value="">未记录</option>
                            {key.startsWith('clearing') ? (
                              <>
                                <option value="阴性">阴性</option>
                                <option value="阳性">阳性</option>
                              </>
                            ) : (
                              scores.map((score) => (
                                <option key={score} value={score}>
                                  {score} 分
                                </option>
                              ))
                            )}
                          </select>
                        </label>
                      ))
                    )}
                  </fieldset>
                );
              })}
            </fieldset>
          )}
        </div>
        <footer>
          <div>
            <p role="alert">{error}</p>
            <p role="status">{notice}</p>
          </div>
          <div className="fms-edit-buttons">
            <button type="button" className="secondary-button" onClick={dismiss} disabled={saving}>
              关闭
            </button>
            {!loading && !loadError && (
              <button data-action="save" type="submit" className="primary-button" disabled={!hasChanges || saving}>
                <Save size={16} aria-hidden="true" />
                {saving ? '保存中…' : selected ? '保存修改' : '添加场次'}
              </button>
            )}
          </div>
        </footer>
      </form>
    </dialog>
  );
}
