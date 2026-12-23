import { createHash, randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { z } from 'zod';
import type { TeamPlan, TeamPlanInput, TeamPlanSession } from '../../shared/team-plan.ts';
import {
  emptyPlanWeek,
  newWeekSession,
  planWeekPeriod,
  planWeekPeriods,
  planWeekSlotKey,
  weekDate,
  weekStart,
} from '../../shared/team-plan-week.ts';
import type {
  TrainingSource,
  TrainingPart,
  TrainingReview,
  TrainingUploadResult,
} from '../../shared/team-training-stats.ts';
import { beijingDate } from '../core/date-utils.ts';
import { activeWeek, saveTeamPlan, scope } from '../training-plan/team-plan-write.ts';
import { TeamTrainingInputError } from './team-training-workbook.ts';
import type { TeamTrainingMeasureWithDate } from './team-training-stats.ts';

const metric = z.number().finite().nonnegative().nullable();
const confirmation = z.object({
  mode: z.enum(['stats', 'both', 'plans']),
  snapshot: z.string(),
  reviewed: z.boolean().optional(),
  allocations: z
    .array(
      z
        .array(
          z
            .object({
              period: z.string(),
              durationMin: metric,
              distanceKm: metric,
            })
            .strict()
        )
        .min(1)
        .max(planWeekPeriods.length)
    )
    .optional(),
});

export function trainingSources(values: TeamTrainingMeasureWithDate[]) {
  const rows = new Map<string, TrainingSource>();
  for (const { date, category, unit, value } of values) {
    if (unit !== 'km' && unit !== 'min') continue;
    const key = date + category;
    const row: TrainingSource = rows.get(key) ?? {
      date,
      category,
      durationMin: null,
      distanceKm: null,
    };
    row[unit === 'km' ? 'distanceKm' : 'durationMin'] = value;
    rows.set(key, row);
  }
  return [...rows.values()]
    .filter((row) => row.durationMin || row.distanceKm)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function validateParts(row: TrainingSource, parts: TrainingPart[]) {
  const periods = new Set(parts.map((part) => planWeekPeriod(part.period)));
  if (
    periods.has(undefined) ||
    periods.size !== parts.length ||
    parts.some((p) => !p.durationMin && !p.distanceKm)
  )
    throw new TeamTrainingInputError(
      row.date + ' ' + row.category + ' 请分配不同的有效时段，每段须有训练量。'
    );
  for (const key of ['durationMin', 'distanceKm'] as const) {
    const total = row[key];
    const sum = parts.reduce((n, p) => n + (p[key] ?? 0), 0);
    if (
      parts.some((p) => (p[key] === null) !== (total === null)) ||
      (total !== null && Math.abs(total - sum) > Number.EPSILON * total * parts.length)
    )
      throw new TeamTrainingInputError(
        row.date + ' ' + row.category + ' 拆分后的距离和时长须与原值一致。'
      );
  }
}

function describe(item: TeamPlanSession) {
  return [
    planWeekPeriods.find((p) => p.code === planWeekPeriod(item.period))?.label,
    item.content,
    item.distanceKm == null ? '' : item.distanceKm + ' km',
    item.durationMin == null ? '' : item.durationMin + ' 分钟',
    item.intensity,
    item.notes,
  ]
    .filter(Boolean)
    .join(' ');
}

function mergeWeek(
  startDate: string,
  existing: TeamPlan | undefined,
  groups: { row: TrainingSource; parts: TrainingPart[] }[],
  changes: TrainingReview['changes']
) {
  const data = existing
    ? structuredClone(existing.data)
    : { sessions: [], overrides: [], goal: '', focus: '', week: emptyPlanWeek() };
  const week = (data.week ??= emptyPlanWeek());
  let changed = false;
  for (const { row, parts } of groups) {
    const { date, category } = row;
    const old = data.sessions.filter((item) => item.date === date && item.statsSource === category);
    // 优先沿用相同时段的课次 ID，再复用本次移到其他时段的课次。
    const remaining = [...old];
    const matched = parts.map((part) => {
      const index = remaining.findIndex(
        (item) => planWeekPeriod(item.period) === planWeekPeriod(part.period)
      );
      return index < 0 ? undefined : remaining.splice(index, 1)[0];
    });
    const affected = (id: string) => data.overrides.filter((o) => o.sessionId === id).length;
    for (const [index, part] of parts.entries()) {
      const period = planWeekPeriod(part.period)!;
      const key = planWeekSlotKey(date, period);
      const manual = data.sessions.filter(
        (s) =>
          s.date === date &&
          !s.statsSource &&
          planWeekPeriod(s.period) === period &&
          s.content === category
      );
      const previous =
        matched[index] ?? remaining.shift() ?? (manual.length === 1 ? manual[0] : undefined);
      const rest = week.slots[key] === 'rest';
      const other = data.sessions.filter(
        (s) => s.date === date && planWeekPeriod(s.period) === period && s.statsSource !== category
      );
      if (
        !previous &&
        manual.some((s) => s.durationMin === part.durationMin && s.distanceKm === part.distanceKm)
      )
        continue;
      const item = {
        ...(previous ?? newWeekSession(randomUUID(), date, period)),
        ...part,
        period,
        distanceKm:
          row.distanceKm === null && parts.length === 1
            ? (previous?.distanceKm ?? null)
            : part.distanceKm,
        durationMin:
          row.durationMin === null && parts.length === 1
            ? (previous?.durationMin ?? null)
            : part.durationMin,
        content: previous?.content ?? category,
        statsSource: category,
      };
      if (
        previous &&
        previous.period === period &&
        previous.distanceKm === item.distanceKm &&
        previous.durationMin === item.durationMin
      )
        continue;
      changed = true;
      if (existing)
        changes.push({
          date,
          before: previous
            ? describe(previous)
            : rest
              ? '休息'
              : other.map(describe).join('、') || '—',
          after:
            (!previous && other.length ? '保留原安排，新增 ' : '') +
            describe(item) +
            (previous && rest ? '（取消该时段休息）' : ''),
          overrides: previous ? affected(previous.id) : 0,
        });
      delete week.slots[key];
      if (previous) Object.assign(previous, item);
      else data.sessions.push(item);
    }
    for (const item of remaining) {
      changed = true;
      changes.push({
        date,
        before: describe(item),
        after: '移除原拆分项及关联调整',
        overrides: affected(item.id),
      });
      data.sessions = data.sessions.filter((s) => s.id !== item.id);
      data.overrides = data.overrides.filter((o) => o.sessionId !== item.id);
    }
  }
  const input: TeamPlanInput = {
    title: existing?.title ?? '专项周训练计划',
    startDate,
    endDate: weekDate(startDate, 6),
    data,
  };
  return { existing, input, changed };
}

export function prepareTrainingSync(
  req: Request,
  teamId: number,
  project: string,
  values: TeamTrainingMeasureWithDate[],
  preview: boolean
) {
  const today = beijingDate();
  const future = values.some((v) => v.date > today);
  const hasStats = values.some((v) => v.date <= today);
  const rows = trainingSources(values);
  const allowed = scope(req).teams.some((t) => t.id === teamId && t.project === project);
  if (!allowed && !preview) throw new Error('403:无权维护整个队伍计划');
  if (!allowed || !rows.length) {
    if (future)
      throw new TeamTrainingInputError('统计日期不能晚于今天，请检查文件和整队计划权限。');
    if (!preview) throw new TeamTrainingInputError('没有可同步的训练分项。');
    return { response: { status: 'stats_only' as const } };
  }
  const weeks = new Map<string, { plans: TeamPlan[]; indexes: number[] }>();
  rows.forEach((row, index) => {
    const start = weekStart(row.date);
    if (!weeks.has(start)) weeks.set(start, { plans: activeWeek(teamId, start), indexes: [] });
    weeks.get(start)!.indexes.push(index);
  });
  const snapshot = createHash('sha256')
    .update(
      JSON.stringify([
        teamId,
        project,
        values,
        today,
        [...weeks.values()].map((w) => w.plans.map((p) => [p.id, p.revision])),
      ])
    )
    .digest('hex');
  if (preview)
    return {
      response: {
        status: 'preview',
        snapshot,
        rows,
        hasStats,
        future,
      } satisfies TrainingUploadResult,
    };
  const parsed = confirmation.safeParse(req.body.confirmation);
  if (!parsed.success) throw new TeamTrainingInputError('请检查训练时段和拆分数值。');
  const { mode, allocations, reviewed } = parsed.data;
  if (mode !== 'plans' && !hasStats) throw new TeamTrainingInputError('没有可导入的统计日期。');
  if (mode === 'stats') return { latestStatsDate: today };
  if (snapshot !== parsed.data.snapshot)
    throw new Error('409:周计划或导入数据已变化，请刷新预览。');
  if (!allocations || allocations.length !== rows.length)
    throw new TeamTrainingInputError('请为全部分项分配时段。');
  const groups = rows.map((row, i) => {
    validateParts(row, allocations[i]);
    return { row, parts: allocations[i] };
  });
  const changes: TrainingReview['changes'] = [];
  const updates = [...weeks]
    .map(([start, { plans, indexes }]) => {
      if (plans.length > 1)
        throw new Error('409:' + start + ' 存在多个计划版本，请先在训练计划中处理。');
      return mergeWeek(
        start,
        plans[0],
        indexes.map((i) => groups[i]),
        changes
      );
    })
    .filter((update) => update.changed);
  if (changes.length && !reviewed)
    return { response: { status: 'review', changes } satisfies TrainingReview };
  for (const { existing, input } of updates) saveTeamPlan(req, teamId, input, existing, true);
  return {
    latestStatsDate: mode === 'plans' ? undefined : today,
    planDate: rows.at(-1)!.date,
    changedWeeks: updates.length,
  };
}
