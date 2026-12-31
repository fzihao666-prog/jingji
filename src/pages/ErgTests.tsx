import {normalizeErgTime} from '../../shared/erg-tests';
import { ErgExcelImport } from '../components/ErgExcelImport';
import { useState, useEffect, Fragment, type ReactNode, useRef } from 'react';
import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Plus,
  Search,
  Timer,
  TrendingUp,
  Trophy,
  Users,
} from 'lucide-react';
import { api } from '../api';
import { EChart } from '../components/EChart';
import { ChartCard } from '../components/PageLayout';
import { TemplatePreviewDialog } from '../components/TemplatePreviewDialog';
import type { Athlete } from '../types';
import type { EChartsOption } from 'echarts';
import {
  ergDistances,
  type ErgScore,
  type ErgResult,
  type ErgQuery,
  type ErgSource,
} from '../../shared/erg-tests';
import './ErgTests.css';

type Props = Omit<ErgQuery, 'distance' | 'source'> & {
  roster: Athlete[];
  date: string;
  selectedAthleteId: number | null;
  select: (id: number | null) => void;
  canEditEntry: boolean;
};
function clock(value?: number | null) {
  if (value == null || !Number.isFinite(value)) return '—';
  const t = Math.round(value * 10);
  return Math.floor(t / 600) + ':' + ((t % 600) / 10).toFixed(1).padStart(4, '0');
}
function seconds(s: string) {
  const parts = normalizeErgTime(s.trim()).split(':');
  if (!s.trim()) return null;
  if (!/^(?:\d+:)?\d+(?:\.\d+)?$/.test(parts.join(':')) || (parts.length === 2 && +parts[1] >= 60))
    return NaN;
  return parts.reduce((v, x) => v * 60 + Number(x), 0);
}
function diff(a?: number | null, b?: number | null, scale?: number) {
  if (a == null || b == null) return '—';
  const d = Number((a - b).toFixed(1));
  return (
    <span className="erg-diff" data-fast={d < 0}>
      {scale && (
        <i>
          <b style={{ width: (Math.abs(d) / scale) * 48 + '%' }} />
        </i>
      )}
      {d ? (d < 0 ? '快 ' : '慢 ') + Math.abs(d) + ' 秒' : '持平'}
    </span>
  );
}
function deltaText(a?: number | null, b?: number | null) {
  if (a == null || b == null) return '—';
  const d = Number((a - b).toFixed(1));
  return d ? (d < 0 ? '快 ' : '慢 ') + Math.abs(d) + ' 秒' : '持平';
}

export type ErgSplitRow = {
  label: string;
  now: number | null;
  prior: number | null;
  rate: number | null;
};

export function ergSplitRows(
  current?: ErgResult,
  prior?: ErgResult,
  distance = 2000
): ErgSplitRow[] {
  return Array.from({ length: distance / 500 }, (_, i) => ({
    label: (i + 1) * 500 + ' m',
    now: current?.splits[i] ?? null,
    prior: prior?.splits[i] ?? null,
    rate: current?.rates[i] ?? null,
  }));
}

export function ergHistory(
  scores: ErgResult[],
  athleteId: number | null | undefined,
  protocol?: string,
  limit = 3
): ErgResult[] {
  if (athleteId == null) return [];
  return scores
    .filter((s) => s.athleteId === athleteId && (protocol == null || s.protocol === protocol))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, limit);
}

function chartColor(name: string, fallback: string) {
  return typeof document === 'undefined'
    ? fallback
    : getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

export function ergPaceOption(rows: ErgSplitRow[]): EChartsOption {
  const currentColor = chartColor('--signal', '#b91c1c');
  const priorColor = chartColor('--muted', '#596273');
  return {
    animation: false,
    grid: { top: 34, left: 52, right: 14, bottom: 28 },
    legend: { top: 0, right: 0, itemWidth: 14, itemHeight: 8 },
    tooltip: { trigger: 'axis', valueFormatter: (v) => clock(Number(v)) },
    xAxis: { type: 'category', data: rows.map((r) => r.label), boundaryGap: false },
    yAxis: { type: 'value', scale: true, axisLabel: { formatter: (v) => clock(Number(v)) } },
    series: [
      {
        name: '本次',
        type: 'line',
        data: rows.map((r) => r.now),
        symbolSize: 6,
        lineStyle: { color: currentColor, width: 2 },
        itemStyle: { color: currentColor },
      },
      {
        name: '上次',
        type: 'line',
        data: rows.map((r) => r.prior),
        symbolSize: 5,
        lineStyle: { color: priorColor, type: 'dashed', width: 1.5 },
        itemStyle: { color: priorColor },
      },
    ],
  };
}

export type ErgRow = { a: Athlete; now?: ErgResult; prev?: ErgResult };
export type ErgSortKey = 'time' | 'name' | 'pace' | 'rate' | 'power' | 'diff' | 'prev';

export function ergTableRows(
  rows: ErgRow[],
  query: string,
  filter: number,
  sortKey: ErgSortKey,
  dir: 1 | -1,
  distance: number,
  mean: number | null
): ErgRow[] {
  const q = query.trim();
  const shown = rows.filter((r) => {
    if (filter === 1 && !r.now) return false;
    if (filter === 2 && r.now) return false;
    return !q || (r.a.name + (r.a.athleteNumber ?? '')).includes(q);
  });
  const value = (r: ErgRow): number | null => {
    switch (sortKey) {
      case 'time':
        return r.now?.time ?? null;
      case 'pace':
        return r.now ? (r.now.time * 500) / distance : null;
      case 'rate':
        return r.now?.rate ?? null;
      case 'power':
        return r.now?.power ?? null;
      case 'diff':
        return r.now && mean != null ? r.now.time - mean : null;
      case 'prev':
        return r.now && r.prev ? r.now.time - r.prev.time : null;
      default:
        return null;
    }
  };
  return shown.sort((x, y) => {
    if (sortKey === 'name') return x.a.name.localeCompare(y.a.name, 'zh-CN') * dir;
    const xv = value(x),
      yv = value(y);
    if (xv == null && yv == null) return 0;
    if (xv == null) return 1;
    if (yv == null) return -1;
    return (xv - yv) * dir;
  });
}

export type ErgKpiItem = {
  label: string;
  value: string;
  unit?: string;
  sub: string;
  icon: ReactNode;
  good?: boolean;
};

export function ErgKpis({ items }: { items: ErgKpiItem[] }) {
  return (
    <div className="erg-kpis">
      {items.map((item) => (
        <div className="erg-kpi" key={item.label}>
          <div className="erg-kpi-body">
            <span className="erg-kpi-label">{item.label}</span>
            <div className="erg-kpi-value">
              {item.value}
              {item.unit && <small>{item.unit}</small>}
            </div>
            <span className={'erg-kpi-sub' + (item.good ? ' good' : '')}>{item.sub}</span>
          </div>
          <span className="erg-kpi-icon" aria-hidden="true">
            {item.icon}
          </span>
        </div>
      ))}
    </div>
  );
}

export function ergGroupKpis({
  group,
  times,
  mean,
  distance,
  prevDate,
}: {
  group: ErgRow[];
  times: number[];
  mean: number | null;
  distance: number;
  prevDate?: string;
}): ErgKpiItem[] {
  const fastestTime = times.length ? Math.min(...times) : null;
  const fastest = fastestTime == null ? undefined : group.find((r) => r.now?.time === fastestTime);
  const improved = group.filter((r) => r.prev && r.now && r.now.time < r.prev.time).length;
  return [
    {
      label: '参测率',
      value: String(times.length),
      unit: '/ ' + group.length + ' 人',
      sub: times.length
        ? Math.round((times.length / group.length) * 100) +
          '% · ' +
          (group.length - times.length) +
          ' 人未测'
        : '本期暂无成绩',
      icon: <Users size={18} aria-hidden="true" />,
    },
    {
      label: '组均成绩',
      value: clock(mean),
      sub:
        mean != null
          ? '配速 ' + clock((mean * 500) / distance) + ' / 500 m'
          : '无有效样本',
      icon: <Timer size={18} aria-hidden="true" />,
    },
    {
      label: '最快成绩',
      value: clock(fastestTime),
      sub:
        fastest?.now && mean != null
          ? fastest.a.name +
            (mean - fastest.now.time < 0.05
              ? ' · 与组均持平'
              : ' · 快组均 ' + (mean - fastest.now.time).toFixed(1) + ' 秒')
          : '等待录入',
      icon: <Trophy size={18} aria-hidden="true" />,
      good: fastestTime != null,
    },
    {
      label: '较上次进步',
      value: times.length ? String(improved) : '—',
      unit: times.length ? '人' : undefined,
      sub: prevDate ? '较上期 ' + prevDate.slice(5) : '无对比样本',
      icon: <TrendingUp size={18} aria-hidden="true" />,
    },
  ];
}

export function ergPersonKpis({
  current,
  prior,
  mean,
  place,
  total,
  distance,
  date,
}: {
  current?: ErgResult;
  prior?: ErgResult;
  mean: number | null;
  place: number | null;
  total: number;
  distance: number;
  date?: string;
}): ErgKpiItem[] {
  return [
    {
      label: '本次总用时',
      value: clock(current?.time),
      sub: (date ? date + ' · ' : '') + distance + ' m',
      icon: <Timer size={18} aria-hidden="true" />,
    },
    {
      label: '队内排名',
      value: place == null ? '—' : String(place),
      unit: place == null ? undefined : '/ ' + total + ' 人',
      sub: place === 1 ? '最快成绩' : place == null ? '本期未测' : '按总用时排序',
      icon: <Trophy size={18} aria-hidden="true" />,
    },
    {
      label: '较上次',
      value: deltaText(current?.time, prior?.time),
      sub: prior?.date ? '上期 ' + prior.date.slice(5) + ' · ' + clock(prior.time) : '无对比样本',
      icon: <TrendingUp size={18} aria-hidden="true" />,
      good: current != null && prior != null && current.time < prior.time,
    },
    {
      label: '较组均',
      value: deltaText(current?.time, mean),
      sub: mean != null ? '组均 ' + clock(mean) : '无有效样本',
      icon: <Users size={18} aria-hidden="true" />,
      good: current != null && mean != null && current.time < mean,
    },
  ];
}

const ergSources: { key: ErgSource; label: string }[] = [
  { key: 'manual', label: '测试录入' },
  { key: 'training', label: '平时训练' },
  { key: 'all', label: '全部来源' },
];

export function ErgToolbar({
  distance,
  setDistance,
  source = 'manual',
  setSource,
  athleteName,
  canEditEntry,
  onEntry,
  onBack,
  entryDisabled,
}: {
  distance: number;
  setDistance: (n: number) => void;
  source?: ErgSource;
  setSource?: (s: ErgSource) => void;
  athleteName?: string;
  canEditEntry: boolean;
  onEntry: () => void;
  onBack: () => void;
  entryDisabled?: boolean;
}) {
  return (
    <div className="erg-toolbar">
      <div className="erg-toolbar-left">
        <span className="erg-field-label">测试距离</span>
        <div
          className="week-plan-switch solid-switch"
          data-count={ergDistances.length}
          data-index={ergDistances.findIndex((d) => d === distance)}
          role="group"
          aria-label="测试距离"
        >
          <span className="week-plan-switch-thumb" aria-hidden="true" />
          {ergDistances.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={distance === d}
              onClick={() => setDistance(d)}
            >
              {d} m
            </button>
          ))}
        </div>
        {setSource && (
          <>
            <span className="erg-field-label">来源</span>
            <div
              className="week-plan-switch solid-switch"
              data-count={ergSources.length}
              data-index={ergSources.findIndex((s) => s.key === source)}
              role="group"
              aria-label="成绩来源"
            >
              <span className="week-plan-switch-thumb" aria-hidden="true" />
              {ergSources.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  aria-pressed={source === s.key}
                  onClick={() => setSource(s.key)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="erg-toolbar-right">
        <span className="erg-crumb">
          全组{athleteName ? <> › <strong>{athleteName}</strong></> : ''}
        </span>
        {athleteName && (
          <button type="button" className="secondary-button erg-back-button" onClick={onBack}>
            <ChevronLeft size={16} aria-hidden="true" />
            返回全组
          </button>
        )}
        {canEditEntry && (
          <button
            type="button"
            className="primary-button"
            disabled={entryDisabled}
            onClick={onEntry}
          >
            <Plus size={16} aria-hidden="true" />
            录入成绩
          </button>
        )}
      </div>
    </div>
  );
}

export function ErgEmptyState({
  distance,
  athleteName,
  participatedCount,
  athletes,
  canEditEntry,
  entryDisabled,
  onEntry,
  onSelectAthlete,
}: {
  distance: number;
  athleteName?: string;
  participatedCount?: number;
  athletes: Athlete[];
  canEditEntry: boolean;
  entryDisabled?: boolean;
  onEntry: () => void;
  onSelectAthlete: (id: number) => void;
}) {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const shown = expanded || query.trim()
    ? athletes.filter((a) => (a.name + (a.athleteNumber ?? '')).includes(query.trim()))
    : [];
  return (
    <div className="erg-empty">
      <div className="erg-empty-icon">
        <Timer size={22} aria-hidden="true" />
      </div>
      <h3>
        {athleteName
          ? `${athleteName} 本期暂无 ${distance} m 测功仪成绩`
          : `本期暂无 ${distance} m 测功仪成绩`}
      </h3>
      <p>
        {athleteName
          ? `当前周期已有 ${participatedCount ?? 0} 人参测；可核对后录入该运动员成绩。`
          : '可批量录入本期成绩；保存后自动刷新参测率、组均、排名与分段明细。'}
      </p>
      <div className="erg-empty-actions">
        {canEditEntry && (
          <button type="button" className="primary-button" disabled={entryDisabled} onClick={onEntry}>
            <Plus size={16} aria-hidden="true" />
            录入本期成绩
          </button>
        )}
      </div>
      {!athleteName && (
        <div className="erg-empty-roster">
          <div className="erg-empty-roster-head">
            <strong>未参测名单（{athletes.length} 人）</strong>
            <span className="erg-roster-search">
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                aria-label="搜索未参测运动员"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="姓名、编号"
              />
            </span>
            <button
              type="button"
              className="secondary-button"
              onClick={() => setExpanded((open) => !open)}
            >
              {expanded ? '收起' : '展开'}
            </button>
          </div>
          {shown.length > 0 && (
            <div className="erg-roster-chips">
              {shown.map((a) => (
                <button key={a.id} type="button" onClick={() => onSelectAthlete(a.id)}>
                  {a.name}
                </button>
              ))}
            </div>
          )}
          {(expanded || query.trim()) && !shown.length && (
            <p className="erg-roster-none">没有匹配的运动员</p>
          )}
        </div>
      )}
    </div>
  );
}

export function ErgTests(p: Props) {
  const [distance, setDistance] = useState<number>(2000);
  const [source, setSource] = useState<ErgSource>('manual');
  return (
    <Results
      {...p}
      distance={distance}
      setDistance={setDistance}
      source={source}
      setSource={setSource}
    />
  );
}
function OtherScores({rows,people}:{rows:import('../../shared/erg-plan').ErgHistoryRow[];people:Athlete[]}){
 const [filter,choose]=useState('');
 const protocols=[...new Set(rows.map(r=>r.protocol))];
 const active=protocols.includes(filter)?filter:protocols[0];
 const scores=rows.filter(r=>r.protocol===active&&r.metrics.sec);
 if(!scores.length)return null;
 const distances=scores.filter(r=>r.metrics.distance);
 return <ChartCard title="测功仪 · 分组及其他项目">
 <select aria-label="训练规格" value={active} onChange={e=>choose(e.target.value)}>
 {protocols.map(key=><option key={key}>{key}</option>)}</select>
 <p>{scores.length} 条成绩 · {new Set(scores.map(r=>r.athleteId)).size} 人
 {distances.length>0&&' · 综合配速 '+clock(distances.reduce((a,r)=>a+r.metrics.sec,0)*500/distances.reduce((a,r)=>a+r.metrics.distance,0))+' /500 m'}</p>
 <div className="table-scroll"><table className="data-table"><thead><tr>
 {['日期','姓名','来源','距离 m','有效用时','配速/500 m','桨频','逐段成绩'].map(label=><th key={label}>{label}</th>)}
 </tr></thead><tbody>{scores.map(({id,date,athleteId,metrics:m,source})=>
 <tr key={id}><td>{date}</td><td>{people.find(p=>p.id===athleteId)?.name}</td><td>{source==='manual'?'测试录入':'平时训练'}</td>
 <td>{m.distance??'—'}</td><td>{clock(m.sec)}</td><td>{m.distance?clock(m.sec*500/m.distance):'—'}</td><td>{m.rate??'—'}</td>
 <td>{Array.from({length:100},(_,i)=>m['distance_'+i]!=null?m['distance_'+i]+'米':m['split_'+i]!=null?clock(m['split_'+i]):null)
 .map((v,i)=>v?'第'+(i+1)+'段 '+v+(m['rate_'+i]!=null?' / '+m['rate_'+i]+' spm':''):null).filter(Boolean).join(' · ')||'—'}</td></tr>)}</tbody></table></div>
 </ChartCard>
}
function Results({
  teamId,
  from,
  to,
  roster,
  date,
  selectedAthleteId: chosen,
  select,
  canEditEntry,
  distance,
  setDistance,
  source,
  setSource,
}: Props & {
  distance: number;
  setDistance: (n: number) => void;
  source: ErgSource;
  setSource: (s: ErgSource) => void;
}) {
  const [data, set] = useState<ErgResult[]>();
  const [other,historyRows]=useState<import('../../shared/erg-plan').ErgHistoryRow[]>([]);

  const [error, fail] = useState('');
  const [open, toggle] = useState(false);
  const [retry, reload] = useState(0);
  const [notice, tell] = useState('');
  useEffect(()=>{
    let live=true;
    historyRows([]);
    api.ergHistoryRows({teamId,from,to,distance,source}).then(rows=>{if(live)historyRows(rows)},e=>{if(live)fail(e.message)});
    return ()=>{live=false};
  },[teamId,from,to,distance,source,retry]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState(0);
  const [sort, setSort] = useState<{ key: ErgSortKey; dir: 1 | -1 }>({ key: 'time', dir: 1 });
  useEffect(() => {
    let live = true;
    api.ergTests({ teamId, from, to, distance, source }).then(
      (r) => {
        if (live) set(r);
      },
      (e) => {
        if (live) fail(e.message);
      }
    );
    return () => {
      live = false;
    };
  }, [teamId, from, to, distance, source, retry]);
  const scores = data ?? [];
  const focus = scores.find((s) => s.date >= from);
  const group = roster
    .map((a) => {
      const now = scores.find(
        (s) => s.athleteId === a.id && s.date === focus?.date && s.protocol === focus?.protocol
      );
      const prev =
        now &&
        scores.find(
          (s) => s.athleteId === a.id && s.date < now.date && s.protocol === now.protocol
        );
      return { a, now, prev };
    })
    .sort((a, b) => (a.now?.time ?? Infinity) - (b.now?.time ?? Infinity));
  const times = group.flatMap((r) => (r.now ? [r.now.time] : []));
  const mean = times.length ? times.reduce((a, b) => a + b, 0) / times.length : null;
  const scale = Math.max(1, ...times.map((t) => Math.abs(t - (mean ?? 0))));
  const halves = (r?: ErgResult) =>
    r && r.splits.every((x) => x !== null)
      ? r.splits.slice(r.splits.length / 2).reduce<number>((sum, x) => sum + (x ?? 0), 0)
      : null;
  const rank = (s: ErgResult) => times.indexOf(s.time) + 1;
  const person = group.find((r) => r.a.id === chosen);
  const current = person?.now,
    prior = person?.prev;
  const history = ergHistory(scores, chosen, focus?.protocol);
  const athleteName = person?.a.name;
  const prevDate = scores
    .filter(
      (s) =>
        s.date < (focus?.date ?? '') && (!focus?.protocol || s.protocol === focus.protocol)
    )
    .map((s) => s.date)
    .sort()
    .pop();
  const kpis = athleteName
    ? ergPersonKpis({
        current,
        prior,
        mean,
        place: current ? rank(current) : null,
        total: times.length,
        distance,
        date: focus?.date,
      })
    : ergGroupKpis({ group, times, mean, distance, prevDate });
  const shownRows = ergTableRows(group, query, filter, sort.key, sort.dir, distance, mean);
  function toggleSort(key: ErgSortKey) {
    setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: 1 }));
  }
  const sortHead = (label: string, key: ErgSortKey) => (
    <th aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="erg-sort-btn" onClick={() => toggleSort(key)}>
        {label}
        <ArrowUpDown size={13} aria-hidden="true" />
      </button>
    </th>
  );
  return (
    <>
      <ErgToolbar
        distance={distance}
        setDistance={setDistance}
        source={source}
        setSource={setSource}
        athleteName={athleteName}
        canEditEntry={canEditEntry}
        entryDisabled={!data || !roster.length}
        onEntry={() => toggle(true)}
        onBack={() => select(null)}
      />
      <OtherScores rows={other.filter(r=>roster.some(a=>a.id===r.athleteId)&&(!chosen||chosen===r.athleteId))} people={roster}/>
      <ChartCard title="测功仪">
        {notice && <span role="status">{notice}</span>}
        <ErgKpis items={kpis} />
        {error ? (
          <p role="alert">
            {error}
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                fail('');
                reload((n) => n + 1);
              }}
            >
              重试
            </button>
          </p>
        ) : !data ? (
          <p>正在读取成绩…</p>
        ) : athleteName && !current ? (
          <ErgEmptyState
            distance={distance}
            athleteName={athleteName}
            participatedCount={times.length}
            athletes={[]}
            canEditEntry={canEditEntry}
            entryDisabled={!roster.length}
            onEntry={() => toggle(true)}
            onSelectAthlete={select}
          />
        ) : !times.length ? (
          <ErgEmptyState
            distance={distance}
            athletes={group.map((r) => r.a)}
            canEditEntry={canEditEntry}
            entryDisabled={!roster.length}
            onEntry={() => toggle(true)}
            onSelectAthlete={select}
          />
        ) : (
          <>
            {person ? (
              <ErgPersonView
                current={current}
                prior={prior}
                distance={distance}
                history={history}
                secondHalfDiff={
                  halves(current) != null && halves(prior) != null
                    ? diff(halves(current), halves(prior))
                    : null
                }
              />
            ) : (
              <>
                <div className="erg-table-bar">
                  <div className="erg-table-bar-left">
                    <strong>全组成绩</strong>
                    <span>
                      最近测试 {focus?.date} · {times.length} / {group.length} 人已测
                    </span>
                  </div>
                  <div className="erg-table-bar-right">
                    <span className="erg-roster-search">
                      <Search size={14} aria-hidden="true" />
                      <input
                        type="search"
                        aria-label="搜索全组运动员"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder="姓名、编号"
                      />
                    </span>
                    <div className="erg-filter-switch" role="group" aria-label="参测筛选">
                      {['全部', '已测', '未测'].map((label, i) => (
                        <button
                          key={label}
                          type="button"
                          aria-pressed={filter === i}
                          onClick={() => setFilter(i)}
                        >
                          {label} {[group.length, times.length, group.length - times.length][i]}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="table-scroll">
                  <table className="data-table erg-table">
                    <thead>
                      <tr>
                        <th>排名</th>
                        {sortHead('运动员', 'name')}
                        {sortHead('总用时', 'time')}
                        {sortHead('配速 / 500 m', 'pace')}
                        {sortHead('桨频 / spm', 'rate')}
                        {sortHead('功率 / W', 'power')}
                        {sortHead('快 ← 组均 → 慢', 'diff')}
                        {sortHead('较上次', 'prev')}
                      </tr>
                    </thead>
                    <tbody>
                      {shownRows.length ? (
                        shownRows.map(({ a, now, prev }) => (
                          <tr
                            key={a.id}
                            className="erg-row-clickable"
                            onClick={() => select(a.id)}
                            title={'查看 ' + a.name + ' 分段明细'}
                          >
                            <td>{now ? rank(now) : '—'}</td>
                            <td className="erg-name-cell">
                              <button type="button" className="erg-name-link">
                                {a.name}
                              </button>
                              <ChevronRight size={14} className="erg-row-arrow" aria-hidden="true" />
                            </td>
                            <td>
                              <b>{now ? clock(now.time) : '未测'}</b>
                            </td>
                            <td>{now ? clock((now.time * 500) / distance) : '—'}</td>
                            <td>{now?.rate ?? '—'}</td>
                            <td>{now?.power ?? '—'}</td>
                            <td>{diff(now?.time, mean, scale)}</td>
                            <td title={prev?.date}>{diff(now?.time, prev?.time)}</td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={8} className="erg-table-none">
                            没有匹配的运动员
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
      </ChartCard>
      {open && (
        <Entry
          {...{ date, scores, distance, from, to, teamId, source }}
          people={person ? [person.a] : roster}
          close={() => toggle(false)}
          saved={(rows, n) => {
            set(rows);
            toggle(false);
            reload(value=>value+1);
            tell('已保存 ' + n + ' 条成绩');
          }}
        />
      )}
    </>
  );
}

export function ErgPersonView({
  current,
  prior,
  distance,
  history,
  secondHalfDiff,
}: {
  current?: ErgResult;
  prior?: ErgResult;
  distance: number;
  history: ErgResult[];
  secondHalfDiff?: ReactNode;
}) {
  const rows = ergSplitRows(current, prior, distance);
  const hasSplits = rows.some((r) => r.now != null || r.prior != null);
  return (
    <div className="erg-personal-grid">
      <section className="erg-person-splits">
        <div className="erg-person-heading">分段明细</div>
        <div className="table-scroll">
          <table className="data-table erg-table">
            <thead>
              <tr>
                {[
                  '分段',
                  '本次',
                  '上次 ' + (prior?.date ?? ''),
                  '配速 / 500 m',
                  '变化',
                  '桨频 / spm',
                ].map((l) => (
                  <th key={l}>{l}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label}>
                  <td>{r.label}</td>
                  <td>
                    <b>{clock(r.now)}</b>
                  </td>
                  <td>{clock(r.prior)}</td>
                  <td>{clock(r.now)}</td>
                  <td>{diff(r.now, r.prior)}</td>
                  <td>{r.rate ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="erg-person-total">
          <span>
            总用时 <strong>{clock(current?.time)}</strong>
          </span>
          <span>
            后半程较上次 <strong>{secondHalfDiff ?? '—'}</strong>
          </span>
          <span>
            平均桨频 <strong>{current?.rate ?? '—'}</strong> spm
          </span>
          <span>
            平均功率 <strong>{current?.power ?? '—'}</strong> W
          </span>
        </div>
      </section>
      <section className="erg-person-side">
        <div className="erg-person-heading">分段配速走势</div>
        <div className="erg-person-chart">
          {hasSplits ? (
            <EChart label="分段配速走势" option={ergPaceOption(rows)} preserveTrendGaps />
          ) : (
            <p className="erg-person-chart-none">暂无分段配速数据</p>
          )}
        </div>
        <div className="erg-person-heading">近期成绩</div>
        <ul className="erg-person-history">
          {history.length ? (
            history.map((s) => (
              <li key={s.date + ':' + s.protocol + ':' + s.time}>
                <span>{s.date}</span>
                <b className="erg-person-history-time">{clock(s.time)}</b>
                <span>
                  {s.rate ?? '—'} spm · {s.power ?? '—'} W
                </span>
              </li>
            ))
          ) : (
            <li className="erg-person-history-none">暂无历史成绩</li>
          )}
        </ul>
      </section>
    </div>
  );
}

function Entry({
  people,
  scores,
  date,
  distance,
  from,
  to,
  teamId,
  source,
  close,
  saved,
}: ErgQuery & {
  date: string;
  people: Athlete[];
  scores: ErgResult[];
  close: () => void;
  saved: (rows: ErgResult[], n: number) => void;
}) {
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const [expanded, expand] = useState<number>();
  const [draft, set] = useState<Record<number, Record<string, string>>>({});
  const [workbook, setWorkbook] = useState<(import('../../server/data-import/ergometer-workbook').ErgRecord & { athleteId: number; replace: boolean })[]>([]);
  const [conflicts, setConflicts] = useState<number[]>([]);
  const staged = useRef(workbook);
  const [pendingImport, setPendingImport] = useState(0);
  function updateWorkbook(next: typeof workbook, remaining: number[] = []) {
    staged.current = next;
    setWorkbook(next);
    setConflicts(remaining);
  }
  const segments = Array.from({ length: distance / 500 }, (_, i) => i);
  const initial = (id: number) =>
    scores.find((s) => s.athleteId === id && s.date === date && s.editable);
  function value(id: number, key: string) {
    const r = initial(id);
    const v =
      key === 'time'
        ? r?.time
        : key === 'rate'
          ? r?.rate
          : key === 'power'
            ? r?.power
            : key.startsWith('s')
              ? r?.splits[+key.slice(1)]
              : r?.rates[+key.slice(1)];
    return draft[id]?.[key] ?? (v == null ? '' : String(v));
  }
  function field(a: Athlete, key: string, label: string, time = false) {
    return (
      <input
        aria-label={a.name + label}
        type={time ? 'text' : 'number'}
        min={0}
        step="any"
        disabled={busy}
        placeholder={time ? '分:秒' : '—'}
        value={value(a.id, key)}
        onChange={(e) => set({ ...draft, [a.id]: { ...draft[a.id], [key]: time ? normalizeErgTime(e.target.value) : e.target.value } })}
      />
    );
  }
  async function save() {
    if (busy) return;
    try {
      const rows: ErgScore[] = [];
      for (const a of people) {
        const athleteId = a.id;
        if (!draft[athleteId]) continue;
        const get = (key: string) => value(athleteId, key).trim();
        const num = (key: string) => (get(key) ? Number(get(key)) : null);
        const time = seconds(get('time'));
        const splits = segments.map((i) => seconds(get('s' + i)));
        const rates = segments.map((i) => num('r' + i));
        if (!time && !initial(athleteId) && Object.values(draft[athleteId]).every((v) => !v.trim()))
          continue;
        if (
          !time ||
          !Number.isFinite(time) ||
          splits.some((v) => v != null && (!Number.isFinite(v) || v <= 0))
        )
          throw Error(a.name + ' 请核对总用时和分段时间');
        rows.push({ athleteId, time, rate: num('rate'), power: num('power'), splits, rates });
      }
      if (workbook.length) {
        if (rows.length) throw Error('请先保存手工录入的成绩，再导入 Excel');
        if (workbook.some(row => row.splits.some(split => split.seconds == null))) throw Error('请核对表中的逐组用时');
        wait(true);
        const result = await api.saveErgWorkbook(teamId, workbook);
        if (result.conflicts.length) {
          setConflicts(result.conflicts);
          wait(false);
          return;
        }
        saved(await api.ergTests({ from, to, distance, teamId, source }), workbook.length);
        return;
      }
      if (!rows.length) throw Error('请填写成绩');
      wait(true);
      saved(await api.ergTests({ from, to, distance, teamId, source }, { date, rows }), rows.length);
    } catch (e) {
      fail(e instanceof Error ? e.message : '保存失败');
      wait(false);
    }
  }
  return (
    <TemplatePreviewDialog
      title={'录入测功仪成绩 · ' + distance + ' m'}
      subtitle={date}
      busy={busy}
      className="erg-entry"
      onClose={close}
      footer={
        <>
          {error && <span role="alert">{error}</span>}
          <button className="secondary-button" type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button type="button" className="primary-button" disabled={busy || pendingImport > 0} onClick={save}>
            保存成绩
          </button>
        </>
      }
    >
      <ErgExcelImport people={people} disabled={busy} onPending={setPendingImport} apply={(record, id, replace) => {
        if (record.splits.length !== record.groups || record.splits.some(split => split.seconds == null))
          return '缺少完整用时';
        const current = staged.current;
        const index = current.findIndex(entry => entry.athleteId === id && entry.date === record.date &&
          entry.metres === record.metres && entry.groups === record.groups && entry.restSeconds === record.restSeconds);
        if (index >= 0 && !replace) return '工作簿内有重复成绩';
        const row = { ...record, athleteId: id, replace: false };
        updateWorkbook(index < 0 ? [...current, row] : current.map((entry, i) => i === index ? row : entry));
      }}>{corrections => (
      <div className="table-scroll">
        <table className="data-table erg-table">
          <thead>
            <tr>
              {['运动员', '总用时', '配速 / 500 m', '桨频 / spm', '功率 / W', '分段'].map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {corrections()}
            {workbook.map((row, index) => (
              <tr key={row.sheet + ':' + row.row}>
                <td>{people.find(person => person.id === row.athleteId)?.name}<br />{row.date}</td>
                <td>{clock(row.splits.reduce((sum, split) => sum + (split.seconds ?? 0), 0))}
                  <details><summary>逐组用时</summary>
                    {row.splits.map((split, splitIndex) => <label key={split.order}>第 {split.order} 组（秒）
                      <input type="number" min="0.01" step="any" value={split.seconds ?? ''} onChange={event => {
                        const seconds = event.target.valueAsNumber;
                        updateWorkbook(workbook.map((entry, i) => i !== index ? entry : {
                          ...entry, splits: entry.splits.map((item, j) => j === splitIndex ? {
                            ...item, seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : null,
                          } : item),
                        }), conflicts);
                      }} />
                      {split.seconds == null && <span role="alert">请填写有效用时</span>}
                    </label>)}
                  </details>
                </td>
                <td colSpan={2}>{row.metres} m × {row.groups} {row.restSeconds != null && ' · 间歇 ' + row.restSeconds + ' 秒'}</td>
                <td colSpan={2}>{conflicts.includes(index) ? <>
                  已有成绩
                  <button type="button" onClick={() => updateWorkbook(workbook.map((entry, i) => i === index ? {...entry, replace: true} : entry), conflicts.filter(i => i !== index))}>采用导入值</button>
                  <button type="button" onClick={() => updateWorkbook(workbook.filter((_, i) => i !== index), conflicts.filter(i => i !== index).map(i => i > index ? i - 1 : i))}>保留原值</button>
                </> : row.replace ? '已选择采用导入值' : '待保存'}</td>
              </tr>
            ))}
            {people.map((a) => {
              const t = seconds(value(a.id, 'time'));
              return (
                <Fragment key={a.id}>
                  <tr>
                    <td>{a.name}</td>
                    <td>{field(a, 'time', '总用时', true)}</td>
                    <td>{t ? clock((t * 500) / distance) : '—'}</td>
                    <td>{field(a, 'rate', '平均桨频')}</td>
                    <td>{field(a, 'power', '平均功率')}</td>
                    <td>
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => expand(expanded === a.id ? undefined : a.id)}
                      >
                        {expanded === a.id ? '收起' : '分段'}
                      </button>
                    </td>
                  </tr>
                  {expanded === a.id && (
                    <tr>
                      <td colSpan={6}>
                        <div className="erg-splits">
                          {segments.map((i) => (
                            <div key={i}>
                              {(i + 1) * 500} m {field(a, 's' + i, '第' + (i + 1) + '段用时', true)}{' '}
                              桨频 {field(a, 'r' + i, '第' + (i + 1) + '段桨频')}
                            </div>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      )}</ErgExcelImport>
    </TemplatePreviewDialog>
  );
}
