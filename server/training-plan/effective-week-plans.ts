import type { DatabaseSync } from 'node:sqlite';
import type { TeamPlan } from '../../shared/team-plan.ts';
import { isScheduleOnlyTeamPlan, weekDate, weekStart } from '../../shared/team-plan-week.ts';
import { isValidIsoDate } from '../core/date-utils.ts';
import { readTeamPlans } from './team-plan-service.ts';

export function weekPlanPriority(plan: TeamPlan) {
  if (plan.status === 'published' && plan.publishedAt) return plan.data.week ? 3 : 2;
  // 已存的展示周课表也可以直接使用。执行计划仍按原有发布状态筛选。
  return (plan.status === 'draft' || plan.status === 'pending') && isScheduleOnlyTeamPlan(plan.data)
    ? 1
    : 0;
}

export function effectiveWeekPlans(
  db: DatabaseSync,
  teamId: number,
  project: string,
  from: string,
  to: string
) {
  // 周课表优先，同周期的旧整周执行计划保留为兼容来源；独立单日计划不重复计入。
  const plansByWeek = new Map<string, TeamPlan>();
  for (const plan of readTeamPlans(db, teamId, { from, to })) {
    const priority = weekPlanPriority(plan);
    if (
      !priority ||
      plan.project !== project ||
      !isValidIsoDate(plan.startDate) ||
      plan.startDate !== weekStart(plan.startDate) ||
      plan.endDate !== weekDate(plan.startDate, 6)
    )
      continue;
    const previous = plansByWeek.get(plan.startDate);
    if (
      !previous ||
      priority > weekPlanPriority(previous) ||
      (priority === weekPlanPriority(previous) &&
        (plan.publishedAt ?? '') > (previous.publishedAt ?? ''))
    )
      plansByWeek.set(plan.startDate, plan);
  }
  return [...plansByWeek.values()];
}
