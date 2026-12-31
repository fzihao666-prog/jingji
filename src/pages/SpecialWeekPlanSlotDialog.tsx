import {ErgComposer,partTitle} from './ErgComposer';
import {ergPlan} from '../../shared/erg-plan';
import { Check, Coffee, Copy, History, Plus, Star } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api';
import { PlanFormPicker, applyForm } from './PlanFormPicker';
import { rollup } from '../../shared/plan-detail';
import { PlanPartInputs } from './PlanPartInputs';
import { weightMode, setWeightMode } from './plan-presets';
import type { PlanLibrary, TeamPlanSession as Session } from '../../shared/team-plan';
import {
  newWeekSession,
  planWeekRpeOptions,
  planWeekSlotLabel,
  planWeekPeriod,
  weekDate,
  weekStart,
  planWeekSlotKey,
  type PlanWeekPeriod,
  type PlanWeekSlot,
} from '../../shared/team-plan-week';
import { TemplatePreviewDialog } from '../components/TemplatePreviewDialog';
import { PlanSession } from './PlanSession';
import { activePlan } from './plan-session-text';
import { categories, choices, withErgPart, makePart, presetOf, summarize } from './plan-presets';
import './SlotEditor.css';

type Props = {
  library?: PlanLibrary;
  teamId?: number;
  teamName?: string;
  project?: string;
  onLibrary?: (v: PlanLibrary) => void;
  title: string;
  date: string;
  period: PlanWeekPeriod;
  sessions: Session[];
  status?: PlanWeekSlot;
  onClose: () => void;
  onSave?: (sessions: Session[], status?: 'rest') => void;
};
export function WeekPlanSessionDetails({ session }: { session: Session }) {
  return (
    <article className="week-plan-lesson">
      <PlanSession session={session} />
    </article>
  );
}
export function SpecialWeekPlanSlotDialog({
  library,
  teamId,
  teamName,
  project = '',
  onLibrary,
  title,
  date,
  period,
  sessions,
  status,
  onClose,
  onSave,
}: Props) {
  const [partId,selectPart]=useState('');
  const [customIds, setCustomIds] = useState<string[]>([]);
  const [initial] = useState(() => sessions.map(withErgPart));
  const [draft, set] = useState(initial),
    [rest, setRest] = useState(status === 'rest'),
    [pick, choose] = useState(!sessions.length && status !== 'rest');
  const [active, open] = useState(sessions[0]?.id ?? ''),
    [query, search] = useState(''),
    [tab, filter] = useState('');
  const [error, warn] = useState(''),
    [busy, wait] = useState(false);
  const forms = library?.forms ?? [];
  const lower = query.trim().toLowerCase();
  const matches = (s: string) => s.toLowerCase().includes(lower);
  function fresh() {
    return newWeekSession(crypto.randomUUID(), date, period);
  }
  function copy(s: Session) {
    const { statsSource, ...source } = s;
    return {
      ...structuredClone(source),
      id: crypto.randomUUID(),
      date,
      period,
      items: s.items?.map((p) => ({ ...structuredClone(p), id: crypto.randomUUID() })),
    };
  }
  function append(...add: Session[]) {
    set([...draft, ...add.map(withErgPart)]);
    open(add[0].id);
    choose(false);
    setRest(false);
    warn('');
    requestAnimationFrame(() =>
      document
        .getElementById('slot-' + add[0].id)
        ?.querySelector<HTMLInputElement>('.slot-grid input')
        ?.focus()
    );
  }
  function change(s: Session, patch: Partial<Session>) {
    set((old) => old.map((row) => (row === s ? rollup(withErgPart({ ...s, ...patch }), s) : row)));
    warn('');
  }
  function move(i: number, j: number) {
    const next = [...draft];
    next.splice(j, 0, ...next.splice(i, 1));
    set(next);
  }
  async function previous() {
    if (!teamId) return;
    wait(true);
    warn('');
    try {
      const day = weekDate(date, -7);
      const plan = activePlan(
        (await api.teamPlanWeek({ project, teamId, week: weekStart(day) })).plans
      );
      if (plan?.status !== 'published') throw Error('上周没有可复制的已生效计划。');
      const lessons = plan.data.sessions.filter(
        (s) => s.date === day && planWeekPeriod(s.period) === period
      );
      if (lessons.length) append(...lessons.map(copy));
      else if (!draft.length && plan.data.week?.slots[planWeekSlotKey(day, period)] === 'rest') {
        setRest(true);
        choose(false);
      } else throw Error('上周该时段没有训练项目。');
    } catch (e) {
      warn(e instanceof Error ? e.message : '无法读取上周计划');
    } finally {
      wait(false);
    }
  }
  function save() {
    if (rest) {
      onSave?.([], 'rest');
      return;
    }
    for (const s of draft) {
      const bad = s.items?.find(
        (p) =>
          !p.title.trim() ||
          (p.ergMode && !ergPlan(p).valid) ||
          (p.minutesPerGroup != null && !p.groups) ||
          p.fields?.some((f) => !f.name.trim()) ||
          p.setChanges?.some((v) => v.order > (p.groups ?? 0))
      );
      if (
        !s.content.trim() ||
        bad ||
        (s.durationMin ?? 0) > 100000 ||
        (s.distanceKm ?? 0) > 100000
      ) {
        open(s.id);
        choose(false);
        warn(
          !s.content.trim()
            ? '请填写训练项目名称'
            : bad
              ? '请检查子项名称、距离、时长和组数（测功仪最多 100 段）'
              : '时长或距离超过可填范围'
        );
        return;
      }
    }
    onSave?.(draft);
  }
  const minutes = draft.flatMap((s) => (s.durationMin == null ? [] : [s.durationMin]));
  const summary = rest
    ? '休息'
    : !draft.length
      ? '未安排'
      : draft.length +
        ' 项训练' +
        (minutes.length
          ? ' · ' + Number(minutes.reduce((a, b) => a + b, 0).toFixed(6)) + ' 分钟'
          : '') +
        (minutes.length && minutes.length < draft.length ? '（部分未填）' : '');
  function cancel() {
    if (
      !onSave ||
      (draft === initial && rest === (status === 'rest')) ||
      confirm('放弃本时段的修改吗？')
    )
      onClose();
  }
  const current=draft.find(item=>item.id===active);
  const composing=!pick&&!rest&&current&&presetOf(current).name==='测功仪'?current:undefined;
  const chosen=composing?.items?.find(item=>item.id===partId)??composing?.items?.[0];
  if (!onSave)
    return (
      <TemplatePreviewDialog title={title} busy={false} closeLabel="关闭" onClose={onClose}>
        {sessions.length ? (
          sessions.map((s) => <WeekPlanSessionDetails key={s.id} session={s} />)
        ) : (
          <p>{planWeekSlotLabel(status)}</p>
        )}
      </TemplatePreviewDialog>
    );
  return (
    <TemplatePreviewDialog
      className={composing?'slot-editor erg-composer':'slot-editor'}
      title={composing?'编排测功仪训练':title}
      headingArt={composing&&library&&teamId&&onLibrary?<PlanFormPicker item={composing} library={library} teamId={teamId} project={project} onLibrary={onLibrary} onApply={form=>append(applyForm(fresh(),form))}/>:undefined}
      subtitle={composing?[title,teamName].filter(Boolean).join(' · '):teamName && teamName + ' · 全队计划'}
      busy={busy}
      footerClose
      onClose={cancel}
      footer={
        <>
          <strong aria-live="polite">{composing?'本课合计　'+(composing.distanceKm!=null?Math.round(composing.distanceKm*1000).toLocaleString('en-US')+' 米':summary):summary}</strong>
          {error && <span role="alert">{error}</span>}
          {pick && draft.length > 0 ? (
            <button
              className="secondary-button"
              type="button"
              disabled={busy}
              onClick={() => choose(false)}
            >
              返回已选项目
            </button>
          ) : (
            <button
              className="secondary-button"
              type="button"
              disabled={busy}
              onClick={() => {
                setRest(!rest);
                choose(rest && !draft.length);
                warn('');
              }}
            >
              <Coffee size={16} aria-hidden />
              {rest ? '取消休息' : '安排休息'}
            </button>
          )}
          <button type="button" className="secondary-button" disabled={busy} onClick={cancel}>
            取消
          </button>
          {!pick && (
            <button type="submit" form="slot-edit" className="primary-button" disabled={busy}>
              <Check size={16} aria-hidden />
              应用到周表
            </button>
          )}
        </>
      }
    >
      <form
        id="slot-edit"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && !pick) save();
        }}
      >
        {pick ? (
          <fieldset disabled={busy} className="slot-picker">
            <div className="slot-actions">
              <h3>选择训练项目</h3>
              <input
                type="search"
                aria-label="搜索项目或动作"
                placeholder="搜索项目或动作"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </div>
            <div className="slot-actions">
              {Object.entries({ '': '全部', ...categories }).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  className="secondary-button"
                  aria-pressed={tab === v}
                  onClick={() => filter(v)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="slot-cards">
              {choices(project)
                .filter(
                  (c) =>
                    c.name === '自定义项目' ||
                    ((!tab || c.category === tab) &&
                      matches([categories[c.category], c.name, c.tags, c.hint].join(' ')))
                )
                .map((c) => {
                  const custom = c.name === '自定义项目';
                  const category = custom && tab ? (tab as Session['category']) : c.category;
                  const preferred = forms.find(
                    (f) =>
                      f.isDefault && f.session.category === category && f.session.content === c.name
                  );
                  return (
                    <button
                      type="button"
                      key={c.name}
                      className="secondary-button"
                      data-kind={category}
                      onClick={() => {
                        const s = { ...fresh(), category, content: custom ? query.trim() : c.name };
                        if (custom) setCustomIds((ids) => [...ids, s.id]);
                        const part = makePart(s);
                        if (query.trim() && c.tags.split(' ').includes(query.trim()))
                          part.title = query.trim();
                        append(
                          preferred
                            ? applyForm(s, preferred)
                            : { ...s, items: custom ? [] : [part] }
                        );
                      }}
                    >
                      <c.icon size={16} aria-hidden />
                      <span>
                        {c.name}
                        <small>{preferred ? '★ ' + preferred.name : c.hint}</small>
                      </span>
                    </button>
                  );
                })}
            </div>
            <h3>快捷套用</h3>
            <div className="slot-cards quick">
              {teamId && (
                <button type="button" className="secondary-button" onClick={() => void previous()}>
                  <History size={16} aria-hidden />
                  复制上周同时段
                </button>
              )}
              {forms
                .filter(
                  (f) =>
                    (!tab || tab === f.session.category) &&
                    matches(
                      [
                        f.name,
                        categories[f.session.category],
                        f.session.content,
                        ...(f.session.items?.map((p) => p.title) ?? []),
                      ].join(' ')
                    )
                )
                .map((f) => (
                  <button
                    type="button"
                    className="secondary-button"
                    key={f.name}
                    onClick={() => append(applyForm(fresh(), f))}
                  >
                    <Star size={16} aria-hidden />
                    <span>
                      {f.name}
                      <small>
                        {f.isDefault ? '小队默认 · ' : ''}
                        {f.session.content}
                      </small>
                    </span>
                  </button>
                ))}
            </div>
          </fieldset>
        ) : rest ? (
          <p>本时段休息{draft.length ? '，应用后将移除本时段训练。' : ''}</p>
        ) : (
          <div className="slot-work">
            <aside className="slot-rail" aria-label="本时段训练">
              <h3>{composing?'本课训练顺序':'本时段训练'}</h3>
              {composing&&<>
              {composing.items?.map((item,i)=><button key={item.id} type="button" className="erg-stage" aria-pressed={chosen===item} onClick={()=>selectPart(item.id)}>
                {partTitle(item,i)}<small>{ergPlan(item).valid?ergPlan(item).label:'待填写'}</small>
              </button>)}
              <button type="button" className="erg-add" disabled={(composing.items?.length??0)>=50} onClick={()=>{
                const part=makePart(composing);change(composing,{items:[...composing.items??[],part]});selectPart(part.id)
              }}>＋ 添加子项</button>
              </>}
              {draft.map((row) => {
                if(row===composing)return null;
                const Icon = presetOf(row).icon;
                return (
                  <button
                    type="button"
                    className="secondary-button slot-link"
                    aria-pressed={row.id === active}
                    data-kind={row.category}
                    key={row.id}
                    onClick={() => {
                      open(row.id);
                      warn('');
                    }}
                  >
                    <Icon size={16} aria-hidden />
                    <span>
                      {row.content || '新项目'}
                      <small>{summarize(row) || '待填写'}</small>
                    </span>
                  </button>
                );
              })}
              <button
                type="button"
                className="secondary-button slot-add"
                onClick={() => {
                  choose(true);
                  search('');
                  filter('');
                  warn('');
                }}
              >
                <Plus size={16} aria-hidden />
                添加训练项目
              </button>
            </aside>
            {draft.map((s, i) => {
              if (active !== s.id) return null;
              const parts = s.items ?? [],
                preset = presetOf(s),
                erg = preset.name === '测功仪';
              const { weight, split } = weightMode(s);
              const hasDuration = parts.some((p) => p.durationMin != null);
              const showDistance =
                !parts.some((p) => p.distanceKm != null) &&
                (s.distanceKm != null || (!parts.length && s.category === 'special'));
              function insert(index: number, duplicate = false) {
                const part = duplicate
                  ? { ...structuredClone(parts[index]), id: crypto.randomUUID() }
                  : makePart(s);
                const next = parts.slice();
                next.splice(index + 1, 0, part);
                change(s, { items: next });
                if(erg)selectPart(part.id);
                requestAnimationFrame(() =>
                  document
                    .getElementById('part-' + part.id)
                    ?.querySelector('input')
                    ?.focus()
                );
              }
              return (
                <article
                  key={s.id}
                  className="slot-entry"
                  id={'slot-' + s.id}
                  data-kind={s.category}
                >
                  {erg&&chosen&&<ErgComposer key={chosen.id} session={s} part={chosen} change={next=>change(s,{items:parts.map(item=>item===chosen?next:item)})} addGroup={()=>insert(parts.indexOf(chosen),true)}/>}
                  {erg&&<details className="erg-management"><summary>子项和课次设置</summary>
                  <div className="slot-actions">
                  <button type="button" onClick={()=>insert(parts.indexOf(chosen!),true)} disabled={parts.length>=50}>复制子项</button>
                  {parts.length>1&&<button type="button" onClick={()=>change(s,{items:parts.filter(item=>item!==chosen)})}>删除子项</button>}
                  </div></details>}
                  <div className="slot-actions slot-title">
                    <span>{categories[s.category]}</span>
                    {customIds.includes(s.id) || !s.content.trim() ? (
                      <input
                        className="slot-custom-title"
                        aria-label="训练项目名称"
                        placeholder="填写项目名称"
                        maxLength={4000}
                        value={s.content}
                        onChange={(e) => change(s, { content: e.target.value })}
                      />
                    ) : (
                      <h3>{s.content}</h3>
                    )}
                    <div className="slot-actions slot-inline-actions">
                      <button
                        type="button"
                        className="secondary-button slot-text"
                        onClick={() => append(copy(s))}
                      >
                        复制项目
                      </button>
                      {i > 0 && (
                        <button
                          type="button"
                          className="secondary-button slot-text"
                          onClick={() => move(i, i - 1)}
                        >
                          ↑ 上移
                        </button>
                      )}
                      {i < draft.length - 1 && (
                        <button
                          type="button"
                          className="secondary-button slot-text"
                          onClick={() => move(i, i + 1)}
                        >
                          ↓ 下移
                        </button>
                      )}
                      <button
                        type="button"
                        className="secondary-button slot-text danger-button"
                        onClick={() => {
                          set(draft.filter((row) => row !== s));
                          open(draft[i + 1]?.id ?? draft[i - 1]?.id ?? '');
                          if (draft.length === 1) choose(true);
                        }}
                      >
                        移除
                      </button>
                    </div>
                  </div>
                  {!erg && library && teamId && onLibrary && (
                    <PlanFormPicker
                      key={s.id}
                      item={s}
                      library={library}
                      teamId={teamId}
                      project={project}
                      onLibrary={onLibrary}
                      onApply={(form) => append(applyForm(fresh(), form))}
                    />
                  )}
                  <div className={erg ? 'slot-erg' : 'slot-table'}>
                    {!erg && parts.length > 0 && (
                      <div className="slot-actions slot-caption">
                        <strong>{s.category === 'physical' ? '训练动作' : '训练子项'}</strong>
                        <small>共 {parts.length} 项</small>
                        {weight && (
                          <div
                            className="slot-weight-mode"
                            role="group"
                            aria-label={weight + '设置'}
                          >
                            <span>{weight}</span>
                            {[false, true].map((separate) => (
                              <button
                                type="button"
                                className="secondary-button"
                                key={String(separate)}
                                aria-pressed={split === separate}
                                onClick={() => {
                                  if (
                                    !separate &&
                                    parts.some((p) =>
                                      p.fields?.some(
                                        (f) =>
                                          f.name === weight &&
                                          f.byGender &&
                                          f.byGender.male !== f.byGender.female
                                      )
                                    ) &&
                                    !window.confirm(
                                      '切换为全队统一将替换已填写的男女差异，继续吗？'
                                    )
                                  )
                                    return;
                                  change(s, {
                                    items: parts.map((p) => setWeightMode(s, p, separate)),
                                  });
                                }}
                              >
                                {separate ? '男女分别设置' : '全队统一'}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    {!erg && parts.map((p, j) => (
                      <PlanPartInputs
                        key={p.id}
                        index={j}
                        session={s}
                        part={p}
                        duplicate={() => insert(j, true)}
                        remove={() => change(s, { items: parts.filter((x) => x !== p) })}
                        change={(next) =>
                          change(s, { items: parts.map((x) => (x === p ? next : x)) })
                        }
                      />
                    ))}
                  </div>
                  <div className="slot-actions slot-bottom">
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={parts.length >= 50}
                      onClick={() => insert(parts.length - 1)}
                    >
                      <Plus size={16} aria-hidden />
                      {erg ? '添加下一子项' : s.category === 'physical' ? '添加动作' : '添加子项'}
                    </button>
                  </div>
                  <div className="slot-plan-fields">
                    <label>
                      {hasDuration ? '合计用时（分钟）' : '计划用时（分钟）'}
                      <input
                        type="number"
                        min="0"
                        max="100000"
                        step="any"
                        placeholder="选填"
                        readOnly={hasDuration}
                        value={s.durationMin ?? ''}
                        onChange={(e) =>
                          change(s, {
                            durationMin: e.target.value === '' ? null : e.target.valueAsNumber,
                          })
                        }
                      />
                    </label>
                    {showDistance && (
                      <label>
                        计划距离（公里）
                        <input
                          type="number"
                          min="0"
                          max="100000"
                          step="any"
                          placeholder="选填"
                          value={s.distanceKm ?? ''}
                          onChange={(e) =>
                            change(s, {
                              distanceKm: e.target.value === '' ? null : e.target.valueAsNumber,
                            })
                          }
                        />
                      </label>
                    )}
                    <label>
                      计划强度 RPE
                      <select
                        value={s.intensity}
                        onChange={(e) =>
                          change(s, { intensity: e.target.value, intensitySystem: undefined })
                        }
                      >
                        <option value="">选填</option>
                        {s.intensity &&
                          !planWeekRpeOptions.some((o) => o.value === s.intensity) && (
                            <option>{s.intensity}</option>
                          )}
                        {planWeekRpeOptions.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="slot-notes">
                      训练备注
                      <textarea
                        rows={1}
                        maxLength={4000}
                        placeholder="选填"
                        value={s.notes}
                        onChange={(e) => change(s, { notes: e.target.value })}
                      />
                    </label>
                  </div>
                  <div className="slot-actions slot-total">
                    <span>本项目合计</span>
                    <strong>{summarize(s) || '—'}</strong>
                  </div>
                </article>
              );
            })}
            {!draft.length && <p>未安排训练</p>}
          </div>
        )}
      </form>
    </TemplatePreviewDialog>
  );
}
