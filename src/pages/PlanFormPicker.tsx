import { useState } from 'react';
import type { PlanLibrary, TeamPlanSession, PlanForm } from '../../shared/team-plan';
import { api } from '../api';

export function applyForm(item: TeamPlanSession, form?: PlanForm): TeamPlanSession {
  if (!form) return item;
  return {
    ...structuredClone(form.session),
    id: item.id,
    date: item.date,
    period: item.period,
    statsSource: item.statsSource,
  };
}

export function PlanFormPicker({
  item,
  library,
  project,
  teamId,
  onLibrary,
  onApply,
}: {
  item: TeamPlanSession;
  library: PlanLibrary;
  project: string;
  teamId: number;
  onLibrary: (value: PlanLibrary) => void;
  onApply: (form: PlanForm) => void;
}) {
  const { forms } = library;
  const [name, setName] = useState<string | null>(null);
  const [managed, setManaged] = useState('');
  const [rename, setRename] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  async function save(next: PlanForm[], message: string, nextManaged?: string) {
    setBusy(true);
    setError('');
    setNote('');
    try {
      onLibrary(await api.savePlanForms(project, teamId, { ...library, forms: next }));
      setNote(message);
      if (nextManaged !== undefined) setManaged(nextManaged);
      setName(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请重试。');
    } finally {
      setBusy(false);
    }
  }
  function store(existing?: PlanForm) {
    const title = existing?.name ?? name?.trim();
    if (!title || !item.content.trim()) {
      setError('请填写模板名称和训练内容。');
      return;
    }
    if (!existing && forms.some((f) => f.name === title)) {
      setError('已有同名模板，请换一个名称。');
      return;
    }
    const { statsSource, ...session } = item;
    const sameCategory = existing?.session.category === session.category;
    const next = { name: title, session, isDefault: !!existing?.isDefault && sameCategory };
    void save(
      existing ? forms.map((f) => (f === existing ? next : f)) : [...forms, next],
      '已保存「' + title + '」'
    );
  }
  const current = forms.find((f) => f.name === managed);
  return (
    <div className="slot-library">
      <div className="slot-actions slot-template-bar">
        <strong>常用模板</strong>
        {forms.length ? (
          forms.map((form) => (
            <button
              key={form.name}
              type="button"
              disabled={busy}
              className="secondary-button slot-template"
              onClick={() => onApply(form)}
              title="添加为新训练项目"
            >
              {form.isDefault ? '★ ' : ''}
              {form.name}
            </button>
          ))
        ) : (
          <small>暂无模板</small>
        )}
        {name === null && (
          <button
            className="secondary-button slot-text slot-template-save"
            type="button"
            disabled={busy}
            onClick={() => {
              setName(item.content.slice(0, 120));
              setError('');
              setNote('');
            }}
          >
            ＋ 保存当前为模板
          </button>
        )}
      </div>
      {name !== null && (
        <div className="slot-actions slot-template-edit">
          <input
            ref={(input) => {
              if (input && input.dataset.focused !== 'yes') {
                input.dataset.focused = 'yes';
                input.focus();
                input.select();
              }
            }}
            aria-label="模板名称"
            value={name}
            disabled={busy}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (!busy) store();
              }
            }}
          />
          <button type="button" className="primary-button" disabled={busy} onClick={() => store()}>
            保存模板
          </button>
          <button
            type="button"
            className="secondary-button slot-text"
            disabled={busy}
            onClick={() => {
              setName(null);
              setError('');
            }}
          >
            取消保存
          </button>
        </div>
      )}
      {!!forms.length && (
        <details className="slot-template-manage">
          <summary>管理模板</summary>
          <div className="slot-actions">
            <select
              aria-label="管理模板"
              value={managed}
              disabled={busy}
              onChange={(e) => {
                setManaged(e.target.value);
                setRename(e.target.value);
                setError('');
              }}
            >
              <option value="">选择模板</option>
              {forms.map((f) => (
                <option key={f.name} value={f.name}>
                  {f.name}
                </option>
              ))}
            </select>
            {current && (
              <>
                <input
                  aria-label="修改模板名称"
                  maxLength={120}
                  disabled={busy}
                  value={rename}
                  onChange={(e) => setRename(e.target.value)}
                />
                <button
                  type="button"
                  className="secondary-button slot-text"
                  disabled={busy || !rename.trim() || rename.trim() === current.name}
                  onClick={() => {
                    const title = rename.trim();
                    if (forms.some((f) => f.name === title)) {
                      setError('已有同名模板，请换一个名称。');
                      return;
                    }
                    void save(
                      forms.map((f) => (f === current ? { ...f, name: title } : f)),
                      '已重命名为「' + title + '」',
                      title
                    );
                  }}
                >
                  重命名
                </button>
                <button
                  type="button"
                  className="secondary-button slot-text"
                  disabled={busy}
                  onClick={() => {
                    if (confirm('用当前训练项目更新「' + current.name + '」？')) store(current);
                  }}
                >
                  用当前项目更新
                </button>
                <button
                  type="button"
                  className="secondary-button slot-text"
                  disabled={busy || current.isDefault}
                  onClick={() =>
                    void save(
                      forms.map((f) =>
                        f.session.category === current.session.category
                          ? { ...f, isDefault: f === current }
                          : f
                      ),
                      '已设置小队默认'
                    )
                  }
                >
                  设为小队默认
                </button>
                <button
                  type="button"
                  className="secondary-button slot-text danger-button"
                  disabled={busy}
                  onClick={() => {
                    if (confirm('删除模板「' + current.name + '」？'))
                      void save(
                        forms.filter((f) => f !== current),
                        '已删除模板',
                        ''
                      );
                  }}
                >
                  删除模板
                </button>
              </>
            )}
          </div>
        </details>
      )}
      {error && <p role="alert">{error}</p>}
      {note && <p role="status">{note}</p>}
    </div>
  );
}
