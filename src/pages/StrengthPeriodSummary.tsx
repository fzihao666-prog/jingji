import { useEffect, useState, type ReactNode } from 'react';
import { strengthDayStatusLabel } from '../../shared/strength-day-status';
import { api } from '../api';
import { SectionHeader } from '../components/PageLayout';
import type { Project } from '../types';
import { addDays } from '../utils';
import { StrengthDayPlanTable, withActual } from './StrengthDayPlanTable';
import { StrengthLoadCard } from './StrengthLoadCard';
import { strengthOverviewPeriodLabel, type StrengthOverviewPeriod } from './StrengthOverviewCalendar';
import { StrengthPersonalAttendanceCard } from './StrengthPersonalAttendanceCard';
import { StrengthTeamAttendanceCard } from './StrengthTeamAttendanceCard';
import { TeamPhysicalDays } from './TeamPhysicalDays';
import { PlanMode } from './PlanSession';

type Summary = Awaited<ReturnType<typeof api.strengthDaySummary>>;

type SummaryScope = {
  project: Project;
  teamId: number | null;
  athleteId: number | null;
  from: string;
  to: string;
  revision: number;
};

export function useStrengthPeriodSummary({ project, teamId, athleteId, from, to, revision }: SummaryScope) {
  const scopeKey = JSON.stringify([project, teamId, athleteId, from, to]);
  const [response, setResponse] = useState<{ scopeKey: string; result?: Summary; error?: string }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api.strengthDaySummary(project, from, to, teamId, athleteId, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setResponse({ scopeKey, result }); })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setResponse({ scopeKey, error: failure instanceof Error ? failure.message : '汇总读取失败。' });
      });
    return () => controller.abort();
  }, [project, from, to, teamId, athleteId, revision, retry, scopeKey]);

  const current = response?.scopeKey === scopeKey ? response : undefined;
  return { result: current?.result, error: current?.error ?? '', retry: () => setRetry(value => value + 1) };
}

type PeriodProps = {
  athletes: ReadonlyArray<{ id: number; name: string;gender?:string }>;
  period: StrengthOverviewPeriod;
  summary: ReturnType<typeof useStrengthPeriodSummary>;
};

export function StrengthPeriodSummary({ project, teamId, teamName, athleteId, athletes, from, to, period, summary, overview, actions }: Omit<SummaryScope, 'revision'> & PeriodProps & {
  teamName?: string;
  actions?: ReactNode;
  overview: (attendanceCard: ReactNode, loadCard: ReactNode) => ReactNode;
}) {
  const { result, error } = summary;
  const scopeName = (athleteId === null ? teamName : athletes.find(athlete => athlete.id === athleteId)?.name) ?? '全部队伍';
  return (
    <section aria-label="整体体能指标" className="strength-period-summary">
      <SectionHeader className="strength-summary-heading" title={<>
        <span>整体体能指标概览</span>
        <small className="strength-summary-scope">{scopeName} · {strengthOverviewPeriodLabel[period]}</small>
      </>} actions={actions} />
      {overview(athleteId === null ? (
        <StrengthTeamAttendanceCard project={project} teamId={teamId} from={from} to={to}
          attendance={result?.attendance} loadError={error} />
      ) : (
        <StrengthPersonalAttendanceCard period={period}
          attendance={result?.personalAttendance} loadError={error} />
      ), <StrengthLoadCard days={result?.days} loadError={error} />)}
    </section>
  );
}

export function StrengthPeriodPlan({ project, teamId, athleteId, athletes, from, to, period, summary, onSelect, children }:
  Omit<SummaryScope, 'revision'> & PeriodProps & {
  onSelect: (date: string, athleteId?: number) => void;
  children: ReactNode;
}) {
  const { result, error, retry } = summary;
  const [compact,setCompact] = useState(false);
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
      status: strengthDayStatusLabel(entry?.status),
      plannedDurationMin: entry?.plannedDurationMin ?? null,
      actualDurationMin: entry?.actualDurationMin ?? null,
      actions: entry ? withActual(entry) : [],
    };
  }));

  return (
    <section className="strength-plan-section" aria-label="训练计划区">
        {children}
        {teamId !== null && <>
          <PlanMode compact={compact} onChange={setCompact} />
          <TeamPhysicalDays athleteId={athleteId} gender={athletes.find(a=>a.id===athleteId)?.gender} key={JSON.stringify([project,teamId,athleteId,from,to])}
            project={project} teamId={teamId} from={from} to={to} compact={compact} />
        </>}
        {teamId !== null && (error ? <div role="alert"><p>{error}</p><button type="button" className="secondary-button"
          onClick={retry}>重试</button></div>
          : !result ? <p role="status">正在读取训练计划…</p>
          : entries.length > 0 && <StrengthDayPlanTable compact={compact} entries={entries} showDate={period !== 'day'}
            team={athleteId === null} athleteIds={athletes.map(athlete => athlete.id)} onSelect={onSelect} />)}
    </section>
  );
}
