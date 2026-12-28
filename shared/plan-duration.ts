import type { TeamPlanSession } from './team-plan.js';
type Entry = Pick<TeamPlanSession, 'category' | 'content' | 'durationMin' | 'items'>;
export type DurationRow = { kind: string; name: string; value: number };

export function isStretch(content: string) {
  return /^(?:全身|动态|静态|训练后|训练前|赛后|主动|被动|放松)?拉伸(?:训练|放松|恢复|再生)?(?:$|[\s：:（(\d])/.test(
    (content ?? '').trim()
  );
}

export function durationTotals(entries: readonly Entry[]): DurationRow[] {
  const categories = new Map<string, Map<string, number>>();
  for (const entry of entries) {
    const parts = entry.items?.filter((p) => p.durationMin != null) ?? [];
    for (const part of parts.length ? parts : [null]) {
      const stretch = isStretch(entry.content) || (part && isStretch(part.title));
      const kind =
        stretch || entry.category === 'recovery'
          ? '恢复'
          : entry.category === 'physical'
            ? '体能'
            : '专项';
      const value = part?.durationMin ?? entry.durationMin;
      if (value == null || !Number.isFinite(value) || value < 0) continue;
      const projects = categories.get(kind) ?? new Map<string, number>();
      categories.set(kind, projects);
      const name =
        (stretch && part ? part.title : (entry.content ?? '')).trim().split(/[\r\n]/)[0] ||
        '未命名';
      projects.set(name, (projects.get(name) ?? 0) + value);
    }
  }
  return [...categories].flatMap(([kind, entries]) =>
    [...entries].map(([name, value]) => ({ kind, name, value }))
  );
}
