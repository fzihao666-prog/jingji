import { useEffect, useId, useRef, useState } from 'react';
import { planWeekPeriods, weekDate, weekStart } from '../../shared/team-plan-week';
import type {
  TrainingConfirmation,
  TrainingPart,
  TrainingPreview,
  TrainingReview,
  TrainingSource,
} from '../../shared/team-training-stats';

function initial(row: TrainingSource): TrainingPart {
  return { period: '', durationMin: row.durationMin, distanceKm: row.distanceKm };
}
const options = planWeekPeriods.map((p) => (
  <option key={p.code} value={p.code}>
    {p.label}
  </option>
));
type Mode = TrainingConfirmation['mode'];

export function TeamTrainingPlanDialog({
  preview,
  team,
  busy,
  error,
  review,
  onConfirm,
  onCancel,
  onBack,
  onRefresh,
}: {
  preview: TrainingPreview;
  team: string;
  busy: boolean;
  error: string;
  review?: TrainingReview;
  onConfirm: (input: TrainingConfirmation) => void;
  onCancel: () => void;
  onBack: () => void;
  onRefresh: () => void;
}) {
  const { rows, snapshot, hasStats, future } = preview;
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [parts, setParts] = useState(() => rows.map((row) => [initial(row)]));
  const weeks = [...new Set(rows.map((row) => weekStart(row.date)))];
  const [week, setWeek] = useState(weeks[0]);
  const [category, setCategory] = useState('');
  const [date, setDate] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  const [mode, setMode] = useState<Mode>('both');
  const [warning, setWarning] = useState('');
  const current = rows
    .map((row, i) => ({ ...row, i }))
    .filter((row) => weekStart(row.date) === week);
  const visible = current.filter(
    (row) => (!category || category === row.category) && (!date || date === row.date)
  );
  const selectable = visible.filter((row) => parts[row.i].length === 1).map((row) => row.i);
  const done = parts.filter((group) => group.every((p) => p.period)).length;
  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useEffect(() => {
    dialog.current?.querySelector('h2')?.focus();
  }, [review]);
  function update(i: number, next: TrainingPart[]) {
    setParts(parts.map((group, index) => (i === index ? next : group)));
    setWarning('');
  }
  function submit(choice: Mode) {
    if (choice !== 'stats') setMode(choice);
    setWarning('');
    if (choice !== 'stats') {
      const missing = parts.findIndex((group, i) =>
        group.some(
          (p) =>
            !p.period ||
            (rows[i].durationMin !== null && (p.durationMin === null || p.durationMin < 0)) ||
            (rows[i].distanceKm !== null && (p.distanceKm === null || p.distanceKm < 0)) ||
            (!p.durationMin && !p.distanceKm)
        )
      );
      if (missing !== -1) {
        setWeek(weekStart(rows[missing].date));
        setDate('');
        setCategory('');
        setSelected([]);
        setWarning(
          rows[missing].date +
            ' ' +
            rows[missing].category +
            (parts[missing].some((p) => !p.period)
              ? ' 尚未分配时段'
              : ' 请检查拆分数值，每个时段须有训练量且不能超过总量')
        );
        return;
      }
    }
    onConfirm({
      mode: choice,
      snapshot,
      allocations: choice === 'stats' ? undefined : parts,
      reviewed: Boolean(review),
    });
  }
  return (
    <dialog
      className="team-training-mapping-dialog training-sync"
      ref={dialog}
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <h2 id={title} tabIndex={-1}>
        {review ? '更新已有训练计划' : '分配训练时段'} · {team}
      </h2>
      <fieldset disabled={busy}>
        {review ? (
          <div className="training-sync-scroll">
            <table>
              <thead>
                <tr>
                  <th>日期</th>
                  <th>原安排</th>
                  <th>更新后</th>
                  <th>涉及个人调整</th>
                </tr>
              </thead>
              <tbody>
                {review.changes.map((change, i) => (
                  <tr key={i}>
                    <td>{change.date}</td>
                    <td>{change.before}</td>
                    <td>{change.after}</td>
                    <td>{change.overrides}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <>
            <div className="team-training-controls">
              <select
                aria-label="自然周"
                value={week}
                onChange={(e) => {
                  setWeek(e.target.value);
                  setDate('');
                  setCategory('');
                  setSelected([]);
                }}
              >
                {weeks.map((w) => (
                  <option key={w} value={w}>
                    {w} 至 {weekDate(w, 6)}
                  </option>
                ))}
              </select>
              <select
                aria-label="筛选日期"
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  setSelected([]);
                }}
              >
                <option value="">全部日期</option>
                {[...new Set(current.map((r) => r.date))].map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
              <select
                aria-label="筛选分项"
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setSelected([]);
                }}
              >
                <option value="">全部分项</option>
                {[...new Set(current.map((r) => r.category))].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <select
                aria-label="批量设置时段"
                value=""
                disabled={!selected.length}
                onChange={(e) => {
                  const period = e.target.value;
                  setParts(
                    parts.map((group, i) =>
                      selected.includes(i) ? [{ ...group[0], period }] : group
                    )
                  );
                  setSelected([]);
                  setWarning('');
                }}
              >
                <option value="" disabled>
                  批量设置时段
                </option>
                {options}
              </select>
              <span role="status">
                已分配 {done}/{rows.length}
              </span>
            </div>
            <div className="training-sync-scroll">
              <table>
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label="全选可批量设置的分项"
                        checked={
                          !!selectable.length && selectable.every((i) => selected.includes(i))
                        }
                        onChange={(e) => setSelected(e.target.checked ? selectable : [])}
                      />
                    </th>
                    <th>日期</th>
                    <th>训练分项</th>
                    <th>距离 (km)</th>
                    <th>时长 (min)</th>
                    <th>时段</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.flatMap((row, k) => {
                    const { i } = row;
                    const group = parts[i];
                    const split = group.length > 1;
                    return group.map((part, j) => {
                      const label = row.date + ' ' + row.category + ' 第' + (j + 1) + '段';
                      return (
                        <tr key={i + '-' + j}>
                          <td>
                            {!split && (
                              <input
                                type="checkbox"
                                aria-label={'选择' + label}
                                checked={selected.includes(i)}
                                onChange={(e) =>
                                  setSelected(
                                    e.target.checked
                                      ? [...selected, i]
                                      : selected.filter((x) => x !== i)
                                  )
                                }
                              />
                            )}
                          </td>
                          <td>
                            {!j && visible[k - 1]?.date !== row.date ? row.date.slice(5) : ''}
                          </td>
                          <td>{!j && row.category}</td>
                          {(['distanceKm', 'durationMin'] as const).map((key) => (
                            <td key={key}>
                              {row[key] === null ? (
                                '—'
                              ) : !split ? (
                                part[key]
                              ) : j === group.length - 1 ? (
                                <span>余 {part[key]}</span>
                              ) : (
                                <input
                                  type="number"
                                  step="any"
                                  min={0}
                                  max={row[key]}
                                  value={part[key] ?? ''}
                                  aria-label={label + (key === 'distanceKm' ? '距离' : '时长')}
                                  onChange={(e) => {
                                    const next = group.map((p) => ({ ...p }));
                                    next[j][key] =
                                      e.target.value === '' ? null : e.target.valueAsNumber;
                                    const rest =
                                      row[key]! -
                                      next.slice(0, -1).reduce((n, p) => n + (p[key] ?? 0), 0);
                                    const rounded = Number(rest.toPrecision(15));
                                    next[next.length - 1][key] =
                                      Math.abs(rounded - rest) <= Number.EPSILON * row[key]!
                                        ? rounded
                                        : rest;
                                    update(i, next);
                                  }}
                                />
                              )}
                            </td>
                          ))}
                          <td>
                            <select
                              aria-label={label + '时段'}
                              value={part.period}
                              onChange={(e) =>
                                update(
                                  i,
                                  group.map((p, index) =>
                                    index === j ? { ...p, period: e.target.value } : p
                                  )
                                )
                              }
                            >
                              <option value="">请选择</option>
                              {planWeekPeriods.map((p) => (
                                <option
                                  key={p.code}
                                  value={p.code}
                                  disabled={group.some(
                                    (other) => other !== part && other.period === p.code
                                  )}
                                >
                                  {p.label}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            {!j && group.length < 4 && (
                              <button
                                type="button"
                                className="secondary-button"
                                onClick={() => {
                                  setSelected(selected.filter((x) => x !== i));
                                  const last = group[group.length - 1];
                                  update(i, [
                                    ...group.slice(0, -1),
                                    {
                                      period: last.period,
                                      durationMin: row.durationMin === null ? null : 0,
                                      distanceKm: row.distanceKm === null ? null : 0,
                                    },
                                    { ...last, period: '' },
                                  ]);
                                }}
                              >
                                拆分
                              </button>
                            )}
                            {j === 1 && (
                              <button
                                type="button"
                                className="secondary-button"
                                onClick={() =>
                                  update(i, [{ ...initial(row), period: group[0].period }])
                                }
                              >
                                取消拆分
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    });
                  })}
                </tbody>
              </table>
              {!visible.length && <p>没有符合筛选条件的分项</p>}
            </div>
          </>
        )}
        {future && <small>未来日期只生成计划，不计入统计。</small>}
        {(warning || error) && (
          <div role="alert">
            {warning || error}{' '}
            {error.includes('刷新预览') && (
              <button type="button" className="secondary-button" onClick={onRefresh}>
                刷新预览
              </button>
            )}
          </div>
        )}
        <div className="team-training-controls">
          <button type="button" className="secondary-button" onClick={review ? onBack : onCancel}>
            {review ? '返回调整时段' : '取消'}
          </button>
          {hasStats && (
            <button type="button" className="secondary-button" onClick={() => submit('stats')}>
              仅导入统计
            </button>
          )}
          {!review && hasStats && (
            <button type="button" className="secondary-button" onClick={() => submit('plans')}>
              仅生成计划
            </button>
          )}
          <button
            type="button"
            className="primary-button"
            onClick={() => submit(review ? mode : hasStats ? 'both' : 'plans')}
          >
            {busy
              ? '处理中…'
              : review
                ? mode === 'plans'
                  ? '确认更新计划'
                  : '确认导入并更新计划'
                : hasStats
                  ? '确认并同步计划'
                  : '仅生成计划'}
          </button>
        </div>
      </fieldset>
    </dialog>
  );
}
