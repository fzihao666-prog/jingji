import type { api } from '../api';
import type { completeness } from './completeness';

type Person = ReturnType<typeof completeness>[number];
type Test = Awaited<ReturnType<typeof api.completenessTests>>['tests'][number];

export type UploadByDayRow = {
  project: string;
  teamId: number | null;
  team: string;
  day: string;
  total: number;
  fitness: number;
  fms: number;
};

/** 按队伍和测试日期统计体能测试、FMS 的上传人数与队伍人数。 */
export function uploadByDay(people: Person[], tests: Test[]): UploadByDayRow[] {
  const teams = new Map<string, { project: string; teamId: number | null; team: string; ids: Set<number> }>();
  const owner = new Map<number, string>();
  for (const { a } of people) {
    const key = a.project + '\u0000' + (a.teamId ?? '');
    const group = teams.get(key) ?? {
      project: a.project,
      teamId: a.teamId ?? null,
      team: a.team,
      ids: new Set<number>(),
    };
    group.ids.add(a.id);
    teams.set(key, group);
    owner.set(a.id, key);
  }
  const days = new Map<string, Map<string, { fitness: Set<number>; fms: Set<number> }>>();
  for (const t of tests) {
    const key = owner.get(t.athleteId);
    if (!key || (t.kind !== 'fitness' && t.kind !== 'fms')) continue;
    const byDay = days.get(key) ?? new Map<string, { fitness: Set<number>; fms: Set<number> }>();
    const counts = byDay.get(t.day) ?? { fitness: new Set<number>(), fms: new Set<number>() };
    counts[t.kind].add(t.athleteId);
    byDay.set(t.day, counts);
    days.set(key, byDay);
  }
  const rows: UploadByDayRow[] = [];
  for (const [key, group] of teams) {
    for (const [day, counts] of [...(days.get(key) ?? [])].sort(([a], [b]) => a.localeCompare(b))) {
      rows.push({
        project: group.project,
        teamId: group.teamId,
        team: group.team,
        day,
        total: group.ids.size,
        fitness: counts.fitness.size,
        fms: counts.fms.size,
      });
    }
  }
  return rows.sort(
    (a, b) =>
      a.project.localeCompare(b.project) ||
      a.team.localeCompare(b.team) ||
      (a.teamId ?? 0) - (b.teamId ?? 0) ||
      a.day.localeCompare(b.day)
  );
}
