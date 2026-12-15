import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { normalizeMetricName } from '../../shared/import-metric-choice.ts';
import { convertMeasurementUnit } from '../../shared/measurement-normalization.ts';
import type { Project } from '../../shared/projects.ts';
import {
  TEST_MEASUREMENT_MODES,
  TEST_TRIAL_MODES,
  type TestProject,
  type TestProjectDirectory,
  type TestProjectInput,
  type TestTemplateMetric,
} from '../../shared/test-template.ts';
import { metricInputSchema, saveMetricDefinition } from './data-management-store.ts';
import { ImportRequestError } from './import-request-error.ts';
import { readTestProjectSources } from './test-project-library.ts';
import {
  groupNameKey,
  readTestMetricDefinitions,
  testTemplateCatalog,
  testTemplateGroups,
  testTemplateMetricFields,
} from './test-template-store.ts';

const code = z.string().trim().min(1).max(96);
const definition = metricInputSchema
  .pick({
    label: true,
    unit: true,
    direction: true,
    protocol: true,
    minimum: true,
    maximum: true,
    trialMode: true,
  })
  .extend({
    unit: z
      .string()
      .trim()
      .min(1)
      .max(24)
      .regex(/^[\p{L}\p{N}\p{M}%‰°℃℉·./^*()+⁻− -]+$/u),
    direction: z.enum(['higher_better', 'lower_better', 'neutral']),
    measurementMode: z.enum(TEST_MEASUREMENT_MODES),
    protocol: z.string().trim().max(160),
    minimum: z.number().nullable(),
    maximum: z.number().nullable(),
    trialMode: z.enum(TEST_TRIAL_MODES).optional(),
  });

export const testProjectSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  category: z.string().trim().min(1).max(40),
  active: z.boolean(),
  aliases: z.array(z.string().trim().min(1).max(80)).max(20),
  fields: z
    .array(
      z.union([z.strictObject({ code }), z.strictObject({ code: code.optional(), definition })])
    )
    .min(1)
    .max(100),
});

type Scope = { project: Project | '*'; teamId: number | null; canManageProject: boolean };
type StoredProject = {
  id: string;
  teamId: number | null;
  name: string;
  category: string;
  active: number;
  aliases: string;
  codes: string;
};

function projectRows(db: DatabaseSync, { project, teamId }: Scope) {
  return db
    .prepare(
      `SELECT name_key AS id,team_id AS teamId,name,category,active,aliases_json AS aliases,codes_json AS codes
    FROM test_template_groups WHERE project=? AND (team_id IS NULL OR team_id=?) ORDER BY name`
    )
    .all(project, teamId) as StoredProject[];
}

function canEdit(scope: Scope, row: StoredProject) {
  return row.teamId === null ? scope.canManageProject : row.teamId === scope.teamId;
}

function editableProject(scope: Scope, rows: StoredProject[], id: string) {
  const row = rows.find((entry) => entry.id === id && canEdit(scope, entry));
  if (!row) throw new ImportRequestError('未找到可维护的测试项目。', 404);
  return row;
}

type Metric = ReturnType<typeof readTestMetricDefinitions>[number];

function projectField(metric: Metric, row?: StoredProject): TestProject['fields'][number] {
  const label =
    row && !row.category && metric.label.startsWith(row.name)
      ? metric.label.slice(row.name.length) || metric.label
      : metric.label;
  return {
    ...testTemplateMetricFields(metric),
    label,
    minimum: metric.minimum,
    maximum: metric.maximum,
    active: Boolean(metric.active),
    editable: false,
    owned: Boolean(row && metric.groupKey === row.id),
  };
}

function projectDetails(
  scope: Scope,
  row: StoredProject,
  metrics: Map<string, Metric>,
  source?: TestProject['source']
): TestProject {
  const fields = (JSON.parse(row.codes) as string[]).flatMap((code) => {
    const metric = metrics.get(code);
    return metric ? [projectField(metric, row)] : [];
  });
  return {
    id: row.id,
    teamScoped: row.teamId !== null,
    name: row.name,
    category: row.category || fields[0]?.domain || 'fitness',
    active: Boolean(row.active),
    aliases: JSON.parse(row.aliases),
    editable: canEdit(scope, row),
    source,
    fields,
  };
}

export function testProjectDirectory(db: DatabaseSync, scope: Scope): TestProjectDirectory {
  const definitions = readTestMetricDefinitions(db);
  const byCode = new Map(definitions.map((metric) => [metric.code, metric]));
  const teamId = scope.teamId ?? undefined;
  const catalog = testTemplateCatalog(db, scope.project, undefined, teamId);
  const sources = readTestProjectSources(db, scope.project);
  const common = testTemplateGroups(db, scope.project, catalog, teamId).filter(
    (group) => group.common
  );
  return {
    projects: [
      ...projectRows(db, scope).map((row) => projectDetails(scope, row, byCode, sources[row.id])),
      ...common.map((group): TestProject => {
        const fields = group.codes.map((code) => projectField(byCode.get(code)!));
        return {
          id: `system:${group.name}`,
          teamScoped: false,
          name: group.name,
          category: fields[0]?.domain || 'fitness',
          active: true,
          aliases: [],
          editable: false,
          fields,
        };
      }),
    ].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')),
    metrics: catalog.filter((metric) => !metric.testProjectName && metric.testType !== 'FMS测试'),
    canManageProject: scope.canManageProject,
    // 现有分类 + 新增分类 + 现有指标的领域
    categories: [
      ...new Set([
        'fitness',
        'special',
        ...definitions.filter((metric) => !metric.groupKey).map((metric) => metric.domain),
      ]),
    ],
  };
}

function sameMeasurement(
  metric: TestTemplateMetric,
  input: TestProjectInput['fields'][number]['definition']
) {
  return (
    input &&
    metric.protocol === input.protocol &&
    (metric.measurementMode ?? 'single') === input.measurementMode &&
    (metric.trialMode ?? 'single') === (input.trialMode ?? 'single') &&
    metric.direction === input.direction
  );
}

function sameNameAndUnit(metric: TestTemplateMetric, label: string, unit: string) {
  return (
    normalizeMetricName(metric.label) === normalizeMetricName(label) &&
    convertMeasurementUnit(1, unit, metric.unit) === 1
  );
}

export function saveTestProject(
  db: DatabaseSync,
  scope: Scope,
  input: TestProjectInput,
  id?: string
) {
  if (!id && scope.teamId === null && !scope.canManageProject)
    throw new ImportRequestError('当前账号无权新增共享测试项目。', 403);
  const ownsTransaction = !db.isTransaction;
  if (ownsTransaction) db.exec('BEGIN IMMEDIATE');
  try {
    const rows = projectRows(db, scope);
    const current = id ? editableProject(scope, rows, id) : undefined;
    const teamId = current ? current.teamId : scope.teamId;
    const key = current?.id ?? `project:${randomUUID()}`;
    const directory = testProjectDirectory(db, scope);
    if (!directory.categories.includes(input.category))
      throw new ImportRequestError('请选择已有分类。', 400);
    const normalized = groupNameKey(input.name);
    if (
      !normalized ||
      directory.projects.some(
        (entry) => entry.id !== key && groupNameKey(entry.name) === normalized
      )
    )
      throw new ImportRequestError('已有同名测试项目，请选用已有项目或修改名称。', 409);
    if (
      teamId === null &&
      db
        .prepare('SELECT name FROM test_template_groups WHERE project=? AND team_id IS NOT NULL')
        .all(scope.project)
        .some((row) => groupNameKey(String(row.name)) === normalized)
    )
      throw new ImportRequestError('已有队伍使用该测试项目名称，请修改名称。', 409);

    const existing = new Map(
      directory.projects
        .find((entry) => entry.id === current?.id)
        ?.fields.map((field) => [field.code, field])
    );
    const standards = directory.metrics;
    const labels = new Set<string>();
    const codes = input.fields.map((field) => {
      const previous = field.code ? existing.get(field.code) : undefined;
      const standard = field.code
        ? standards.find((metric) => metric.code === field.code)
        : undefined;
      const selected = previous ?? standard;
      const definition = field.definition;
      if (field.code && !selected)
        throw new ImportRequestError('有指标已停用或超出当前范围，请重新选择。', 400);
      if (definition && field.code && !previous?.owned)
        throw new ImportRequestError('已有标准指标沿用原口径，请选择该指标或新增其他口径。', 403);
      const label = definition?.label ?? selected!.label;
      const normalizedLabel = normalizeMetricName(label);
      if (!normalizedLabel || labels.has(normalizedLabel))
        throw new ImportRequestError('同一个测试项目的指标名称须有效且不能重复。', 400);
      labels.add(normalizedLabel);
      if (!definition) return field.code!;

      const valueKind = definition.unit === 's' ? ('time' as const) : ('number' as const);
      // 完全符合要求的现有标准直接引用，其他口径随本测试项目保存。
      if (!previous && definition.minimum === null && definition.maximum === null) {
        const matches = standards.filter(
          (metric) =>
            sameNameAndUnit(metric, label, definition.unit) && sameMeasurement(metric, definition)
        );
        if (matches.length > 1)
          throw new ImportRequestError('匹配到多个已有指标，请明确选用其中一个。', 400);
        if (matches.length === 1) return matches[0].code;
      }
      const revised =
        previous &&
        (!sameMeasurement(previous, definition) ||
          previous.unit !== definition.unit ||
          previous.valueKind !== valueKind ||
          previous.minimum !== definition.minimum ||
          previous.maximum !== definition.maximum);
      const nextCode =
        !previous || revised ? `custom_${randomUUID().replaceAll('-', '')}` : previous.code;
      saveMetricDefinition(
        db,
        nextCode,
        {
          ...definition,
          valueKind,
          projects: [scope.project],
          domain: input.category,
          create: !previous || Boolean(revised),
          previousCode: revised ? previous.code : undefined,
        },
        key
      );
      return nextCode;
    });
    if (new Set(codes).size !== codes.length)
      throw new ImportRequestError('同一个测试项目不能重复引用指标。', 400);

    const aliases = [
      ...new Map(input.aliases.map((alias) => [groupNameKey(alias), alias])).values(),
    ];
    const stored: StoredProject = {
      id: key,
      teamId,
      name: input.name,
      category: input.category,
      active: Number(input.active),
      aliases: JSON.stringify(aliases),
      codes: JSON.stringify(codes),
    };
    db.prepare(
      `INSERT INTO test_template_groups(project,name_key,name,codes_json,team_id,category,active,aliases_json)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(project,name_key) DO UPDATE SET
      name=excluded.name,codes_json=excluded.codes_json,category=excluded.category,active=excluded.active,aliases_json=excluded.aliases_json`
    ).run(
      scope.project,
      key,
      stored.name,
      stored.codes,
      teamId,
      stored.category,
      stored.active,
      stored.aliases
    );
    const result = projectDetails(
      scope,
      stored,
      new Map(readTestMetricDefinitions(db).map((metric) => [metric.code, metric])),
      directory.projects.find((entry) => entry.id === key)?.source
    );
    if (ownsTransaction) db.exec('COMMIT');
    return result;
  } catch (error) {
    if (ownsTransaction && db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

export function setTestProjectActive(db: DatabaseSync, scope: Scope, id: string, active: boolean) {
  const row = editableProject(scope, projectRows(db, scope), id);
  db.prepare('UPDATE test_template_groups SET active=? WHERE project=? AND name_key=?').run(
    Number(active),
    scope.project,
    row.id
  );
}
