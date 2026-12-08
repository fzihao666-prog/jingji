import { randomUUID } from 'node:crypto';
import { normalizeImportPersonName } from '../../shared/data-import-person.ts';
import type { StrengthDayPlanImportPreview, StrengthDayPlanImportResult, StrengthDayPlanMissingAthlete, StrengthPlannedAction } from '../../shared/strength-day-plan.ts';
import { db } from '../core/db.ts';
import { createMinimalImportAthlete } from '../athlete/athlete-import-profile.ts';
import { accessibleAthleteIds, accountPermissions, permissionsAllowProjectTeam } from '../core/permissions.ts';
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

function resolvePlanAthletes({ user, project, teamId, rows }: ImportScope) {
  const team = db.prepare('SELECT name FROM project_teams WHERE id = ? AND project = ? AND active = 1')
    .get(teamId, project) as { name: string } | undefined;
  if (!team || !permissionsAllowProjectTeam(accountPermissions(user.id), project, team.name))
    throw new StrengthDayPlanImportError('无权为所选项目和队伍的运动员导入计划。', 403);

  const allowedIds = new Set(accessibleAthleteIds(user));
  const roster = db.prepare('SELECT id, name, active FROM athletes WHERE project = ? AND team_id = ?')
    .all(project, teamId) as { id: number; name: string; active: number }[];
  const names = new Map<string, typeof roster>();
  for (const athlete of roster) {
    const key = normalizeImportPersonName(athlete.name);
    const matches = names.get(key) ?? [];
    matches.push(athlete);
    names.set(key, matches);
  }

  const matched = new Map<string, number>();
  const missing = new Map<string, StrengthDayPlanMissingAthlete>();
  const planDates = new Set<string>();
  const conflict = db.prepare(`SELECT 1 FROM strength_day_statuses
    WHERE project = ? AND athlete_id = ? AND training_date = ?
    AND (status <> '在训' OR plan_json IS NOT NULL)`);
  for (const { row, athleteName, date } of rows) {
    const key = normalizeImportPersonName(athleteName);
    const dateKey = JSON.stringify([key, date]);
    const entries = names.get(key) ?? [];
    const active = entries.filter(athlete => athlete.active === 1);
    if (active.length > 1 || (active.length === 1 && !allowedIds.has(active[0].id)))
      throw new StrengthDayPlanImportError(`第 ${row} 行的运动员无法在当前队伍中唯一匹配，请核对姓名和权限。`, 400);
    if (active.length === 1) {
      const { id } = active[0];
      if (!planDates.has(dateKey) && conflict.get(project, id, date)) throw planConflict(row);
      matched.set(key, id);
    } else {
      if (entries.length)
        throw new StrengthDayPlanImportError(`第 ${row} 行的运动员档案已停用，请恢复原档案后再导入。`, 400);
      if (!key || athleteName.length > 40)
        throw new StrengthDayPlanImportError(`第 ${row} 行的姓名无效。新建档案的姓名须为 1 至 40 个字符。`, 400);
      const person = missing.get(key) ?? { name: athleteName, rows: [] };
      person.rows.push(row);
      missing.set(key, person);
    }
    planDates.add(dateKey);
  }
  return { team: team.name, matched, missing, planCount: planDates.size };
}

function preparePlans(rows: ImportScope['rows'], matched: ReadonlyMap<string, number>) {
  const plans = new Map<string, { athleteId: number; date: string; firstRow: number; actions: Map<string, StrengthPlannedAction> }>();
  for (const { row, athleteName, date, name, category, plannedReps, plannedWeightKg } of rows) {
    const athleteId = matched.get(normalizeImportPersonName(athleteName));
    if (athleteId === undefined) throw new Error('运动员关联失败。');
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

export function previewStrengthDayPlans(input: ImportScope): StrengthDayPlanImportPreview {
  const { missing, planCount } = resolvePlanAthletes(input);
  return {
    teamId: input.teamId, plans: planCount, sets: input.rows.length,
    ...(missing.size ? { missingAthletes: [...missing.values()] } : {}),
  };
}

export function importStrengthDayPlans(
  input: ImportScope, confirmedNames: readonly string[] = [],
): StrengthDayPlanImportResult {
  const { project, teamId, rows } = input;
  db.exec('BEGIN IMMEDIATE');
  try {
    const { team, matched, missing } = resolvePlanAthletes(input);
    const confirmed = new Set(confirmedNames.map(normalizeImportPersonName));
    if ([...missing.keys()].some(name => !confirmed.has(name))) {
      return { missingAthletes: [...missing.values()] };
    }
    for (const [key, { name }] of missing) {
      const { id } = createMinimalImportAthlete({ name, project, team, teamId });
      matched.set(key, id);
    }
    const plans = preparePlans(rows, matched);
    const insertPlan = db.prepare(`INSERT INTO strength_day_statuses
      (project, athlete_id, training_date, status, plan_json, plan_version)
      VALUES (?, ?, ?, '在训', ?, 1)
      ON CONFLICT(project, athlete_id, training_date) DO UPDATE
        SET plan_json = excluded.plan_json, plan_version = strength_day_statuses.plan_version + 1
        WHERE strength_day_statuses.status = '在训' AND strength_day_statuses.plan_json IS NULL`);
    for (const { athleteId, date, firstRow, actions } of plans.values()) {
      const saved = insertPlan.run(project, athleteId, date, JSON.stringify([...actions.values()]));
      if (!saved.changes)
        throw planConflict(firstRow);
    }
    db.exec('COMMIT');
    return { imported: plans.size, sets: rows.length, ...(missing.size ? { createdAthletes: missing.size } : {}) };
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
}
