import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api';
import type { Project } from '../types';
import { addDays, formatNumber } from '../utils';
import { StrengthDayPlanTable, withActual } from './StrengthDayPlanTable';

type Summary = Awaited<ReturnType<typeof api.strengthDaySummary>>;

export function StrengthPeriodSummary({ project, teamId, athleteId, athletes, from, to, showPeriod, revision, overview, onSelect, children }: {
  project: Project;
  teamId: number | null;
  athleteId: number | null;
  athletes: ReadonlyArray<{ id: number; name: string }>;
  from: string;
  to: string;
  showPeriod: boolean;
  revision: number;
  overview: ReactNode;
  onSelect: (date: string, athleteId?: number) => void;
  children: ReactNode;
}) {
  const [result, setResult] = useState<Summary>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api.strengthDaySummary(project, from, to, teamId, athleteId, controller.signal)
      .then((data) => { if (!controller.signal.aborted) { setResult(data); setError(''); } })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : '汇总读取失败。');
      });
    return () => controller.abort();
  }, [project, from, to, teamId, athleteId, revision, retry]);

  const totals = new Map<string, { planned: number; actual: number | null }>();
  for (const day of result?.days ?? []) {
    const prior = totals.get(day.date);
    totals.set(day.date, {
      planned: (prior?.planned ?? 0) + day.plannedLoad,
      actual: day.actualLoad === null ? prior?.actual ?? null : (prior?.actual ?? 0) + day.actualLoad,
    });
  }
  const measured = [...totals.values()].flatMap(({ actual }) => actual === null ? [] : [actual]);
  const display = (value: number | null) => value === null ? '—' : formatNumber(value, 2);
  const dates = [];
  for (let day = from; day <= to; day = addDays(day, 1)) dates.push(day);
  const detailIndex = new Map((result?.entries ?? []).map(entry => [`${entry.date}:${entry.athleteId}`, entry]));
  const visibleAthletes = athleteId === null ? athletes : athletes.filter(athlete => athlete.id === athleteId);
  const entries = dates.flatMap(day => visibleAthletes.map(athlete => {
    const entry = detailIndex.get(`${day}:${athlete.id}`);
    return {
      date: day,
      athleteId: athlete.id,
      athleteName: athlete.name,
      status: entry?.status ?? '未记录',
      actions: entry ? withActual(entry) : [],
    };
  }));

  return (
    <>
      <section aria-label="整体体能指标" className="strength-period-summary">
        {overview}
        {showPeriod && result && (
          <dl>
            <div><dt>计划总负荷（kg）</dt><dd>{display(totals.size ? result.days.reduce((sum, day) => sum + day.plannedLoad, 0) : null)}</dd></div>
            <div><dt>实际总负荷（kg）</dt><dd>{display(measured.length ? measured.reduce((sum, value) => sum + value, 0) : null)}</dd></div>
            <div><dt>平均 PRE</dt><dd>{display(result.pre)}</dd></div>
          </dl>
        )}
      </section>
      <section className="strength-plan-section" aria-label="训练计划区">
        {children}
        {teamId !== null && (error ? <div role="alert"><p>{error}</p><button type="button" className="secondary-button"
          onClick={() => setRetry(value => value + 1)}>重试</button></div>
          : !result ? <p role="status">正在读取训练计划…</p>
          : entries.length > 0 && <StrengthDayPlanTable entries={entries} showDate={showPeriod}
            team={athleteId === null} athleteIds={athletes.map(athlete => athlete.id)} onSelect={onSelect} />)}
      </section>
    </>
  );
}
