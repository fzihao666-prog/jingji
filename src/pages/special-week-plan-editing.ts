import type { TeamPlanInput, TeamPlanSession } from '../../shared/team-plan';
import { emptyPlanWeek, planPhaseWeekText, planWeekPeriod, planWeekSlotKey, type TeamPlanWeek } from '../../shared/team-plan-week';

function sessionSlot(session: TeamPlanSession) {
  const period = planWeekPeriod(session.period);
  return period ? planWeekSlotKey(session.date, period) : '';
}

function sessionsBySlot(input: TeamPlanInput) {
  const slots = new Map<string, TeamPlanSession[]>();
  for (const session of input.data.sessions) {
    const slot = sessionSlot(session);
    if (slot) slots.set(slot, [...(slots.get(slot) ?? []), session]);
  }
  return slots;
}

export function prepareWeekPlanImport(input: TeamPlanInput, previous: TeamPlanInput) {
  const previousSlots = sessionsBySlot(previous);
  const sessions = previous.data.sessions.filter((session) => !sessionSlot(session));
  for (const item of input.data.sessions) {
    const candidates = previousSlots.get(sessionSlot(item)) ?? [];
    const match = candidates.findIndex(
      (old) =>
        old.content.trim() === item.content.trim() &&
        (!item.items || JSON.stringify(item.items)===JSON.stringify(old.items)) &&
        (!item.items || item.category===old.category) &&
        old.durationMin === item.durationMin &&
        (item.distanceKm == null || old.distanceKm === item.distanceKm) &&
        old.intensity === item.intensity
    );
    // 保留内容一致的课次及其个人调整，避免用 Excel 的缺省值覆盖已有字段。
    const [retained] = match === -1 ? [] : candidates.splice(match, 1);
    sessions.push(retained ?? { ...item, id: crypto.randomUUID() });
  }
  const retainedIds = new Set(sessions.map((session) => session.id));
  return {
    ...input,
    data: {
      ...input.data,
      week: {
        ...(input.data.week ?? emptyPlanWeek()),
        countsTowardExecution: previous.data.week?.countsTowardExecution,
      },
      goal: previous.data.goal,
      sessions,
      overrides: previous.data.overrides.filter((item) => retainedIds.has(item.sessionId)),
    },
  };
}

function stableJson(input: unknown) {
  return JSON.stringify(input, (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
        )
      : value
  );
}

function phaseWeekKey(value: TeamPlanWeek['phaseWeek']) {
  return planPhaseWeekText(value).trim().replace(/^第([1-9]\d*)周$/u, '$1');
}

function normalized(input: TeamPlanInput) {
  const week = input.data.week ?? emptyPlanWeek();
  return {
    ...input,
    title: input.title.trim(),
    data: {
      ...input.data,
      week: {
        ...week,
        phase: week.phase.trim(),
        phaseWeek: phaseWeekKey(week.phaseWeek),
        location: week.location.trim(),
        coach: week.coach.trim(),
        slots: Object.fromEntries(
          Object.entries(week.slots).filter(([, value]) => value === 'rest')
        ),
      },
      sessions: input.data.sessions
        .map((session) => ({ ...session, content: session.content.trim() }))
        .sort((left, right) => sessionSlot(left).localeCompare(sessionSlot(right))),
    },
  };
}

export function weekPlanHasChanges(previous: TeamPlanInput, current: TeamPlanInput) {
  return stableJson(normalized(previous)) !== stableJson(normalized(current));
}

export function getWeekPlanImportChanges(previous: TeamPlanInput, current: TeamPlanInput) {
  const beforeSessions = sessionsBySlot(previous);
  const afterSessions = sessionsBySlot(current);
  const beforeWeek = previous.data.week ?? emptyPlanWeek();
  const afterWeek = current.data.week ?? emptyPlanWeek();
  const slots: Record<string, '新增' | '修改' | '清空'> = {};
  const affected = new Set([
    ...beforeSessions.keys(),
    ...afterSessions.keys(),
    ...Object.keys(beforeWeek.slots),
    ...Object.keys(afterWeek.slots),
  ]);
  for (const key of affected) {
    const before = beforeSessions.get(key) ?? [];
    const after = afterSessions.get(key) ?? [];
    const wasRest = beforeWeek.slots[key] === 'rest';
    const nowRest = afterWeek.slots[key] === 'rest';
    if (wasRest === nowRest && stableJson(before) === stableJson(after)) continue;
    const wasArranged = wasRest || before.length > 0;
    const nowArranged = nowRest || after.length > 0;
    slots[key] = !wasArranged ? '新增' : !nowArranged ? '清空' : '修改';
  }
  const metadata = [
    previous.title.trim() !== current.title.trim() && '周计划名称',
    previous.data.focus !== current.data.focus && '本周重点',
    beforeWeek.phase.trim() !== afterWeek.phase.trim() && '阶段',
    phaseWeekKey(beforeWeek.phaseWeek) !== phaseWeekKey(afterWeek.phaseWeek) && '阶段周次',
    beforeWeek.location.trim() !== afterWeek.location.trim() && '地点',
    beforeWeek.coach.trim() !== afterWeek.coach.trim() && '教练',
  ].filter(Boolean);
  const overrideKeys = new Set(
    current.data.overrides.map((item) => `${item.athleteId}:${item.sessionId}`)
  );
  const removedOverrides = previous.data.overrides.filter(
    (item) => !overrideKeys.has(`${item.athleteId}:${item.sessionId}`)
  ).length;
  return { slots, metadata, removedOverrides };
}
