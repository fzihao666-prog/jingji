import {
  STRENGTH_DAY_ACTUAL_SOURCE,
  type StrengthActualSet,
  type StrengthPlannedAction,
} from '../../shared/strength-day-plan.ts';
import { SPORT_RULES_VERSION } from '../../shared/sport-rules.ts';
import { inferStrengthBodyPosition, inferStrengthCategory } from '../../shared/strength-training.ts';
import { db } from '../core/db.ts';

type Scope = { project: string; athleteId: number; date: string };
type LinkedSet = StrengthActualSet & { resultId: number | null };

function readLinks({ project, athleteId, date }: Scope) {
  return db.prepare(`SELECT i.plan_set_id AS id, r.id AS resultId,
    COALESCE(r.actual_reps, i.partial_reps) AS actualReps,
    COALESCE(r.actual_weight_kg, i.partial_weight_kg) AS actualWeightKg
    FROM strength_day_actual_inputs i LEFT JOIN strength_result_sets r ON r.id = i.result_set_id
    WHERE i.project = ? AND i.athlete_id = ? AND i.training_date = ?`)
    .all(project, athleteId, date) as LinkedSet[];
}

export function readStrengthDayActual(scope: Scope, actions: StrengthPlannedAction[]) {
  if (!actions.length) return [];
  const ids = new Set(actions.flatMap((action) => action.sets.map((set) => set.id)));
  return readLinks(scope).filter(({ id }) => ids.has(id))
    .map(({ id, actualReps, actualWeightKg }) => ({ id, actualReps, actualWeightKg }));
}

// 调用方在同一事务中锁定逐日计划版本。
export function saveStrengthDayActual(
  scope: Scope,
  actions: StrengthPlannedAction[],
  values: StrengthActualSet[],
  userId: number,
  actualDurationMin: number | null
) {
  const { project, athleteId, date } = scope;
  const links = new Map(readLinks(scope).map((set) => [set.id, set]));
  const actual = new Map(values.map((set) => [set.id, set]));
  const priorSession = db.prepare(`SELECT id FROM training_sessions
    WHERE athlete_id = ? AND session_date = ? AND project_code = ? AND source = ?
    ORDER BY id LIMIT 1`).get(athleteId, date, project, STRENGTH_DAY_ACTUAL_SOURCE) as { id: number } | undefined;
  let sessionId = priorSession?.id;
  const insertSession = db.prepare(`INSERT INTO training_sessions
    (athlete_id, session_date, session_order, training_type, structure_type, intensity_zone,
     content, duration_reported, distance_reported, source, created_by,
     project_code, project_status, project_source, activity_code, training_category, rules_version)
    VALUES (?, ?, (SELECT COALESCE(MAX(session_order), 0) + 1 FROM training_sessions WHERE athlete_id = ? AND session_date = ?),
      '力量训练', '体能训练', '', '每日训练计划实际', 0, 0, ?, ?, ?, 'confirmed', ?, 'strength', 'physical', ?)
    RETURNING id`);
  const insertResult = db.prepare(`INSERT INTO strength_result_sets
    (training_session_id, set_index, exercise_name, target_reps, planned_weight_kg,
     actual_reps, actual_weight_kg, training_category, body_position, training_environment,
     intensity_zone, source, created_by)
    VALUES (?, (SELECT COALESCE(MAX(set_index), 0) + 1 FROM strength_result_sets WHERE training_session_id = ?),
      ?, ?, ?, ?, ?, ?, ?, '', '', ?, ?) RETURNING id`);
  const updateResult = db.prepare(`UPDATE strength_result_sets SET exercise_name = ?, target_reps = ?,
    planned_weight_kg = ?, actual_reps = ?, actual_weight_kg = ?, training_category = ?, body_position = ?,
    updated_at = CURRENT_TIMESTAMP WHERE id = ? AND training_session_id = ? AND source = ?`);
  const deleteResult = db.prepare('DELETE FROM strength_result_sets WHERE id = ? AND training_session_id = ? AND source = ?');
  const upsertLink = db.prepare(`INSERT INTO strength_day_actual_inputs
    (project, athlete_id, training_date, plan_set_id, partial_reps, partial_weight_kg, result_set_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(project, athlete_id, training_date, plan_set_id) DO UPDATE SET
    partial_reps = excluded.partial_reps, partial_weight_kg = excluded.partial_weight_kg, result_set_id = excluded.result_set_id`);
  const deleteLink = db.prepare(`DELETE FROM strength_day_actual_inputs
    WHERE project = ? AND athlete_id = ? AND training_date = ? AND plan_set_id = ?`);

  for (const action of actions) {
    for (const set of action.sets) {
      const value = actual.get(set.id)!;
      const prior = links.get(set.id);
      const { actualReps, actualWeightKg } = value;
      let resultId = prior?.resultId ?? null;
      if (actualReps !== null && actualWeightKg !== null) {
        if (sessionId === undefined) {
          const inserted = insertSession.get(
            athleteId, date, athleteId, date, STRENGTH_DAY_ACTUAL_SOURCE, userId, project,
            STRENGTH_DAY_ACTUAL_SOURCE, SPORT_RULES_VERSION
          ) as { id: number };
          sessionId = inserted.id;
        }
        const args = [
          action.name, set.plannedReps, set.plannedWeightKg, actualReps, actualWeightKg,
          inferStrengthCategory(action.name), inferStrengthBodyPosition(action.name),
        ] as const;
        if (resultId === null) {
          resultId = (insertResult.get(sessionId, sessionId, ...args, STRENGTH_DAY_ACTUAL_SOURCE, userId) as { id: number }).id;
        } else if (!updateResult.run(...args, resultId, sessionId, STRENGTH_DAY_ACTUAL_SOURCE).changes) {
          throw new Error('保存实际完成时训练组关联不一致。');
        }
        upsertLink.run(project, athleteId, date, set.id, null, null, resultId);
      } else {
        if (resultId !== null && (sessionId === undefined || !deleteResult.run(resultId, sessionId, STRENGTH_DAY_ACTUAL_SOURCE).changes)) {
          throw new Error('保存实际完成时训练组关联不一致。');
        }
        if (actualReps === null && actualWeightKg === null) deleteLink.run(project, athleteId, date, set.id);
        else upsertLink.run(project, athleteId, date, set.id, actualReps, actualWeightKg, null);
      }
    }
  }
  if (sessionId !== undefined) {
    db.prepare(`UPDATE training_sessions SET duration_min = ?, duration_reported = ?, smvl = (
      SELECT COALESCE(SUM(actual_reps * actual_weight_kg), 0)
      FROM strength_result_sets WHERE training_session_id = training_sessions.id
    ), updated_at = CURRENT_TIMESTAMP WHERE id = ? AND source = ?`).run(
      actualDurationMin, actualDurationMin === null ? 0 : 1, sessionId, STRENGTH_DAY_ACTUAL_SOURCE);
    db.prepare(`DELETE FROM training_sessions WHERE id = ? AND source = ? AND NOT EXISTS (
      SELECT 1 FROM strength_result_sets WHERE training_session_id = training_sessions.id
    )`).run(sessionId, STRENGTH_DAY_ACTUAL_SOURCE);
  }
}
