import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
} from 'lucide-react';
import { api } from '../api';
import { weekStart, weekDate } from '../../shared/team-plan-week';
import { projectLabel } from '../../shared/projects';
import type { WeeklyRow } from '../../shared/weekly-status';
import { uniqueTeams } from './team-pagination';

export function WeeklyPlans({
  today,
  coach,
  team,
  project,
  version,
  exportSlot,
}: {
  today: string;
  coach: string;
  team: string;
  project: string;
  version: number;
  exportSlot?: HTMLElement | null;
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
  const teams = uniqueTeams(shown);
  const currentIndex = Math.min(index, Math.max(0, teams.length - 1));
  const active = teams[currentIndex];
  const weeks = [...new Set(scope.filter((r) => r.id === active?.id).map((r) => r.week))].sort();
  const states = ['按时填写', '超时填写', '未填写', '待填写', '时间未知'];
  async function download() {
    const x = await import('@e965/xlsx');
    const book = x.utils.book_new();
    if (monthly) {
      const teamRows = uniqueTeams(shown);
      x.utils.book_append_sheet(
        book,
        x.utils.aoa_to_sheet([
          ['月份', '项目', '队伍', '教练员', '区域负责人', '应写周次', ...states, '按时填写率'],
          ...teamRows.map((r) => {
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
        <div
          className="week-plan-switch solid-switch"
          role="group"
          aria-label="统计粒度"
          data-count={3}
          data-index={['按周', '按月', '自定义'].indexOf(mode)}
        >
          <span className="week-plan-switch-thumb" aria-hidden="true" />
          {(['按周', '按月', '自定义'] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              onClick={() => setMode(value)}
            >
              {value}
            </button>
          ))}
        </div>
        {monthly ? (
          <>
            <button
              className="secondary-button"
              onClick={() => setMonth(weekDate(firstDay, -1).slice(0, 7))}
            >
              <ChevronLeft size={16} aria-hidden />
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
              <ChevronRight size={16} aria-hidden />
            </button>
            <button className="secondary-button" onClick={() => setMonth(currentMonth)}>
              <CalendarDays size={16} aria-hidden />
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
              <ChevronLeft size={16} aria-hidden />
              上周
            </button>
            {week} — {weekDate(week, 6)}
            <button
              className="secondary-button"
              disabled={weekDate(week, 7) > today}
              onClick={() => setWeek(weekDate(week, 7))}
            >
              下周
              <ChevronRight size={16} aria-hidden />
            </button>
            <button className="secondary-button" onClick={() => setWeek(weekStart(today))}>
              <CalendarDays size={16} aria-hidden />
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
        {exportSlot &&
          createPortal(
            <button
              className="primary-button export-excel-button"
              disabled={!shown.length || loading || !!error}
              onClick={() => void download().catch(() => fail('导出失败'))}
            >
              <Download size={16} aria-hidden />
              导出 Excel
            </button>,
            exportSlot
          )}
      </div>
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
          {active && (
            <div className="team-data-layout">
              <aside className="team-info-card" aria-label="队伍信息">
                <h3>队伍信息</h3>
                <div className="team-info-item">
                  <span>项目</span>
                  <strong>{projectLabel(active.project)}</strong>
                </div>
                <div className="team-info-item">
                  <span>队伍</span>
                  <strong>{active.name}</strong>
                </div>
                <div className="team-info-item">
                  <span>教练员</span>
                  <strong>{active.coach || '—'}</strong>
                </div>
                <div className="team-info-item">
                  <span>区域负责人</span>
                  <strong>{active.leader || '—'}</strong>
                </div>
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
                    <tr key={active.id}>
                      {history ? (
                        <>
                          {weeks.map((w) => {
                            const v = scope.find((item) => item.id === active.id && item.week === w);
                            return (
                              <td key={w}>
                                {v ? (
                                  <button
                                    className="secondary-button"
                                    aria-pressed={detail === v}
                                    data-status={v.status}
                                    onClick={() => open(v)}
                                  >
                                    {v.status
                                      .replace('未填写', '未写')
                                      .replace('待填写', '待填')
                                      .replace('填写', '')}
                                  </button>
                                ) : (
                                  '—'
                                )}
                              </td>
                            );
                          })}
                          <td>{count(scope.filter((v) => v.id === active.id), '超时填写')}</td>
                          <td>{count(scope.filter((v) => v.id === active.id), '未填写')}</td>
                          <td>{rate(scope.filter((v) => v.id === active.id))}</td>
                        </>
                      ) : (
                        <>
                          <td>
                            <button
                              className="secondary-button"
                              aria-pressed={detail === active}
                              data-status={active.status}
                              onClick={() => open(active)}
                            >
                              {active.status}
                            </button>
                          </td>
                          <td>{active.first || '—'}</td>
                          <td>{28 - active.missing.length}/28</td>
                        </>
                      )}
                    </tr>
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
          {active && (
            <footer className="upload-bar">
              <span className="upload-pager">
                <button
                  type="button"
                  aria-label="上一页"
                  disabled={!currentIndex}
                  onClick={() => {
                    open(undefined);
                    setIndex(currentIndex - 1);
                  }}
                >
                  ‹
                </button>
                <span>{currentIndex + 1} / {teams.length}</span>
                <button
                  type="button"
                  aria-label="下一页"
                  disabled={currentIndex + 1 >= teams.length}
                  onClick={() => {
                    open(undefined);
                    setIndex(currentIndex + 1);
                  }}
                >
                  ›
                </button>
              </span>
            </footer>
          )}
          {!shown.length && <p className="upload-empty">暂无符合条件的队伍</p>}
        </>
      )}
    </>
  );
}
