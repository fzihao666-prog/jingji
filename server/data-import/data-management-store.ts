import { physicalReferenceDraftSchema } from '../../shared/physical-champion.ts';
import { TEST_MEASUREMENT_MODES, TEST_TRIAL_MODES } from '../../shared/test-template.ts';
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
import {
  isDisplayPhysicalReference,
  isUsablePhysicalReference,
  readPhysicalReferences,
} from '../analysis/physical-champion-service.ts';
import {
  readTestMetricDefinitions,
  nextTestMetricVersion,
  testTemplateCodes,
  namedTestTemplates,
  testTemplateGroups,
  testTemplateCatalog,
} from './test-template-store.ts';

const metricReferencesSql = `
  SELECT metric_code AS code FROM test_measurements
  UNION SELECT metric_code FROM metric_scoring_rules
  UNION SELECT metric_code FROM champion_model_standards
  UNION SELECT c.value FROM radar_reference_values r, json_each(r.measurement_codes) c
  UNION SELECT json_extract(c.value,'$.code') FROM test_template_downloads d, json_each(d.columns_json) c
  UNION SELECT c.value FROM test_template_projects p, json_each(p.codes_json) c
  UNION SELECT c.value FROM test_template_teams t, json_each(t.codes_json) c
  UNION SELECT c.value FROM test_template_named t, json_each(t.codes_json) c
  UNION SELECT json_extract(m.value,'$.code')
    FROM athlete_ability_models a, json_each(a.dimensions_json) d, json_each(d.value,'$.metrics') m
  UNION SELECT c.value FROM test_template_groups g, json_each(g.codes_json) c
  UNION SELECT c.value FROM test_collection_expectations e, json_each(e.metric_codes_json) c
`;

export function protectedMetricCodes(db: DatabaseSync) {
  return new Set(
    db
      .prepare(metricReferencesSql)
      .all()
      .map((row) => String(row.code))
  );
}

export const metricInputSchema = z.strictObject({
  label: z.string().trim().min(1).max(80),
  unit: z.string().trim().max(24),
  active: z.boolean().optional(),
  create: z.boolean().optional(),
  previousCode: z.string().min(1).max(81).optional(),
  measurementMode: z.enum(TEST_MEASUREMENT_MODES).optional(),
  trialMode: z.enum(TEST_TRIAL_MODES).optional(),
  displayPrecision: z.number().int().min(0).max(8).nullable().optional(),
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
  input: z.infer<typeof metricInputSchema>,
  groupKey?: string
) {
  // 自定义测试项目在外层事务内同时保存组合和指标。
  if (!groupKey) db.exec('BEGIN IMMEDIATE');
  try {
    const [current] = readTestMetricDefinitions(db, code);
    if (current && (current.groupKey ?? undefined) !== groupKey)
      throw new MetricDefinitionError('请在对应的测试项目中维护该指标。', 403);
    if (input.create && current) throw new MetricDefinitionError('指标编码已存在，请编辑原指标。');
    if (!input.create && !current) throw new MetricDefinitionError('指标不存在。', 404);
    const [previous] = input.previousCode ? readTestMetricDefinitions(db, input.previousCode) : [];
    if (input.previousCode && (!input.create || !previous || previous.testType === 'FMS测试' ||
      (previous.groupKey && previous.groupKey !== groupKey)))
      throw new MetricDefinitionError('无法为该指标建立新版本。', 400);
    const { label, unit } = input;
    const measurementMode =
      input.measurementMode ?? current?.measurementMode ?? previous?.measurementMode ?? 'single';
    const trialMode = input.trialMode ?? current?.trialMode ?? previous?.trialMode ?? 'single';
    const displayPrecision =
      input.displayPrecision === undefined
        ? (current?.displayPrecision ?? previous?.displayPrecision ?? null)
        : input.displayPrecision;
    if (current?.testType === 'FMS测试' && (measurementMode !== 'single' || trialMode !== 'single'))
      throw new MetricDefinitionError('FMS 沿用系统既有筛查表和侧别逻辑。', 400);
    if (
      ((!groupKey && measurementMode !== 'single') || trialMode !== 'single') &&
      !String(input.protocol ?? current?.protocol ?? '').trim()
    )
      throw new MetricDefinitionError('请填写适用于该测量方式的测试协议。', 400);
    const active = input.active ?? Boolean(current?.active ?? 1);
    const domain = input.domain ?? current?.domain ?? 'fitness';
    const normalizeScope = (values: string[]) =>
      values.includes('*')
        ? []
        : [...new Set(values.map((value) => normalizeProject(value) ?? value))].sort();
    const projects = normalizeScope(input.projects ?? current?.projects ?? []);
    const direction = input.direction ?? current?.direction ?? 'neutral';
    if (trialMode === 'best' && direction === 'neutral')
      throw new MetricDefinitionError('多次取最佳值时须指定成绩方向。', 400);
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
        measurementMode !== current.measurementMode ||
        trialMode !== current.trialMode ||
        direction !== current.direction ||
        scopeChanged);
    if (
      semanticsChanged &&
      db.prepare(`SELECT 1 FROM (${metricReferencesSql}) WHERE code=?`).get(code)
    )
      throw new MetricDefinitionError(
        '指标已有模板、成绩或评价引用，请从指标详情建立新版本以修改测试口径。'
      );
    if (
      previous &&
      previous.unit === unit &&
      previous.protocol === protocol &&
      previous.valueKind === valueKind &&
      previous.direction === direction &&
      previous.measurementMode === measurementMode &&
      previous.trialMode === trialMode &&
      (!groupKey || (minimum === previous.minimum && maximum === previous.maximum)) &&
      JSON.stringify(normalizeScope(previous.projects)) === JSON.stringify(projects)
    )
      throw new MetricDefinitionError('请先调整测试口径，再建立新版本。', 400);
    const identityChanged =
      !current ||
      normalizeMetricName(label) !== normalizeMetricName(current.label) ||
      unit !== current.unit ||
      protocol !== current.protocol ||
      scopeChanged ||
      (active && !current.active);
    if (
      !groupKey && identityChanged &&
      readTestMetricDefinitions(db).some(
        (metric) =>
          !metric.groupKey && metric.code !== code &&
          metric.code !== previous?.code &&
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
    if (
      !current ||
      protocol !== current.protocol ||
      valueKind !== current.valueKind ||
      measurementMode !== current.measurementMode ||
      trialMode !== current.trialMode ||
      displayPrecision !== current.displayPrecision
    ) {
      db.prepare(
        `
        INSERT INTO test_template_metric_details(metric_code,value_kind,protocol,version,previous_code,measurement_mode,trial_mode,display_precision,group_key)
        VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(metric_code) DO UPDATE SET protocol=excluded.protocol,
          value_kind=excluded.value_kind,measurement_mode=excluded.measurement_mode,trial_mode=excluded.trial_mode,display_precision=excluded.display_precision
      `
      ).run(
        code,
        valueKind,
        protocol,
        previous ? nextTestMetricVersion(db, previous.code) : 1,
        previous?.code ?? null,
        measurementMode,
        trialMode,
        displayPrecision,
        groupKey ?? null
      );
    }
    if (!groupKey) db.exec('COMMIT');
  } catch (error) {
    if (!groupKey) db.exec('ROLLBACK');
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
    const teamId = Number(row.id);
    const teamCatalog = testTemplateCatalog(db, project, undefined, teamId);
    for (const group of testTemplateGroups(db, project, teamCatalog, teamId).filter(group => group.teamScoped))
      for (const code of group.codes) add(code, `${name} · ${group.name}`);
    const template = testTemplateCodes(db, project, teamId, teamCatalog);
    for (const code of template.projectCodes) add(code, '项目默认测试模板');
    if (template.source === 'team') for (const code of template.codes) add(code, `${name}测试模板`);
    for (const named of namedTestTemplates(db, teamId))
      for (const code of named.codes) add(code, `${name} · ${named.name}`);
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

export function evaluationStandards(
  db: DatabaseSync,
  project: string,
  permissions = { canEditPhysical: false, canManagePhysical: false }
) {
  const { canEditPhysical, canManagePhysical } = permissions;
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
  const result: EvaluationStandard[] = readPhysicalReferences(db, project).map((ref) => {
    const displayable = isDisplayPhysicalReference(ref, today);
    const official = isUsablePhysicalReference(ref, today);
    const editable =
      canEditPhysical && ref.reviewStatus !== 'disabled' && ref.sourceType === 'estimated';
    const review =
      ref.reviewStatus === 'draft'
        ? '未审核草案'
        : ref.reviewStatus === 'reviewed'
          ? '已审核'
          : '已停用';
    const versionDraft = canManagePhysical
      ? physicalReferenceDraftSchema.safeParse({
          project: ref.project,
          key: ref.key,
          referenceLabel: ref.referenceLabel || ref.label,
          value: ref.value,
          unit: ref.unit,
          protocol: ref.protocol,
          protocolVersion: ref.protocolVersion,
          testContext: ref.testContext,
          side: ref.side,
          direction: ref.direction,
          sourceType: ref.sourceType,
          sourceNature: ref.sourceNature,
          sourceNote: ref.sourceNote,
          gender: ref.gender,
          event: ref.event,
          weightClass: ref.weightClass,
          ageGroup: ref.ageGroup,
          position: ref.position,
          referenceLevel: ref.referenceLevel,
          effectiveFrom: ref.effectiveFrom,
          effectiveTo: ref.effectiveTo,
          dimensionVersion: ref.dimensionVersion,
          measurementCodes: ref.measurementCodes,
          measurementUnit: ref.measurementUnit,
          weightRelative: ref.weightRelative,
        })
      : null;
    return {
      key: `radar-${ref.id}`,
      name: ref.label,
      metrics: ref.measurementCodes,
      type: '体能参考值',
      category: '单一参考值',
      audience: [
        ref.gender === 'open' ? '不限性别' : ref.gender,
        ref.ageGroup === 'adult' ? '成人组' : ref.ageGroup === 'open' ? '' : ref.ageGroup,
        ...[ref.event, ref.weightClass, ref.position, ref.referenceLevel].filter(
          (value) => value && value !== 'open'
        ),
      ].join(' · '),
      protocol: [
        ref.protocol,
        ref.protocolVersion && `版本 ${ref.protocolVersion}`,
        ref.testContext,
      ]
        .filter(Boolean)
        .join(' · '),
      source: [ref.sourceNote, ref.sourceType === 'estimated' ? '估算' : '']
        .filter(Boolean)
        .join(' · '),
      values: [`参考值 ${ref.value} ${ref.unit}`],
      status:
        ref.reviewStatus === 'disabled'
          ? '停用'
          : official
            ? '可正式对标'
            : displayable
              ? '仅供参考'
              : '未生效',
      purpose: official
        ? '适用对象、测试协议和单位匹配时，可用于正式体能对标。'
        : displayable
          ? '可用于体能模型的参考展示。未审核或估算值均不参与正式评价。'
          : '仅在参考值生效且适用条件匹配时进入体能模型。',
      maintenance: editable
        ? '修改沿用体能冠军模型的保存流程。保存后仍为估算参考，保留现有审核状态。'
        : canManagePhysical
          ? '正式参考保留历史版本。调整值或范围时建立新版本。'
          : '正式参考由具有全国及全部项目和队伍权限的 DMD 维护。',
      review,
      version: ref.version,
      physicalSlot: {
        key: ref.key,
        group: JSON.stringify([
          ref.gender,
          ref.event,
          ref.weightClass,
          ref.ageGroup,
          ref.position,
          ref.referenceLevel,
        ]),
      },
      ...(versionDraft?.success
        ? { versionEditor: { id: ref.id, revision: ref.revision, draft: versionDraft.data } }
        : {}),
      ...(canManagePhysical && ref.reviewStatus !== 'disabled'
        ? { disableTarget: { id: ref.id, revision: ref.revision } }
        : {}),
      validity: ref.effectiveFrom
        ? `${ref.effectiveFrom} 至 ${ref.effectiveTo || '长期有效'}`
        : '未设置生效日期',
      ...(editable
        ? {
            editableValue: { id: ref.id, revision: ref.revision, value: ref.value, unit: ref.unit },
          }
        : {}),
    };
  });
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
      type: '历史综合基线',
      category: '综合能力评价',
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
      status: row.active ? '未接入计算' : '停用',
      purpose: '综合冠军对标目前仍待正式配置，这条历史基线不产生综合评分。',
      maintenance: '系统初始化数据。',
    });
  }
  for (const row of db
    .prepare(
      `
    SELECT r.*, s.name AS source_name, s.protocol AS source_protocol, s.active AS source_active
    FROM radar_reference_values r JOIN radar_reference_sources s ON s.id=r.source_id
    WHERE r.project=? AND r.radar_kind='special' ORDER BY r.metric_key,r.gender,r.id
  `
    )
    .all(project)) {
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
        specialDimension?.label ??
        units.get(String(row.metric_key))?.label ??
        String(row.metric_key),
      metrics: codes.length
        ? codes
        : units.has(String(row.metric_key))
          ? [String(row.metric_key)]
          : [],
      type: '专项雷达参考值',
      category: '单一参考值',
      audience: [row.gender, row.boat_class, row.applicability].filter(Boolean).join(' · '),
      protocol: String(row.protocol || row.source_protocol || ''),
      source: [row.source_name, row.source_type === 'estimated' ? '估算' : '']
        .filter(Boolean)
        .join(' · '),
      values: [`参考值 ${row.value_num} ${row.unit}`],
      status:
        !row.active || !row.source_active || row.review_status === 'disabled'
          ? '停用'
          : project === 'ROWING' &&
              row.review_status === 'reviewed' &&
              row.source_type !== 'estimated' &&
              row.protocol === ''
            ? '可正式对标'
            : '未生效',
      review:
        row.review_status === 'draft'
          ? '未审核草案'
          : row.review_status === 'reviewed'
            ? '已审核'
            : '已停用',
      purpose: '符合档案雷达的项目、指标、性别、单位与小项时，用于专项对标。',
      maintenance: '来自专项雷达参考配置，当前无网页编辑入口。',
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
    const standard: EvaluationStandard = scoring.get(key) ?? {
      key: `score-${row.id}`,
      name: `${metric?.label ?? row.metric_code} · ${row.rule_version}`,
      metrics: [String(row.metric_code)],
      type: '测试评分阈值',
      category: '评分规则',
      audience: String(row.gender),
      protocol: metric?.protocol ?? '',
      source: 'Excel 评分规则导入',
      values: [],
      status: row.active ? '可正式对标' : '停用',
      purpose: '按项目、性别和指标匹配无具名版本的实测 1RM 单项公斤成绩。同一指标存在多个启用版本时暂停套用。',
      maintenance: '通过现有 Excel 评分规则导入保存版本。',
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
      type: '专项最好成绩',
      category: '单一参考值',
      audience: String(row.event_name),
      protocol: '',
      source: [row.competition, row.country, row.location].filter(Boolean).join(' · '),
      values: [row.best_performance, row.pace]
        .filter((value) => value != null && value !== '')
        .map(String),
      status: row.active ? '展示用' : '停用',
      purpose: '在专项训练的冠军模型中展示最好成绩和比赛来源。',
      maintenance: '系统内置资料，当前无网页编辑入口。',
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
    const standard: EvaluationStandard = ergometer.get(key) ?? {
      key: `ergometer-${row.id}`,
      name: test?.label ?? String(row.test_type),
      metrics: (test?.codes ?? []).filter((code) => units.has(code)),
      type: '测功仪能力等级',
      category: '等级区间',
      audience: `${row.gender === 'MALE' ? '男' : row.gender === 'FEMALE' ? '女' : row.gender} · ${row.body_weight_kg} kg`,
      protocol: test?.label ?? '',
      source: '专项冠军模型 · 测功仪等级表',
      values: [],
      status: row.active ? '展示用' : '停用',
      purpose: '在专项冠军模型中按性别、体重和测试项目查阅各等级参考。',
      maintenance: '系统内置等级表，当前无网页编辑入口。',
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
