import { TEST_TEMPLATE_CONTEXT_PREFIX, summarizeTestTrials, testMeasurementSideLabels, type TestMeasurementSide, type TestTrialMode } from '../../shared/test-template.ts';
import type { Express } from 'express';
import { z } from 'zod';
import type { CustomTestTrend } from '../../shared/custom-test-trend.ts';
import { isProject } from '../../shared/projects.ts';
import { requireAuth } from '../core/auth.ts';
import { isValidIsoDate } from '../core/date-utils.ts';
import { db } from '../core/db.ts';
import { basicTestInTeam } from '../data-import/basic-test-scope.ts';
import { hasAthleteAccess } from '../core/permissions.ts';
import { projectNameResolver, readProjectNameMappings } from '../core/project-name-mappings.ts';
import { originalTestProjectSql, readTestProjectFields } from '../data-import/test-project-names.ts';

const idSchema = z.string().regex(/^[1-9]\d{0,15}$/).transform(Number).refine(Number.isSafeInteger);
const querySchema = z.object({
  project: z.string().refine(isProject),
  teamId: idSchema,
  from: z.string().refine(isValidIsoDate),
  to: z.string().refine(isValidIsoDate),
  metricCode: z.string().regex(/^[a-z][a-z0-9_]{1,95}$/).optional(),
  protocol: z.string().max(1000).optional(),
  version: z.string().regex(/^\d{1,9}$/).transform(Number).optional(),
  seriesKey: z.string().max(1000).optional(),
}).strict().refine(({ from, to }) => from <= to);

// 基础测试使用上传队伍，历史成绩仍使用原模板快照。
const customMeasurements = `
  FROM test_sessions s
  JOIN test_measurements m ON m.test_session_id=s.id
  JOIN metric_definitions definition ON definition.code=m.metric_code
  LEFT JOIN test_template_metric_details detail ON detail.metric_code=m.metric_code
  JOIN data_import_batches b ON b.id=m.data_import_batch_id AND b.status='committed' AND b.project=s.project_code
  LEFT JOIN test_template_downloads template ON template.id=json_extract(
    CASE WHEN json_valid(b.summary_json) THEN b.summary_json ELSE '{}' END, '$.testTemplateId'
  )
  JOIN project_teams team ON team.project=s.project_code
  WHERE s.athlete_id=? AND s.project_code=? AND team.id=?
    AND s.project_status='confirmed'
    AND s.is_demo=0 AND m.is_demo=0 AND m.source='file_import' AND m.value_num IS NOT NULL
    AND s.quality IN ('valid','partial') AND m.quality IN ('valid','partial')
    AND (s.attempt_order=1 OR detail.trial_mode<>'single') AND m.unit=definition.unit
    AND (m.side='center' OR (detail.measurement_mode='left_right' AND m.side IN ('left','right'))
      OR (detail.measurement_mode='bilateral' AND m.side='bilateral'))
    AND ((s.context_key='' AND ${basicTestInTeam}) OR (
      template.team_id=team.id AND template.project=s.project_code
      AND EXISTS (SELECT 1 FROM json_each(template.columns_json) c
        WHERE json_extract(c.value,'$.code')=m.metric_code
          AND json_extract(c.value,'$.unit')=m.unit
          AND json_extract(c.value,'$.protocol')=s.protocol
          AND json_extract(c.value,'$.protocolVersion')=COALESCE(s.protocol_version,'')
          AND json_extract(c.value,'$.testType')=s.test_type
          AND COALESCE(json_extract(c.value,'$.side'),'center')=m.side
          AND s.context_key=CASE
            WHEN json_extract(c.value,'$.templateProjectId') IS NOT NULL
              AND COALESCE(json_extract(c.value,'$.testProjectName'),'')='' AND s.test_type<>'FMS测试'
            THEN '${TEST_TEMPLATE_CONTEXT_PREFIX}' || json_extract(c.value,'$.templateProjectId') ELSE '' END)
    ))
`;

const version = "CAST(COALESCE(NULLIF(s.protocol_version,''),'0') AS INTEGER)";

function athleteInTeam(athleteId: number, project: string, teamId: number) {
  return db.prepare(`
    SELECT 1 FROM athletes a JOIN project_teams t ON t.id=a.team_id
    WHERE a.id=? AND a.project=? AND t.id=? AND t.project=a.project AND a.active=1 AND t.active=1
  `).get(athleteId, project, teamId);
}

export function registerCustomTestTrendRoutes(app: Express) {
  app.get('/api/athletes/:id/custom-training-details', requireAuth, (req, res) => {
    const athlete = idSchema.safeParse(req.params.id);
    const query = querySchema.safeParse(req.query);
    if (!athlete.success || !query.success)
      return res.status(400).json({ message: '请选择有效项目、队伍、运动员和日期范围。' });
    const { project, teamId, from, to } = query.data;
    if (!hasAthleteAccess(req.authUser!, athlete.data) || !athleteInTeam(athlete.data, project, teamId))
      return res.status(403).json({ message: '无权查看所选项目和队伍的训练明细。' });
    const rows = db.prepare(`
      SELECT s.session_date AS date, s.content AS session, s.session_order AS sessionOrder,
        d.template_name AS template, d.detail_order AS detailOrder, d.field, d.unit,
        d.value_num AS value, d.value_text AS text
      FROM training_sessions s JOIN training_record_details d ON d.session_id=s.id
      WHERE s.athlete_id=? AND s.project_code=? AND s.project_status='confirmed' AND s.is_demo=0
        AND d.team_id=? AND s.session_date BETWEEN ? AND ?
      ORDER BY s.session_date DESC, s.session_order DESC, d.detail_order DESC, d.template_name, d.field, d.unit
      LIMIT 1001
    `).all(athlete.data, project, teamId, from, to);
    res.setHeader('Cache-Control', 'no-store');
    const resolve = projectNameResolver(readProjectNameMappings(db));
    return res.json({ rows: rows.slice(0, 1000).map(row => ({
      ...row, session: resolve('training', String(row.session)), template: resolve('training', String(row.template)),
    })), truncated: rows.length > 1000 });
  });

  app.get('/api/athletes/:id/custom-test-trend', requireAuth, (req, res) => {
    const athlete = idSchema.safeParse(req.params.id);
    const query = querySchema.safeParse(req.query);
    if (!athlete.success || !query.success)
      return res.status(400).json({ message: '请选择有效项目、队伍、运动员和日期范围。' });
    const { project, teamId, from, to, metricCode, protocol, version: requestedVersion, seriesKey } = query.data;
    const athleteId = athlete.data;
    if (!hasAthleteAccess(req.authUser!, athleteId) || !athleteInTeam(athleteId, project, teamId))
      return res.status(403).json({ message: '无权查看所选项目和队伍的该运动员成绩。' });

    const scope = [athleteId, project, teamId] as const;
    type Metric = CustomTestTrend['metrics'][number];
    const recorded = db.prepare(`
      SELECT definition.code, definition.label, definition.unit, s.protocol, ${version} AS version, s.test_type AS testType,
        m.side, COALESCE(detail.trial_mode,'single') AS trialMode, definition.direction, detail.display_precision AS displayPrecision,
        ${originalTestProjectSql} AS original, s.context_key AS context, detail.group_key AS owner
      ${customMeasurements}
      GROUP BY definition.code, s.protocol, ${version}, s.test_type, original, context, m.side
      ORDER BY MAX(s.test_date BETWEEN ? AND ?) DESC, definition.label, version DESC, definition.code, s.protocol
    `).all(...scope, from, to) as Array<Metric & { testType: string; original: string; context: string; owner: string | null; side: TestMeasurementSide; trialMode: TestTrialMode; direction: string; displayPrecision: number | null } >;
    const fields = readTestProjectFields(db, [project]);
    const resolve = projectNameResolver(readProjectNameMappings(db));
    const configuredNames = new Map(db.prepare(`
      SELECT name_key AS id, name FROM test_template_groups
      WHERE project IN (?, '*') AND (team_id IS NULL OR team_id=?)
    `).all(project, teamId).map(row => [String(row.id), String(row.name)]));
    const groups = new Map<string, { metric: Metric; codes: Set<string>; sources: Set<string>; testType: string; direction: string; side: TestMeasurementSide }>();
    for (const { testType, original, context, owner, direction, side, trialMode, displayPrecision, ...row } of recorded) {
      const source = JSON.stringify([row.code, original, context]);
      const contextPrefix = `${TEST_TEMPLATE_CONTEXT_PREFIX}stored:`;
      const configuredId = context.startsWith(contextPrefix) ? context.slice(contextPrefix.length) : '';
      const configuredName = configuredId ? configuredNames.get(configuredId) : undefined;
      const projectFields = (configuredName || ((context || testType === 'FMS测试') && original))
        ? [{ projectName: configuredName || original, field: row.label }]
        : fields(project, row.code, row.label, original);
      for (const field of projectFields) {
        const projectName = resolve('test', field.projectName);
        const identity = context || owner ? [row.code, context] : [projectName, field.field];
        const seriesParts = [...identity, row.unit, row.protocol, row.version, testType];
        if (side !== 'center' || trialMode !== 'single') seriesParts.push(side, trialMode);
        const key = JSON.stringify(seriesParts);
        const label = projectName === field.projectName ? row.label : field.field === '成绩' ? projectName : `${projectName} · ${field.field}`;
        const existing = groups.get(key);
        if (existing) {
          existing.codes.add(row.code);
          existing.sources.add(source);
        } else {
          groups.set(key, { metric: {
            ...row, projectName, seriesKey: key,
            label: side === 'center' ? label : `${label} · ${testMeasurementSideLabels[side]}`,
            ...(displayPrecision == null ? {} : { displayPrecision }),
            ...(side === 'center' ? {} : { side }), ...(trialMode === 'single' ? {} : { trialMode }),
          }, codes: new Set([row.code]), sources: new Set([source]), testType, direction, side });
        }
      }
    }
    const ordered = [...groups.values()];
    const selected = seriesKey ? groups.get(seriesKey) : metricCode ? ordered.find(({ metric, codes }) => codes.has(metricCode) &&
      (protocol === undefined || metric.protocol === protocol) &&
      (requestedVersion === undefined || metric.version === requestedVersion)) : ordered[0];
    const raw = selected ? db.prepare(`
      SELECT s.test_date AS date, m.value_num AS value, s.attempt_order AS attempt, m.metric_code AS code, ${originalTestProjectSql} AS original, s.context_key AS context
      ${customMeasurements} AND m.metric_code IN (SELECT value FROM json_each(?))
        AND s.protocol=? AND ${version}=? AND s.test_type=? AND m.side=?
        AND COALESCE(detail.trial_mode,'single')=? AND s.test_date BETWEEN ? AND ?
      ORDER BY s.test_date, s.attempt_order, m.id
    `).all(...scope, JSON.stringify([...selected.codes]), selected.metric.protocol, selected.metric.version, selected.testType, selected.side, selected.metric.trialMode ?? 'single', from, to)
      .filter(row => selected.sources.has(JSON.stringify([row.code, row.original, row.context])))
      .map(row => ({ date: String(row.date), value: Number(row.value), attempt: Number(row.attempt) })) : [];
    const mode = selected?.metric.trialMode;
    let points = raw.map(({ date, value }) => ({ date, value }));
    if (mode === 'best' || mode === 'average') {
      const dates = new Map<string, number[]>();
      for (const { date, value } of raw) {
        const trials = dates.get(date) ?? [];
        trials.push(value);
        dates.set(date, trials);
      }
      points = [...dates].map(([date, values]) => ({
        date, value: summarizeTestTrials(values, mode, selected?.direction ?? 'neutral'),
      }));
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ metrics: ordered.map(group => group.metric), metricCode: selected?.metric.code ?? null, points, ...(mode ? { rawPoints: raw } : {}) } satisfies CustomTestTrend);
  });
}
