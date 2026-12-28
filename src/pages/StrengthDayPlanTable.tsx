import type { StrengthDayPlan } from '../../shared/strength-day-plan';
import { formatNumber } from '../utils';

export type StrengthDayPlanAction = {
  id: string;
  name: string;
  sets: {
    id: string;
    plannedReps: number;
    plannedWeightKg: number;
    actualReps: number | null;
    actualWeightKg: number | null;
    durationMin?: number | null;
    rpe?: number | null;
  }[];
};

type PlanSet = StrengthDayPlanAction['sets'][number];

function plannedLoad(set: PlanSet) {
  return set.plannedReps * set.plannedWeightKg;
}

function actualLoad(set: PlanSet) {
  if (set.actualReps === null || set.actualWeightKg === null) return null;
  return set.actualReps * set.actualWeightKg;
}

function sumRecorded(values: (number | null)[]) {
  return values.some((value) => value !== null)
    ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0)
    : null;
}

function completion(sets: PlanSet[]) {
  const planned = sets.reduce((sum, set) => sum + set.plannedReps, 0);
  const actual = sumRecorded(sets.map((set) => set.actualReps));
  return actual === null || planned === 0 ? null : actual / planned * 100;
}

function display(value: number | null) {
  return value === null ? '—' : formatNumber(value, 2);
}

function displayCompletion(sets: PlanSet[]) {
  return displayPercent(completion(sets));
}

function displayPercent(rate: number | null) {
  return rate === null ? '—' : `${formatNumber(rate, 1)}%`;
}

function loadCompletion(actual: number | null, planned: number) {
  return actual === null || planned === 0 ? null : actual / planned * 100;
}

export function withActual(plan: Pick<StrengthDayPlan, 'actions' | 'actual'>): StrengthDayPlanAction[] {
  const actual = new Map(plan.actual.map(set => [set.id, set]));
  return plan.actions.map(action => ({
    ...action,
    sets: action.sets.map(set => ({
      ...set,
      actualReps: actual.get(set.id)?.actualReps ?? null,
      actualWeightKg: actual.get(set.id)?.actualWeightKg ?? null,
      durationMin: actual.get(set.id)?.durationMin ?? null,
      rpe: actual.get(set.id)?.rpe ?? null,
    })),
  }));
}

export type StrengthPlanTableEntry = {
  date: string;
  athleteId: number;
  athleteName: string;
  status: string;
  plannedDurationMin?: number | null;
  actualDurationMin?: number | null;
  actions: StrengthDayPlanAction[];
};

export function StrengthDayPlanTable({ actions = [], entries, team = false, showDate = Boolean(entries), athleteIds, onSelect, compact }: {
  compact?: boolean;
  actions?: StrengthDayPlanAction[];
  entries?: StrengthPlanTableEntry[];
  team?: boolean;
  showDate?: boolean;
  athleteIds?: number[];
  onSelect?: (date: string, athleteId: number) => void;
}) {
  const scoped = entries ?? [{ date: '', athleteId: 0, athleteName: '', status: '', plannedDurationMin: null, actualDurationMin: null, actions }];
  const sets = scoped.flatMap(entry => entry.actions.flatMap(action => action.sets));
  const totalPlannedLoad = sets.reduce((sum, set) => sum + plannedLoad(set), 0);
  const totalActualLoad = sumRecorded(sets.map(actualLoad));
  const scopeColumns = Number(showDate) + Number(team);
  const dates = new Map<string, StrengthPlanTableEntry[]>();
  const memberTones = new Map<number, number>();
  for (const id of athleteIds ?? []) {
    if (!memberTones.has(id)) memberTones.set(id, memberTones.size % 6);
  }
  for (const entry of scoped) {
    if (!memberTones.has(entry.athleteId)) memberTones.set(entry.athleteId, memberTones.size % 6);
    const day = dates.get(entry.date);
    if (day) day.push(entry);
    else dates.set(entry.date, [entry]);
  }
  const countRows = (entry: StrengthPlanTableEntry) =>
    Math.max(1, entry.actions.reduce((sum, action) => sum + action.sets.length, 0));

  if (compact) return <div className="table-scroll">
    <table className="data-table">
      <caption>个人体能计划</caption>
      <thead><tr>{showDate && <th>日期</th>}{team && <th>运动员</th>}<th>训练动作</th></tr></thead>
      <tbody>{scoped.map(entry => <tr key={entry.date + ':' + entry.athleteId}>
        {showDate && <td>{entry.date}</td>}
        {team && <td><button type="button" className="secondary-button"
          onClick={()=>onSelect?.(entry.date,entry.athleteId)}>{entry.athleteName}</button></td>}
        <td>{entry.actions.map(action=>action.name).join('、') || '暂无个人计划'}</td>
      </tr>)}</tbody>
    </table>
  </div>;

  return (
    <>
    {!showDate && scoped.length === 1 && (scoped[0].plannedDurationMin != null || scoped[0].actualDurationMin != null) && (
      <p className="strength-day-duration-summary">
        计划用时：{scoped[0].plannedDurationMin == null ? '—' : `${scoped[0].plannedDurationMin} 分钟`} · 完工用时：{scoped[0].actualDurationMin == null ? '—' : `${scoped[0].actualDurationMin} 分钟`}
      </p>
    )}
    <div className="table-scroll strength-day-plan-scroll" role="region" aria-label="每日训练计划表格" tabIndex={0}>
      <table className="data-table strength-day-plan-table">
        <caption>训练计划与实际</caption>
        {scopeColumns > 0 && <colgroup span={scopeColumns} />}
        <colgroup span={2} />
        <colgroup span={3} />
        <colgroup span={3} />
        <colgroup span={2} />
        <thead>
          <tr>
            {showDate && <th scope="col" rowSpan={2}>日期</th>}
            {team && <th scope="col" rowSpan={2}>运动员</th>}
            <th scope="col" rowSpan={2}>动作</th>
            <th scope="col" rowSpan={2}>组序</th>
            <th scope="colgroup" colSpan={3}>计划</th>
            <th scope="colgroup" colSpan={3}>实际</th>
            <th scope="col" rowSpan={2}>组完成率</th>
            <th scope="col" rowSpan={2}>实际负荷完成率</th>
          </tr>
          <tr>
            <th scope="col">次数</th>
            <th scope="col">重量（kg）</th>
            <th scope="col">负荷（kg）</th>
            <th scope="col">次数</th>
            <th scope="col">重量（kg）</th>
            <th scope="col">负荷（kg）</th>
          </tr>
        </thead>
        {[...dates].map(([date, members], dayIndex) => (
          <tbody key={date}>
            {members.flatMap((entry, memberIndex) => {
              const groups = entry.actions.filter(action => action.sets.length > 0);
              const memberTone = entries ? memberTones.get(entry.athleteId) : undefined;
              const scopeCells = () => <>
                {showDate && memberIndex === 0 && <th scope="rowgroup" className="strength-plan-date"
                  rowSpan={members.reduce((sum, member) => sum + countRows(member), 0)}>
                  {team ? date : <button type="button" className="secondary-button" onClick={() => onSelect?.(date, entry.athleteId)}>{date}</button>}
                  <small>计划 {entry.plannedDurationMin == null ? '—' : `${entry.plannedDurationMin} 分钟`} · 完工 {entry.actualDurationMin == null ? '—' : `${entry.actualDurationMin} 分钟`}</small>
                </th>}
                {team && <th className="strength-plan-member" rowSpan={countRows(entry)}>
                  <button type="button" className="secondary-button"
                    aria-label={`打开 ${date} ${entry.athleteName}的训练明细`}
                    onClick={() => onSelect?.(date, entry.athleteId)}>{entry.athleteName}</button>
                  <small>{entry.status}</small>
                </th>}
              </>;
              if (!groups.length) return <tr key={entry.athleteId} data-tone={memberTone}>{scopeCells()}<td colSpan={10}>{showDate ? '无训练计划' : '暂无当日训练计划'}</td></tr>;
              return groups.flatMap(({ id, name, sets }, actionIndex) => sets.map((set, index) => (
              <tr key={`${entry.athleteId}:${id}:${set.id}`} data-tone={memberTone}>
                {actionIndex === 0 && index === 0 && scopeCells()}
                {index === 0 && <th scope="rowgroup" rowSpan={sets.length}><span className="strength-plan-action-tag"
                  data-tone={(dayIndex + memberIndex + actionIndex + 4) % 6}>{name}</span><small>{displayCompletion(sets)}</small></th>}
                <th scope="row">第 {index + 1} 组</th>
                <td>{display(set.plannedReps)}</td>
                <td>{display(set.plannedWeightKg)}</td>
                <td>{display(plannedLoad(set))}</td>
                <td>{display(set.actualReps)}</td>
                <td>{display(set.actualWeightKg)}</td>
                <td>{display(actualLoad(set))}</td>
                <td className={set.actualReps === null ? undefined : set.actualReps >= set.plannedReps
                  ? 'strength-rate-complete' : 'strength-rate-partial'}>{displayCompletion([set])}</td>
                <td>{displayPercent(loadCompletion(actualLoad(set), plannedLoad(set)))}</td>
              </tr>
              )));
            })}
          </tbody>
        ))}
        {sets.length > 0 && (
          <tfoot>
            <tr>
              <th scope="row" colSpan={scopeColumns + 2}>合计</th>
              <td colSpan={2} />
              <td>{display(totalPlannedLoad)}</td>
              <td colSpan={2} />
              <td>{display(totalActualLoad)}</td>
              <td>{displayCompletion(sets)}</td>
              <td>{displayPercent(loadCompletion(totalActualLoad, totalPlannedLoad))}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
    </>
  );
}
