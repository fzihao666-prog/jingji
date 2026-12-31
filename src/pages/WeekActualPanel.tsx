import {sessionQuantityRequirement} from '../../shared/sport-rules';
import {ergPlan} from '../../shared/erg-plan';
import {partTitle} from "./ErgComposer";
import {PlannedErgGrid,rowState,savedDraft, importedCells,plannedResults,type GridDraft} from './PlannedErgGrid';
import { ErgExcelImport } from '../components/ErgExcelImport';
import { useRef as useImportRef } from 'react';
import { Fragment, useMemo, useEffect, useState } from 'react';
import { CheckCheck, ClipboardList, Copy, FileUp, Save } from 'lucide-react';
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
type Draft = GridDraft & {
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
  const [tools,showTools]=useState(false);
  const [more,showMore]=useState(false);
  const [search,filter]=useState('');
  const [partId,choosePart]=useState("");
  const [marked,mark]=useState<Set<number>>(new Set());
  function toggleRows(ids:number[],checked:boolean){
    mark(previous=>{
      const next=new Set(previous);
      for(const id of ids) checked?next.add(id):next.delete(id);
      return next;
    });
  }
  const [checkDuration,validateDuration]=useState(false);
  const [pendingImport, setPendingImport] = useState(0);
  const imported = useImportRef(new Set<number|string>());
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
  const parts=ergSession?session?.items??[]:[];
  const grid=parts.length>0&&parts.every(item=>ergPlan(item).valid);
  const current=parts.find(p=>p.id===partId)??parts[0];
  const saved = records.filter((r) => r.sessionId === active);
  const available = data.athletes.filter((a) => !saved.some((r) => r.athleteId === a.id));
  const visible = data.athletes.filter(a=>pendingImport||a.name.includes(search.trim()));
  const candidates = available.filter(a=>visible.includes(a));
  const chosen = candidates.filter(a=>marked.has(a.id));
  const selected = available.filter(a=>draft[a.id] && (!grid||marked.has(a.id)));
  const missingDuration=new Set(grid?selected.filter(({id})=>{
    const row=draft[id];
    if(row.status==='未参加')return false;
    const target=resolveTeamPlanSessions(plan,id).find(s=>s.id===active);
    return row.duration.trim()?!(Number(row.duration)>0&&Number(row.duration)<=1440):
      sessionQuantityRequirement(plan.project,target?.activityCode)==='duration';
  }).map(a=>a.id):[]);
  const durationErrors=checkDuration?missingDuration:new Set<number>();
  const states = grid ? [
    ...saved.map(record => rowState(current, savedDraft(record, current))),
    ...available.filter(a => draft[a.id]).map(a => rowState(current, draft[a.id])),
  ] : [];
  const unresolved=grid&&selected.some(a=>parts.some(part=>rowState(part,draft[a.id])==='待核对'));
  const metric=(name:string)=>current?.fields?.find(f=>f.name===name)?.value;
  const dirty = pendingImport > 0 || Object.values(draft).some((row) => Object.values(row).some(Boolean));
  const change = (id: string) => {
    if (busy || (dirty && !confirm('放弃未保存的实际记录？'))) return;
    mark(new Set());
    validateDuration(false);
    choosePart(""); filter("");showTools(false);
    select(id);
    setPendingImport(0);
    imported.current.clear();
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
        const submitted=new Set(action.rows.map(row=>row.athleteId));
        set(previous=>Object.fromEntries(Object.entries(previous).filter(([id])=>!submitted.has(Number(id)))));
        mark(new Set());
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
    const targets=grid?(all?candidates:chosen):all||!selected.length?available:selected;
    if(grid)toggleRows(targets.map(a=>a.id),true);
    for (const a of targets) {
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
  const feedback = durationErrors.size?<button type="button" className="duration-prompt" onClick={locateDuration}>{durationErrors.size} 人需填写课次时长（分钟） · 定位</button>:error ? <span role="alert">{error}</span> : <span role="status">{notice}</span>;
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
  function locateDuration(){
    showMore(true);
    filter('');
    requestAnimationFrame(()=>{
      const input=document.querySelector<HTMLInputElement>('#actual-form input[data-field="duration"][aria-invalid="true"]');
      input?.scrollIntoView({block:'center',inline:'center'});
      input?.focus({preventScroll:true});
    });
  }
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
          title="录入实际完成"
          subtitle={grid?[session.date,session.period,plan.team,statusText[state(session)]].join(' · '):plan.team}
          headingArt={grid?<div className="erg-tools">
            <button type="button" aria-expanded={tools} onClick={()=>showTools(!tools)}>
              {tools ? '收起批量操作 ⌃' : '批量操作 ﹀'}
            </button>
            <button
              type="button"
              aria-expanded={more}
              title="距离、用时、配速、心率、功率、实际 RPE 和备注"
              onClick={() => showMore(!more)}
            >
              {more ? '收起详细指标 ⌃' : '展开详细指标 ﹀'}
            </button>
            {!blocked && (
              <button
                className="primary-button export-excel-button"
                type="button"
                disabled={!!pendingImport || busy}
                onClick={() => document.querySelector<HTMLInputElement>('#actual-form input[type=file]')?.click()}
              >
                <FileUp size={16} aria-hidden />
                导入 Excel
              </button>
            )}
          </div>:undefined}
          className={grid?'actual-dialog actual-grid':'actual-dialog'}
          busy={busy}
          onClose={() => change('')}
          closeLabel={grid?null:"关闭"}
          footer={
            <>
              {grid&&<div className="erg-count">已选 {marked.size} 人　·　本项已录齐 {states.filter(v=>v==='已完成').length} 人　<span>待核对 {states.filter(v=>v==='待核对').length} 人</span>　蓝色为已录组次均值</div>}
              {feedback}
              {grid&&<small>回车换人　·　Tab 换列</small>}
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
                disabled={busy || !!blocked || !selected.length || unresolved || pendingImport > 0}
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
              if (busy || blocked || pendingImport || unresolved || !selected.length) return;
              try {
                if(grid){
                  validateDuration(true);
                  if(missingDuration.size){locateDuration();return;}
                }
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
                    ...(grid ? plannedResults(parts,draft[id],name) : ergSession && draft[id].erg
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
              <div className={grid ? 'erg-batch' : undefined} hidden={grid && !tools}>
              <select aria-label="训练项目" value={active} onChange={(e) => change(e.target.value)}>
                {sessions.map((s) => {
                  const sameSlot = sessions.filter(item =>
                    item.date === s.date && planWeekPeriod(item.period) === planWeekPeriod(s.period)
                  );
                  return (
                  <option key={s.id} value={s.id}>
                    {s.date} ·{' '}
                    {planWeekPeriods.find((p) => p.code === planWeekPeriod(s.period))?.label ??
                      s.period}{' '}
                    · {s.content}{sameSlot.length > 1 && '（第' + (sameSlot.indexOf(s) + 1) + '项）'} · {statusText[state(s)]}
                  </option>
                  );
                })}
              </select>
              {!grid && <PlanSession session={session} />}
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
                    {grid ? <>
                      <strong>已选 {chosen.length}/{candidates.length}</strong>
                      <button type="button" className="secondary-button" disabled={!candidates.length}
                        onClick={()=>toggleRows(candidates.map(a=>a.id),chosen.length!==candidates.length)}>
                        {chosen.length===candidates.length&&chosen.length?'取消全选':search?'全选搜索结果':'全选未录入'}
                      </button>
                      <button type="button" className="secondary-button" disabled={!chosen.length}
                        onClick={()=>fill()}>应用计划（{chosen.length}）</button>
                      <button type="button" className="secondary-button" disabled={!chosen.length}
                        onClick={()=>{
                          if(chosen.some(a=>draft[a.id])&&!confirm('将选中人员标记为未参加并清除这些人的训练成绩？'))return;
                          const next={...draft};
                          for(const a of chosen)next[a.id]={...empty,status:'未参加',note:draft[a.id]?.note??''};
                          set(next);
                        }}>标记未参加</button>
                    </> : <><label>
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
                    </button></>}
                    <button
                      type="button"
                      className="primary-button"
                      disabled={grid?!candidates.length:!available.length}
                      onClick={() => fill(true)}
                    >
                      {athleteId ? '按计划完成' : grid&&search?'搜索结果按计划完成':'全组按计划完成'}
                    </button>
                  </>
                )}
              </div>
              </div>
              {grid&&blocked&&<span>{blocked}</span>}
              {grid&&<div className="erg-part-selector">{parts.map((part,i)=><button key={part.id} className={current===part?'primary-button':'secondary-button'} type="button" disabled={!!pendingImport} onClick={()=>choosePart(part.id)}>{part!==current&&selected.some(a=>rowState(part,draft[a.id])==='待核对')?'待核对 · ':''}{partTitle(part,i)}　{ergPlan(part).label.split(' 间歇')[0]}</button>)}
              <small>{[ergPlan(current).restSeconds!=null?'组间歇 '+ergPlan(current).restSeconds+' 秒':'',metric('桨频')&&'目标桨频 '+metric('桨频')+' 次/分',metric('目标成绩')&&'目标用时 '+metric('目标成绩')].filter(Boolean).join('　·　')}</small>
              <input aria-label="搜索运动员" type="search" placeholder="搜索运动员" value={search} onChange={e=>filter(e.target.value)}/></div>}
              <ErgExcelImport hidden={!ergSession || !!blocked} key={session.id+':'+(current?.id??'')} people={data.athletes} disabled={busy} onPending={setPendingImport}
                eligible={record => record.date === session.date}
                apply={(record, id, replace) => {
                  if (record.date !== session.date) return '日期与当前课次不符';
                  const target = resolveTeamPlanSessions(plan, id).find(item => item.id === session.id);
                  if(grid){
                    if(!available.some(a=>a.id===id))return '该运动员已有保存记录';
                    const item=target?.items?.find(p=>p.id===current.id);
                    const values=item&&importedCells(item,record);
                    if(!values)return '与所选子项距离、组数或间歇不符';
                    const key=id+':'+current.id;
                    if(!replace&&(draft[id]?.status==='未参加'||draft[id]?.parts?.[current.id]||imported.current.has(key)))return '已有录入草稿';
                    toggleRows([id],true);
                    imported.current.add(key);
                    set(previous=>({...previous,[id]:{...empty,...previous[id],status:'完成',parts:{...previous[id]?.parts,[current.id]:values}}}));
                    return;
                  }
                  if (!target?.items?.some(item => item.metres === record.metres && item.groups === record.groups))
                    return '单组距离或组数与当前课次不符';
                  if (!available.some(athlete => athlete.id === id)) return '该运动员已有保存记录';
                  if (record.splits.length !== record.groups || record.splits.some(split => split.seconds == null))
                    return '缺少完整用时，请手动录入';
                  if (!replace && (draft[id] || imported.current.has(id))) return '已有录入草稿';
                  const time = record.splits.reduce((sum, split) => sum + split.seconds!, 0);
                  const distance = record.metres * record.groups;
                  const erg = {
                    ...emptyErgDraft(),
                    metres: String(record.metres),
                    groups: String(record.groups),
                    time: String(time),
                    splits: record.splits.map(split => String(split.seconds)),
                    rates: record.splits.map(split => String(split.strokeRate ?? '')),
                    hearts: record.splits.map(split => String(split.heartRate ?? '')),
                  };
                  imported.current.add(id);
                  set(previous => ({ ...previous, [id]: {
                    ...empty, ...previous[id],
                    status: previous[id]?.status === '部分完成' ? '部分完成' : '完成',
                    distance: String(distance / 1000), erg,
                  } }));
                }}>{corrections => <>
              {grid?<>{corrections(0)}<PlannedErgGrid key={current.id} item={current} durationErrors={durationErrors} more={more} people={visible} marked={marked} toggleRows={toggleRows} saved={saved} draft={draft} set={next=>{
                toggleRows(available.filter(a=>next[a.id]&&next[a.id]!==draft[a.id]).map(a=>a.id),true);
                toggleRows(available.filter(a=>draft[a.id]&&!next[a.id]).map(a=>a.id),false);
                set(next);
              }} corrections={corrections} blocked={!!blocked}/></>:<>
              <div className="actual-row actual-head">
                <strong>运动员</strong>
                <span>完成情况</span>
                {keys.map((k) => (
                  <span key={k}>{labels[k]}</span>
                ))}
                <span>备注</span>
              </div>
              {corrections(0)}
              {data.athletes.map(({ id, name }) => {
                const existing = saved.filter((r) => r.athleteId === id);
                if (existing.length)
                  return <Fragment key={id}>{existing.map((r, i) => (
                    <div key={id + '-' + i} className="actual-row">
                      <span>{name}</span>
                      <span>{r.status ?? '已录'}</span>
                      {keys.map((k) => (
                        <span key={k}>{r[k] ?? '—'}</span>
                      ))}
                      <span>{r.note}</span>
                    </div>
                  ))}{corrections(id)}</Fragment>;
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
                  {corrections(id)}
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
              </>}
              </>}</ErgExcelImport>
            </fieldset>
          </form>
        </TemplatePreviewDialog>
      )}
    </>
  );
}
