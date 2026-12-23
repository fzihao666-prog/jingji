import { formatTrainingYears } from '../../shared/training-years';
import type { Athlete } from '../types';
import type { api } from '../api';
import { FMS_TEMPLATE_METRICS } from '../../shared/data-import-template';

type Results = Awaited<ReturnType<typeof api.completenessTests>>;

export function completeness(athletes: Athlete[], { tests, today }: Results) {
  const byId = new Map<number, Results['tests']>();
  for (const test of tests) {
    const list = byId.get(test.athleteId) ?? [];
    list.push(test);
    byId.set(test.athleteId, list);
  }
  const days = new Map<string, Map<number, Set<number>>>();
  const rows = athletes.map((a) => {
    const fields: Record<string, unknown> = {
      性别: a.gender,
      出生日期: a.birthDate,
      训练年限: a.trainingYears == null ? null : formatTrainingYears(a.trainingYears),
      身高: a.heightCm,
      体重: a.weightKg,
      所属队伍: a.team,
      代表单位: a.representativeUnit,
      输送单位: a.originUnit,
      负责教练: a.coaches,
      项目: a.project,
      小项: a.eventItem,
      位置号位: a.athletePosition,
      备战赛事: a.currentEvent,
      备战阶段: a.trainingPhase,
      档案最好成绩: a.bestResult,
    };
    const missing = Object.keys(fields).filter((k) => !String(fields[k] ?? '').trim());
    const fitness = new Set<string>();
    const fms = new Map<string, Set<string>>();
    const issues = new Set<string>();
    for (const { day, kind, code } of byId.get(a.id) ?? []) {
      if (kind === 'fitness') fitness.add(day);
      else {
        const codes = fms.get(day) ?? new Set<string>();
        if (code) codes.add(code);
        fms.set(day, codes);
      }
      if (day > today) issues.add(day + ' 未来日期');
      if (a.birthDate && day <= a.birthDate)
        issues.add(day + (day === a.birthDate ? ' 与生日相同' : ' 早于出生'));
      if (!a.teamId) continue;
      const key = [a.project, a.teamId, kind].join('/');
      const team = days.get(key) ?? new Map<number, Set<number>>();
      const date = Date.parse(day);
      const ids = team.get(date) ?? new Set<number>();
      ids.add(a.id);
      team.set(date, ids);
      days.set(key, team);
    }
    const gaps = [...fms].flatMap(([day, codes]) => {
      const names = FMS_TEMPLATE_METRICS.filter(([, code]) => !codes.has(code)).map(
        ([label]) => label
      );
      return names.length ? [day + ' ' + names.join('、')] : [];
    });
    return { a, fields, missing, fitness: fitness.size, fms: fms.size, gaps, issues };
  });
  const index = new Map(rows.map((row) => [row.a.id, row]));
  for (const team of days.values()) {
    for (const date of team.keys()) {
      const dates = [date - 86400000, date, date + 86400000];
      const groups = dates.map((d) => [...(team.get(d) ?? [])]);
      if (
        !Number.isFinite(date) ||
        groups.some((g) => g.length !== 1) ||
        new Set(groups.flat()).size !== 3
      )
        continue;
      groups.forEach(([id], i) =>
        index.get(id)?.issues.add(new Date(dates[i]).toISOString().slice(0, 10) + ' 连续日期')
      );
    }
  }
  return rows;
}
