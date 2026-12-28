import { FMS_TEMPLATE_METRICS } from '../../shared/data-import-template';
import { projectLabel } from '../../shared/projects';
import type { api } from '../api';
import type { completeness } from './completeness';

export type Results = Awaited<ReturnType<typeof api.completenessTests>>;
type Person = ReturnType<typeof completeness>[number];
export type Cell = string | number;
export type Line = {
  cells: Cell[];
  state: string;
  id: number;
  missing: string[];
  expected: string[];
  day?: string;
};
export const tabs = ['综合统计', '基础信息', '体能测试', 'FMS', '数据异常'] as const;
export type Tab = (typeof tabs)[number];
export const tabIntro: Record<Tab | '周计划' | '实际训练', string> = {
  综合统计: '按队伍与教练员汇总队员数、档案缺项、体测/FMS 未测、周期与日期疑点人数。',
  基础信息: '逐人核对运动员档案字段、完整度与缺失项。',
  体能测试: '按测试日期查看体测指标成绩、周期缺项与未测试行。',
  FMS: '按测试日期查看 7 项 FMS 成绩、总分与缺失项。',
  数据异常: '列出未来日期、早于出生/与生日相同、连续日期的测试成绩明细。',
  周计划: '统计授权范围内各队伍周计划按时/超时/未填写与按时填写率（周一 24:00 截止，28 个时段均须安排）。',
  实际训练: '按人天统计实际训练数据已报、未报、待上传与未关联情况，展示上传率与未上传清单。',
};
const fmsNames = FMS_TEMPLATE_METRICS.map(([label]) => String(label));
const title = (m: { label?: string; unit?: string; code: string | null }) =>
  (m.label || m.code || '') + (m.unit ? ' (' + m.unit + ')' : '');
export function report(
  people: Person[],
  data: Results,
  tab: Tab,
  isCoach: boolean,
  from: string,
  to: string,
  latest: boolean,
  selectedCoach = ''
) {
  const lines: Line[] = [];
  const prefix = ['项目', '队伍', ...(isCoach ? [] : ['教练员'])];
  const summary = tab === '综合统计';
  const fms = tab === 'FMS';
  const basic = tab === '基础信息';
  const anomaly = tab === '数据异常';
  const tests = new Map<number, Results['tests']>();
  const plans = new Map<number, NonNullable<Results['plans']>>();
  const ids = new Set(people.map((p) => p.a.id));
  const metrics = new Map<string, string>();
  const register = (m: { code: string | null; label?: string; unit?: string }) => {
    const key = JSON.stringify([m.code, m.unit || '']);
    if (!metrics.has(key)) metrics.set(key, title(m));
    return key;
  };
  for (const t of data.tests) {
    if (!ids.has(t.athleteId)) continue;
    if (!tests.has(t.athleteId)) tests.set(t.athleteId, []);
    tests.get(t.athleteId)!.push(t);
    if (t.kind === 'fitness') register(t);
  }
  for (const p of data.plans ?? []) {
    if (!ids.has(p.athleteId) || (from && p.start < from) || (to && p.end > to)) continue;
    if (!plans.has(p.athleteId)) plans.set(p.athleteId, []);
    plans.get(p.athleteId)!.push(p);
    register(p);
  }
  const used = new Set<string>();
  for (const [key, v] of metrics) {
    let label = v,
      i = 2;
    while (used.has(label)) label = v + ' · ' + i++;
    used.add(label);
    metrics.set(key, label);
  }
  const fields = Object.keys(people[0]?.fields ?? {}).filter(
    (x) => !['项目', '所属队伍', '负责教练'].includes(x)
  );
  const columns = basic ? fields : fms ? fmsNames : [...metrics.values()];
  const groups = new Map<string, { base: string[]; counts: number[] }>();
  for (const r of people) {
    const { a } = r;
    const base = [projectLabel(a.project), a.team, ...(isCoach ? [] : [a.coaches]), a.name];
    const add = (
      values: Cell[],
      missing: string[] = [],
      expected: string[] = [],
      empty = false,
      day = ''
    ) => {
      const state = empty
        ? '未测试'
        : !expected.length
          ? '未配置'
          : missing.length
            ? '部分缺失'
            : '完整';
      lines.push({ id: a.id, cells: [...base, ...values], missing, expected, state, day });
    };
    if (basic) {
      const keys = Object.keys(r.fields);
      add(
        [
          ...fields.map((k) => String(r.fields[k] ?? '')),
          keys.length - r.missing.length + '/' + keys.length,
          r.missing.join('、'),
          '',
        ],
        r.missing,
        keys
      );
      continue;
    }
    const records = tests.get(a.id) ?? [];
    if (anomaly) {
      for (const issue of r.issues) {
        const day = issue.slice(0, 10);
        for (const t of records.filter((t) => t.day === day))
          add(
            [day, t.kind === 'fitness' ? '体测' : 'FMS', title(t), t.value ?? '', issue.slice(11)],
            [],
            [],
            false,
            day
          );
      }
      continue;
    }
    const days = new Map<string, Map<string, Set<Cell>>>();
    for (const t of records) {
      if (t.kind !== (fms ? 'fms' : 'fitness')) continue;
      const map = days.get(t.day) ?? new Map<string, Set<Cell>>();
      days.set(t.day, map);
      const name = fms
        ? FMS_TEMPLATE_METRICS.find(([, code]) => code === t.code)?.[0]
        : metrics.get(register(t));
      if (!name || t.value == null) continue;
      const values = map.get(name) ?? new Set<Cell>();
      values.add(
        t.side === 'left' ? '左 ' + t.value : t.side === 'right' ? '右 ' + t.value : t.value
      );
      map.set(name, values);
    }
    const periods = new Map<string, string[]>();
    for (const p of plans.get(a.id) ?? []) {
      const key = p.start + ' ~ ' + p.end;
      const list = periods.get(key) ?? [];
      list.push(metrics.get(register(p))!);
      periods.set(key, list);
    }
    const periodsInfo = [...periods].map(([range, expected]) => {
      const [start, end] = range.split(' ~ ');
      const matches = [...days].filter(([d]) => d >= start && d <= end);
      const missing = expected.filter((k) => !matches.some(([, m]) => m.has(k)));
      return { range, start, end, expected, missing, empty: !matches.length };
    });
    if (summary) {
      for (const coach of a.coachUsers?.length
        ? a.coachUsers
        : [{ id: 0, displayName: '未分配' }]) {
        if (selectedCoach && String(coach.id) !== selectedCoach) continue;
        const key = [a.project, a.teamId, coach.id].join('/');
        const g = groups.get(key) ?? {
          base: [base[0], a.team, coach.displayName],
          counts: Array(7).fill(0),
        };
        [
          true,
          r.missing.length,
          !r.fitness,
          periodsInfo.some((p) => p.missing.length),
          !r.fms,
          r.gaps.length,
          r.issues.size,
        ].forEach((v, i) => {
          if (v) g.counts[i]++;
        });
        groups.set(key, g);
      }
      continue;
    }
    const dates = [...days.keys()].sort().reverse();
    const show = latest ? dates.slice(0, 1) : dates;
    if (!fms && !latest) for (const p of periodsInfo) if (p.empty) show.push(p.range);
    if (!show.length) show.push('');
    for (const day of show) {
      const map = days.get(day);
      const periods = periodsInfo.filter(
        (p) => !day || p.range === day || (!!map && day >= p.start && day <= p.end)
      );
      const expected = fms ? fmsNames : periods.flatMap((p) => p.expected);
      const missing = fms
        ? fmsNames.filter((k) => !map?.has(k))
        : periods.flatMap((p) => p.missing);
      const values = columns.map((k) => {
        const v = [...(map?.get(k) ?? [])];
        return v.length === 1 ? v[0] : v.join(' / ');
      });
      const total =
        fms && values.every((v) => typeof v === 'number')
          ? (values as number[]).reduce((s, v) => s + v, 0)
          : '';
      add(
        [
          day || '未测试',
          ...values,
          ...(fms ? [total] : []),
          ...(fms || basic
            ? [expected.length ? expected.length - missing.length + '/' + expected.length : '未配置']
            : []),
          [...new Set(missing)].join('、'),
          '',
        ],
        missing,
        expected,
        !map,
        day
      );
    }
  }
  if (summary)
    for (const g of groups.values())
      lines.push({ cells: [...g.base, ...g.counts], id: 0, state: '', missing: [], expected: [] });
  const head = summary
    ? [...prefix, '队员数', '档案缺项', '体测未测', '周期缺项', 'FMS未测', 'FMS缺项', '日期疑点']
    : [
        ...prefix,
        '运动员',
        ...(anomaly
          ? ['日期', '类别', '指标', '成绩', '疑点']
          : [
              ...(basic ? [] : ['测试日期']),
              ...columns,
              ...(fms ? ['总分'] : []),
              ...(fms || basic ? ['完整度'] : []),
              '缺失项',
              '备注',
            ]),
      ];
  return { head, lines, columns: summary || anomaly ? [] : columns };
}
