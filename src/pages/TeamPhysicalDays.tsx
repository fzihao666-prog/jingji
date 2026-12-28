import { useEffect, useState } from 'react';
import { weekDate, weekStart, planWeekPeriod, planWeekPeriods } from '../../shared/team-plan-week';
import { resolveTeamPlanSessions, type TeamPlanSession } from '../../shared/team-plan';
import { api } from '../api';
import { activePlan } from './plan-session-text';
import { PlanSession } from './PlanSession';
import {PlanDuration} from './PlanDuration';
import {isStretch} from '../../shared/plan-duration';

type Props = {
  athleteId?: number | null;
  gender?:string;
  project: string;
  teamId: number;
  from: string;
  to: string;
  compact: boolean;
};

export function TeamPhysicalDays({ gender,athleteId, project, teamId, from, to, compact }: Props) {
  const [sessions, setSessions] = useState<TeamPlanSession[]>();
  const [format, setFormat] = useState<'pdf' | 'xlsx' | 'docx' | 'md'>('xlsx');
  const [exportError, setExportError] = useState('');
  async function download() {
    try {
      setExportError('');
      const { downloadWeekTable } = await import('../pdf/weekTableFiles');
      const { sessionText } = await import('./plan-session-text');
      const rows = [...new Set(sessions?.map((s) => s.date))].sort().map((day) => [
        day,
        sessions!
          .filter((s) => s.date === day)
          .sort((a, b) => order(a) - order(b))
          .map(sessionText)
          .join('\n\n'),
      ]);
      if (format === 'pdf') {
        const { printPlanTable } = await import('../pdf/exportWeekPlan');
        await printPlanTable(
          from + '_' + to + '_体能计划',
          '体能训练计划',
          from,
          to,
          '',
          '日期',
          ['训练内容'],
          rows.map(([label, text]) => ({ label, cells: [text] }))
        );
        return;
      }
      await downloadWeekTable(format, from + '_' + to + '_体能计划', {
        title: '体能训练计划',
        subtitle: from + ' 至 ' + to,
        table: [['日期', '训练内容'], ...rows],
      });
    } catch (err) {
      setExportError(err instanceof Error ? err.message : '导出失败');
    }
  }
  const [error, setError] = useState('');
  const [revision, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const weeks: string[] = [];
    for (let day = weekStart(from); day <= to; day = weekDate(day, 7)) weeks.push(day);
    setError('');
    Promise.all(
      weeks.map(async (week) => {
        const { plans } = await api.teamPlanWeek({ project, teamId, week }, controller.signal);
        const plan = activePlan(plans);
        if (plans.length && !plan) throw new Error(week + ' 所在周存在多份队伍计划');
        return (
          (plan
            ? athleteId
              ? resolveTeamPlanSessions(plan, athleteId,gender)
              : plan.data.sessions
            : []
          ).filter(
            (s) =>
              (s.category === 'physical' || isStretch(s.content)) &&
              s.date >= from &&
              s.date <= to &&
              weekStart(s.date) === week
          ) ?? []
        );
      })
    )
      .then((groups) => {
        if (!controller.signal.aborted) setSessions(groups.flat());
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setError(reason instanceof Error ? reason.message : '队伍体能计划读取失败');
      });
    return () => controller.abort();
  }, [gender,athleteId, project, teamId, from, to, revision]);
  if (error)
    return (
      <div role="alert">
        {error}{' '}
        <button type="button" className="secondary-button" onClick={() => retry((n) => n + 1)}>
          重试
        </button>
      </div>
    );
  if (!sessions) return <p role="status">正在读取队伍体能计划…</p>;
  if (!sessions.length) return null;
  const order = (s: TeamPlanSession) =>
    planWeekPeriods.findIndex((p) => p.code === planWeekPeriod(s.period));
  return (
    <section aria-label="队伍体能计划">
      <div className="week-plan-actions">
        <h3>队伍体能计划</h3>
        <select
          aria-label="体能计划格式"
          value={format}
          onChange={(e) => setFormat(e.target.value as typeof format)}
        >
          <option value="pdf">PDF</option>
          <option value="xlsx">Excel</option>
          <option value="docx">Word</option>
          <option value="md">Markdown</option>
        </select>
        <button type="button" className="secondary-button" onClick={() => void download()}>
          导出体能计划
        </button>
      </div>
      {exportError && <p role="alert">{exportError}</p>}
      <PlanDuration sessions={sessions} physicalOnly/>
      {[...new Set(sessions.map((s) => s.date))].sort().map((date) => (
        <div className="team-physical-day" key={date}>
          <time dateTime={date}>{date}</time>
          <div>
            {sessions
              .filter((s) => s.date === date)
              .sort((a, b) => order(a) - order(b))
              .map((s) => (
                <PlanSession key={s.id} session={s} compact={compact} />
              ))}
          </div>
        </div>
      ))}
    </section>
  );
}
