import { useState, type MouseEvent, type FocusEvent } from 'react';
import { dailyDuration, planDuration, stackOrder } from './plan-duration';
import type { TeamPlanSession } from '../../shared/team-plan';
import type { TeamPlanWeek } from '../../shared/team-plan-week';
import { isStretch } from '../../shared/plan-duration';
import './PlanDuration.css';
import './PlanSession.css';

const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 });
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });
const share = (value: number | null, total: number) =>
  value === null || !total ? '—' : percent.format(value / total);
const minutes = (v: number | null) => (v === null ? '未填写' : number.format(v) + ' 分钟');
type Row = {
  name: string;
  value: number | null;
  color: string;
  kind: string;
  detail: boolean;
  day?: string;
  dailyTotal?: number;
};

const overviewColors = [
  '#3567B8', '#25958E', '#7970BE', '#CB754F', '#367FA3', '#B65D7A',
  '#5366A1', '#44876F', '#9770A5', '#BC873B', '#488AC5', '#287283',
];

export function PlanDuration({
  sessions = [],
  totals,
  physicalOnly = false,
  week,
  slots,
}: {
  sessions?: readonly TeamPlanSession[];
  week?: string;
  slots?: TeamPlanWeek['slots'];
  totals?: Parameters<typeof planDuration>[1];
  physicalOnly?: boolean;
}) {
  const [selected, select] = useState('');
  const [byItem, setByItem] = useState(false);
  const [wholeWeek, setWholeWeek] = useState(false);
  const onlyStretch =
    week && sessions.every((s) => s.category !== 'recovery' || isStretch(s.content));
  const label = (name: string) => (onlyStretch && name === '恢复' ? '拉伸' : name);
  const days = week ? dailyDuration(sessions, week, slots) : [];
  const [tip, setTip] = useState<{ row: Row; x: number; y: number } | null>(null);
  const { types, projects } = planDuration(sessions, totals);
  const groups = types
    .filter((t) => !physicalOnly || t.name === '体能' || t.name === '恢复')
    .map((t) => {
      const parts = projects(t.name).map((p, index) => ({
        ...p,
        color: totals ? overviewColors[index % overviewColors.length] : p.color,
        kind: t.name,
        detail: true,
      }));
      const stack = stackOrder(parts);
      return {
        ...t,
        kind: t.name,
        detail: false,
        stack,
        items: [...stack, ...parts.filter((p) => !p.value)],
      };
    });
  const periods = wholeWeek ? [{ date: '', weekday: '', rest: false, groups }] : days;
  const maximum = Math.max(
    0,
    ...periods.flatMap((period) =>
      period.groups.flatMap((group) =>
        byItem ? group.items.map((item) => item.value) : [group.value ?? 0]
      )
    )
  );
  const dailyStep = Math.max(1, Math.ceil(maximum / 5));
  const current = groups.find((g) => g.name === selected);
  const rows: Row[] = current?.items ?? groups;
  const total = groups.reduce((sum, t) => sum + (t.value ?? 0), 0);
  const max = Math.max(...groups.map((t) => t.value ?? 0));
  const step = Math.max(1, Math.ceil(max / 5));
  const sum = current ? (current.value ?? 0) : total;
  const filled = current ? current.value !== null : groups.some((g) => g.value !== null);
  const active = tip?.row;
  function description(r: Row) {
    if (r.day)
      return [
        r.day + ' · ' + label(r.kind),
        r.name + ' ' + minutes(r.value),
        '占当天' + label(r.kind) + ' ' + share(r.value, r.dailyTotal ?? 0),
        '当天' + label(r.kind) + ' ' + minutes(r.dailyTotal ?? null),
      ];
    const category = groups.find((g) => g.name === r.kind);
    return [
      r.detail ? r.kind + ' · ' + r.name : r.name,
      '计划时长  ' + minutes(r.value),
      ...(r.detail ? ['占' + r.kind + '时长  ' + share(r.value, category?.value ?? 0)] : []),
      (totals ? '占所选周期时长  ' : '占全周时长  ') + share(r.value, total),
    ];
  }
  function interact(row: Row) {
    const match =
      active &&
      active.kind === row.kind &&
      (!row.detail || !active.detail || active.name === row.name);
    function show(event: MouseEvent<Element> | FocusEvent<Element>) {
      const box = event.currentTarget.closest('.plan-duration')!.getBoundingClientRect();
      const target = event.currentTarget.getBoundingClientRect();
      const x = ('clientX' in event ? event.clientX : target.left + target.width / 2) - box.left;
      const y = ('clientY' in event ? event.clientY : target.top) - box.top;
      setTip({
        row,
        x: Math.max(0, x + 215 > box.width ? x - 214 : x + 12),
        y: Math.max(0, Math.min(y - 40, box.height - 135)),
      });
    }
    return {
      'data-hover': active ? (match ? 'on' : 'off') : undefined,
      onMouseEnter: show,
      onMouseLeave: () => setTip(null),
      onFocus: show,
      onBlur: () => setTip(null),
      onClick: () => {
        select(row.kind);
        setTip(null);
      },
    };
  }
  let offset = 0;
  return (
    <section
      className={week ? 'plan-duration plan-duration-week' : 'plan-duration'}
      aria-label="计划时长分布"
      onKeyDown={(e) => {
        if (e.key === 'Escape') setTip(null);
      }}
    >
      <div className="duration-heading">
        <h4>{physicalOnly ? '体能与恢复计划时长' : '计划时长分析'}</h4>
        <span>
          {groups.some((g) => g.value !== null) ? '共 ' + minutes(total) : '暂无已填写的计划时长'}
        </span>
      </div>
      <div className="duration-layout">
        <div className="duration-pie">
          <div className="plan-mode" role="group" aria-label="时长占比范围">
            {['', ...groups.map((g) => g.name)].map((name) => (
              <button
                key={name}
                type="button"
                className="secondary-button"
                aria-pressed={(current?.name ?? '') === name}
                onClick={() => {
                  select(name);
                  setTip(null);
                }}
              >
                {label(name) || '大项对比'}
              </button>
            ))}
          </div>
          <div className="duration-ring">
            <svg viewBox="0 0 200 200" aria-hidden="true">
              <circle cx="100" cy="100" r="82" stroke="var(--line)" />
              {sum > 0 &&
                rows.map((row) => {
                  if (!row.value) return null;
                  const width = (100 * row.value) / sum;
                  const start = offset;
                  offset += width;
                  return (
                    <circle
                      key={row.name}
                      cx="100"
                      cy="100"
                      r="82"
                      stroke={row.color}
                      pathLength={100}
                      strokeDasharray={width + ' 100'}
                      strokeDashoffset={-start}
                      {...interact(row)}
                    />
                  );
                })}
            </svg>
            <div aria-live="polite">
              {label(current?.name ?? '') || '全部大项'}
              <strong>{filled ? number.format(sum) : '—'}</strong>
              {filled ? '分钟' : '暂无时长'}
            </div>
          </div>
          <div className="duration-stats" key={selected}>
            {rows.map((row) => (
              <button
                type="button"
                key={row.kind + row.name}
                className="duration-stat"
                {...interact(row)}
              >
                <i style={{ background: row.color }} />
                <span>{row.detail ? row.name : label(row.name)}</span>
                <span>{minutes(row.value)}</span>
                <span>{share(row.value, sum)}</span>
              </button>
            ))}
          </div>
        </div>
        {week ? (
          <div className="duration-bars">
            <div className="daily-duration-head">
              <b>
                {wholeWeek ? '全周' : '每日'}
                {byItem ? '小项' : '分类'}时长
              </b>
              <small>分钟</small>
              <div className="duration-controls">
                {[
                  { name: '统计维度', labels: ['分类', '小项'], value: byItem, set: setByItem },
                  {
                    name: '统计周期',
                    labels: ['按天', '全周'],
                    value: wholeWeek,
                    set: setWholeWeek,
                  },
                ].map((control) => (
                  <div
                    role="group"
                    aria-label={control.name}
                    className="daily-switch"
                    key={control.name}
                  >
                    {control.labels.map((text, index) => (
                      <button
                        type="button"
                        key={text}
                        aria-pressed={control.value === Boolean(index)}
                        onClick={() => {
                          control.set(Boolean(index));
                          setTip(null);
                        }}
                      >
                        {text}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            </div>
            <div
              key={String(wholeWeek) + String(byItem)}
              className="daily-scroll"
              role="region"
              aria-label="计划时长柱状图"
              tabIndex={0}
            >
              <div
                className="duration-plot"
                data-period={wholeWeek ? 'week' : 'day'}
                data-view={byItem ? 'items' : 'categories'}
              >
                {Array.from({ length: 6 }, (_, i) => (
                  <div className="duration-tick" key={i} style={{ bottom: i * 20 + '%' }}>
                    <span>{number.format(i * dailyStep)}</span>
                  </div>
                ))}
                {periods.map((day) => (
                  <div className="daily-cluster" key={day.date}>
                    {day.rest && <small className="daily-rest">休息</small>}
                    {byItem
                      ? day.groups.map((group) => {
                          if (!group.items.length) return null;
                          const items = [...group.items].sort((a, b) => b.value - a.value);
                          return (
                            <div
                              className="duration-band"
                              key={group.name}
                              style={{
                                backgroundColor: group.color + '19',
                                flexGrow: items.length,
                              }}
                            >
                              <strong>{label(group.name)}</strong>
                              {items.map((item) => {
                                const row = {
                                  ...item,
                                  kind: group.name,
                                  detail: true,
                                  day: day.date,
                                  dailyTotal: group.value ?? 0,
                                };
                                return (
                                  <div key={item.name} className="duration-column">
                                    <button
                                      type="button"
                                      className="duration-axis"
                                      aria-label={description(row).join('，')}
                                      {...interact(row)}
                                    >
                                      {item.name}
                                    </button>
                                    {item.value > 0 && (
                                      <button
                                        type="button"
                                        className="duration-block"
                                        tabIndex={-1}
                                        aria-label={description(row).join('，')}
                                        style={{
                                          height: (item.value / (dailyStep * 5)) * 100 + '%',
                                          backgroundColor: item.color,
                                        }}
                                        {...interact(row)}
                                      />
                                    )}
                                    <b>{number.format(item.value)}</b>
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })
                      : day.groups.map((group) => {
                          const amount = group.value;
                          return (
                            <div className="duration-column" key={group.name}>
                              <button
                                type="button"
                                className="duration-axis"
                                aria-label={
                                  day.date + ' ' + label(group.name) + ' ' + minutes(amount)
                                }
                                aria-pressed={current?.kind === group.name}
                                onClick={() => select(group.name)}
                              >
                                {label(group.name)}
                              </button>
                              {group.stack.map((item) => {
                                const row = {
                                  ...item,
                                  kind: group.name,
                                  detail: true,
                                  day: day.date,
                                  dailyTotal: amount ?? 0,
                                };
                                const height = item.value / (dailyStep * 5);
                                return (
                                  <button
                                    type="button"
                                    key={item.name}
                                    className="duration-block"
                                    style={{
                                      height: height * 100 + '%',
                                      backgroundColor: item.color,
                                    }}
                                    aria-label={description(row).join('，')}
                                    {...interact(row)}
                                  >
                                    {height >= 0.08 && group.stack.length > 1 && (
                                      <span>{number.format(item.value)}</span>
                                    )}
                                  </button>
                                );
                              })}
                              {amount !== null && <b>{number.format(amount)}</b>}
                            </div>
                          );
                        })}
                    {!wholeWeek && (
                      <div className="daily-date">
                        {day.date.slice(5).replace('-', '/')} <small>{day.weekday}</small>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="duration-bars">
            <b>各大项时长</b>{'\u3000'}<small>分钟</small>
            <div className="duration-plot">
              {Array.from({ length: 6 }, (_, i) => (
                <div className="duration-tick" key={i} style={{ bottom: i * 20 + '%' }}>
                  <span>{number.format(i * step)}</span>
                </div>
              ))}
              {groups.map((g) => (
                <div key={g.name} className="duration-column">
                  <button
                    type="button"
                    className="duration-axis"
                    aria-pressed={current?.name === g.name}
                    {...interact(g)}
                  >
                    {g.name}
                  </button>
                  {g.stack.map((item) => {
                    const height = item.value / (step * 5);
                    return (
                      <button
                        key={item.name}
                        type="button"
                        className="duration-block"
                        style={{ height: height * 100 + '%', backgroundColor: item.color }}
                        aria-label={description(item).join('，')}
                        {...interact(item)}
                      >
                        {height >= 0.085 && number.format(item.value)}
                      </button>
                    );
                  })}
                  <b>{g.value === null ? '未填写' : number.format(g.value)}</b>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="duration-legend">
          <b>训练小项</b>
          {groups.map((g) => (
            <div key={g.name}>
              <small>{label(g.name)}</small>
              {g.items.length
                ? g.items.map((item) => (
                    <button
                      type="button"
                      key={item.name}
                      aria-label={description(item).join('，')}
                      {...interact(item)}
                    >
                      <i style={{ background: item.color }} />
                      <span>{item.name}</span>
                      {week && (
                        <>
                          <span>{number.format(item.value)} 分</span>
                          <span>{share(item.value, g.value ?? 0)}</span>
                        </>
                      )}
                    </button>
                  ))
                : '—'}
            </div>
          ))}
        </div>
      </div>
      {tip && (
        <div className="duration-tip" role="tooltip" style={{ left: tip.x, top: tip.y }}>
          {description(tip.row).map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </div>
      )}
    </section>
  );
}
