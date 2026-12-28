import { useState, useEffect, Fragment } from 'react';
import { ChevronLeft, Plus, Search, Timer } from 'lucide-react';
import { api } from '../api';
import { ChartCard } from '../components/PageLayout';
import { TemplatePreviewDialog } from '../components/TemplatePreviewDialog';
import type { Athlete } from '../types';
import { ergDistances, type ErgScore, type ErgResult, type ErgQuery } from '../../shared/erg-tests';
import './ErgTests.css';

type Props = Omit<ErgQuery, 'distance'> & {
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
  const parts = s.trim().replace('：', ':').split(':');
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
export function ErgToolbar({
  distance,
  setDistance,
  athleteName,
  canEditEntry,
  onEntry,
  onBack,
  entryDisabled,
}: {
  distance: number;
  setDistance: (n: number) => void;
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
        <span className="erg-crumb">
          全组{athleteName ? <> › <strong>{athleteName}</strong></> : ''}
        </span>
      </div>
      <div className="erg-toolbar-right">
        {athleteName && (
          <button type="button" className="secondary-button" onClick={onBack}>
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
  onBack,
  onSelectAthlete,
}: {
  distance: number;
  athleteName?: string;
  participatedCount?: number;
  athletes: Athlete[];
  canEditEntry: boolean;
  entryDisabled?: boolean;
  onEntry: () => void;
  onBack: () => void;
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
        {athleteName && (
          <button type="button" className="secondary-button" onClick={onBack}>
            <ChevronLeft size={16} aria-hidden="true" />
            返回全组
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
  return <Results {...p} distance={distance} key={distance} setDistance={setDistance} />;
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
}: Props & { distance: number; setDistance: (n: number) => void }) {
  const [data, set] = useState<ErgResult[]>();
  const [error, fail] = useState('');
  const [open, toggle] = useState(false);
  const [retry, reload] = useState(0);
  const [notice, tell] = useState('');
  useEffect(() => {
    let live = true;
    api.ergTests({ teamId, from, to, distance }).then(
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
  }, [teamId, from, to, distance, retry]);
  const scores = data ?? [];
  const focus = scores.find((s) => s.date >= from);
  const group = roster
    .map((a) => {
      const now = scores.find(
        (s) => s.athleteId === a.id && s.date === focus?.date && s.protocol === focus.protocol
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
  const athleteName = person?.a.name;
  return (
    <>
      <ErgToolbar
        distance={distance}
        setDistance={setDistance}
        athleteName={athleteName}
        canEditEntry={canEditEntry}
        entryDisabled={!data || !roster.length}
        onEntry={() => toggle(true)}
        onBack={() => select(null)}
      />
      <ChartCard title="测功仪">
        {notice && <span role="status">{notice}</span>}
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
        ) : !times.length ? (
          <ErgEmptyState
            distance={distance}
            athletes={group.map((r) => r.a)}
            canEditEntry={canEditEntry}
            entryDisabled={!roster.length}
            onEntry={() => toggle(true)}
            onBack={() => select(null)}
            onSelectAthlete={select}
          />
        ) : athleteName && !current ? (
          <ErgEmptyState
            distance={distance}
            athleteName={athleteName}
            participatedCount={times.length}
            athletes={[]}
            canEditEntry={canEditEntry}
            entryDisabled={!roster.length}
            onEntry={() => toggle(true)}
            onBack={() => select(null)}
            onSelectAthlete={select}
          />
        ) : (
          <>
            <div className="erg-summary">
              {focus?.date}
              {person ? (
                <>
                  <strong>
                    {person.a.name}　{clock(current?.time)}
                  </strong>
                  较上次 {diff(current?.time, prior?.time)}　较组均 {diff(current?.time, mean)}{' '}
                  {current && '第 ' + rank(current) + ' / ' + times.length + ' 名'}
                  {halves(current) != null && halves(prior) != null && (
                    <span>后半程较上次 {diff(halves(current), halves(prior))}</span>
                  )}
                </>
              ) : (
                <>
                  组均 <strong>{clock(mean)}</strong> 参测 {times.length} / {group.length} 人　
                  {group.filter((r) => r.prev && r.now && r.now.time < r.prev.time).length} 人进步
                </>
              )}
            </div>
            <div className="table-scroll">
              <table className="data-table erg-table">
                {person ? (
                  <>
                    <thead>
                      <tr>
                        {['分段', '本次', '上次 ' + (prior?.date ?? ''), '变化', '桨频 / spm'].map(
                          (l) => (
                            <th key={l}>{l}</th>
                          )
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {Array.from({ length: distance / 500 }, (_, i) => (
                        <tr key={i}>
                          <td>{(i + 1) * 500} m</td>
                          <td>{clock(current?.splits[i])}</td>
                          <td>{clock(prior?.splits[i])}</td>
                          <td>{diff(current?.splits[i], prior?.splits[i])}</td>
                          <td>{current?.rates[i] ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </>
                ) : (
                  <>
                    <thead>
                      <tr>
                        {[
                          '排名',
                          '运动员',
                          '总用时',
                          '配速 / 500 m',
                          '桨频 / spm',
                          '功率 / W',
                          '快 ← 组均 → 慢',
                          '较上次',
                        ].map((l) => (
                          <th key={l}>{l}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {group.map(({ a, now, prev }) => (
                        <tr key={a.id}>
                          <td>{now ? rank(now) : '—'}</td>
                          <td>
                            <button
                              type="button"
                              className="secondary-button"
                              onClick={() => select(a.id)}
                            >
                              {a.name} ›
                            </button>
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
                      ))}
                    </tbody>
                  </>
                )}
              </table>
            </div>
          </>
        )}
      </ChartCard>
      {open && (
        <Entry
          {...{ date, scores, distance, from, to, teamId }}
          people={person ? [person.a] : roster}
          close={() => toggle(false)}
          saved={(rows, n) => {
            set(rows);
            toggle(false);
            tell('已保存 ' + n + ' 人的成绩');
          }}
        />
      )}
    </>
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
        onChange={(e) => set({ ...draft, [a.id]: { ...draft[a.id], [key]: e.target.value } })}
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
      if (!rows.length) throw Error('请填写成绩');
      wait(true);
      saved(await api.ergTests({ from, to, distance, teamId }, { date, rows }), rows.length);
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
          <button type="button" className="primary-button" disabled={busy} onClick={save}>
            保存成绩
          </button>
        </>
      }
    >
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
    </TemplatePreviewDialog>
  );
}
