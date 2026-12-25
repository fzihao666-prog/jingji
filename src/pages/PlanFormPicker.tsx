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
  replace,
}: {
  item: TeamPlanSession;
  library: PlanLibrary;
  project: string;
  teamId: number;
  onLibrary: (v: PlanLibrary) => void;
  replace: (v: TeamPlanSession) => void;
}) {
  const { forms } = library;
  const choices = forms.filter((f) => f.session.category === item.category);
  const [selected, select] = useState(
    () =>
      choices.find(
        (f) =>
          f.isDefault &&
          item.content === f.session.content &&
          JSON.stringify(item.items) === JSON.stringify(f.session.items)
      )?.name ?? ''
  );
  const current = choices.find((f) => f.name === selected);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(next: PlanForm[], pick: string) {
    setBusy(true);
    setError('');
    try {
      onLibrary(await api.savePlanForms(project, teamId, { ...library, forms: next }));
      select(pick);
      setName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }
  function store(existing?: PlanForm) {
    const title = existing?.name ?? name.trim();
    if (!title || !item.content.trim()) {
      setError('请填写表单名称和训练内容。');
      return;
    }
    const { statsSource, ...session } = item;
    const form = { name: title, session, isDefault: existing?.isDefault ?? false };
    void save(existing ? forms.map((f) => (f === existing ? form : f)) : [...forms, form], title);
  }
  const presets =
    item.category === 'physical'
      ? ['核心', '最大力量', '爆发力', '有氧训练', '慢跑', '拉伸']
      : item.category === 'recovery'
        ? ['放松', '拉伸']
        : [
            '专项技术',
            '专项速度',
            '专项耐力',
            ...(['ROWING', 'CANOE_SPRINT', 'CANOE_SLALOM', '赛艇', '皮划艇', '激流'].includes(
              project
            )
              ? ['测功仪', '水上训练']
              : []),
            ...(project === 'CYCLING' || project === '自行车' ? ['骑行'] : []),
          ];
  return (
    <div className="plan-library">
      <div className="week-plan-actions">
        <select
          disabled={busy}
          aria-label="固定表单"
          value={current?.name ?? ''}
          onChange={(e) => {
            const f = choices.find((c) => c.name === e.target.value);
            select(e.target.value);
            if (f) replace(applyForm(item, f));
          }}
        >
          <option value="">自由编排</option>
          {choices.map((f) => (
            <option key={f.name} value={f.name}>
              {f.isDefault ? '★ 小队默认 · ' : ''}
              {f.name}
            </option>
          ))}
        </select>
        <select
          aria-label="预设训练项目"
          value=""
          onChange={(e) => {
            if (e.target.value) replace({ ...item, content: e.target.value });
          }}
        >
          <option value="">预设训练项目</option>
          {[...new Set([...presets, ...choices.map((c) => c.session.content)])].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
        {current && (
          <>
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={() => store(current)}
            >
              更新表单
            </button>
            <button
              type="button"
              className="secondary-button"
              disabled={busy || current.isDefault}
              onClick={() =>
                void save(
                  forms.map((f) =>
                    f.session.category === item.category ? { ...f, isDefault: f === current } : f
                  ),
                  current.name
                )
              }
            >
              {current.isDefault ? '小队默认' : '设为小队默认'}
            </button>
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={() => {
                if (confirm('删除固定表单「' + current.name + '」？'))
                  void save(
                    forms.filter((f) => f !== current),
                    ''
                  );
              }}
            >
              删除表单
            </button>
          </>
        )}
      </div>
      <div className="week-plan-actions">
        <input
          aria-label="新表单名称"
          placeholder="新表单名称"
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="button" className="secondary-button" disabled={busy} onClick={() => store()}>
          另存为固定表单
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
