import { Fragment, useState, type ReactNode } from 'react';
import { ergPlan, type PlannedErg } from '../../shared/erg-plan';
import { normalizeErgTime, parseErgTime } from '../../shared/erg-tests';
import type { TeamPlanItem } from '../../shared/team-plan';
import type { WeekActual } from '../../shared/week-actual';
import type { ErgRecord } from '../../server/data-import/ergometer-workbook';
import './PlannedErgGrid.css';

const units: Record<string, string> = {
  平均成绩: '分:秒', 成绩: '分:秒', 有效用时: '分:秒', 含间歇总时: '分:秒',
  距离: '米', 平均距离: '米', 配速: '分:秒/500米',
  桨频: '次/分', 平均桨频: '次/分', 设备桨频: '次/分',
  心率: 'bpm', 平均心率: 'bpm', 最高心率: 'bpm',
  功率: 'W', 课次时长: '分钟', '实际 RPE': '0–10', 实做组数: '组',
};
function columnLabel(label: string) {
  return <>{label}{units[label] && <small>{units[label]}</small>}</>;
}
type Cells = Record<string, string>;
export type GridDraft = {
  status: '完成' | '部分完成' | '未参加';
  note: string;
  rpe: string;
  duration: string;
  distance: string;
  parts?: Record<string, Cells>;
};
const blank: GridDraft = { status: '完成', note: '', rpe: '', duration: '', distance: '' };
function formatSeconds(seconds: number) {
  const ticks = Math.round(seconds * 10);
  return Math.floor(ticks / 600) + ':' + ((ticks % 600) / 10).toFixed(1).padStart(4, '0');
}
export function measure(item: TeamPlanItem, c: Cells) {
  const spec = ergPlan(item);
  const count = spec.free
    ? 1
    : spec.grouped
      ? Number(c.count || spec.count)
      : Math.ceil(
          (spec.timed
            ? parseErgTime(c.time ?? '') || spec.target
            : Number(c.distance || spec.target)) / spec.step
        );
  const indices = Array.from({ length: Math.max(0, Math.min(spec.count, count)) }, (_, i) => i);
  const values = indices.map((i) =>
    spec.timed ? Number(c['v' + i]) || null : parseErgTime(c['v' + i] ?? '')
  );
  const sum =
    values.length && values.every((v) => v !== null)
      ? Number(values.reduce<number>((a, v) => a + (v ?? 0), 0).toFixed(2))
      : null;
  const distance = spec.free
    ? Number(c.distance)
    : spec.grouped && !spec.timed
      ? count * spec.metres
      : spec.timed
        ? (sum ?? Number(c.distance))
        : Number(c.distance || spec.target);
  const time =
    (spec.grouped && spec.timed && (sum || c.count) ? count * spec.step : null) ||
    (!spec.timed && sum) ||
    parseErgTime(c.time ?? '');
  const filled = values.filter((n): n is number => n != null && n > 0);
  const rates = indices
    .filter((i) => c['r' + i]?.trim())
    .map((i) => Number(c['r' + i]))
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 100);
  const average = rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : null;
  const mean = filled.length ? filled.reduce((a, b) => a + b, 0) / filled.length : null;
  const complete =
    !!time &&
    distance > 0 &&
    (!spec.grouped || !!sum || !!c.count) &&
    (!spec.timed || !spec.grouped || time === count * spec.step);
  const partial =
    complete &&
    (spec.grouped
      ? count < spec.count
      : !spec.free && (spec.timed ? time : distance) < spec.target);
  return {
    spec,
    count,
    indices,
    values,
    sum,
    distance,
    time,
    filled: filled.length,
    average,
    mean,
    complete,
    partial,
    rated: rates.length,
  };
}
export function rowState(item: TeamPlanItem, row?: GridDraft) {
  if (row?.status === '未参加') return '未参加';
  const cells = row?.parts?.[item.id] ?? {};
  if (!Object.values(cells).some(Boolean)) return '待录入';
  const m = measure(item, cells);
  return !m.complete ? '待核对' : m.partial ? '部分完成' : '已完成';
}
export function plannedResults(items: TeamPlanItem[], draft: GridDraft, name: string): {ergItems?: PlannedErg[]; distance?: number; status?: '部分完成'} {
  const results: PlannedErg[] = [];
  for (const [index, item] of items.entries()) {
    const c = draft.parts?.[item.id];
    if (!c || !Object.values(c).some(Boolean)) continue;
    const { spec, count, indices, values, distance, time, average, rated, complete } = measure(
      item,
      c
    );
    const error = (field: string) => new Error(name + ' 第' + (index + 1) + '项，请核对' + field);
    if (!complete) throw error('逐组成绩，或在显示列补充实际组数和汇总');
    if (!Number.isInteger(count) || count < 1 || count > spec.count) throw error('完成数量');
    if (!distance || distance < 0 || distance > 500000 || !time || time > 86400)
      throw error('实际距离和有效用时');
    if (Object.keys(c).some((k) => /^[vrhp]\d+$/.test(k) && Number(k.slice(1)) >= count && c[k]))
      throw error('超出完成数量的分段');
    if (values.some((v, i) => c['v' + i] && (!v || v < 0))) throw error('分段数据');
    const num = (key: string, max: number) => {
      if (!c[key]?.trim()) return null;
      const n = Number(c[key]);
      if (!Number.isFinite(n) || n < 0 || n > max) throw error('桨频、功率或心率');
      return n;
    };
    const elapsed = parseErgTime(c.elapsed ?? '');
    if (c.elapsed && (!elapsed || elapsed < time)) throw error('含间歇总时间');
    results.push({
      itemId: item.id,
      distance,
      time,
      elapsed,
      values,
      rate: num('rate', 100) ?? (rated === count ? average : null),
      power: num('power', 3000),
      heart: num('heart', 250),
      peak: num('peak', 250),
      rates: indices.map((i) => num('r' + i, 100)),
      hearts: indices.map((i) => num('h' + i, 250)),
      powers: indices.map((i) => num('p' + i, 3000)),
    });
  }
  if (!results.length) return {};
  if (results.length < items.length && draft.status !== '部分完成')
    throw Error(name + '还有未填写子项，请补录或选择部分完成');
  const partial =
    results.length < items.length ||
    results.some((result) => {
      const spec = ergPlan(items.find((item) => item.id === result.itemId)!);
      return spec.grouped
        ? result.values.length < spec.count
        : spec.timed
          ? result.time < spec.target
          : result.distance < spec.target;
    });
  return {
    ergItems: results,
    distance: results.reduce((sum, r) => sum + r.distance, 0) / 1000,
    ...(partial ? { status: '部分完成' as const } : {}),
  };
}
export function importedCells(item: TeamPlanItem, record: ErgRecord) {
  const spec = ergPlan(item);
  const c: Cells = {};
  if (
    spec.grouped &&
    spec.restSeconds != null &&
    record.restSeconds != null &&
    spec.restSeconds !== record.restSeconds
  )
    return;
  if (record.timePlan) {
    if (
      spec.grouped &&
      (record.groups !== spec.count || parseErgTime(record.timePlan.elapsed) !== spec.target)
    )
      return;
    if (
      !spec.timed ||
      record.timePlan.minutes * 60 !== spec.target ||
      record.timePlan.step * 60 !== spec.step
    )
      return;
    c.time = record.timePlan.elapsed;
  } else if (
    spec.grouped &&
    !spec.timed &&
    record.metres === spec.metres &&
    record.groups === spec.count
  )
    c.count = String(record.groups);
  else if (
    !spec.grouped &&
    !spec.timed &&
    record.restSeconds === null &&
    record.groups === spec.count &&
    record.metres === spec.step &&
    record.metres * record.groups === spec.metres
  ) {
    c.distance = String(spec.metres);
  } else if (!spec.grouped && !spec.timed && record.groups === 1 && record.metres === spec.metres) {
    c.time = String(record.splits[0].seconds);
    c.rate = String(record.splits[0].strokeRate ?? '');
    c.heart = String(record.splits[0].heartRate ?? '');
    return c;
  } else return;
  record.splits.forEach((s, i) => {
    c['v' + i] = String(s.seconds ?? '');
    c['r' + i] = String(s.strokeRate ?? '');
    c['h' + i] = String(s.heartRate ?? '');
  });
  return c;
}
export function savedDraft(record:WeekActual['records'][number],item:TeamPlanItem):GridDraft{
 const m=record.ergScores?.find(score=>score.itemId===item.id)?.metrics;
 const text=(v?:number|null)=>v==null?'':String(v);
 const cells:Cells={};
 if(m){
 const spec=ergPlan(item);
 for(const [key,metric] of Object.entries({rate:'rate',heart:'heart',peak:'peak',power:'power',distance:'distance',count:'groups'}))
   cells[key]=text(m[metric]);
 if(m.sec)cells.time=formatSeconds(m.sec);
 if(m.elapsed)cells.elapsed=formatSeconds(m.elapsed);
 if(spec.grouped&&spec.timed&&m.sec)cells.count=String(Math.round(m.sec/spec.step));
 for(let i=0;i<spec.count;i++){
 const seconds=m['split_'+i];
 cells['v'+i]=spec.timed?text(m['distance_'+i]):seconds?formatSeconds(seconds):'';
 cells['r'+i]=text(m['rate_'+i]);
 cells['h'+i]=text(m['hr_'+i]);
 cells['p'+i]=text(m['power_'+i]);
 }
 }
 return {status:record.status??'完成',duration:text(record.duration),distance:text(record.distance),note:record.note??'',rpe:text(record.rpe),parts:m?{[item.id]:cells}:{}};
}
export function PlannedErgGrid({
  item,
  people,marked,toggleRows,durationErrors,
  more,
  draft,
  saved,
  set,
  corrections,
  blocked,
}: {
  item: TeamPlanItem;
  people: WeekActual['athletes'];
  durationErrors: Set<number>;
  marked:Set<number>;
  toggleRows:(ids:number[],checked:boolean)=>void;
  more: boolean;
  saved: WeekActual['records'];
  draft: Record<number, GridDraft>;
  set: (rows: Record<number, GridDraft>) => void;
  corrections: (id: number) => ReactNode;
  blocked: boolean;
}) {
  const spec = ergPlan(item);
  const ids=people.filter(person=>!saved.some(r=>r.athleteId===person.id)).map(a=>a.id);
  const checked=ids.filter(id=>marked.has(id)).length;
  const columns = Array.from({ length: spec.free ? 0 : spec.count }, (_, i) => i);
  const [pasteError, report] = useState('');
  const metrics = more ? ['v', 'r', 'h', 'p'] : ['v', 'r'];
  const splitKeys = columns.flatMap((index) => metrics.map((metric) => metric + index));
  function paste(event: React.ClipboardEvent<HTMLInputElement>, id: number, key: string) {
    const text = event.clipboardData.getData('text/plain').trimEnd();
    const start = splitKeys.indexOf(key);
    if (start < 0 || !/[\t\n]/.test(text)) return;
    event.preventDefault();
    const first = people.findIndex((person) => person.id === id);
    const next = { ...draft };
    const lines = text.split(/\r?\n/);
    for (const [offset, line] of lines.entries()) {
      const athlete = people[first + offset];
      const values = line.split('\t');
      if (
        !athlete ||
        start + values.length > splitKeys.length ||
        saved.some((r) => r.athleteId === athlete.id) ||
        draft[athlete.id]?.status === '未参加'
      ) {
        report('粘贴范围超出可录入的行或分段，请核对起始单元格');
        return;
      }
      const row = next[athlete.id] ?? blank;
      const cells = { ...row.parts?.[item.id] };
      for (const [i, value] of values.entries()) {
        const field = splitKeys[start + i];
        if (value.trim()) cells[field] = field.startsWith('v') && !spec.timed
          ? normalizeErgTime(value.trim()) : value.trim();
      }
      if (values.some((v) => v.trim()))
        next[athlete.id] = { ...row, parts: { ...row.parts, [item.id]: cells } };
    }
    report('');
    set(next);
  }
  return (
    <>
      {pasteError && <span role="alert">{pasteError}</span>}

      <div className="erg-sheet">
        <table>
          <thead>
            <tr>
              {[
                '运动员',
                '本项状态',
                spec.grouped ? '已录组数' : '已录段数',
                spec.timed ? '平均距离' : '平均成绩',
                '平均桨频',
              ].map((h) => (
                <th key={h} rowSpan={2}>
                  {h==='运动员'&&<input className="erg-mark" type="checkbox" aria-label="全选当前名单"
                    ref={el=>{if(el)el.indeterminate=checked>0&&checked<ids.length}}
                    disabled={blocked||!ids.length} checked={!!ids.length&&checked===ids.length}
                    onChange={event=>toggleRows(ids,event.target.checked)}/>}
                  {columnLabel(h)}
                </th>
              ))}
              {(!spec.grouped || more) &&
                ['距离', '有效用时', '配速'].map((h) => (
                  <th key={h} rowSpan={2}>
                    {columnLabel(h)}
                  </th>
                ))}
              {columns.map((i) => (
                <th key={i} colSpan={metrics.length}>
                  {spec.grouped
                    ? '第 ' + (i + 1) + ' 组'
                    : spec.timed
                      ? '第 ' + (i + 1) + ' 段'
                      : Math.min(spec.target, (i + 1) * spec.step) + ' m'}
                </th>
              ))}
              {more &&
                [
                  ...(spec.grouped ? ['实做组数', '含间歇总时'] : []),
                  '设备桨频',
                  '功率',
                  '平均心率',
                  '最高心率',
                  '课次时长',
                  '实际 RPE',
                  '备注',
                ].map((h) => (
                  <th key={h} rowSpan={2}>
                    {columnLabel(h)}
                  </th>
                ))}
            </tr>
            <tr>
              {columns.map((i) => (
                <Fragment key={i}>
                  <th>{columnLabel(spec.timed ? '距离' : '成绩')}</th>
                  <th>{columnLabel('桨频')}</th>
                  {more && (
                    <>
                      <th>{columnLabel('心率')}</th>
                      <th>{columnLabel('功率')}</th>
                    </>
                  )}
                </Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {people.map(({ id, name }) => {
              const existing = saved.find((row) => row.athleteId === id);
              const row = existing?savedDraft(existing,item):draft[id];
              const cells = row?.parts?.[item.id] ?? {};
              const status = existing && !row?.parts?.[item.id] ? existing.status==='未参加'?'未参加':'已登记' : rowState(item, row);
              const { sum, distance, time, filled, mean, average, complete } = measure(item, cells);
              function field(key: string, label: string, shared = false, auto?: number | null) {
                const value = shared ? row?.[key as 'duration' | 'rpe' | 'note'] : cells[key];
                if(existing){
                  const raw=auto!=null&&key==='time'?formatSeconds(auto):auto??value;
                  return <td key={key}>{raw==null||raw===''?'—':raw}</td>;
                }
                return (
                  <td key={key} className={key==='duration' && durationErrors.has(id) ? 'duration-error' : undefined}>
                    <input
                      aria-label={name + label}
                      data-field={key}
                      data-athlete={id}
                      aria-invalid={key==='duration' && durationErrors.has(id) || undefined}
                      disabled={blocked || (row?.status === '未参加' && key !== 'note')}
                      readOnly={auto != null}
                      value={auto != null && key === 'time' ? formatSeconds(auto) : auto ?? value ?? ''}
                      placeholder={
                        key === 'count'
                          ? String(spec.count)
                          : key === 'distance' && !spec.timed
                            ? String(spec.metres)
                            : '—'
                      }
                      onPaste={(event) => paste(event, id, key)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          const list = Array.from(
                            event.currentTarget
                              .closest('table')!
                              .querySelectorAll<HTMLInputElement>(
                                'input[data-field="' + key + '"]:enabled'
                              )
                          );
                          list[list.indexOf(event.currentTarget) + 1]?.focus();
                        }
                      }}
                      onChange={(event) => {
                        const isTime = key==='time' || key==='elapsed' || (key.startsWith('v') && !spec.timed);
                        const text = isTime ? normalizeErgTime(event.target.value) : event.target.value;
                        const next = { ...blank, ...row };
                        if (shared) next[key as 'duration' | 'rpe' | 'note'] = text;
                        else next.parts = { ...next.parts, [item.id]: { ...cells, [key]: text } };
                        if (!shared && key === 'count' && spec.grouped && text)
                          next.status = Number(text) < spec.count ? '部分完成' : '完成';
                        const updated = { ...draft };
                        if (
                          !next.duration &&
                          !next.distance &&
                          !next.rpe &&
                          !next.note &&
                          !Object.values(next.parts ?? {}).some((c) =>
                            Object.values(c).some(Boolean)
                          )
                        )
                          delete updated[id];
                        else updated[id] = next;
                        set(updated);
                      }}
                    />
                    {key==='duration' && durationErrors.has(id) && <small>请填分钟数</small>}
                  </td>
                );
              }
              const pace = time && distance > 0 ? Math.round((time * 5000) / distance) : 0;
              return (
                <Fragment key={id}>
                  <tr data-state={status}>
                    <td>{!existing&&<input className="erg-mark" type="checkbox" aria-label={'选择'+name}
                      disabled={blocked} checked={marked.has(id)} onChange={event=>toggleRows([id],event.target.checked)}/>}{name}</td>
                      <>
                        <td>
                          {existing ? <span title={'已登记 · '+(existing.status??'完成')}>{status}</span> : <select
                            aria-label={name + '完成情况'}
                            disabled={blocked}
                            value={
                              row?.status === '未参加'
                                ? '未参加'
                                : status === '待核对'
                                  ? '待核对'
                                  : status === '部分完成' || row?.status === '部分完成'
                                    ? '部分完成'
                                    : status === '已完成'
                                      ? '完成'
                                      : ''
                            }
                            onChange={(event) => {
                              const status = event.target.value as GridDraft['status'];
                              const next = { ...draft };
                              if (!status) delete next[id];
                              else
                                next[id] = {
                                  ...blank,
                                  ...(status === '未参加' ? { note: row?.note ?? '' } : row),
                                  status,
                                };
                              if (
                                status === '部分完成' &&
                                spec.grouped &&
                                filled > 0 &&
                                filled < spec.count
                              ) {
                                next[id].parts = {
                                  ...row?.parts,
                                  [item.id]: { ...cells, count: String(filled) },
                                };
                              }
                              set(next);
                            }}
                          >
                            <option value="">待录入</option>
                            <option disabled>待核对</option>
                            <option value="完成">已完成</option>
                            <option>部分完成</option>
                            <option>未参加</option>
                          </select>}
                        </td>
                        <td>{spec.free ? '—' : filled + ' / ' + spec.count}</td>
                        <td>
                          {mean == null ? '—' : spec.timed ? mean.toFixed(1) : formatSeconds(mean)}
                        </td>
                        <td>{average == null ? cells.rate || '—' : Math.round(average)}</td>
                        {(!spec.grouped || more) && (
                          <>
                            {spec.grouped && !spec.timed ? (
                              <td>{complete ? distance : '—'}</td>
                            ) : (
                              field('distance', '实际米数', false, spec.timed ? sum : null)
                            )}
                            {field(
                              'time',
                              '有效用时',
                              false,
                              !spec.timed ? sum : spec.grouped && sum ? time : null
                            )}
                            <td>{pace ? formatSeconds(pace / 10) : '—'}</td>
                          </>
                        )}
                        {columns.map((i) =>
                          metrics.map((k) =>
                            field(
                              k + i,
                              '第' +
                                (i + 1) +
                                '段' +
                                {
                                  v: spec.timed ? '距离' : '用时',
                                  r: '桨频',
                                  h: '心率',
                                  p: '功率',
                                }[k]
                            )
                          )
                        )}
                        {more && (
                          <>
                            {spec.grouped && (
                              <>
                                {field('count', '完成组数')}
                                {field('elapsed', '含间歇总时间')}
                              </>
                            )}
                            {field('rate', '平均桨频')}
                            {field('power', '功率')}
                            {field('heart', '平均心率')}
                            {field('peak', '最高心率')}
                            {field('duration', '课次时长', true)}
                            {field('rpe', '实际RPE', true)}
                            {field('note', '备注', true)}
                          </>
                        )}
                      </>
                  </tr>
                  <tr className="erg-inline">
                    <td colSpan={1000}>{corrections(id)}</td>
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
