import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Save } from 'lucide-react';
import type { AbilityEntry } from '../../shared/ability-model';
import { api, type AbilityEntryQuery } from '../api';
import { toIsoDate } from '../utils';
import { TemplatePreviewDialog } from './TemplatePreviewDialog';

type Props = Omit<AbilityEntryQuery, 'date' | 'attempt'> & {
  name: string;
  onClose: () => void;
  onSaved: () => void;
};

export function AbilityResultDialog({
  athleteId,
  teamId,
  from,
  to,
  kind,
  modelId,
  name,
  onClose,
  onSaved,
}: Props) {
  const today = toIsoDate(new Date());
  const [date, setDate] = useState(today < from || today > to ? to : today);
  const [attempt, setAttempt] = useState('1');
  const [loaded, setLoaded] = useState<{ query: AbilityEntryQuery; entry: AbilityEntry }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const query = useMemo(
    () => ({ athleteId, teamId, from, to, kind, modelId, date, attempt: Number(attempt) }),
    [athleteId, teamId, from, to, kind, modelId, date, attempt]
  );
  const entry = loaded?.query === query ? loaded.entry : undefined;
  const valid =
    date >= from &&
    date <= to &&
    Number.isInteger(query.attempt) &&
    query.attempt > 0 &&
    query.attempt <= 10000;
  useEffect(() => {
    setError('');
    if (!valid) return;
    const controller = new AbortController();
    api.abilityEntry(query, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setLoaded({ query, entry: data });
      },
      (cause) => {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : '读取测试结果失败。');
      }
    );
    return () => controller.abort();
  }, [query, valid, retry]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!entry || busy) return;
    const form = new FormData(event.currentTarget);
    const changes = entry.fields.flatMap(({ key, value, issue }, i) => {
      const raw = form.get('result' + i);
      if (issue || raw === null || raw === '' || Number(raw) === value) return [];
      return [{ key, value: Number(raw) }];
    });
    if (!changes.length) return setError('请填写或修改至少一项测试结果。');
    setBusy(true);
    setError('');
    try {
      await api.saveAbilityResults(query, entry.token, changes);
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '测试结果保存失败。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <TemplatePreviewDialog title="录入测试结果" closeLabel="关闭" busy={busy} onClose={onClose}>
      <form className="test-template-editor ability-model-editor" onSubmit={save}>
        <fieldset className="ability-model-fields" disabled={busy}>
          <legend>{name}</legend>
          <label>
            测试日期
            <input
              type="date"
              min={from}
              max={to}
              value={date}
              required
              onChange={(e) => {
                setDate(e.target.value);
                setAttempt('1');
              }}
            />
          </label>
          {(loaded?.entry.multipleAttempts || attempt !== '1') && (
            <label>
              试次
              <input
                type="number"
                min={1}
                max={10000}
                step={1}
                value={attempt}
                required
                onChange={(e) => setAttempt(e.target.value)}
              />
            </label>
          )}
          {valid && !entry && !error && <p role="status">正在读取当日测试结果…</p>}
          {entry && <small>留空保留原值，未测项目无需填写。</small>}
          {entry?.fields.map((field, i) => (
            <label key={entry.token + field.key}>
              {field.label}
              {field.unit && '（' + field.unit + '）'}
              {field.protocol && <small>{field.protocol}</small>}
              {field.issue ? (
                <small>{field.issue}</small>
              ) : (
                <input
                  type="number"
                  name={'result' + i}
                  step="any"
                  min={field.min}
                  max={field.max}
                  defaultValue={field.value ?? ''}
                />
              )}
            </label>
          ))}
          {entry && !entry.fields.length && <p>当前模型没有可录入的测试指标。</p>}
          {error && <p role="alert">{error}</p>}
          <div className="test-template-actions">
            <button type="button" className="secondary-button" onClick={onClose}>
              取消
            </button>
            {!entry && error && (
              <button
                type="button"
                className="secondary-button"
                onClick={() => setRetry((n) => n + 1)}
              >
                重试
              </button>
            )}
            <button data-action="save"
              type="submit"
              className="primary-button"
              disabled={!entry?.fields.some((f) => !f.issue)}
            >
              <Save size={16} aria-hidden />
              保存测试结果
            </button>
          </div>
        </fieldset>
      </form>
    </TemplatePreviewDialog>
  );
}
