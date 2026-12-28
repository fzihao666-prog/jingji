import { durationTotals } from '../../shared/plan-duration';
import {
  weekDate,
  planWeekdays,
  planWeekPeriods,
  planWeekSlotKey,
  type TeamPlanWeek,
} from '../../shared/team-plan-week';
import type { TeamPlanSession } from '../../shared/team-plan';
import { addDays } from '../utils';
import { buildBuckets, weekdayLabel, type TrendGranularity } from './overview-period';

const palette: Record<string, string> = {
  最大力量: '#7358c5',
  上肢力量: '#d25755',
  爆发力: '#168889',
  慢跑: '#df981b',
  核心训练: '#5f80a5',
  核心: '#5f80a5',
  水上训练: '#2971cc',
  专项技术: '#159864',
  测功仪: '#df702a',
  拉伸放松: '#b8558f',
  拉伸: '#b8558f',
};
function dayGroups(entries: readonly TeamPlanSession[]) {
  const summary = planDuration(entries);
  return summary.types.map((type) => ({
    ...type,
    items: summary.projects(type.name),
    stack: stackOrder(summary.projects(type.name)),
  }));
}

export function dailyDuration(
  sessions: readonly TeamPlanSession[],
  week: string,
  slots: TeamPlanWeek['slots'] = {}
) {
  return planWeekdays.map((weekday, index) => {
    const date = weekDate(week, index);
    const entries = sessions.filter((s) => s.date === date);
    const rest =
      !entries.length &&
      planWeekPeriods.some((p) => slots[planWeekSlotKey(date, p.code)] === 'rest');
    return { date, weekday, groups: dayGroups(entries), rest };
  });
}

export function rangeDuration(
  sessions: readonly TeamPlanSession[],
  from: string,
  to: string
) {
  const days: ReturnType<typeof dailyDuration> = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const entries = sessions.filter((s) => s.date === date);
    const weekday = planWeekdays[(new Date(`${date}T00:00:00`).getDay() + 6) % 7];
    days.push({ date, weekday, groups: dayGroups(entries), rest: false });
  }
  return days;
}

/** 按统计周期的最小粒度聚合成桶，桶内沿用 planDuration 同一口径，分桶求和等于全周期求和。 */
export function bucketDuration(
  sessions: readonly TeamPlanSession[],
  from: string,
  to: string,
  granularity: TrendGranularity,
  slots: TeamPlanWeek['slots'] = {}
) {
  return buildBuckets(from, to, granularity).map((bucket) => {
    const entries = sessions.filter((s) => s.date >= bucket.start && s.date <= bucket.end);
    const rest =
      granularity === 'day' &&
      !entries.length &&
      planWeekPeriods.some(
        (p) => slots[planWeekSlotKey(bucket.start, p.code)] === 'rest'
      );
    return {
      key: `${bucket.start}:${bucket.end}`,
      label: bucket.label,
      fullLabel: bucket.fullLabel,
      date: bucket.fullLabel,
      start: bucket.start,
      end: bucket.end,
      weekday: granularity === 'day' ? weekdayLabel(bucket.start) : '',
      groups: dayGroups(entries),
      rest,
    };
  });
}
export const typeColors = {
  体能: '#008669',
  专项: '#2862b5',
  恢复: '#cb730c',
};
const hues = new Map(
  Object.entries({
    核心: 165,
    最大力量: 274,
    爆发力: 16,
    水上有氧: 214,
    测功仪: 338,
    专项速度: 188,
    动态拉伸: 32,
    静态拉伸: 242,
  })
);

function hueFor(name: string) {
  const known = hues.get(name);
  if (known !== undefined) return known;
  let hash = 0;
  for (const char of name) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619);
  return (hash >>> 0) % 360;
}

// 固定色相，优先把同色系拆开；同一色系过多时保留色块分隔线。
export function stackOrder<T extends { name: string; value: number }>(rows: T[]) {
  const families = new Map<number, T[]>();
  for (const row of rows) {
    if (!row.value) continue;
    const key = Math.floor(((hueFor(row.name) + 15) % 360) / 30);
    const family = families.get(key) ?? [];
    family.push(row);
    families.set(key, family);
  }
  const result: T[] = [];
  let previous = -1;
  const distance = (key: number) => {
    const gap = Math.abs(key - previous);
    return previous < 0 ? 0 : Math.min(gap, 12 - gap);
  };
  while (families.size) {
    const choices = [...families].sort(
      ([a, x], [b, y]) => y.length - x.length || distance(b) - distance(a)
    );
    const [key, group] = choices.find(([k]) => k !== previous) ?? choices[0];
    result.push(group.pop()!);
    if (!group.length) families.delete(key);
    previous = key;
  }
  return result;
}

export function planDuration(
  entries: Parameters<typeof durationTotals>[0],
  totals = durationTotals(entries)
) {
  const types = new Map<string, number>();
  const categories = new Map<string, Map<string, number>>();
  for (const { kind, name, value } of totals) {
    types.set(kind, (types.get(kind) ?? 0) + value);
    const projects = categories.get(kind) ?? new Map<string, number>();
    categories.set(kind, projects);
    projects.set(name, value);
  }
  return {
    types: Object.entries(typeColors).map(([name, color]) => ({
      name,
      color,
      value: types.get(name) ?? null,
    })),
    projects: (kind: string) => {
      const projects = categories.get(kind) ?? new Map<string, number>();
      return [...projects.keys()].sort().map((name) => ({
        name,
        value: projects.get(name)!,
        color: Object.hasOwn(palette, name) ? palette[name] : `hsl(${hueFor(name)} 57% 43%)`,
      }));
    },
  };
}
