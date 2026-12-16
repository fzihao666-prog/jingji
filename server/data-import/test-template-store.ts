import type { FmsInputKey } from '../../shared/fms-import.ts';
import { resolveTemplateTestType } from '../../shared/test-template.ts';
import type { TrainingRecordTemplate } from '../../shared/training-record-template.ts';
import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { TestTemplateField, NamedTestTemplate, TestTemplateGroup, TestTemplateGroupInput, TestTemplateMetric, TestTemplateMetricInput, TestMeasurementMode, TestMeasurementSide, TestTrialMode } from '../../shared/test-template.ts';
import { BODY_TEMPLATE_FIELDS, FMS_TEST_PROTOCOL, FMS_TEMPLATE_METRICS } from '../../shared/data-import-template.ts';
import { COMPACT_ATHLETE_COLUMNS } from '../../shared/compact-athlete-template.ts';
import { normalizeProject } from '../../shared/projects.ts';
import { metricAppliesToProject } from '../../shared/import-metric-choice.ts';
import type { ProjectCatalogField } from '../../shared/project-name-catalog.ts';

export class TestTemplateInputError extends Error {}

export const TEST_TEMPLATE_SHEET = '运动员测试成绩';
export const TEST_TEMPLATE_META = '模板识别';
export const TEST_TEMPLATE_FORMAT = 'jingji:test-template:v1';
export { TEST_TEMPLATE_IDENTITY_HEADERS } from '../../shared/test-template.ts';

export function initializeTestTemplates(db: DatabaseSync) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS test_template_metric_details (
        metric_code TEXT PRIMARY KEY REFERENCES metric_definitions(code),
        value_kind TEXT NOT NULL CHECK(value_kind IN ('number','time')),
        protocol TEXT NOT NULL,
        version INTEGER NOT NULL,
        measurement_mode TEXT NOT NULL DEFAULT 'single' CHECK(measurement_mode IN ('single','left_right','bilateral')),
        trial_mode TEXT NOT NULL DEFAULT 'single' CHECK(trial_mode IN ('single','best','average','raw')),
        display_precision INTEGER CHECK(display_precision BETWEEN 0 AND 8),
        previous_code TEXT REFERENCES metric_definitions(code),
        group_key TEXT
      );
      CREATE TABLE IF NOT EXISTS fms_import_observations (
        test_session_id INTEGER NOT NULL REFERENCES test_sessions(id) ON DELETE CASCADE,
        metric_code TEXT NOT NULL REFERENCES metric_definitions(code),
        observation_json TEXT NOT NULL,
        data_import_batch_id TEXT NOT NULL,
        PRIMARY KEY(test_session_id, metric_code)
      );
      CREATE TABLE IF NOT EXISTS test_template_projects (
        project TEXT PRIMARY KEY,
        codes_json TEXT NOT NULL,
        fields_json TEXT
      );
      CREATE TABLE IF NOT EXISTS test_template_teams (
        team_id INTEGER PRIMARY KEY REFERENCES project_teams(id) ON DELETE CASCADE,
        codes_json TEXT NOT NULL,
        fields_json TEXT
      );
      CREATE TABLE IF NOT EXISTS test_template_named (
        id TEXT PRIMARY KEY,
        team_id INTEGER NOT NULL REFERENCES project_teams(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL,
        codes_json TEXT NOT NULL,
        fields_json TEXT,
        revision INTEGER NOT NULL DEFAULT 1,
        UNIQUE(team_id,name_key)
      );
      CREATE TABLE IF NOT EXISTS test_template_groups (
        project TEXT NOT NULL,
        name_key TEXT NOT NULL,
        name TEXT NOT NULL,
        codes_json TEXT NOT NULL,
        team_id INTEGER REFERENCES project_teams(id),
        category TEXT NOT NULL DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
        aliases_json TEXT NOT NULL DEFAULT '[]',
        PRIMARY KEY (project, name_key)
      );
      CREATE TABLE IF NOT EXISTS test_collection_expectations (
        team_id INTEGER NOT NULL REFERENCES project_teams(id) ON DELETE CASCADE,
        from_date TEXT NOT NULL,
        to_date TEXT NOT NULL,
        athlete_ids_json TEXT NOT NULL,
        metric_codes_json TEXT NOT NULL,
        confirmed_by INTEGER NOT NULL,
        PRIMARY KEY (team_id,from_date,to_date)
      );
      CREATE TABLE IF NOT EXISTS training_record_templates (
        team_id INTEGER NOT NULL REFERENCES project_teams(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        config_json TEXT NOT NULL,
        PRIMARY KEY(team_id,name)
      );
      CREATE TABLE IF NOT EXISTS training_record_team_columns (
        team_id INTEGER PRIMARY KEY REFERENCES project_teams(id) ON DELETE CASCADE,
        names_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS training_record_downloads (
        id TEXT PRIMARY KEY, project TEXT NOT NULL, team_id INTEGER NOT NULL, config_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS training_record_session_scope (
        session_id INTEGER PRIMARY KEY REFERENCES training_sessions(id) ON DELETE CASCADE,
        team_id INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS training_record_details (
        session_id INTEGER NOT NULL REFERENCES training_sessions(id) ON DELETE CASCADE,
        team_id INTEGER NOT NULL,
        template_name TEXT NOT NULL,
        detail_order INTEGER NOT NULL,
        field TEXT NOT NULL,
        unit TEXT NOT NULL,
        value_num REAL,
        value_text TEXT,
        PRIMARY KEY(session_id,team_id,template_name,detail_order,field,unit)
      );
      CREATE TABLE IF NOT EXISTS test_template_downloads (
        id TEXT PRIMARY KEY,
        project TEXT NOT NULL,
        team_id INTEGER NOT NULL,
        team_name TEXT NOT NULL,
        columns_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    const measurementColumns = db.prepare('PRAGMA table_info(test_template_metric_details)').all();
    if (!measurementColumns.some(column => column.name === 'measurement_mode'))
      db.exec("ALTER TABLE test_template_metric_details ADD COLUMN measurement_mode TEXT NOT NULL DEFAULT 'single' CHECK(measurement_mode IN ('single','left_right','bilateral'))");
    if (!measurementColumns.some(column => column.name === 'trial_mode'))
      db.exec("ALTER TABLE test_template_metric_details ADD COLUMN trial_mode TEXT NOT NULL DEFAULT 'single' CHECK(trial_mode IN ('single','best','average','raw'))");
    if (!measurementColumns.some(column => column.name === 'display_precision'))
      db.exec('ALTER TABLE test_template_metric_details ADD COLUMN display_precision INTEGER CHECK(display_precision BETWEEN 0 AND 8)');
    if (!measurementColumns.some(column => column.name === 'group_key'))
      db.exec('ALTER TABLE test_template_metric_details ADD COLUMN group_key TEXT');
    const groupColumns = db.prepare('PRAGMA table_info(test_template_groups)').all();
    for (const [column, definition] of [
      ['team_id', 'INTEGER REFERENCES project_teams(id)'],
      ['category', "TEXT NOT NULL DEFAULT ''"],
      ['active', 'INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))'],
      ['aliases_json', "TEXT NOT NULL DEFAULT '[]'"],
    ]) {
      if (!groupColumns.some(entry => entry.name === column))
        db.exec(`ALTER TABLE test_template_groups ADD COLUMN ${column} ${definition}`);
    }
    for (const table of ['test_template_projects', 'test_template_teams', 'test_template_named']) {
      if (!db.prepare(`PRAGMA table_info(${table})`).all().some(column => column.name === 'fields_json'))
        db.exec(`ALTER TABLE ${table} ADD COLUMN fields_json TEXT`);
    }
    const columns = db.prepare('PRAGMA table_info(test_template_downloads)').all();
    // 开发早期的快照已存在时，补列并保留原记录；旧快照的下载时队名没有历史依据。
    if (!columns.some(column => column.name === 'team_name'))
      db.exec("ALTER TABLE test_template_downloads ADD COLUMN team_name TEXT NOT NULL DEFAULT ''");
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

const compactProtocols = new Map<string, string>(COMPACT_ATHLETE_COLUMNS.flatMap(field =>
  field.kind === 'test' ? [[field.code, field.protocol] as const] : []
));

const fmsGroup: TestTemplateGroup = { name: 'FMS', codes: FMS_TEMPLATE_METRICS.map(([, code]) => code) };
const fmsCodes = new Set(fmsGroup.codes);

const projectDefaults: Record<string, string[]> = {
  ROWING: ['squat_kg', 'erg_2k_sec'],
  WEIGHTLIFTING: ['squat_kg', 'vertical_jump_cm'],
};

// 分类调整前，常规体测列和体能字典列以外的普通指标统一记为专项测试。
export function wasLegacySpecialMetric(metric: TestTemplateMetric) {
  return metric.testType === '体能测试' && !compactProtocols.has(metric.code) &&
    !(metric.libraryProject && metric.domain === 'fitness') && !metric.templateProjectId;
}

export function readTestMetricDefinitions(db: DatabaseSync, metricCode?: string, activeOnly = false) {
  const rows = db.prepare(`
    SELECT m.code, m.label, m.domain, m.unit, m.direction, m.projects_json AS projectsJson,
      m.active, m.frequency, m.minimum, m.maximum,
      d.value_kind AS valueKind, d.protocol, d.version, d.measurement_mode AS measurementMode, d.trial_mode AS trialMode, d.display_precision AS displayPrecision, d.previous_code AS previousCode, d.group_key AS groupKey
    FROM metric_definitions m LEFT JOIN test_template_metric_details d ON d.metric_code=m.code
    WHERE 1=1 ${activeOnly ? 'AND m.active=1' : ''} ${metricCode === undefined ? '' : 'AND m.code=?'}
    ORDER BY ${activeOnly ? 'm.label, m.code' : 'm.active DESC, m.domain, m.label, m.code'}
  `).all(...(metricCode === undefined ? [] : [metricCode])) as Array<Pick<TestTemplateMetric, 'code' | 'label' | 'unit' | 'direction'> & {
    measurementMode: TestMeasurementMode | null; trialMode: TestTrialMode | null; displayPrecision: number | null; previousCode: string | null; groupKey: string | null; domain: string; projectsJson: string; valueKind: TestTemplateMetric['valueKind'] | null; protocol: string | null;
    version: number | null; active: number; frequency: string; minimum: number | null; maximum: number | null;
  }>;
  return rows.map(({ projectsJson, valueKind, protocol, version, measurementMode, trialMode, ...metric }) => {
    const isFms = fmsCodes.has(metric.code);
    const resolvedProtocol = isFms ? FMS_TEST_PROTOCOL : protocol ?? compactProtocols.get(metric.code) ?? '';
    return {
      ...metric, projects: JSON.parse(projectsJson) as string[], protocol: resolvedProtocol,
      valueKind: valueKind ?? (metric.unit === 's' ? 'time' as const : 'number' as const),
      measurementMode: measurementMode ?? 'single',
      trialMode: trialMode ?? 'single',
      protocolVersion: version?.toString() ?? '',
      testType: isFms ? 'FMS测试' : resolvedProtocol === '实测1RM' ? '力量素质测试'
        : resolveTemplateTestType(compactProtocols.has(metric.code) ? '体能测试' : '专项测试', undefined, metric.domain),
    };
  });
}

export function testTemplateMetricFields(metric: ReturnType<typeof readTestMetricDefinitions>[number]): Omit<TestTemplateMetric, 'editable'> {
  const { code, label, domain, unit, direction, projects, protocol, protocolVersion, valueKind, groupKey,
    measurementMode, trialMode, displayPrecision, testType } = metric;
  return { code, label, domain, unit, direction, projects, protocol, protocolVersion, valueKind,
    measurementMode, trialMode, displayPrecision, testType,
    ...(groupKey?.startsWith('excel:') ? { libraryProject: true } : {}) };
}

export function testTemplateCatalog(db: DatabaseSync, project: string, metricCode?: string, teamId?: number): TestTemplateMetric[] {
  const owned = new Map(db.prepare(`
    WITH RECURSIVE configured(groupKey,name,teamId,shared,category,code) AS (
      SELECT g.name_key,g.name,g.team_id,g.project='*',g.category,c.value
      FROM test_template_groups g, json_each(g.codes_json) c
      WHERE g.project IN (?, '*') AND g.active=1 AND (g.team_id IS NULL OR g.team_id=?) AND g.category<>''
      UNION
      SELECT c.groupKey,c.name,c.teamId,c.shared,c.category,d.previous_code
      FROM configured c JOIN test_template_metric_details d ON d.metric_code=c.code AND d.group_key=c.groupKey
      WHERE d.previous_code IS NOT NULL
    )
    SELECT c.code,c.name,c.teamId,c.shared,c.category FROM configured c
    JOIN test_template_metric_details d ON d.metric_code=c.code AND d.group_key=c.groupKey
  `).all(project, teamId ?? null).map(row => [String(row.code), row]));
  return readTestMetricDefinitions(db, metricCode, true).flatMap(metric => {
    const group = owned.get(metric.code);
    const applicable = project === '*' ? !metric.projects.length || metric.projects.includes('*') : metricAppliesToProject(metric, project);
    if (!applicable || (metric.groupKey && !group)) return [];
    return [{
      ...testTemplateMetricFields(metric),
      ...(group ? { testProjectName: String(group.name), teamScoped: group.teamId !== null,
        testType: resolveTemplateTestType(metric.testType, String(group.category), metric.domain),
        ...(group.shared ? { sharedProject: true } : {}) } : {}),
      editable: !group && metric.projects.length === 1 && normalizeProject(metric.projects[0]) === project,
    }];
  });
}

type StoredTemplateSelection = { codes: string; fields: string | null };

function templateFields(row: StoredTemplateSelection | undefined, defaults: string[] = []): TestTemplateField[] {
  if (row?.fields) return JSON.parse(row.fields);
  const codes = row ? JSON.parse(row.codes) as string[] : defaults;
  return codes.map(code => ({ code }));
}

export function testTemplateCodes(db: DatabaseSync, project: string, teamId: number, catalog: TestTemplateMetric[]) {
  const projectConfig = db.prepare('SELECT codes_json AS codes, fields_json AS fields FROM test_template_projects WHERE project=?')
    .get(project) as StoredTemplateSelection | undefined;
  const teamConfig = db.prepare('SELECT codes_json AS codes, fields_json AS fields FROM test_template_teams WHERE team_id=?')
    .get(teamId) as StoredTemplateSelection | undefined;
  const projectFields = templateFields(projectConfig, projectDefaults[project] ?? []);
  const fields = teamConfig ? templateFields(teamConfig) : projectFields;
  const active = new Set(catalog.map(metric => metric.code));
  const available = (input: TestTemplateField[]) => [...new Set(input.map(field => field.code).filter(code => active.has(code)))];
  return { projectFields, fields, projectCodes: available(projectFields), codes: available(fields),
    source: teamConfig ? 'team' as const : 'project' as const };
}

export function namedTestTemplates(db: DatabaseSync, teamId: number, id?: string): NamedTestTemplate[] {
  return db.prepare(`SELECT id,name,codes_json AS codes,fields_json AS fields,revision FROM test_template_named
    WHERE team_id=? ${id === undefined ? '' : 'AND id=?'} ORDER BY name,id`)
    .all(teamId, ...(id === undefined ? [] : [id]))
    .map(row => ({ id: String(row.id), name: String(row.name), codes: JSON.parse(String(row.codes)), revision: Number(row.revision),
      ...(row.fields ? { fields: JSON.parse(String(row.fields)) } : {}) }));
}

export function testTemplateGroups(db: DatabaseSync, project: string, catalog: TestTemplateMetric[], teamId?: number, includeIds = false): TestTemplateGroup[] {
  const available = new Set(catalog.map(metric => metric.code));
  const stored = db.prepare("SELECT project,name_key AS id,name,category,codes_json AS codes,team_id AS teamId FROM test_template_groups WHERE project IN (?, '*') AND active=1 AND (team_id IS NULL OR team_id=?) ORDER BY name")
    .all(project, teamId ?? null) as Array<{ project: string; id: string; name: string; category: string; codes: string; teamId: number | null }>;
  const usedNames = new Set(stored.map(row => row.name));
  const common = [
    { ...fmsGroup, id: 'system:fms' },
    { id: 'system:strength', name: '实测最大力量（1RM）', codes: ['squat_kg', 'bench_press_kg', 'bench_pull_kg', 'deadlift_kg', 'clean_kg'] },
    { id: 'system:jump', name: '跳跃能力', codes: ['vertical_jump_cm', 'cmj_peak_power_w'] },
    { id: 'system:speed', name: '速度与计时', codes: catalog.filter(metric => metric.valueKind === 'time' && /^(sprint_|run_)/.test(metric.code)).map(metric => metric.code) },
  ].filter(group => group.id === 'system:fms' || !usedNames.has(group.name)).map(group => ({
    ...group, codes: group.id === 'system:fms' ? group.codes : group.codes.filter(code => available.has(code)), common: true,
  })).filter(group => group.codes.length);
  const groups = [...common, ...stored.map(row => ({ id: `stored:${row.id}`, name: row.name, ...(includeIds && row.category ? { category: row.category } : {}),
    codes: JSON.parse(row.codes) as string[], ...(row.teamId === null ? {} : { teamScoped: true }),
    ...(row.project === '*' ? { shared: true } : {}) }))];
  if (includeIds) return groups.map(group => ({ ...group, codes: group.codes.filter(code => available.has(code)) }))
    .filter(group => group.codes.length);
  return groups.filter(group => group.codes.every(code => available.has(code)))
    .map(({ id: _id, ...legacy }) => legacy);
}

export function basicTestProjects(db: DatabaseSync, project: string, catalog = testTemplateCatalog(db, project)) {
  const byCode = new Map(catalog.map(metric => [metric.code, metric]));
  const groups = testTemplateGroups(db, project, catalog).filter(group => !group.common);
  const localNames = new Set(groups.filter(group => !group.shared).map(group => groupNameKey(group.name)));
  return groups.filter(group => !group.shared || !localNames.has(groupNameKey(group.name)))
    .flatMap(group => group.codes.map(code => {
      const metric = byCode.get(code)!;
      const field = !metric.libraryProject && metric.label.startsWith(group.name)
        ? metric.label.slice(group.name.length) : metric.label;
      return { projectName: group.name, field, metric, shared: Boolean(group.shared) };
    }));
}

export function groupNameKey(value: string) {
  return value.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

export function nextTestMetricVersion(db: DatabaseSync, code: string) {
  const row = db.prepare(`
    WITH RECURSIVE history(code) AS (
      SELECT ? UNION
      SELECT m.metric_code FROM test_template_metric_details m JOIN history h ON m.previous_code=h.code UNION
      SELECT m.previous_code FROM test_template_metric_details m JOIN history h ON m.metric_code=h.code
        WHERE m.previous_code IS NOT NULL
    )
    SELECT MAX(m.version) AS version FROM history h LEFT JOIN test_template_metric_details m ON m.metric_code=h.code
  `).get(code);
  return Math.max(1, Number(row?.version ?? 1)) + 1;
}

function insertTestTemplateMetric(db: DatabaseSync, project: string, input: TestTemplateMetricInput, previous?: TestTemplateMetric,
  code = `custom_${randomUUID().replaceAll('-', '')}`, version = previous ? nextTestMetricVersion(db, previous.code) : 1) {
  db.prepare(`INSERT INTO metric_definitions (code,label,domain,unit,direction,frequency,projects_json)
    VALUES (?,?,?,?,?,'phase',?)`).run(code, input.label, previous?.domain ?? 'fitness', input.unit, input.direction, JSON.stringify([project]));
  db.prepare(`INSERT INTO test_template_metric_details (metric_code,value_kind,protocol,version,previous_code,measurement_mode,trial_mode,display_precision)
    VALUES (?,?,?,?,?,?,?,?)`).run(code, input.valueKind, input.protocol, version, previous?.code ?? null, input.measurementMode ?? previous?.measurementMode ?? 'single', input.trialMode ?? previous?.trialMode ?? 'single', input.displayPrecision ?? previous?.displayPrecision ?? null);
  return code;
}

export type ImportedTestField = { projectName: string; field: string; definition?: ProjectCatalogField };

/** 导入新建指标可由审核人指定成绩方向；缺省保持不评价，避免擅自改变评分口径。 */
export const IMPORTED_TEST_FIELD_DIRECTIONS = ['neutral', 'higher_better', 'lower_better'] as const;
export type ImportedTestFieldDirection = (typeof IMPORTED_TEST_FIELD_DIRECTIONS)[number];

export function importedTestFieldDirection(value: unknown): ImportedTestFieldDirection {
  return IMPORTED_TEST_FIELD_DIRECTIONS.includes(value as ImportedTestFieldDirection)
    ? (value as ImportedTestFieldDirection)
    : 'neutral';
}

export function importedTestFieldCode(project: string, { projectName, field, definition }: ImportedTestField) {
  const key = JSON.stringify([project, groupNameKey(projectName), groupNameKey(field),
    ...(definition ? [definition.name, definition.unit, definition.protocol, definition.version] : [])]);
  return `custom_import_${createHash('sha256').update(key).digest('hex').slice(0, 32)}`;
}

// 调用方在成绩导入事务内写入项目与指标。
export function saveImportedTestField(db: DatabaseSync, project: string, input: ImportedTestField, unit: string,
  direction: ImportedTestFieldDirection = 'neutral') {
  const { projectName, field, definition } = input;
  const code = importedTestFieldCode(project, input);
  const key = groupNameKey(projectName);
  const group = db.prepare('SELECT name,codes_json AS codes,team_id AS teamId FROM test_template_groups WHERE project=? AND name_key=?')
    .get(project, key) as { name: string; codes: string } | undefined;
  const codes = group ? JSON.parse(group.codes) as string[] : [];
  const existing = db.prepare('SELECT unit,active FROM metric_definitions WHERE code=?').get(code) as { unit: string; active: number } | undefined;
  if (existing) {
    if (existing.active && existing.unit === unit && codes.includes(code)) return;
    throw new TestTemplateInputError(`「${projectName}」的「${field}」单位或状态已变更，请核对后重新上传。`);
  }
  if (group && !definition && !codes.some(entry => entry.startsWith('custom_import_')))
    throw new TestTemplateInputError(`「${projectName}」已在系统中建立，请重新上传以匹配已有指标。`);
  insertTestTemplateMetric(db, project, {
    label: `${group?.name ?? projectName}${definition?.name ?? field}`, unit, protocol: definition?.protocol ?? '', direction,
    valueKind: unit === 's' ? 'time' : 'number',
  }, undefined, code, Number(definition?.version || 1));
  db.prepare(`INSERT INTO test_template_groups (project,name_key,name,codes_json) VALUES (?,?,?,?)
    ON CONFLICT(project,name_key) DO UPDATE SET codes_json=excluded.codes_json`)
    .run(project, key, projectName, JSON.stringify([...codes, code]));
}

export function createTestTemplateGroup(db: DatabaseSync, project: string, input: TestTemplateGroupInput) {
  const nameKey = groupNameKey(input.name);
  const fieldKeys = input.fields.map(field => groupNameKey(field.label));
  if (new Set(fieldKeys).size !== fieldKeys.length) throw new TestTemplateInputError('同一个测试项目的字段名称不能重复。');
  if (nameKey === groupNameKey(fmsGroup.name)) throw new TestTemplateInputError('FMS 已内置，请直接选用。');
  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT 1 FROM test_template_groups WHERE project=? AND name_key=?').get(project, nameKey))
      throw new TestTemplateInputError('该测试项目已存在，请直接选用。');
    const catalog = testTemplateCatalog(db, project);
    const codes = input.fields.map(field => {
      const metric: TestTemplateMetricInput = {
        label: `${input.name}${field.label}`,
        unit: field.valueKind === 'time' ? 's' : field.unit,
        protocol: input.protocol ?? '',
        valueKind: field.valueKind ?? 'number',
        direction: 'neutral',
      };
      const matches = catalog.filter(item => item.label === metric.label && item.unit === metric.unit && item.protocol === metric.protocol);
      if (matches.length > 1 || (matches[0] && matches[0].valueKind !== metric.valueKind))
        throw new TestTemplateInputError(`「${metric.label}」已有同名指标，请修改字段名称后再保存。`);
      return matches[0]?.code ?? insertTestTemplateMetric(db, project, metric);
    });
    db.prepare('INSERT INTO test_template_groups (project,name_key,name,codes_json) VALUES (?,?,?,?)')
      .run(project, nameKey, input.name, JSON.stringify(codes));
    const updated = new Map(testTemplateCatalog(db, project).map(metric => [metric.code, metric]));
    const metrics = codes.map(code => updated.get(code)!);
    db.exec('COMMIT');
    return { group: { name: input.name, codes }, metrics };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function createTestTemplateMetric(db: DatabaseSync, project: string, input: TestTemplateMetricInput, previousCode?: string) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const catalog = testTemplateCatalog(db, project);
    const previous = previousCode ? catalog.find(metric => metric.code === previousCode) : undefined;
    if (previousCode && !previous)
      throw new TestTemplateInputError('原指标已停用或不适用于当前项目。');
    if (previous && previous.protocol === input.protocol && previous.unit === input.unit && previous.valueKind === input.valueKind)
      throw new TestTemplateInputError('单位、协议和成绩格式均未变更。');
    if (catalog.some(metric => metric.label === input.label && metric.unit === input.unit && metric.protocol === input.protocol))
      throw new TestTemplateInputError('已有同名、同单位、同协议的指标，请从候选列表选用。');
    const code = insertTestTemplateMetric(db, project, input, previous);
    const metric = testTemplateCatalog(db, project).find(entry => entry.code === code)!;
    db.exec('COMMIT');
    return metric;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export type TestTemplateBodyField = Exclude<(typeof BODY_TEMPLATE_FIELDS)[number][1], 'armSpanCm'>;

export type TestTemplateColumn = Pick<TestTemplateMetric, 'code' | 'label' | 'unit' | 'protocol' | 'protocolVersion' | 'valueKind' | 'testType' | 'trialMode' | 'displayPrecision' | 'testProjectName' | 'templateProjectId' | 'templateProjectName'> & { header: string; fmsInput?: FmsInputKey; side?: TestMeasurementSide; bodyField?: TestTemplateBodyField };
export type TestTemplateDownload = { id: string; project: string; teamId: number; teamName: string; columns: TestTemplateColumn[] };

export function readTestTemplateDownload(db: DatabaseSync, id: string): TestTemplateDownload | undefined {
  const row = db.prepare('SELECT id,project,team_id AS teamId,team_name AS teamName,columns_json AS columns FROM test_template_downloads WHERE id=?')
    .get(id) as { id: string; project: string; teamId: number; teamName: string; columns: string } | undefined;
  return row && { ...row, columns: JSON.parse(row.columns) };
}

export function testTemplateTeamId(db: DatabaseSync, project: string, team: string) {
  return (db.prepare('SELECT id FROM project_teams WHERE project=? AND name=? AND active=1')
    .get(project, team) as { id: number } | undefined)?.id;
}

export type TrainingRecordDownload = TrainingRecordTemplate & { fieldSources?: Array<{ project: string; name: string; sequence?: string }>; project: string; teamId: number };
export function readTrainingRecordDownload(db: DatabaseSync, id: string): TrainingRecordDownload | undefined {
  const row = db.prepare('SELECT project,team_id AS teamId,config_json AS config FROM training_record_downloads WHERE id=?')
    .get(id) as { project: string; teamId: number; config: string } | undefined;
  if (row) return { ...JSON.parse(row.config), project: row.project, teamId: row.teamId };
}
