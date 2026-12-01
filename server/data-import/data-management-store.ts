import { radarMetricAliases, ROWING_RADAR_DIMENSIONS } from '../../shared/athlete-radar-model.ts';
import { ERGOMETER_LEVELS } from '../../shared/champion-model.ts';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type {
  EvaluationStandard,
  ExerciseReferences,
  MetricReferences,
} from '../../shared/data-management.ts';
import { normalizeMetricName } from '../../shared/import-metric-choice.ts';
import { canConvertMeasurementUnit } from '../../shared/measurement-normalization.ts';
import { PROJECTS, normalizeProject } from '../../shared/projects.ts';
import { PHYSICAL_CHAMPION_DIMENSIONS } from '../../shared/physical-champion.ts';
import {
  readTestMetricDefinitions,
  testTemplateCodes,
  testTemplateGroups,
  testTemplateCatalog,
} from './test-template-store.ts';

export const metricInputSchema = z.strictObject({
  label: z.string().trim().min(1).max(80),
  unit: z.string().trim().max(24),
  active: z.boolean().optional(),
  create: z.boolean().optional(),
  domain: z.string().trim().min(1).max(40).optional(),
  projects: z
    .array(z.union([z.enum(PROJECTS), z.literal('*')]))
    .max(PROJECTS.length)
    .optional(),
  direction: z.enum(['higher_better', 'lower_better', 'neutral']).optional(),
  valueKind: z.enum(['number', 'time']).optional(),
  protocol: z.string().trim().max(160).optional(),
  minimum: z.number().nullable().optional(),
  maximum: z.number().nullable().optional(),
});

export class MetricDefinitionError extends Error {
  constructor(
    message: string,
    readonly status = 409
  ) {
    super(message);
  }
}

export function saveMetricDefinition(
  db: DatabaseSync,
  code: string,
  input: z.infer<typeof metricInputSchema>
) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const [current] = readTestMetricDefinitions(db, code);
    if (input.create && current) throw new MetricDefinitionError('指标编码已存在，请编辑原指标。');
    if (!input.create && !current) throw new MetricDefinitionError('指标不存在。', 404);
    const { label, unit } = input;
    const active = input.active ?? Boolean(current?.active ?? 1);
    const domain = input.domain ?? current?.domain ?? 'fitness';
    const normalizeScope = (values: string[]) =>
      values.includes('*')
        ? []
        : [...new Set(values.map((value) => normalizeProject(value) ?? value))].sort();
    const projects = normalizeScope(input.projects ?? current?.projects ?? []);
    const direction = input.direction ?? current?.direction ?? 'neutral';
    const valueKind = input.valueKind ?? current?.valueKind ?? (unit === 's' ? 'time' : 'number');
    const protocol = input.protocol ?? current?.protocol ?? '';
    const minimum = input.minimum === undefined ? (current?.minimum ?? null) : input.minimum;
    const maximum = input.maximum === undefined ? (current?.maximum ?? null) : input.maximum;
    if (minimum !== null && maximum !== null && minimum > maximum)
      throw new MetricDefinitionError('有效范围的下限不能大于上限。', 400);
    if (
      valueKind === 'time' &&
      unit !== 's' &&
      (!current || current.unit !== unit || current.valueKind !== valueKind)
    )
      throw new MetricDefinitionError('计时指标的标准单位须为 s。', 400);
    const scopeChanged =
      JSON.stringify(projects) !== JSON.stringify(normalizeScope(current?.projects ?? []));
    const scope = current && !scopeChanged ? current.projects : projects;
    const semanticsChanged =
      current &&
      (unit !== current.unit ||
        protocol !== current.protocol ||
        valueKind !== current.valueKind ||
        direction !== current.direction ||
        scopeChanged);
    if (
      semanticsChanged &&
      db
        .prepare(
          `
      SELECT 1 WHERE EXISTS (SELECT 1 FROM test_measurements WHERE metric_code=@code)
        OR EXISTS (SELECT 1 FROM metric_scoring_rules WHERE metric_code=@code)
        OR EXISTS (SELECT 1 FROM champion_model_standards WHERE metric_code=@code)
        OR EXISTS (SELECT 1 FROM radar_reference_values r, json_each(r.measurement_codes) c WHERE c.value=@code)
        OR EXISTS (SELECT 1 FROM test_template_downloads d, json_each(d.columns_json) c WHERE json_extract(c.value,'$.code')=@code)
        OR EXISTS (SELECT 1 FROM test_template_projects p, json_each(p.codes_json) c WHERE c.value=@code)
        OR EXISTS (SELECT 1 FROM test_template_teams t, json_each(t.codes_json) c WHERE c.value=@code)
        OR EXISTS (SELECT 1 FROM test_template_groups g, json_each(g.codes_json) c WHERE c.value=@code)
        OR EXISTS (SELECT 1 FROM test_collection_expectations e, json_each(e.metric_codes_json) c WHERE c.value=@code)
    `
        )
        .get({ code })
    )
      throw new MetricDefinitionError(
        '指标已有模板、成绩或评价引用，请通过测试模板创建新版本以修改测试口径。'
      );
    const identityChanged =
      !current ||
      normalizeMetricName(label) !== normalizeMetricName(current.label) ||
      unit !== current.unit ||
      protocol !== current.protocol ||
      scopeChanged ||
      (active && !current.active);
    if (
      identityChanged &&
      readTestMetricDefinitions(db).some(
        (metric) =>
          metric.code !== code &&
          metric.protocol === protocol &&
          normalizeMetricName(metric.label) === normalizeMetricName(label) &&
          canConvertMeasurementUnit(metric.unit, unit) &&
          (!metric.projects.length ||
            metric.projects.includes('*') ||
            !projects.length ||
            projects.includes('*') ||
            metric.projects.some((project) =>
              projects.some((value) => normalizeProject(value) === normalizeProject(project))
            ))
      )
    )
      throw new MetricDefinitionError('已有同名且口径相同的指标，请选用或维护已有指标。');
    db.prepare(
      `
      INSERT INTO metric_definitions(code,label,unit,domain,direction,frequency,projects_json,minimum,maximum,active)
      VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET label=excluded.label,unit=excluded.unit,
      domain=excluded.domain,direction=excluded.direction,projects_json=excluded.projects_json,
      minimum=excluded.minimum,maximum=excluded.maximum,active=excluded.active,updated_at=CURRENT_TIMESTAMP
    `
    ).run(
      code,
      label,
      unit,
      domain,
      direction,
      current?.frequency ?? 'phase',
      JSON.stringify(scope),
      minimum,
      maximum,
      Number(active)
    );
    if (!current || protocol !== current.protocol || valueKind !== current.valueKind) {
      db.prepare(
        `
        INSERT INTO test_template_metric_details(metric_code,value_kind,protocol,version) VALUES (?,?,?,1)
        ON CONFLICT(metric_code) DO UPDATE SET protocol=excluded.protocol,value_kind=excluded.value_kind
      `
      ).run(code, valueKind, protocol);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function metricReferences(
  db: DatabaseSync,
  project: string,
  teams: Set<string>,
  athleteIds: number[]
) {
  const result: Record<string, MetricReferences> = Object.create(null);
  const entry = (code: string) => (result[code] ??= { templates: [], measurements: 0 });
  const add = (code: string, label: string) => {
    const { templates } = entry(code);
    if (!templates.includes(label)) templates.push(label);
  };
  const catalog = testTemplateCatalog(db, project);
  for (const group of testTemplateGroups(db, project, catalog))
    for (const code of group.codes) add(code, group.name);
  for (const row of db
    .prepare('SELECT id,name FROM project_teams WHERE project=? AND active=1')
    .all(project)) {
    const name = String(row.name);
    if (!teams.has(name)) continue;
    const template = testTemplateCodes(db, project, Number(row.id), catalog);
    for (const code of template.projectCodes) add(code, '项目默认测试模板');
    if (template.source === 'team') for (const code of template.codes) add(code, `${name}测试模板`);
  }
  for (const row of db
    .prepare(
      `
    SELECT DISTINCT json_extract(c.value,'$.code') AS code, p.name FROM test_template_downloads t
    JOIN project_teams p ON p.id=t.team_id AND p.project=t.project, json_each(t.columns_json) c
    WHERE t.project=? AND p.name IN (SELECT value FROM json_each(?))
  `
    )
    .all(project, JSON.stringify([...teams])))
    add(String(row.code), `${row.name}历史下载模板`);
  for (const row of db
    .prepare(
      `
    SELECT m.metric_code AS code, COUNT(*) AS count FROM test_measurements m
    JOIN test_sessions t ON t.id=m.test_session_id
    WHERE t.project_code=? AND t.project_status='confirmed' AND t.is_demo=0 AND m.is_demo=0
      AND t.athlete_id IN (SELECT value FROM json_each(?))
    GROUP BY m.metric_code
  `
    )
    .all(project, JSON.stringify(athleteIds)))
    entry(String(row.code)).measurements = Number(row.count);
  return result;
}

export function evaluationStandards(db: DatabaseSync, project: string) {
  const result: EvaluationStandard[] = [];
  const units = new Map(readTestMetricDefinitions(db).map((metric) => [metric.code, metric]));
  for (const row of db
    .prepare(
      `SELECT * FROM champion_model_standards WHERE project=? ORDER BY model_version,gender,metric_code`
    )
    .all(project)) {
    const metric = units.get(String(row.metric_code));
    result.push({
      key: `champion-${row.id}`,
      name: `${metric?.label ?? row.metric_code} · ${row.model_version}`,
      metrics: [String(row.metric_code)],
      type: '冠军模型',
      audience: String(row.gender),
      protocol: metric?.protocol ?? '',
      source: [row.source_note, row.rationale].filter(Boolean).join('；'),
      values: [
        [row.target_min, '参考下限'],
        [row.target_max, '参考上限'],
        [row.elite_mean, '精英均值'],
      ].flatMap(([value, label]) =>
        value === null ? [] : [`${label} ${value} ${metric?.unit ?? ''}`.trim()]
      ),
      status: row.active ? '启用' : '停用',
    });
  }
  for (const row of db
    .prepare(
      `
    SELECT r.*, s.name AS source_name, s.protocol AS source_protocol, s.active AS source_active
    FROM radar_reference_values r JOIN radar_reference_sources s ON s.id=r.source_id
    WHERE r.project=? ORDER BY r.radar_kind,r.metric_key,r.gender,r.id
  `
    )
    .all(project)) {
    const dimension = PHYSICAL_CHAMPION_DIMENSIONS.find((item) => item.key === row.metric_key);
    const specialDimension = ROWING_RADAR_DIMENSIONS.special.find(
      (item) => item.key === row.metric_key
    );
    const storedCodes = JSON.parse(String(row.measurement_codes || '[]')) as string[];
    const codes = storedCodes.length
      ? storedCodes
      : specialDimension
        ? [...(radarMetricAliases[specialDimension.key] ?? [])]
        : [];
    result.push({
      key: `radar-${row.id}`,
      name:
        dimension?.label ??
        specialDimension?.label ??
        units.get(String(row.metric_key))?.label ??
        String(row.metric_key),
      metrics: codes.length
        ? codes
        : units.has(String(row.metric_key))
          ? [String(row.metric_key)]
          : [],
      type: row.radar_kind === 'physical' ? '体能雷达参考' : '专项雷达参考',
      audience: [row.gender, row.boat_class, row.applicability].filter(Boolean).join(' · '),
      protocol: String(row.protocol || row.source_protocol || ''),
      source: [row.source_name, row.source_type === 'estimated' ? '估算' : '']
        .filter(Boolean)
        .join(' · '),
      values: [`参考值 ${row.value_num} ${row.unit}`],
      status:
        !row.active || !row.source_active || row.review_status === 'disabled'
          ? '停用'
          : row.radar_kind === 'physical' && row.review_status === 'draft'
            ? '草案'
            : '启用',
    });
  }
  const scoring = new Map<string, EvaluationStandard>();
  for (const row of db
    .prepare(
      `
    SELECT * FROM metric_scoring_rules WHERE project=? ORDER BY rule_version,gender,metric_code,score
  `
    )
    .all(project)) {
    const metric = units.get(String(row.metric_code));
    const key = JSON.stringify([row.rule_version, row.gender, row.metric_code, row.active]);
    const standard = scoring.get(key) ?? {
      key: `score-${row.id}`,
      name: `${metric?.label ?? row.metric_code} · ${row.rule_version}`,
      metrics: [String(row.metric_code)],
      type: '测试评分',
      audience: String(row.gender),
      protocol: metric?.protocol ?? '',
      source: '系统评分规则',
      values: [],
      status: row.active ? '启用' : '停用',
    };
    standard.values.push(
      `${row.score} 分 · ${row.comparison === 'gte' ? '≥' : '≤'} ${row.threshold_value} ${metric?.unit ?? ''}`.trim()
    );
    scoring.set(key, standard);
  }
  for (const row of db
    .prepare(
      `
    SELECT * FROM special_champion_models WHERE project=? ORDER BY sort_order,event_code
  `
    )
    .all(project)) {
    result.push({
      key: `special-${row.id}`,
      name: String(row.event_name),
      metrics: [],
      type: '专项冠军参考',
      audience: String(row.event_name),
      protocol: '',
      source: [row.competition, row.country, row.location].filter(Boolean).join(' · '),
      values: [row.best_performance, row.pace]
        .filter((value) => value != null && value !== '')
        .map(String),
      status: row.active ? '启用' : '停用',
    });
  }
  const ergometerTypes = {
    '2000M': { label: '2000 米测功仪', codes: radarMetricAliases.rowing_erg_2000_time },
    '5000M': { label: '5000 米测功仪', codes: radarMetricAliases.rowing_erg_5000_time },
    '30MIN_20SPM': {
      label: '30 分钟测功仪（20 桨/分）',
      codes: radarMetricAliases.rowing_erg_30min_20spm_split,
    },
  };
  const ergometer = new Map<string, EvaluationStandard>();
  for (const row of db
    .prepare(
      `
    SELECT * FROM ergometer_champion_models WHERE project=? ORDER BY test_type,gender,body_weight_kg,sort_order
  `
    )
    .all(project)) {
    const test = ergometerTypes[String(row.test_type) as keyof typeof ergometerTypes];
    const key = JSON.stringify([row.gender, row.test_type, row.body_weight_kg, row.active]);
    const standard = ergometer.get(key) ?? {
      key: `ergometer-${row.id}`,
      name: test?.label ?? String(row.test_type),
      metrics: (test?.codes ?? []).filter((code) => units.has(code)),
      type: '测功仪能力等级',
      audience: `${row.gender === 'MALE' ? '男' : row.gender === 'FEMALE' ? '女' : row.gender} · ${row.body_weight_kg} kg`,
      protocol: test?.label ?? '',
      source: '专项冠军模型 · 测功仪等级表',
      values: [],
      status: row.active ? '启用' : '停用',
    };
    const level = ERGOMETER_LEVELS.find((item) => item.code === row.level_code);
    standard.values.push(`${level?.label ?? row.level_code} · ${row.standard_value}`);
    ergometer.set(key, standard);
  }
  return [...result, ...scoring.values(), ...ergometer.values()];
}

export function exerciseReferences(
  db: DatabaseSync,
  project: string,
  teams: Set<string>,
  athleteIds: number[]
) {
  const result: Record<string, ExerciseReferences> = Object.create(null);
  const entry = (code: string) => (result[code] ??= { plans: 0, sets: 0 });
  const ids = JSON.stringify(athleteIds);
  for (const row of db
    .prepare(
      `
    SELECT r.exercise_code AS code, COUNT(*) AS count FROM strength_result_sets r
    JOIN training_sessions t ON t.id=r.training_session_id
    WHERE t.project_code=? AND t.project_status='confirmed' AND t.is_demo=0 AND r.exercise_code<>''
      AND t.athlete_id IN (SELECT value FROM json_each(?))
    GROUP BY r.exercise_code
  `
    )
    .all(project, ids))
    entry(String(row.code)).sets = Number(row.count);
  for (const row of db
    .prepare(
      `
    SELECT e.value AS code, COUNT(DISTINCT p.id) AS count
    FROM training_plans p LEFT JOIN project_teams t ON t.id=p.team_id
    LEFT JOIN athletes a ON a.id=p.athlete_id, json_tree(CASE WHEN json_valid(p.plan_data) THEN p.plan_data ELSE '{}' END) e
    WHERE e.key='exerciseCode' AND e.type='text'
      AND ((t.project=? AND t.active=1 AND t.name IN (SELECT value FROM json_each(?)))
        OR (p.team_id IS NULL AND a.project=? AND a.id IN (SELECT value FROM json_each(?))))
    GROUP BY e.value
  `
    )
    .all(project, JSON.stringify([...teams]), project, ids))
    entry(String(row.code)).plans = Number(row.count);
  return result;
}
