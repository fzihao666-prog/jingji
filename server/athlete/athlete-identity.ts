import { parseAthleteNumber } from '../../shared/athlete-number.ts';
import { normalizeImportPersonName as normalizedName } from '../../shared/data-import-person.ts';
import { normalizeProject } from '../../shared/projects.ts';
import { isValidIsoDate as validIsoDate } from '../core/date-utils.ts';

export type ImportAthlete = {
  id: number;
  name: string;
  project: string;
  team: string;
  gender: string;
  birthDate?: string;
  active?: boolean;
};

export type DataImportPersonSuggestion = {
  id: number;
  name: string;
  team: string;
  gender: string;
  birthDate: string;
};

export type PersonResolution =
  | { kind: 'matched'; athlete: ImportAthlete; method: string }
  | { kind: 'ambiguous'; suggested: DataImportPersonSuggestion[]; message: string }
  | { kind: 'conflict'; suggested: DataImportPersonSuggestion[]; message: string }
  | { kind: 'none' };

export function toSuggestion(athlete: ImportAthlete): DataImportPersonSuggestion {
  return {
    id: athlete.id,
    name: athlete.name,
    team: athlete.team,
    gender: athlete.gender || '',
    birthDate: athlete.birthDate || '',
  };
}

export function activeTeamNameMatches(
  athletes: ImportAthlete[],
  project: string,
  team: string,
  name: string
) {
  const key = normalizedName(name);
  return key && team
    ? athletes.filter(
        (athlete) =>
          athlete.active !== false &&
          athlete.project === project &&
          athlete.team.trim() === team &&
          normalizedName(athlete.name) === key
      )
    : [];
}

// 存在编号时只按编号识别；旧表缺少编号时按原有范围匹配。
export function resolvePerson(
  hint: {
    name: string;
    project: string;
    team?: string;
    birthDate?: string;
    gender?: string;
    athleteCode?: string;
    boundAthleteId?: number;
  },
  athletes: ImportAthlete[],
  aliasIds?: (name: string, project: string) => Set<number>
): PersonResolution {
  const normalized = normalizedName(hint.name);
  const project = normalizeProject(hint.project) ?? hint.project;
  const scoped = athletes.filter(
    (athlete) => (normalizeProject(athlete.project) ?? athlete.project) === project
  );
  if (hint.boundAthleteId !== undefined) {
    const bound = scoped.find((athlete) => athlete.id === hint.boundAthleteId);
    return bound
      ? { kind: 'matched', athlete: bound, method: '已确认设备关联' }
      : { kind: 'conflict', suggested: [], message: '所选运动员不存在或不在当前权限范围内' };
  }
  const pool = scoped.filter((athlete) => normalizedName(athlete.name) === normalized);
  const team = hint.team?.trim() || '';
  const sameTeam = team ? pool.filter((athlete) => athlete.team.trim() === team) : [];
  const code = hint.athleteCode?.trim() || '';
  if (code) {
    const id = parseAthleteNumber(code);
    const numbered = scoped.filter((athlete) => athlete.id === id);
    if (numbered.length > 1)
      return {
        kind: 'conflict',
        suggested: numbered.map(toSuggestion),
        message: `系统运动员编号${code}重复，请人工确认`,
      };
    const [byCode] = numbered;
    if (byCode) {
      const birthConflict = Boolean(
        hint.birthDate && byCode.birthDate && hint.birthDate !== byCode.birthDate
      );
      const genderConflict = Boolean(hint.gender && byCode.gender && hint.gender !== byCode.gender);
      if (
        (!normalized || normalizedName(byCode.name) === normalized) &&
        (!team || byCode.team === team) &&
        !birthConflict &&
        !genderConflict
      )
        return { kind: 'matched', athlete: byCode, method: '运动员编号' };
      return {
        kind: 'conflict',
        suggested: [toSuggestion(byCode)],
        message: `系统运动员编号${code}与本行姓名、队伍、性别或出生日期不一致，请人工确认`,
      };
    }
    return {
      kind: 'conflict',
      suggested: pool.map(toSuggestion),
      message: `系统运动员编号${code}不存在或不在当前权限范围内，请人工确认`,
    };
  }
  const withBirth = (list: ImportAthlete[]) =>
    hint.birthDate && validIsoDate(hint.birthDate)
      ? list.filter((athlete) => athlete.birthDate && athlete.birthDate === hint.birthDate)
      : list;
  if (team) {
    if (sameTeam.length) {
      const narrowed = hint.birthDate ? withBirth(sameTeam) : sameTeam;
      if (sameTeam.length === 1 && (!sameTeam[0].birthDate || narrowed.length === 1))
        return { kind: 'matched', athlete: sameTeam[0], method: '项目+队伍+姓名' };
      if (narrowed.length === 1 && hint.birthDate && validIsoDate(hint.birthDate))
        return { kind: 'matched', athlete: narrowed[0], method: '出生日期消歧' };
      return {
        kind: 'ambiguous',
        suggested: sameTeam.map(toSuggestion),
        message: `“${hint.name}”（${team}）的已有档案需核对，请选择要关联的人员`,
      };
    }
    if (pool.length)
      return {
        kind: 'conflict',
        suggested: pool.map(toSuggestion),
        message: `文件中“${hint.name}”填写的所属队伍“${team}”与已有同名运动员不一致，请确认关联人员或新建档案`,
      };
  }
  if (pool.length === 1 && withBirth(pool).length === 1)
    return { kind: 'matched', athlete: pool[0], method: '项目+姓名' };
  if (pool.length > 1) {
    const narrowed = withBirth(pool);
    if (narrowed.length === 1)
      return { kind: 'matched', athlete: narrowed[0], method: '出生日期消歧' };
    return {
      kind: 'ambiguous',
      suggested: pool.map(toSuggestion),
      message: `“${hint.name}”匹配到多名已有运动员（请结合队伍或出生日期选择）`,
    };
  }
  const ids = aliasIds?.(normalized, hint.project);
  const alias = ids
    ? scoped.filter((athlete) => ids.has(athlete.id) && (!team || athlete.team === team))
    : [];
  if (alias.length === 1) return { kind: 'matched', athlete: alias[0], method: '历史别名' };
  if (alias.length > 1)
    return {
      kind: 'ambiguous',
      suggested: alias.map(toSuggestion),
      message: `“${hint.name}”的别名匹配到多名已有运动员，请选择要关联的人员`,
    };
  return { kind: 'none' };
}
