import type { TeamPlanItem, TeamPlanSession } from './team-plan.js';

export function partDistance(part: TeamPlanItem) {
  return part.metres != null && part.groups != null
    ? (part.metres * part.groups) / 1000
    : part.distanceKm;
}

export function rollup(session: TeamPlanSession, previous?: TeamPlanSession) {
  const items = session.items?.map((p) => {
    const next={...p}
    if(p.metres!=null&&p.groups!=null)next.distanceKm=partDistance(p)
    if(p.minutesPerGroup!=null)next.durationMin=p.groups==null?null:Number((p.minutesPerGroup*p.groups).toFixed(8))
    return next
  });
  const result = { ...session, items };
  for (const key of ['durationMin', 'distanceKm'] as const) {
    const values = items?.flatMap((p) => (p[key] == null ? [] : [p[key]])) ?? [];
    if (values.length) result[key] = Number(values.reduce((a, b) => a + b, 0).toFixed(8));
    else if (previous?.items?.some((p) => p[key] != null)) result[key] = null;
  }
  return result;
}
