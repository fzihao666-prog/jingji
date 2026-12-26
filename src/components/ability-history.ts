import type { AbilityModelsPayload } from '../../shared/ability-model';
import { addDays } from '../utils';
import { metricLabel } from './champion-draft';

export function measuredDates(data: AbilityModelsPayload) {
  const dates = new Map<string, Set<string>>();
  for (const axis of data.result?.dimensions ?? []) {
    for (const item of axis.metrics) {
      if (item.value === null || !item.date) continue;
      const names = dates.get(item.date) ?? new Set<string>();
      names.add(metricLabel(item.label, item.side));
      dates.set(item.date, names);
    }
  }
  return [...dates.entries()].sort(([a], [b]) => a.localeCompare(b));
}

// 仅当个人所选周期全部缺测时，单独读取更早的实测。两次响应不拼接、不改日期。
export async function readEarlierAbility(
  data: AbilityModelsPayload,
  from: string,
  read: (start: string, end: string) => Promise<AbilityModelsPayload>
) {
  if (!data.result || data.result.scoreDates || measuredDates(data).length || from <= '0001-01-01') {
    return;
  }
  const history = await read('0001-01-01', addDays(from, -1));
  if (history.teamId !== data.teamId || history.project !== data.project || history.result?.scoreDates) return;
  const dates = measuredDates(history);
  if (!dates.length || dates[dates.length - 1][0] >= from) return;
  return { data: history, dates };
}
