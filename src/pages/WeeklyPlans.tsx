import { useEffect, useState } from 'react';
import { api } from '../api';
import { weekStart, weekDate } from '../../shared/team-plan-week';
import { projectLabel } from '../../shared/projects';
import type { WeeklyRow } from '../../shared/weekly-status';

export function WeeklyPlans({
  today,
  coach,
  team,
  project,
  version,
}: {
  today: string;
  coach: string;
  team: string;
  project: string;
  version: number;
}) {
  const [week, setWeek] = useState(weekStart(today));
  const [mode, setMode] = useState('按周');
  const history = mode !== '按周';
  const monthly = mode === '按月';
  const currentMonth = today.slice(0, 7);
  const [month, setMonth] = useState(currentMonth);
  const firstDay = month + '-01';
  const nextMonth = weekDate(firstDay, 32).slice(0, 7);
  const lastDay = weekDate(nextMonth + '-01', -1);
  const [from, start] = useState(today.slice(0, 7) + '-01');
  const [to, end] = useState(today);
  const [rows, setRows] = useState<WeeklyRow[]>([]);
  const [error, fail] = useState('');
  const [loading, load] = useState(true);
  const [status, filter] = useState('');
  const [detail, open] = useState<WeeklyRow>();
  const [index, setIndex] = useState(0);
  useEffect(() => {
    setIndex(0);
    open(undefined);
  }, [status, team, project, from, to, week, coach, version, mode, month]);
  const a = monthly
      ? weekDate(firstDay, (8 - new Date(firstDay).getUTCDay()) % 7)
      : history
        ? from
        : week,
    b = monthly ? (lastDay > today ? today : lastDay) : history ? to : week;
  useEffect(() => {
    const c = new AbortController();
    load(true);
    fail('');
    open(undefined);
    if (monthly && a > b) {
      setRows([]);
      load(false);
      return () => c.abort();
    }
    api
      .weeklyPlans(new URLSearchParams({ from: a, to: b, coach }), c.signal)
      .then((result) => {
        if (!c.signal.aborted) setRows(result);
      })
      .catch(() => {
        if (!c.signal.aborted) fail('周计划加载失败，请检查日期范围或刷新重试');
      })
      .finally(() => {
        if (!c.signal.aborted) load(false);
      });
    return () => c.abort();
  }, [a, b, coach, version, monthly]);
  const scope = rows.filter(
    (r) => (!team || String(r.id) === team) && (!project || r.project === project)
  );
  const shown = scope.filter((r) => !status || r.status === status);
  const count = (list: WeeklyRow[], name: string) => list.filter((r) => r.status === name).length;
  const rate = (list: WeeklyRow[]) => {
    const closed = list.filter((r) => r.closed && r.status !== '时间未知');
    return closed.length
      ? ((100 * count(closed, '按时填写')) / closed.length).toFixed(1) + '%'
      : '—';
  };
  const weeks = [...new Set(scope.map((r) => r.week))].sort();
  const pages = new Map<number, { name: string; leader: string; teams: Map<number, WeeklyRow> }>();
  for (const row of shown) {
    for (const person of row.coaches.length
      ? row.coaches
      : [{ id: 0, name: '未分配', leader: '' }]) {
      const page = pages.get(person.id) ?? { ...person, teams: new Map<number, WeeklyRow>() };
      page.teams.set(row.id, row);
      pages.set(person.id, page);
    }
  }
  const current = [...pages.values()][index];
  const groups = current ? [...current.teams.values()] : [];
  const states = ['按时填写', '超时填写', '未填写', '待填写', '时间未知'];
  async function download() {
    const x = await import('@e965/xlsx');
    const book = x.utils.book_new();
    if (monthly) {
      const teams = [...new Map(shown.map((r) => [r.id, r])).values()];
      x.utils.book_append_sheet(
        book,
        x.utils.aoa_to_sheet([
          ['月份', '项目', '队伍', '教练员', '区域负责人', '应写周次', ...states, '按时填写率'],
          ...teams.map((r) => {
            const list = scope.filter((v) => v.id === r.id);
            return [
              month,
              projectLabel(r.project),
              r.name,
              r.coach,
              r.leader,
              list.length,
              ...states.map((s) => count(list, s)),
              rate(list),
            ];
          }),
        ]),
        '月度汇总'
      );
    }
    x.utils.book_append_sheet(
      book,
      x.utils.aoa_to_sheet([
        [
          '项目',
          '队伍',
          '教练员',
          '区域负责人',
          '周一',
          '状态',
          '首次填齐',
          '已填时段',
          '缺失时段',
        ],
        ...shown.map((r) => [
          projectLabel(r.project),
          r.name,
          r.coach,
          r.leader,
          r.week,
          r.status,
          r.first,
          28 - r.missing.length,
          r.missing.join('、'),
        ]),
      ]),
      monthly ? '逐周明细' : '周计划'
    );
    x.writeFile(book, '周计划-' + (monthly ? month : a) + '.xlsx');
  }
  return (
    <>
      <div className="upload-bar">
        {['按周', '按月', '自定义'].map((value) => (
          <button
            key={value}
            aria-pressed={mode === value}
            className={mode === value ? 'primary-button' : 'secondary-button'}
            onClick={() => setMode(value)}
          >
            {value}
          </button>
        ))}
        {monthly ? (
          <>
            <button
              className="secondary-button"
              onClick={() => setMonth(weekDate(firstDay, -1).slice(0, 7))}
            >
              上月
            </button>
            <input
              type="month"
              aria-label="统计月份"
              value={month}
              max={currentMonth}
              onChange={(e) => {
                if (e.target.value)
                  setMonth(e.target.value > currentMonth ? currentMonth : e.target.value);
              }}
            />
            <button
              className="secondary-button"
              disabled={month >= currentMonth}
              onClick={() => setMonth(nextMonth)}
            >
              下月
            </button>
            <button className="secondary-button" onClick={() => setMonth(currentMonth)}>
              本月
            </button>
          </>
        ) : history ? (
          <>
            <input
              aria-label="开始日期"
              type="date"
              value={from}
              max={today}
              onChange={(e) => start(e.target.value > today ? today : e.target.value)}
            />
            <input
              aria-label="结束日期"
              type="date"
              value={to}
              max={today}
              onChange={(e) => end(e.target.value > today ? today : e.target.value)}
            />
          </>
        ) : (
          <>
            <button className="secondary-button" onClick={() => setWeek(weekDate(week, -7))}>
              上周
            </button>
            {week} — {weekDate(week, 6)}
            <button
              className="secondary-button"
              disabled={weekDate(week, 7) > today}
              onClick={() => setWeek(weekDate(week, 7))}
            >
              下周
            </button>
            <button className="secondary-button" onClick={() => setWeek(weekStart(today))}>
              本周
            </button>
          </>
        )}
        <select aria-label="填写状态" value={status} onChange={(e) => filter(e.target.value)}>
          <option value="">全部状态</option>
          {states.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <button
          className="secondary-button"
          disabled={!shown.length || loading || !!error}
          onClick={() => void download().catch(() => fail('导出失败'))}
        >
          导出 Excel
        </button>
      </div>
      <p>北京时间周一 24:00 截止 · 28 个时段均须安排训练或休息 · 按当前授权在训队伍统计</p>
      {loading ? (
        <p>加载中…</p>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : (
        <>
          <div className="upload-cards weekly-cards">
            {['', ...states].map((s, i) =>
              s === '时间未知' && !count(scope, s) ? null : (
                <button
                  key={s}
                  className="overview-metric"
                  data-tone={['blue', 'green', 'amber', 'red', 'blue', 'gray'][i]}
                  onClick={() => filter(s)}
                >
                  <span>{s || (history ? '应写队伍周次' : '应写队伍')}</span>
                  <strong>{s ? count(scope, s) : scope.length}</strong>
                </button>
              )
            )}
            <div className="overview-metric">
              按时填写率<strong>{rate(scope)}</strong>
            </div>
          </div>
          {current && (
            <div className="team-data-layout">
              <aside className="team-info-card" aria-label="队伍信息">
                <h3>队伍信息</h3>
                {[
                  ['项目', [...new Set(groups.map((r) => projectLabel(r.project)))].join('、')],
                  ['队伍', groups.map((r) => r.name).join('、')],
                  ['教练员', current.name],
                  ['区域负责人', current.leader || '—'],
                ].map(([label, value]) => (
                  <div className="team-info-item" key={label}>
                    <span>{label}</span>
                    <strong>{value}</strong>
                  </div>
                ))}
              </aside>
              <div className="upload-scroll">
                {detail && !monthly && (
                  <div>
                    <button className="secondary-button" onClick={() => open(undefined)}>
                      收起
                    </button>{' '}
                    {detail.name} · {detail.week} · {detail.status} · 已填{' '}
                    {28 - detail.missing.length}/28
                    <p>
                      {detail.missing.join('、') || '已填齐'} {detail.first}
                    </p>
                  </div>
                )}
                <table className="data-table" aria-label="周计划">
                  <thead>
                    <tr>
                      {groups.length > 1 && <th>队伍</th>}
                      {history ? (
                        <>
                          {weeks.map((w) => (
                            <th key={w}>{monthly ? w.slice(5).replace('-', '/') : w}</th>
                          ))}
                          <th>超时</th>
                          <th>未写</th>
                          <th>按时率</th>
                        </>
                      ) : (
                        <>
                          <th>状态</th>
                          <th>首次填齐</th>
                          <th>时段</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {groups.map((r) => {
                      const list = scope.filter((v) => v.id === r.id);
                      const cell = (v: WeeklyRow) => (
                        <button
                          className="secondary-button"
                          aria-pressed={detail === v}
                          data-status={v.status}
                          onClick={() => open(v)}
                        >
                          {monthly
                            ? v.status
                                .replace('未填写', '未写')
                                .replace('待填写', '待填')
                                .replace('填写', '')
                            : v.status}
                        </button>
                      );
                      return (
                        <tr key={r.id}>
                          {groups.length > 1 && <td>{r.name}</td>}
                          {history ? (
                            <>
                              {weeks.map((w) => {
                                const v = list.find((item) => item.week === w);
                                return <td key={w}>{v ? cell(v) : '—'}</td>;
                              })}
                              <td>{count(list, '超时填写')}</td>
                              <td>{count(list, '未填写')}</td>
                              <td>{rate(list)}</td>
                            </>
                          ) : (
                            <>
                              <td>{cell(r)}</td>
                              <td>{r.first || '—'}</td>
                              <td>{28 - r.missing.length}/28</td>
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {monthly && detail && (
                  <div className="weekly-detail">
                    <button className="secondary-button" onClick={() => open(undefined)}>
                      收起
                    </button>
                    <strong>
                      {detail.name}　{detail.week} — {weekDate(detail.week, 6)}
                    </strong>
                    <p>
                      已填 {28 - detail.missing.length}/28　
                      {detail.missing.length ? '缺' + detail.missing.join('、') : detail.first}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
          {current && (
            <footer className="upload-bar">
              <button
                className="secondary-button"
                disabled={!index}
                onClick={() => {
                  open(undefined);
                  setIndex(index - 1);
                }}
              >
                上一页
              </button>
              {index + 1} / {pages.size}
              <button
                className="secondary-button"
                disabled={index + 1 >= pages.size}
                onClick={() => {
                  open(undefined);
                  setIndex(index + 1);
                }}
              >
                下一页
              </button>
            </footer>
          )}
          {!shown.length && <p>暂无符合条件的队伍</p>}
        </>
      )}
    </>
  );
}
