import type { DatabaseSync } from 'node:sqlite';

export type ProfileRadarMeasurement = {
  batchId?: string | null;
  code: string;
  value: number;
  testDate: string;
  testType: string;
  label: string;
  unit: string;
  protocol: string;
  protocolVersion: string;
  testContext: string;
  side: string;
  domain: string | null;
  attempt: number;
  sessionId: number;
  sessionQuality: string;
  measurementQuality: string;
};

type Selection = { codes?: string[]; teamId: number; teamName: string };

const summary = "CASE WHEN json_valid(b.summary_json) THEN b.summary_json ELSE '{}' END";

export function readProfileRadarMeasurements(
  db: DatabaseSync,
  athleteId: number,
  project: string,
  from: string,
  to: string,
  selection?: Selection
) {
  return db
    .prepare(
      `
    SELECT tm.data_import_batch_id AS batchId, tm.metric_code AS code, tm.value_num AS value, ts.test_date AS testDate,
      ts.test_type AS testType, ts.protocol, ts.protocol_version AS protocolVersion,
      ts.context_key AS testContext, ts.attempt_order AS attempt, ts.id AS sessionId, tm.side, tm.unit, md.domain,
      ts.quality AS sessionQuality, tm.quality AS measurementQuality,
      COALESCE(md.label, tm.metric_code) AS label
    FROM test_sessions ts
    JOIN test_measurements tm ON tm.test_session_id = ts.id
    LEFT JOIN metric_definitions md ON md.code = tm.metric_code
    WHERE ts.athlete_id = ? AND ts.test_date BETWEEN ? AND ?
      AND ts.project_code = ? AND ts.project_status = 'confirmed'
      AND ts.quality IN ('valid', 'partial') AND tm.quality IN ('valid', 'partial')
      AND ts.is_demo = 0 AND tm.is_demo = 0 AND tm.value_num IS NOT NULL
      AND trim(ts.source) <> '' AND trim(tm.source) <> ''
      AND lower(ts.source) NOT LIKE '%demo%' AND lower(tm.source) NOT LIKE '%demo%'
      AND lower(ts.source) NOT LIKE '%seed%' AND lower(tm.source) NOT LIKE '%seed%'
      AND lower(ts.source) NOT LIKE '%estimated%' AND lower(tm.source) NOT LIKE '%estimated%'
      AND lower(ts.source) NOT LIKE '%synthetic%' AND lower(ts.source) NOT LIKE '%simulation%'
      AND lower(tm.source) NOT LIKE '%synthetic%' AND lower(tm.source) NOT LIKE '%simulation%'
      ${selection?.codes ? 'AND tm.metric_code IN (SELECT value FROM json_each(?))' : ''}
      ${
        selection
          ? `AND (tm.data_import_batch_id IS NULL OR EXISTS (
          SELECT 1 FROM data_import_batches b
          LEFT JOIN test_template_downloads d ON d.id=json_extract(${summary}, '$.testTemplateId')
          WHERE b.id=tm.data_import_batch_id AND b.project=ts.project_code AND b.status='committed'
            AND CASE
              WHEN json_extract(${summary}, '$.testTemplateId') IS NOT NULL THEN d.team_id=? AND d.project=b.project
              WHEN json_extract(${summary}, '$.teamId') IS NOT NULL THEN json_extract(${summary}, '$.teamId')=?
              ELSE COALESCE(NULLIF(json_extract(${summary}, '$.team'), ''), ?)=?
            END
        ))`
          : ''
      }
    ORDER BY ts.test_date DESC, ts.id DESC, tm.id DESC
  `
    )
    .all(
      athleteId,
      from,
      to,
      project,
      ...(selection?.codes ? [JSON.stringify(selection.codes)] : []),
      ...(selection
        ? [
            selection.teamId,
            selection.teamId,
            selection.teamName,
            selection.teamName,
          ]
        : [])
    ) as ProfileRadarMeasurement[];
}
