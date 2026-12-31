import type { StrengthDayPlan } from '../../shared/strength-day-plan';
import { strengthDayStatusLabel, type StrengthWorkbenchMember } from '../../shared/strength-day-status';
import { withActual } from './StrengthDayPlanTable';

export type WorkbenchFilter = 'expected' | 'planned' | 'completed' | 'incomplete' | 'unplanned' | 'injury' | 'missing';
export type WorkbenchEntry = Pick<StrengthDayPlan, 'actions' | 'actual' | 'completionStatus'> & { athleteId: number; status: string };

export function strengthWorkbenchRows(members: StrengthWorkbenchMember[], entries: WorkbenchEntry[]) {
  const byAthlete = new Map(entries.map(entry => [entry.athleteId, entry]));
  return members.map(member => {
    const entry = byAthlete.get(member.id);
    const sets = entry ? withActual(entry).flatMap(action => action.sets) : [];
    const recorded = sets.filter(set => set.actualReps !== null && set.actualWeightKg !== null);
    const status = strengthDayStatusLabel(entry?.status);
    const expected = status === '在训';
    const planned = expected && sets.length > 0;
    const completionStatus = entry?.completionStatus;
    const missing = planned && completionStatus !== '未参加' && recorded.length < sets.length;
    const incomplete = planned && !missing
      && (completionStatus === '未参加' || completionStatus === '部分完成' || recorded.some(set => (set.actualReps ?? 0) < set.plannedReps));
    const hasActualInput = sets.some(set => set.actualReps !== null || set.actualWeightKg !== null);
    const matches: Record<WorkbenchFilter, boolean> = {
      expected, planned, missing, incomplete,
      completed: planned && !missing && !incomplete,
      unplanned: expected && !planned,
      injury: status === '伤病限制',
    };
    return { ...member, status, completionStatus, setCount: sets.length, recordedCount: recorded.length, hasActualInput, matches };
  });
}
