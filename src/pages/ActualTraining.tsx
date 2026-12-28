import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
} from 'lucide-react';
import { api } from '../api';
import { weekDate, weekStart, planWeekdays } from '../../shared/team-plan-week';
import { projectLabel } from '../../shared/projects';
import type { ActualTeam, ActualDay } from '../../shared/actual-training';
import { uniqueTeams, teamCoachLabel, teamLeaderLabel } from './team-pagination';

function totals(days: ActualDay[]) {
  const count = (...states: string[]) => days.filter((d) => states.includes(d.status)).length;
  const reported = count('已报'),
    missing = count('未报', '部分缺失'),
    pending = count('待上传'),
    review = count('未关联');
  const required = reported + missing + pending + review;
  return {
    reported,
    missing,
    pending,
    review,
    required,
    rate: required ? ((reported * 100) / required).toFixed(1) + '%' : '—',
  };
}
export function ActualTraining({
  today,
  team,
  coach,
  project,
  version,
  exportSlot,
}: {
  today: string;
  team: string;
  coach: string;
  project: string;
  version: number;
  exportSlot?: HTMLElement | null;
}) {
  const [mode, setMode] = useState('按周');
  const [view, setView] = useState('每日统计');
  const [week, setWeek] = useState(weekStart(today));
  const [month, setMonth] = useState(today.slice(0, 7));
  const [start, setStart] = useState(today.slice(0, 7) + '-01');
  const [end, setEnd] = useState(today);
  const [rows, setRows] = useState<ActualTeam[]>([]);
  const [error, fail] = useState('');
  const [loading, load] = useState(true);
  const [page, setPage] = useState(0);
  const [detail, open] = useState('');
  const first = month + '-01';
  const next = weekDate(first, 32).slice(0, 7);
  const from = mode === '按周' ? week : mode === '按月' ? first : start;
  const last =
    mode === '按周' ? weekDate(week, 6) : mode === '按月' ? weekDate(next + '-01', -1) : end;
  const to = last > today ? today : last;
  useEffect(() => {
    const controller = new AbortController();
    fail('');
    load(true);
    api
      .actualTraining(new URLSearchParams({ from, to, coach }), controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setRows(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) fail('加载失败，请检查日期范围或刷新重试');
      })
      .finally(() => {
        if (!controller.signal.aborted) load(false);
      });
    return () => controller.abort();
  }, [from, to, coach, version]);
  useEffect(() => {
    setPage(0);
    open('');
  }, [team, project, coach, from, to, version]);
  const scope = rows.filter(
    (t) => (!team || String(t.id) === team) && (!project || t.project === project)
  );
  const all = scope.flatMap((t) => t.days);
  const summary = totals(all);
  const teams = uniqueTeams(scope);
  const currentIndex = Math.min(page, Math.max(0, teams.length - 1));
  const active = teams[currentIndex];
  const days = active?.days ?? [];
  const dates = [...new Set(days.map((d) => d.date))].sort();
  const people = [...new Map(days.map((d) => [d.id, d.name])).entries()];
  const missing = days.filter((d) => ['未报', '部分缺失'].includes(d.status));
  const weeks = [...new Set(dates.map(weekStart))];
  const daily = (date: string) => days.filter((d) => d.date === date);
  const label = (date: string) => date.slice(5).replace('-', '/');
  const cell = (date: string) => {
    const list = daily(date);
    if (!list.length) return '—';
    const t = totals(list);
    if (!t.required) return list.every((d) => d.status === '休息') ? '休息' : '无计划';
    return (
      <button
        type="button"
        className="secondary-button"
        data-status={
          t.missing ? '未填写' : t.review ? '超时填写' : t.pending ? '待填写' : '按时填写'
        }
        aria-pressed={detail === date}
        onClick={() => open(date)}
      >
        {t.missing}/{t.required}
        {t.pending ? ' 待传' : t.review ? ' 待核' : ''}
      </button>
    );
  };
  async function download() {
    const x = await import('@e965/xlsx');
    const book = x.utils.book_new();
    const info = (t: ActualTeam) => [
      projectLabel(t.project),
      t.name,
      t.coaches.map((c) => c.name).join('、'),
      [...new Set(t.coaches.map((c) => c.leader).filter(Boolean))].join('、'),
    ];
    const headers = ['项目', '队伍', '教练员', '区域负责人', '日期'];
    x.utils.book_append_sheet(
      book,
      x.utils.aoa_to_sheet([
        [...headers, '应报', '已报', '未报', '待上传', '未关联', '上传率'],
        ...scope.flatMap((t) =>
          [...new Set(t.days.map((d) => d.date))].map((date) => {
            const v = totals(t.days.filter((d) => d.date === date));
            return [
              ...info(t),
              date,
              v.required,
              v.reported,
              v.missing,
              v.pending,
              v.review,
              v.rate,
            ];
          })
        ),
      ]),
      '每日统计'
    );
    x.utils.book_append_sheet(
      book,
      x.utils.aoa_to_sheet([
        [...headers, '运动员', '状态', '缺失训练', '待核对'],
        ...scope.flatMap((t) =>
          t.days.map((d) => [
            ...info(t),
            d.date,
            d.name,
            d.status,
            d.missing.join('、'),
            d.review.join('、'),
          ])
        ),
      ]),
      '运动员明细'
    );
    x.writeFile(book, '实际训练-' + from + '.xlsx');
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
          {(['按周', '按月', '自定义'] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
            >
              {m}
            </button>
          ))}
        </div>
        {mode === '按周' ? (
          <>
            <button className="secondary-button" onClick={() => setWeek(weekDate(week, -7))}>
              <ChevronLeft size={16} aria-hidden />
              上周
            </button>
            {week} — {to}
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
        ) : mode === '按月' ? (
          <>
            <button
              className="secondary-button"
              onClick={() => setMonth(weekDate(first, -1).slice(0, 7))}
            >
              <ChevronLeft size={16} aria-hidden />
              上月
            </button>
            <input
              type="month"
              aria-label="统计月份"
              value={month}
              max={today.slice(0, 7)}
              onChange={(e) => {
                if (e.target.value)
                  setMonth(e.target.value > today.slice(0, 7) ? today.slice(0, 7) : e.target.value);
              }}
            />
            <button
              className="secondary-button"
              disabled={next > today.slice(0, 7)}
              onClick={() => setMonth(next)}
            >
              下月
              <ChevronRight size={16} aria-hidden />
            </button>
            <button className="secondary-button" onClick={() => setMonth(today.slice(0, 7))}>
              <CalendarDays size={16} aria-hidden />
              本月
            </button>
          </>
        ) : (
          <>
            <input
              aria-label="开始日期"
              type="date"
              max={today}
              value={start}
              onChange={(e) => setStart(e.target.value > today ? today : e.target.value)}
            />
            <input
              aria-label="结束日期"
              type="date"
              max={today}
              value={end}
              onChange={(e) => setEnd(e.target.value > today ? today : e.target.value)}
            />
          </>
        )}
        {exportSlot &&
          createPortal(
            <button
              className="primary-button export-excel-button"
              disabled={loading || !all.length}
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
            {[
              ['应报人天', summary.required],
              ['已报人天', summary.reported],
              ['未报人天', summary.missing],
              ['上传率', summary.rate],
              ['待上传', summary.pending],
              ['未关联', summary.review],
            ].map(([name, value], i) => (
              <div
                key={name}
                className="overview-metric"
                data-tone={['blue', 'green', 'red', 'blue', 'blue', 'amber'][i]}
              >
                <span>{name}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
          <div className="upload-bar">
            <div
              className="week-plan-switch solid-switch"
              role="group"
              aria-label="视图"
              data-count={3}
              data-index={['每日统计', '运动员明细', '未上传清单'].indexOf(view)}
            >
              <span className="week-plan-switch-thumb" aria-hidden="true" />
              {(['每日统计', '运动员明细', '未上传清单'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => {
                    setView(v);
                    open('');
                  }}
                >
                  {v}
                </button>
              ))}
            </div>
            {view === '每日统计' && <span>未报人数 / 应报人数</span>}
          </div>
          {active ? (
            <>
              <div className="team-data-layout">
                <aside className="team-info-card">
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
                    <strong>{teamCoachLabel(active)}</strong>
                  </div>
                  <div className="team-info-item">
                    <span>区域负责人</span>
                    <strong>{teamLeaderLabel(active)}</strong>
                  </div>
                </aside>
                <div className="upload-scroll">
                  <table className="data-table" aria-label={view}>
                    {view === '每日统计' ? (
                      <>
                        <thead>
                          <tr>
                            <th>周次</th>
                            {planWeekdays.map((d) => (
                              <th key={d}>{d}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {weeks.map((w) => (
                            <tr key={w}>
                              <th>{label(w)}</th>
                              {planWeekdays.map((d, i) => {
                                const date = weekDate(w, i);
                                return (
                                  <td key={d}>
                                    {date < from || date > last ? (
                                      ''
                                    ) : (
                                      <>
                                        <div>{label(date)}</div>
                                        {cell(date)}
                                      </>
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </>
                    ) : view === '运动员明细' ? (
                      <>
                        <thead>
                          <tr>
                            <th data-pin="运动员">运动员</th>
                            {dates.map((d) => (
                              <th key={d}>{label(d)}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {people.map(([id, name]) => (
                            <tr key={id}>
                              <td data-pin="运动员">{name}</td>
                              {days
                                .filter((d) => d.id === id)
                                .map((d) => (
                                  <td key={d.date}>{d.status}</td>
                                ))}
                            </tr>
                          ))}
                        </tbody>
                      </>
                    ) : (
                      <>
                        <thead>
                          <tr>
                            <th>日期</th>
                            <th>运动员</th>
                            <th>状态</th>
                            <th>缺失训练</th>
                          </tr>
                        </thead>
                        <tbody>
                          {missing.map((d) => (
                            <tr key={d.id + d.date}>
                              <td>{d.date}</td>
                              <td>{d.name}</td>
                              <td>{d.status}</td>
                              <td>{d.missing.join('、')}</td>
                            </tr>
                          ))}
                        </tbody>
                      </>
                    )}
                  </table>
                  {view === '未上传清单' && !missing.length && (
                    <p className="upload-empty">暂无未上传记录</p>
                  )}
                  {detail && (
                    <div className="weekly-detail">
                      <button className="secondary-button" onClick={() => open('')}>
                        收起
                      </button>
                      <strong>
                        {detail}　未报 {totals(daily(detail)).missing} 人
                      </strong>
                      {daily(detail)
                        .filter((d) => d.missing.length || d.review.length)
                        .map((d) => (
                          <p key={d.id}>
                            {d.name}　{d.status}　{d.missing.join('、')} {d.review.join('、')}
                          </p>
                        ))}
                    </div>
                  )}
                </div>
              </div>
              <footer className="upload-bar">
                <span className="upload-pager">
                  <button
                    type="button"
                    aria-label="上一页"
                    disabled={!currentIndex}
                    onClick={() => {
                      setPage(currentIndex - 1);
                      open('');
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
                      setPage(currentIndex + 1);
                      open('');
                    }}
                  >
                    ›
                  </button>
                </span>
              </footer>
            </>
          ) : (
            <p className="upload-empty">暂无符合条件的队伍</p>
          )}
        </>
      )}
    </>
  );
}
