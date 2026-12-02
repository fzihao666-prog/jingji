import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api';
import { SectionHeader } from '../components/PageLayout';
import type { Project } from '../types';
import { addDays } from '../utils';
import { StrengthDayPlanTable, withActual } from './StrengthDayPlanTable';
import { StrengthLoadCard } from './StrengthLoadCard';
import { strengthOverviewPeriodLabel, type StrengthOverviewPeriod } from './StrengthOverviewCalendar';
import { StrengthPersonalAttendanceCard } from './StrengthPersonalAttendanceCard';
import { StrengthTeamAttendanceCard } from './StrengthTeamAttendanceCard';

type Summary = Awaited<ReturnType<typeof api.strengthDaySummary>>;

export function StrengthPeriodSummary({ project, teamId, teamName, athleteId, athletes, from, to, period, revision, overview, onSelect, children }: {
  project: Project;
  teamId: number | null;
  teamName?: string;
  athleteId: number | null;
  athletes: ReadonlyArray<{ id: number; name: string }>;
  from: string;
  to: string;
  period: StrengthOverviewPeriod;
  revision: number;
  overview: (attendanceCard: ReactNode, loadCard: ReactNode) => ReactNode;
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

  const dates = [];
  for (let day = from; day <= to; day = addDays(day, 1)) dates.push(day);
  const detailIndex = new Map((result?.entries ?? []).map(entry => [`${entry.date}:${entry.athleteId}`, entry]));
  const visibleAthletes = athleteId === null ? athletes : athletes.filter(athlete => athlete.id === athleteId);
  const scopeName = (athleteId === null ? teamName : visibleAthletes[0]?.name) ?? '全部队伍';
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
        <SectionHeader className="strength-summary-heading" title={<>
          <span>整体体能指标概览</span>
          <small className="strength-summary-scope">{scopeName} · {strengthOverviewPeriodLabel[period]}</small>
        </>} />
        {overview(athleteId === null ? (
          <StrengthTeamAttendanceCard project={project} teamId={teamId} from={from} to={to}
            attendance={result?.attendance} loadError={error} />
        ) : (
          <StrengthPersonalAttendanceCard period={period}
            attendance={result?.personalAttendance} loadError={error} />
        ), <StrengthLoadCard days={result?.days} loadError={error} />)}
      </section>
      <section className="strength-plan-section" aria-label="训练计划区">
        {children}
        {teamId !== null && (error ? <div role="alert"><p>{error}</p><button type="button" className="secondary-button"
          onClick={() => setRetry(value => value + 1)}>重试</button></div>
          : !result ? <p role="status">正在读取训练计划…</p>
          : entries.length > 0 && <StrengthDayPlanTable entries={entries} showDate={period !== 'day'}
            team={athleteId === null} athleteIds={athletes.map(athlete => athlete.id)} onSelect={onSelect} />)}
      </section>
    </>
  );
}
