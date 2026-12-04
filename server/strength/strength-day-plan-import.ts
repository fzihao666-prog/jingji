import { randomUUID } from 'node:crypto';
import { stripImportPersonNameWhitespace } from '../../shared/data-import-person.ts';
import type { StrengthPlannedAction } from '../../shared/strength-day-plan.ts';
import { db } from '../core/db.ts';
import { accessibleAthleteIds } from '../core/permissions.ts';
import type { AuthUser } from '../core/shared-server.ts';
import type { readStrengthDayPlanWorkbook } from './strength-day-plan-workbook.ts';

export class StrengthDayPlanImportError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function planConflict(row: number) {
  return new StrengthDayPlanImportError(`第 ${row} 行的日期已安排计划或已登记为非在训，整批未导入。`, 409);
}

type ImportScope = {
  user: AuthUser;
  project: string;
  teamId: number;
  rows: ReturnType<typeof readStrengthDayPlanWorkbook>;
};

function preparePlans({ user, project: selectedProject, teamId, rows }: ImportScope) {
  const allowedIds = new Set(accessibleAthleteIds(user));
  const roster = db.prepare(`SELECT a.id, a.name FROM athletes a
    JOIN project_teams t ON t.id = a.team_id AND t.project = a.project AND t.active = 1
    WHERE a.project = ? AND a.team_id = ? AND a.active = 1`)
    .all(selectedProject, teamId) as { id: number; name: string }[];
  if (!roster.some(athlete => allowedIds.has(athlete.id))) {
    throw new StrengthDayPlanImportError('无权为所选项目和队伍的运动员导入计划。', 403);
  }
  const names = new Map<string, number[]>();
  for (const { id, name } of roster) {
    const key = stripImportPersonNameWhitespace(name);
    const ids = names.get(key) ?? [];
    ids.push(id);
    names.set(key, ids);
  }

  const plans = new Map<string, { athleteId: number; date: string; firstRow: number; actions: Map<string, StrengthPlannedAction> }>();
  for (const { row, athleteName, date, name, category, plannedReps, plannedWeightKg } of rows) {
    const matches = names.get(stripImportPersonNameWhitespace(athleteName));
    if (matches?.length !== 1 || !allowedIds.has(matches[0]))
      throw new StrengthDayPlanImportError(`第 ${row} 行的运动员无法在当前队伍中唯一匹配，请核对姓名和权限。`, 400);
    const athleteId = matches[0];
    const key = `${athleteId}:${date}`;
    let plan = plans.get(key);
    if (!plan) {
      plan = { athleteId, date, firstRow: row, actions: new Map() };
      plans.set(key, plan);
    }
    const actionKey = JSON.stringify([name, category]);
    let action = plan.actions.get(actionKey);
    if (!action) {
      action = { id: randomUUID(), name, category, sets: [] };
      plan.actions.set(actionKey, action);
    }
    action.sets.push({ id: randomUUID(), plannedReps, plannedWeightKg });
  }
  return plans;
}

export function previewStrengthDayPlans(input: ImportScope) {
  const plans = preparePlans(input);
  const conflict = db.prepare(`SELECT 1 FROM strength_day_statuses
    WHERE project = ? AND athlete_id = ? AND training_date = ?
    AND (status <> '在训' OR plan_json IS NOT NULL)`);
  for (const { athleteId, date, firstRow } of plans.values()) {
    if (conflict.get(input.project, athleteId, date)) throw planConflict(firstRow);
  }
  return { teamId: input.teamId, plans: plans.size, sets: input.rows.length };
}

export function importStrengthDayPlans(input: ImportScope) {
  const selectedProject = input.project;
  db.exec('BEGIN IMMEDIATE');
  try {
    const plans = preparePlans(input);
    const insertPlan = db.prepare(`INSERT INTO strength_day_statuses
      (project, athlete_id, training_date, status, plan_json, plan_version)
      VALUES (?, ?, ?, '在训', ?, 1)
      ON CONFLICT(project, athlete_id, training_date) DO UPDATE
        SET plan_json = excluded.plan_json, plan_version = strength_day_statuses.plan_version + 1
        WHERE strength_day_statuses.status = '在训' AND strength_day_statuses.plan_json IS NULL`);
    for (const { athleteId, date, firstRow, actions } of plans.values()) {
      const saved = insertPlan.run(selectedProject, athleteId, date, JSON.stringify([...actions.values()]));
      if (!saved.changes)
        throw planConflict(firstRow);
    }
    db.exec('COMMIT');
    return { imported: plans.size, sets: input.rows.length };
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
}
