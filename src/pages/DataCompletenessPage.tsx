import { useEffect, useMemo, useState } from 'react';
import {
  RefreshCw,
  Download,
  Users,
  ClipboardList,
  Dumbbell,
  Activity,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Info,
} from 'lucide-react';
import { api } from '../api';
import type { Athlete } from '../types';
import { projectLabel } from '../../shared/projects';
import { PageContainer, PageHeader } from '../components/PageLayout';
import { completeness } from './completeness';
import { report, tabIntro, tabs, type Tab, type Results } from './completenessReport';
import { columnWeights, columnWidths } from './completeness-widths';
import { teamTestDays } from './completeness-test-days';
import { CollectionNoteCell } from './CollectionNoteCell';
import './DataCompletenessPage.css';

type NoteCategory = 'basic' | 'fitness' | 'fms';
type Line = ReturnType<typeof report>['lines'][number];
const noteKey = (athleteId: number, category: string, day: string) =>
  `${athleteId}\u0000${category}\u0000${day}`;
function filterLines(
  lines: Line[],
  o: {
    head: string[];
    nameColumn: string;
    query: string;
    chosen: string;
    status: string;
  }
) {
  return lines.filter((r) => {
    if (!String(r.cells[o.head.indexOf(o.nameColumn)]).includes(o.query.trim())) return false;
    if (o.chosen) {
      const value = r.cells[o.head.indexOf(o.chosen)];
      if (o.status === '未测该项') return value === '';
      if (o.status === '已测该项') return value !== '';
    }
    return !o.status || r.state === o.status || (!o.chosen && o.status.endsWith('该项'));
  });
}
function groupLines(lines: Line[]) {
  const groups = new Map<string, Line[]>();
  for (const row of lines) {
    const key = `${row.cells[0] ?? ''}\u0000${row.cells[1] ?? ''}`;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return [...groups.values()];
}
const initial = {
  coach: '',
  project: '',
  team: '',
  from: '',
  to: '',
  query: '',
  metric: '',
  status: '',
  latest: false,
  testDay: '',
  page: 1,
  tab: '体能测试' as Tab,
};
function CompactValues({ items }: { items: { label: string; value: string | number }[] }) {
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronUp : ChevronDown;
  if (!items.length) return <>—</>;
  return (
    <div className="upload-values">
      {(open ? items : items.slice(0, 6)).map(({ label, value }) => {
        const [name, unit] = label.split(/(?= \([^()]+\)(?: · \d+)?$)/);
        return (
          <span key={label}>
            {name}
            {unit && <small>{unit}</small>}
            <strong>{value}</strong>
          </span>
        );
      })}
      {items.length > 6 && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Chevron size={16} aria-hidden />
          {open ? '收起指标' : '展开其余 ' + (items.length - 6) + ' 项'}
        </button>
      )}
    </div>
  );
}

import {ActualTraining} from './ActualTraining';
import {WeeklyPlans} from './WeeklyPlans';
export default function DataCompletenessPage({
  athletes,
  isCoach,
  onRefresh,
}: {
  athletes: Athlete[];
  isCoach: boolean;
  onRefresh: () => void;
}) {
  const [f, set] = useState(initial);
  const [period,setPeriod]=useState<'' | '周计划' | '实际训练'>('');
  const weekly=!!period;
  const [matrix, setMatrix] = useState<Partial<Record<Tab, boolean>>>({});
  const [hidden, setHidden] = useState<Partial<Record<Tab, string[]>>>({});
  const update = (v: Partial<typeof initial>) => set((old) => ({ ...old, page: 1, ...v }));
  const [data, save] = useState<Results>();
  const [error, fail] = useState('');
  const [actionError, setActionError] = useState('');
  const [version, reload] = useState(0);
  const [exportError, setExportError] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    save(undefined);
    fail('');
    api
      .completenessTests(c.signal)
      .then((v) => {
        if (!c.signal.aborted) save(v);
      })
      .catch(() => {
        if (!c.signal.aborted) fail('统计加载失败，请刷新重试。');
      });
    return () => c.abort();
  }, [version]);
  const { coach, project, team, from, to, tab, metric, status, latest, testDay } = f;
  const invalid = !!from && !!to && from > to;
  const summary = tab === '综合统计',
    test = tab === '体能测试' || tab === 'FMS';
  const { people, scope } = useMemo(() => {
    const roster = athletes.filter(
      (a) =>
        (!coach || a.coachUsers?.some((c) => String(c.id) === coach)) &&
        (!project || a.project === project) &&
        (!team || String(a.teamId) === team)
    );
    const scope = {
      today: data?.today ?? '',
      plans: data?.plans,
      tests: data?.tests.filter((t) => (!from || t.day >= from) && (!to || t.day <= to)) ?? [],
    };
    return { scope, people: completeness(roster, scope) };
  }, [athletes, data, coach, project, team, from, to]);
  // 先按全量记录确定当前分页对应的队伍，使测试日期下拉只列出该队真实有上传的日期。
  const fullGrid = useMemo(
    () => report(people, scope, tab, isCoach, from, to, latest, coach),
    [people, scope, tab, isCoach, from, to, latest, coach]
  );
  const fullRows = useMemo(
    () =>
      filterLines(fullGrid.lines, {
        head: fullGrid.head,
        nameColumn: summary ? '教练员' : '运动员',
        query: f.query,
        chosen: fullGrid.columns.includes(metric) ? metric : '',
        status,
      }),
    [fullGrid, summary, f.query, metric, status]
  );
  const currentTeamIds = useMemo(() => {
    const groups = groupLines(fullRows);
    const current = groups[Math.min(f.page, Math.max(1, groups.length)) - 1] ?? [];
    return new Set(current.map((r) => r.id));
  }, [fullRows, f.page]);
  const testDates = useMemo(
    () => teamTestDays(scope.tests, currentTeamIds, tab === 'FMS' ? 'fms' : 'fitness'),
    [scope.tests, currentTeamIds, tab]
  );
  // testDay 为空或超出当前队伍范围时自动跟随该队最新测试日期，'all' 表示查看全部日期。
  const activeDay =
    test && testDay !== 'all'
      ? testDates.includes(testDay)
        ? testDay
        : testDates[0] || ''
      : '';
  const grid = useMemo(
    () =>
      activeDay
        ? report(
            people,
            { ...scope, tests: scope.tests.filter((t) => t.day === activeDay) },
            tab,
            isCoach,
            from,
            to,
            latest,
            coach
          )
        : fullGrid,
    [people, scope, tab, isCoach, from, to, latest, coach, activeDay, fullGrid]
  );
  const rowNoteDay = (r: { day?: string }) => r.day || activeDay;
  const notes = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of data?.notes ?? []) map.set(noteKey(n.athleteId, n.category, n.day), n.note);
    return map;
  }, [data]);
  const noteCategory: NoteCategory =
    tab === '基础信息' ? 'basic' : tab === 'FMS' ? 'fms' : 'fitness';
  const { head, columns } = grid;
  const chosen = columns.includes(metric) ? metric : '';
  const shown = head
    .map((_, i) => i)
    .filter((i) => !chosen || !columns.includes(head[i]) || head[i] === chosen);
  const rows = useMemo(
    () =>
      filterLines(grid.lines, {
        head,
        nameColumn: summary ? '教练员' : '运动员',
        query: f.query,
        chosen,
        status,
      }),
    [grid, head, summary, f.query, chosen, status]
  );
  const teamGroups = useMemo(() => groupLines(rows), [rows]);
  const pages = Math.max(1, teamGroups.length),
    page = Math.min(f.page, pages);
  const visible = teamGroups[page - 1] ?? [];
  const roster = athletes.filter(
    (a) => !coach || a.coachUsers?.some((c) => String(c.id) === coach)
  );
  const coaches = new Map(
    athletes.flatMap((a) => a.coachUsers?.map((c) => [String(c.id), c.displayName] as const) ?? [])
  );
  const projects = new Set(roster.map((a) => a.project));
  const teams = new Map(
    roster
      .filter((a) => a.teamId && (!project || project === a.project))
      .map((a) => [String(a.teamId), a.team])
  );
  const switchTab = (tab: Tab, status = '') =>
    update({
      tab,
      status,
      metric: '',
      query: '',
      latest: false,
      testDay: '',
    });
  function saveNote(athleteId: number, category: NoteCategory, day: string, note: string) {
    const key = noteKey(athleteId, category, day);
    save((old) =>
      old
        ? {
            ...old,
            notes: [
              ...(old.notes ?? []).filter(
                (n) => noteKey(n.athleteId, n.category, n.day) !== key
              ),
              ...(note ? [{ athleteId, category, day, note }] : []),
            ],
          }
        : old
    );
  }
  const cards = [
    [Users, '运动员总数', people.length, isCoach ? '体能测试' : '综合统计', '', 'blue'],
    [
      ClipboardList,
      '基础信息缺失',
      people.filter((r) => r.missing.length).length,
      '基础信息',
      '部分缺失',
      'amber',
    ],
    [Dumbbell, '体测未测', people.filter((r) => !r.fitness).length, '体能测试', '未测试', 'red'],
    [Activity, 'FMS未测', people.filter((r) => !r.fms).length, 'FMS', '未测试', 'blue'],
    [CalendarClock, '日期待核查', people.filter((r) => r.issues.size).length, '数据异常', '', 'amber'],
  ] as const;
  async function download() {
    try {
      setExportError(false);
      const x = await import('@e965/xlsx');
      const book = x.utils.book_new();
      const cols = shown;
      const sheet = x.utils.aoa_to_sheet([
        cols.map((i) => head[i]),
        ...rows.map((r) =>
          cols.map((i) =>
            head[i] === '备注'
              ? notes.get(noteKey(r.id, noteCategory, rowNoteDay(r))) ?? ''
              : r.cells[i]
          )
        ),
      ]);
      sheet['!cols'] = cols.map((i) => ({
        wch: head[i] === '缺失项' || head[i] === '疑点' || head[i] === '备注' ? 50 : 20,
      }));
      x.utils.book_append_sheet(book, sheet, tab);
      x.writeFile(book, tab + '-' + data?.today + '.xlsx');
    } catch {
      setExportError(true);
    }
  }
  const mergeCount = summary ? 2 : head.indexOf('运动员') + 1;
  const canSwitch = tab === '体能测试' || tab === 'FMS' || tab === '基础信息';
  const compact = canSwitch && !matrix[tab] && !chosen;
  const excluded = hidden[tab] ?? [];
  const metricStart = head.indexOf('运动员') + 1 + (test ? 1 : 0);
  const isMetric = (i: number) => i >= metricStart && i < metricStart + columns.length;
  const teamInfoColumns = summary ? [0, 1, 2] : isCoach ? [0, 1] : [0, 1, 2];
  const display = shown.filter(
    (i) =>
      !teamInfoColumns.includes(i) &&
      (!isMetric(i) || chosen || (!compact && !excluded.includes(head[i])))
  );
  if (compact) {
    const anchor = head.indexOf(test ? '测试日期' : '运动员');
    display.splice(display.indexOf(anchor) + 1, 0, -1);
  }
  // 管理视角固定项目、队伍、教练员，运动员及测试数据随横向滚动。
  // 教练账号隐藏教练员列后，只固定项目和队伍。
  const pinned = isCoach ? 2 : 3;
  const fixedWidths = isCoach ? [90, 150] : [90, 150, 110];
  const weights = columnWeights(head, display, visible, metricStart, columns.length, test);
  const { widths, minWidth } = columnWidths(weights, compact);
  const teamInfo = visible[0]
    ? teamInfoColumns
        .filter((i) => head[i])
        .map((i) => ({ label: head[i], value: visible[0].cells[i] }))
    : [];
  if(visible[0]){
    const names=people.filter(({a})=>projectLabel(a.project)===visible[0].cells[0]&&a.team===visible[0].cells[1])
      .flatMap(({a})=>a.coachUsers??[]).filter(c=>!coach||String(c.id)===coach)
      .map(c=>data?.supervisors?.[c.displayName.trim()]).filter(Boolean);
    teamInfo.push({label:'区域负责人',value:[...new Set(names)].join('、')});
  }
  const pin = (i: number) =>
    i >= 0 && i < pinned
      ? {
          'data-pin': head[i],
          'data-edge': i === pinned - 1,
          style: { left: fixedWidths.slice(0, i).reduce((a, b) => a + b, 0) },
        }
      : {};
  function span(i: number, j: number) {
    if (j >= mergeCount) return 1;
    const same = (k: number) =>
      visible[k] &&
      head.slice(0, j + 1).every((_, x) => visible[i].cells[x] === visible[k].cells[x]) &&
      (head[j] !== '运动员' || visible[i].id === visible[k].id);
    if (same(i - 1)) return 0;
    let n = 1;
    while (same(i + n)) n++;
    return n;
  }
  return (
    <PageContainer className="uploads">
      <PageHeader
        title="数据采集统计"
        actions={
          <>
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                onRefresh();
                reload((v) => v + 1);
              }}
            >
              <RefreshCw size={16} aria-hidden />
              刷新
            </button>
            {!weekly&&<button data-action="file"
              type="button"
              className="secondary-button info-button"
              disabled={!rows.length || !data || invalid}
              onClick={download}
            >
              <Download size={16} aria-hidden />
              导出 Excel
            </button>}
          </>
        }
      />
      <div className="upload-bar">
        {!isCoach && (
          <label>
            教练员
            <select
              value={coach}
              onChange={(e) =>
                update({ coach: e.target.value, project: '', team: '', metric: '', status: '' })
              }
            >
              <option value="">全部教练员</option>
              {[...coaches].map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          项目
          <select
            value={project}
            onChange={(e) => update({ project: e.target.value, team: '', metric: '', status: '' })}
          >
            <option value="">全部项目</option>
            {[...projects].map((p) => (
              <option key={p} value={p}>
                {projectLabel(p)}
              </option>
            ))}
          </select>
        </label>
        <label>
          队伍
          <select
            value={team}
            onChange={(e) => update({ team: e.target.value, metric: '', status: '' })}
          >
            <option value="">全部队伍</option>
            {[...teams].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {!weekly&&<><label>
          日期范围
          <input
            aria-label="开始日期"
            type="date"
            data-filled={!!from}
            value={from}
            onChange={(e) => update({ from: e.target.value, status: '' })}
          />
        </label>
        至
        <input
          type="date"
          aria-label="结束日期"
          data-filled={!!to}
          value={to}
          onChange={(e) => update({ to: e.target.value, status: '' })}
        />
        </>}
        <button type="button" className="secondary-button" onClick={() => set({ ...initial, tab })}>
          重置
        </button>
      </div>
      {exportError && <p role="alert">导出失败，请重试。</p>}
      {actionError && <p role="alert">{actionError}</p>}
      {(!weekly&&invalid) || error ? (
        <p role="alert">{invalid ? '开始日期不能晚于结束日期' : error}</p>
      ) : !data ? (
        <p role="status">正在加载统计…</p>
      ) : (
        <>
          {!weekly&&<div className="upload-cards">
            {cards.map(([Icon, name, num, target, state, tone]) => (
              <button
                type="button"
                className="overview-metric"
                data-tone={tone}
                key={name}
                onClick={() => switchTab(target, state)}
              >
                <span><Icon size={16} aria-hidden />{name}</span>
                <strong>{num}</strong>
              </button>
            ))}
          </div>}
          <section className="panel">
            <div className="upload-tabs">
              {tabs
                .filter((t) => !isCoach || t !== '综合统计')
                .map((t) => (
                  <button
                    type="button"
                    key={t}
                    aria-pressed={!weekly&&tab === t}
                    onClick={() => {setPeriod('');switchTab(t)}}
                  >
                    {t}
                  </button>
                ))}
              {(['周计划','实际训练'] as const).map(t=><button key={t} type="button" aria-pressed={period===t} onClick={()=>setPeriod(t)}>{t}</button>)}
            </div>
            <p className="upload-intro" role="note">
              <Info size={14} aria-hidden />
              {tabIntro[period || tab]}
            </p>
            {period==='实际训练'?<ActualTraining today={data.today} coach={coach} team={team} project={project} version={version}/>:weekly?<WeeklyPlans today={data.today} coach={coach} team={team} project={project} version={version}/>:<>
            <div className="upload-bar">
              {!summary && tab !== '数据异常' && (
                <>
                  <select
                    aria-label="指标"
                    value={chosen}
                    onChange={(e) => update({ metric: e.target.value, status: '' })}
                  >
                    <option value="">全部指标</option>
                    {columns.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                  <select
                    aria-label="状态"
                    value={status}
                    onChange={(e) => update({ status: e.target.value })}
                  >
                    <option value="">全部状态</option>
                    {(chosen
                      ? ['已测该项', '未测该项']
                      : [
                          '完整',
                          '部分缺失',
                          ...(test ? ['未测试'] : []),
                          ...(tab === '体能测试' ? ['未配置'] : []),
                        ]
                    ).map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                  {test && (
                    <select
                      aria-label="测试日期"
                      value={activeDay || 'all'}
                      onChange={(e) =>
                        update({ testDay: e.target.value === 'all' ? 'all' : e.target.value })
                      }
                    >
                      <option value="all">全部日期</option>
                      {testDates.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  )}
                </>
              )}
              <input
                type="search"
                aria-label="搜索"
                placeholder={summary ? '搜索教练员' : '搜索运动员'}
                value={f.query}
                onChange={(e) => update({ query: e.target.value })}
              />
              {canSwitch && !chosen && (
                <div className="upload-toggle" role="group" aria-label="表格布局">
                  {['精简模式', '矩阵模式'].map((label, i) => (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={compact === (i === 0)}
                      onClick={() => setMatrix({ ...matrix, [tab]: i === 1 })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {test && !activeDay && (
                <div className="upload-toggle">
                  {['全部记录', '最近一次'].map((v, i) => (
                    <button
                      type="button"
                      key={v}
                      aria-pressed={latest === !!i}
                      onClick={() => update({ latest: !!i })}
                    >
                      {v}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {canSwitch && !compact && !chosen && columns.length > 0 && (
              <details className="upload-chooser" key={tab}>
                <summary>
                  显示指标（{columns.filter((k) => !excluded.includes(k)).length}/{columns.length}）
                </summary>
                <div>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => setHidden({ ...hidden, [tab]: [] })}
                  >
                    全选
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => setHidden({ ...hidden, [tab]: columns })}
                  >
                    清空
                  </button>
                  {columns.map((k) => (
                    <label key={k}>
                      <input
                        type="checkbox"
                        checked={!excluded.includes(k)}
                        onChange={(e) =>
                          setHidden({
                            ...hidden,
                            [tab]: e.target.checked
                              ? excluded.filter((x) => x !== k)
                              : [...excluded, k],
                          })
                        }
                      />
                      {k}
                    </label>
                  ))}
                </div>
              </details>
            )}
            <div className="team-data-layout">
              <aside className="team-info-card" aria-label="队伍信息">
                <h3>队伍信息</h3>
                {teamInfo.map(({ label, value }) => (
                  <div key={label} className="team-info-item">
                    <span>{label}</span>
                    <strong>{value || '—'}</strong>
                  </div>
                ))}
              </aside>
              <div
                className={`upload-scroll${compact ? ' is-compact' : ''}`}
                key={tab + compact + chosen + page}
              >
                <table
                  className="data-table"
                  aria-label={tab}
                  style={minWidth ? { minWidth } : undefined}
                >
                  <colgroup>
                    {display.map((i, index) => (
                      <col key={i} style={{ width: widths[index] }} />
                    ))}
                  </colgroup>
                  <thead>
                    <tr>
                      {display.map((i) => (
                        <th key={i} {...pin(i)}>
                          {i === -1 ? (test ? '测试成绩' : '档案信息') : head[i]}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((r, i) => (
                      <tr key={i}>
                        {display.map((j) => {
                          if (j === -1)
                            return (
                              <td key={j}>
                                <CompactValues
                                  key={r.id + ':' + r.cells[mergeCount]}
                                  items={columns.flatMap((label, index) => {
                                    const value = r.cells[metricStart + index];
                                    return value === '' ? [] : [{ label, value }];
                                  })}
                                />
                              </td>
                            );
                          const n = span(i, j),
                            v = r.cells[j],
                            k = head[j];
                          return n ? (
                            <td
                              key={j}
                              rowSpan={n}
                              {...pin(j)}
                              className={v === '' && r.missing.includes(k) ? 'upload-missing' : ''}
                            >
                              {k === '备注' ? (
                                <CollectionNoteCell
                                  athleteId={r.id}
                                  category={noteCategory}
                                  day={rowNoteDay(r)}
                                  note={notes.get(noteKey(r.id, noteCategory, rowNoteDay(r))) ?? ''}
                                  onSave={(text) => saveNote(r.id, noteCategory, rowNoteDay(r), text)}
                                  onError={setActionError}
                                />
                              ) : k.endsWith('完整度') ? (
                                <b data-state={r.state}>{v}</b>
                              ) : v === '' ? (
                                '—'
                              ) : (
                                v
                              )}
                            </td>
                          ) : null;
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            {!rows.length && <p role="status">当前范围暂无符合条件的记录</p>}
            <footer className="upload-bar">
              共 {teamGroups.length} 个队伍，{rows.length} 条记录
              <button
                type="button"
                className="secondary-button"
                disabled={page === 1}
                onClick={() => update({ page: page - 1 })}
              >
                上一页
              </button>
              {page} / {pages}
              <button
                type="button"
                className="secondary-button"
                disabled={page === pages}
                onClick={() => update({ page: page + 1 })}
              >
                下一页
              </button>
            </footer></>}
          </section>
        </>
      )}
    </PageContainer>
  );
}
