import { db } from '../core/db.ts';
import { STRENGTH_DAY_ACTUAL_SOURCE } from '../../shared/strength-day-plan.ts';

export type DailySrpe = { date: string; srpe: number; legacySrpe?: number };

/**
 * 关联组使用每日输入，未关联导入组独立累计，历史课次值保留来源标记。
 */
export function dailySrpeByAthletes(
  ids: readonly number[],
  project: string,
  from: string | null,
  to: string | null
): DailySrpe[] {
  if (!ids.length) return [];
  const rows = db
    .prepare(
      `
    WITH sessions AS (
      SELECT * FROM training_sessions WHERE athlete_id IN (SELECT value FROM json_each(?))
        AND project_code = ? AND project_status = 'confirmed' AND is_demo = 0
        AND quality IN ('valid','partial') AND source <> ?
    ), loads AS (
      SELECT i.training_date AS date, i.duration_min * i.rpe AS load, 0 AS legacy
      FROM strength_day_actual_inputs i
      WHERE i.athlete_id IN (SELECT value FROM json_each(?)) AND i.project = ?
        AND i.duration_min IS NOT NULL AND i.rpe IS NOT NULL
      UNION ALL
      SELECT ts.session_date, s.duration_min * s.rpe, 0
      FROM sessions ts JOIN strength_result_sets s ON s.training_session_id = ts.id
      WHERE s.duration_min IS NOT NULL AND s.rpe IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM strength_day_actual_inputs i WHERE i.result_set_id = s.id)
      UNION ALL
      SELECT ts.session_date, ts.srpe, 1 FROM sessions ts
      WHERE ts.duration_reported = 1 AND ts.rpe IS NOT NULL AND ts.srpe IS NOT NULL
        AND EXISTS (SELECT 1 FROM strength_result_sets s WHERE s.training_session_id = ts.id)
        AND NOT EXISTS (SELECT 1 FROM strength_result_sets s WHERE s.training_session_id = ts.id
          AND s.duration_min IS NOT NULL AND s.rpe IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM strength_day_actual_inputs i
          JOIN strength_result_sets s ON s.id = i.result_set_id WHERE s.training_session_id = ts.id)
    )
    SELECT date, SUM(load) AS srpe, SUM(CASE WHEN legacy=1 THEN load ELSE 0 END) AS legacySrpe,
      SUM(legacy) AS legacyCount FROM loads
    WHERE load >= 0 AND (? IS NULL OR date BETWEEN ? AND ?)
    GROUP BY date ORDER BY date
  `
    )
    .all(
      JSON.stringify(ids),
      project,
      STRENGTH_DAY_ACTUAL_SOURCE,
      JSON.stringify(ids),
      project,
      from,
      from,
      to
    ) as { date: string; srpe: number; legacySrpe: number; legacyCount: number }[];
  return rows.map((row) => ({
    date: row.date,
    srpe: Number(row.srpe),
    ...(row.legacyCount ? { legacySrpe: row.legacySrpe } : {}),
  }));
}
