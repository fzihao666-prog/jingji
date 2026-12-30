import { Fragment, useMemo, useEffect, useState } from 'react';
import { CheckCheck, ClipboardList, Copy, Save } from 'lucide-react';
import { isErgSession } from '../../shared/erg-tests';
import {
  ErgResultForm,
  emptyErgDraft,
  parseErgDraft,
  type ErgDraft,
} from '../components/ErgResultForm';
import {
  resolveTeamPlanSessions,
  type TeamPlan,
  type TeamPlanSession,
} from '../../shared/team-plan';
import { planWeekPeriod, planWeekPeriods } from '../../shared/team-plan-week';
import type { WeekActual, ActualAction } from '../../shared/week-actual';
import { api } from '../api';
import { TemplatePreviewDialog } from '../components/TemplatePreviewDialog';
import { PlanSession } from './PlanSession';
import './WeekActualPanel.css';

type Props = {
  plan: TeamPlan;
  sessions: TeamPlanSession[];
  active: string;
  select: (id: string) => void;
  athleteId?: number | null;
  progress: (data: WeekActual) => void;
  onSaved?: () => void;
};
type Draft = {
  status: '完成' | '部分完成' | '未参加';
  note: string;
  duration: string;
  distance: string;
  rpe: string;
  erg?: ErgDraft;
};
const labels = { duration: '时长（分）', distance: '距离（km）', rpe: '实际 RPE' };
const keys = Object.keys(labels) as (keyof typeof labels)[];
const statusText = { pending: '待确认', executed: '已组织实施', cancelled: '已取消' };
export function WeekActualPanel({
  plan,
  sessions,
  active,
  select,
  athleteId,
  progress,
  onSaved,
}: Props) {
  const [raw, setData] = useState<WeekActual>();
  const [retry, reload] = useState(0);
  const [busy, wait] = useState(false);
  const [error, warn] = useState('');
  const [notice, tell] = useState('');
  const [draft, set] = useState<Record<number, Draft>>({});
  const [ergOpen, setErgOpen] = useState<Record<number, boolean>>({});
  useEffect(() => {
    let live = true;
    api.weekActual(plan.id).then(
      (result) => {
        if (live) setData(result);
      },
      (e) => {
        if (live) warn(e.message);
      }
    );
    return () => {
      live = false;
    };
  }, [plan.id, retry]);
  const data = useMemo(
    () =>
      raw && athleteId
        ? {
            ...raw,
            athletes: raw.athletes.filter((a) => a.id === athleteId),
            records: raw.records.filter((r) => r.athleteId === athleteId),
          }
        : raw,
    [raw, athleteId]
  );
  useEffect(() => {
    if (data) progress(data);
  }, [data, progress]);
  if (!data)
    return (
      <div role="status">
        {error ? (
          <>
            {error}{' '}
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                warn('');
                reload(retry + 1);
              }}
            >
              重试
            </button>
          </>
        ) : (
          '正在读取实际记录…'
        )}
      </div>
    );
  const check = (s: TeamPlanSession) => data.checks.find((c) => c.sessionId === s.id && !c.itemId);
  const state = (s: TeamPlanSession) => check(s)?.status ?? 'pending';
  const pending = sessions.filter(
    (s) =>
      s.date <= data.today &&
      state(s) === 'pending' &&
      !data.checks.some((c) => c.sessionId === s.id && c.itemId && c.status !== 'pending')
  );
  const records = data.records.filter((r) =>
    sessions.some((s) => s.id === r.sessionId && s.date === r.date)
  );
  const session = sessions.find((s) => s.id === active);
  const ergSession = !!session && isErgSession(session.content, session.activityCode);
  const saved = records.filter((r) => r.sessionId === active);
  const available = data.athletes.filter((a) => !saved.some((r) => r.athleteId === a.id));
  const selected = available.filter((a) => draft[a.id]);
  const dirty = Object.values(draft).some((row) => Object.values(row).some(Boolean));
  const change = (id: string) => {
    if (busy || (dirty && !confirm('放弃未保存的实际记录？'))) return;
    select(id);
    set({});
    setErgOpen({});
    warn('');
    tell('');
  };
  async function submit(action: ActualAction) {
    wait(true);
    warn('');
    tell('');
    try {
      setData(await api.weekActual(plan.id, action));
      if (action.kind === 'save') {
        set({});
        tell('已保存 ' + action.rows.length + ' 人的实际记录');
        onSaved?.();
      } else tell('已更新 ' + action.items.length + ' 项队伍执行状态');
    } catch (e) {
      warn(e instanceof Error ? e.message : '保存失败，请重试');
    } finally {
      wait(false);
    }
  }
  function confirmItems(list: TeamPlanSession[], status: 'executed' | 'cancelled' | null) {
    const reason = status === 'cancelled' ? prompt('取消训练的原因')?.trim() : undefined;
    if (status === 'cancelled' && !reason) return;
    void submit({
      kind: 'check',
      items: list.map((s) => ({ sessionId: s.id, revision: check(s)?.revision ?? 0 })),
      status,
      reason,
    });
  }
  function fill(all = false) {
    const next = { ...draft };
    for (const a of all || !selected.length ? available : selected) {
      const target = resolveTeamPlanSessions(plan, a.id).find((s) => s.id === active)!;
      const d = next[a.id] ?? empty;
      if (d.status === '未参加') continue;
      next[a.id] = {
        ...d,
        duration: d.duration || String(target.durationMin ?? ''),
        distance: d.distance || String(target.distanceKm ?? ''),
      };
    }
    set(next);
  }
  const feedback = error ? <span role="alert">{error}</span> : <span role="status">{notice}</span>;
  const blocked =
    session &&
    (session.date > data.today
      ? '尚未到训练日期'
      : state(session) === 'cancelled'
        ? '该项训练已取消'
        : plan.publishedAt &&
            session.date <
              new Date(plan.publishedAt).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
          ? '训练当日此版本尚未发布，无法关联个人记录'
          : '');
  const empty: Draft = { status: '完成', note: '', duration: '', distance: '', rpe: '' };
  return (
    <>
      <div className="week-plan-actions actual-summary">
        <strong>计划 {sessions.length} 项</strong>
        <span>已实施 {sessions.filter((s) => state(s) === 'executed').length} 项</span>
        <span>
          已登记 {new Set(records.map((r) => r.athleteId)).size} / {data.athletes.length} 人
        </span>
        {!session && feedback}
        <button
          type="button"
          className="secondary-button"
          hidden={!!athleteId}
          disabled={busy || !pending.length}
          onClick={() => {
            if (confirm('确认本周截至今日的 ' + pending.length + ' 项待确认训练均已组织实施？'))
              confirmItems(pending, 'executed');
          }}
        >
          <CheckCheck size={16} aria-hidden />
          全组确认实施（{pending.length}）
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={busy}
          onClick={() => change((pending[0] ?? sessions[0]).id)}
        >
          <ClipboardList size={16} aria-hidden />
          {athleteId ? '录入实际' : '批量录入实际'}
        </button>
      </div>
      {session && (
        <TemplatePreviewDialog
          title="实际完成"
          subtitle={plan.team}
          className="actual-dialog"
          busy={busy}
          onClose={() => change('')}
          closeLabel="关闭"
          footer={
            <>
              {feedback}
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => change('')}
              >
                返回
              </button>
              <button
                type="submit"
                form="actual-form"
                className="primary-button"
                disabled={busy || !!blocked || !selected.length}
              >
                <Save size={16} aria-hidden />
                保存实际（{selected.length}）
              </button>
            </>
          }
        >
          <form
            id="actual-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (busy || blocked || !selected.length) return;
              try {
                const num = (v: string) => (v === '' ? null : Number(v));
                void submit({
                  kind: 'save',
                  sessionId: active,
                  rows: selected.map(({ id, name }) => ({
                    athleteId: id,
                    status: draft[id].status,
                    note: draft[id].note,
                    duration: num(draft[id].duration),
                    distance: num(draft[id].distance),
                    rpe: num(draft[id].rpe),
                    ...(ergSession && draft[id].erg
                      ? { ergResult: parseErgDraft(draft[id].erg!, name) }
                      : {}),
                  })),
                });
              } catch (e) {
                warn(e instanceof Error ? e.message : '请核对测功仪成绩');
              }
            }}
          >
            <fieldset disabled={busy}>
              <select aria-label="训练项目" value={active} onChange={(e) => change(e.target.value)}>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.date} ·{' '}
                    {planWeekPeriods.find((p) => p.code === planWeekPeriod(s.period))?.label ??
                      s.period}{' '}
                    · {s.content} · {statusText[state(s)]}
                  </option>
                ))}
              </select>
              <PlanSession session={session} />
              <div className="week-plan-actions">
                <strong>队伍 · {statusText[state(session)]}</strong>
                {check(session)?.reason}
                {state(session) === 'pending' ? (
                  <>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={session.date > data.today}
                      onClick={() => confirmItems([session], 'executed')}
                    >
                      确认实施
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={dirty}
                      onClick={() => confirmItems([session], 'cancelled')}
                    >
                      取消训练
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => confirmItems([session], null)}
                  >
                    撤销确认
                  </button>
                )}
              </div>
              <div className="week-plan-actions">
                <strong>
                  个人记录 {data.athletes.length - available.length} / {data.athletes.length}
                </strong>
                {blocked ? (
                  <span>{blocked}</span>
                ) : (
                  <>
                    <label>
                      <input
                        type="checkbox"
                        checked={!!available.length && selected.length === available.length}
                        disabled={!available.length}
                        onChange={(e) =>
                          set(
                            e.target.checked
                              ? Object.fromEntries(
                                  available.map((a) => [a.id, draft[a.id] ?? empty])
                                )
                              : {}
                          )
                        }
                      />
                      全选未录入
                    </label>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={!available.length}
                      onClick={() => fill()}
                    >
                      <Copy size={16} aria-hidden />
                      应用计划
                    </button>
                    <button
                      type="button"
                      className="primary-button"
                      disabled={!available.length}
                      onClick={() => fill(true)}
                    >
                      {athleteId ? '按计划完成' : '全组按计划完成'}
                    </button>
                  </>
                )}
              </div>
              <div className="actual-row actual-head">
                <strong>运动员</strong>
                <span>完成情况</span>
                {keys.map((k) => (
                  <span key={k}>{labels[k]}</span>
                ))}
                <span>备注</span>
              </div>
              {data.athletes.map(({ id, name }) => {
                const existing = saved.filter((r) => r.athleteId === id);
                if (existing.length)
                  return existing.map((r, i) => (
                    <div key={id + '-' + i} className="actual-row">
                      <span>{name}</span>
                      <span>{r.status ?? '已录'}</span>
                      {keys.map((k) => (
                        <span key={k}>{r[k] ?? '—'}</span>
                      ))}
                      <span>{r.note}</span>
                    </div>
                  ));
                return (
                  <Fragment key={id}>
                  <div className="actual-row">
                    <label>
                      <input
                        type="checkbox"
                        disabled={!!blocked}
                        checked={!!draft[id]}
                        onChange={(e) => {
                          const next = { ...draft };
                          if (e.target.checked) next[id] = empty;
                          else delete next[id];
                          set(next);
                        }}
                      />
                      {name}
                    </label>
                    <select
                      aria-label={name + '完成情况'}
                      disabled={!!blocked}
                      value={draft[id]?.status ?? ''}
                      onChange={(e) => {
                        const status = e.target.value as Draft['status'];
                        const next = { ...draft };
                        if (!status) delete next[id];
                        else
                          next[id] = {
                            ...empty,
                            ...draft[id],
                            status,
                            ...(status === '未参加'
                              ? { duration: '', distance: '', rpe: '', erg: undefined }
                              : {}),
                          };
                        set(next);
                      }}
                    >
                      <option value="">待录入</option>
                      <option>完成</option>
                      <option>部分完成</option>
                      <option>未参加</option>
                    </select>
                    {keys.map((k) => (
                      <input
                        key={k}
                        aria-label={name + labels[k]}
                        type="number"
                        min={0}
                        max={{ duration: 1440, distance: 500, rpe: 10 }[k]}
                        step="any"
                        disabled={!!blocked || draft[id]?.status === '未参加'}
                        placeholder="—"
                        value={draft[id]?.[k] ?? ''}
                        onChange={(e) =>
                          set({ ...draft, [id]: { ...empty, ...draft[id], [k]: e.target.value } })
                        }
                      />
                    ))}
                    <input
                      type="text"
                      maxLength={300}
                      aria-label={name + '备注'}
                      disabled={!!blocked}
                      value={draft[id]?.note ?? ''}
                      onChange={(e) =>
                        set({ ...draft, [id]: { ...empty, ...draft[id], note: e.target.value } })
                      }
                    />
                  </div>
                  {ergSession && draft[id] && draft[id].status !== '未参加' && (
                    <div className="actual-erg-row">
                      <button
                        type="button"
                        className="secondary-button"
                        disabled={!!blocked}
                        onClick={() => setErgOpen({ ...ergOpen, [id]: !ergOpen[id] })}
                      >
                        {ergOpen[id] ? '收起' : '填写'} {name} 测功仪成绩
                        {draft[id].erg ? ' · 已填' : ''}
                      </button>
                      {ergOpen[id] && (
                        <ErgResultForm
                          label={name}
                          value={draft[id].erg ?? emptyErgDraft()}
                          onChange={(erg) =>
                            set({ ...draft, [id]: { ...empty, ...draft[id], erg } })
                          }
                        />
                      )}
                    </div>
                  )}
                  </Fragment>
                );
              })}
            </fieldset>
          </form>
        </TemplatePreviewDialog>
      )}
    </>
  );
}
