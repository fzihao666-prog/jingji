export type CoachedTeam = {
  id: number;
  name: string;
  coaches: { id: number; name: string; leader: string }[];
};

// 同一队伍可能关联多名教练员，按队伍 id 去重后一页只展示一个队伍。
export function uniqueTeams<T extends CoachedTeam>(rows: T[]): T[] {
  const map = new Map<number, T>();
  for (const row of rows) if (!map.has(row.id)) map.set(row.id, row);
  return [...map.values()];
}

export function teamCoachLabel(team: CoachedTeam) {
  return team.coaches.map((c) => c.name).filter(Boolean).join('、') || '—';
}

export function teamLeaderLabel(team: CoachedTeam) {
  return [...new Set(team.coaches.map((c) => c.leader).filter(Boolean))].join('、') || '—';
}
