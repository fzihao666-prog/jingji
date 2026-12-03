import { normalizeImportPersonName } from '../../shared/data-import-person.ts';
import { resolvePerson, type ImportAthlete } from '../athlete/athlete-identity.ts';

export type EnodeCandidate = { id: number; name: string; team?: string };

export function enodeIdentityResolver(project: string, candidates: EnodeCandidate[]) {
  const byName = new Map<string, ImportAthlete[]>();
  const byId = new Map<number, ImportAthlete>();
  for (const candidate of candidates) {
    const athlete = { ...candidate, team: candidate.team ?? '', gender: '', project };
    const key = normalizeImportPersonName(athlete.name);
    const list = byName.get(key) ?? [];
    list.push(athlete);
    byName.set(key, list);
    byId.set(athlete.id, athlete);
  }
  return (name: string, boundAthleteId?: number) => {
    const bound = boundAthleteId === undefined ? undefined : byId.get(boundAthleteId);
    const roster =
      boundAthleteId === undefined
        ? (byName.get(normalizeImportPersonName(name)) ?? [])
        : bound
          ? [bound]
          : [];
    return resolvePerson({ name, project, boundAthleteId }, roster);
  };
}
