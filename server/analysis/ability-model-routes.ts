import { randomUUID } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import {
  abilityMeasurementKey,
  abilityMetricKey,
  legacyAbilityMeasurementKey,
  type AbilityDraftMetric,
  type AbilityStoredMetric,
  type AbilityMetricOption,
  type AbilityModel,
  type AbilityModelsPayload,
} from '../../shared/ability-model.ts';
import {
  resolveTestTemplateField,
  testMeasurementSides,
  testTemplateBodyField,
  testTemplateFieldKey,
  testTemplateMetricContext,
} from '../../shared/test-template.ts';
import { requireAuth, requireRole } from '../core/auth.ts';
import { isValidIsoDate } from '../core/date-utils.ts';
import { db } from '../core/db.ts';
import {
  accountPermissions,
  hasAthleteAccess,
  permissionsAllowProjectTeam,
} from '../core/permissions.ts';
import { testTemplateCatalog, testTemplateGroups } from '../data-import/test-template-store.ts';
import { evaluateAbilityModel, type AbilityAthlete } from './ability-model-service.ts';

const editors = ['SCC', 'REG', 'TD', 'DMD'] as const;
const modelId = z.uuid();
const idSchema = z
  .string()
  .regex(/^[1-9]\d{0,15}$/)
  .transform(Number)
  .refine(Number.isSafeInteger);
const querySchema = z
  .strictObject({
    from: z.string().refine(isValidIsoDate),
    to: z.string().refine(isValidIsoDate),
    modelId: modelId.optional(),
    teamId: idSchema.optional(),
  })
  .refine(({ from, to }) => from <= to);
const modelSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  dimensions: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(40),
        metrics: z
          .array(
            z.strictObject({
              code: z.string().min(1).max(96),
              projectId: z.string().trim().min(1).max(110).optional(),
              side: z.enum(['center', 'left', 'right', 'bilateral']),
              target: z.number().positive().nullable(),
              basisMode: z.enum(['system', 'team']).optional(),
              savedMeasurementKey: z.string().min(1).optional(),
              catalogMeasurementKey: z.string().min(1).optional(),
            })
          )
          .min(1)
          .max(30)
          .refine((metrics) => new Set(metrics.map(abilityMetricKey)).size === metrics.length),
      })
    )
    .min(3)
    .max(20),
});
const previewSchema = modelSchema.extend({
  teamId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
});
const saveSchema = previewSchema
  .extend({
    id: modelId.optional(),
    revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  })
  .refine(({ id, revision }) => Boolean(id) === Boolean(revision));

function scope(req: Request, res: Response) {
  const id = idSchema.safeParse(req.params.id);
  const query = querySchema.safeParse(req.query);
  if (!id.success || !query.success) {
    res.status(400).json({ message: '请选择有效运动员、日期范围和能力模型。' });
    return null;
  }
  const user = req.authUser!;
  if (!hasAthleteAccess(user, id.data)) {
    res.status(403).json({ message: '无权查看该运动员的能力模型。' });
    return null;
  }
  const athlete = db
    .prepare(
      `
    SELECT a.project,a.gender,a.birth_date AS birthDate,t.id AS teamId,t.name AS teamName,
      COALESCE(p.event_item,'') AS event,COALESCE(p.position,'') AS position,
      COALESCE(p.technical_level,'') AS level
    FROM athletes a JOIN project_teams t ON t.id=a.team_id AND t.project=a.project AND t.active=1
    LEFT JOIN athlete_profiles p ON p.athlete_id=a.id
    WHERE a.id=? AND a.active=1
  `
    )
    .get(id.data) as AbilityAthlete | undefined;
  if (query.data.teamId !== undefined && athlete?.teamId !== query.data.teamId) {
    res.status(409).json({ message: '运动员队伍已变更，请刷新档案后重试。' });
    return null;
  }
  const canEdit =
    !!athlete &&
    editors.some((role) => role === user.role) &&
    permissionsAllowProjectTeam(accountPermissions(user.id), athlete.project, athlete.teamName);
  return { ...query.data, athleteId: id.data, athlete, canEdit };
}

function metricCatalog(athlete: AbilityAthlete) {
  const negativeMetrics = new Set(
    db
      .prepare('SELECT code FROM metric_definitions WHERE minimum<0')
      .all()
      .map((row) => String(row.code))
  );
  const base = testTemplateCatalog(db, athlete.project, undefined, athlete.teamId);
  const byCode = new Map(base.map((metric) => [metric.code, metric]));
  const groups = testTemplateGroups(db, athlete.project, base, athlete.teamId, true);
  const byGroup = new Map(
    groups.flatMap((group) => (group.id ? [[group.id, group] as const] : []))
  );
  const contextual = [...byGroup].flatMap(([projectId, group]) =>
    group.codes.flatMap((code) => {
      if (testTemplateBodyField(code)) return [];
      const metric = resolveTestTemplateField({ code, projectId }, byCode, byGroup);
      return metric && testTemplateMetricContext(metric) ? [metric] : [];
    })
  );
  return new Map(
    [...base, ...contextual].map((metric) => {
      const allowsTarget =
        metric.direction !== 'neutral' &&
        metric.testType !== 'FMS测试' &&
        !negativeMetrics.has(metric.code);
      return [
        testTemplateFieldKey({ code: metric.code, projectId: metric.templateProjectId }),
        {
          ...metric,
          allowsTarget,
          measurement: {
            label: [metric.templateProjectName || metric.testProjectName, metric.label]
              .filter(Boolean)
              .join(' · '),
            unit: metric.unit,
            protocol: metric.protocol,
            protocolVersion: metric.protocolVersion,
            testType: metric.testType,
            testContext: testTemplateMetricContext(metric),
            trialMode: metric.trialMode ?? 'single',
            direction: metric.direction,
            allowsTarget,
          },
        } satisfies AbilityMetricOption,
      ];
    })
  );
}

function teamModels(teamId: number): AbilityModel[] {
  return db
    .prepare(
      `
    SELECT id,name,dimensions_json AS dimensions,revision FROM athlete_ability_models
    WHERE team_id=? ORDER BY name,id
  `
    )
    .all(teamId)
    .map((row) => ({
      id: String(row.id),
      name: String(row.name),
      revision: Number(row.revision),
      dimensions: JSON.parse(String(row.dimensions)),
    }));
}

function resolveDraftMetric(
  input: AbilityDraftMetric,
  catalog: ReadonlyMap<string, AbilityMetricOption>,
  previous: readonly AbilityStoredMetric[]
): AbilityStoredMetric | null {
  const { savedMeasurementKey, catalogMeasurementKey, ...config } = input;
  if (savedMeasurementKey && catalogMeasurementKey) return null;
  const option = catalog.get(testTemplateFieldKey(input));
  const live =
    option && testMeasurementSides[option.measurementMode ?? 'single'].includes(input.side)
      ? option.measurement
      : undefined;
  const prior = previous.filter((item) => abilityMetricKey(input) === abilityMetricKey(item));
  const savedKey = (item: AbilityStoredMetric) =>
    item.measurement ? abilityMeasurementKey(item.measurement) : legacyAbilityMeasurementKey;
  const retained = savedMeasurementKey
    ? prior.find((item) => savedKey(item) === savedMeasurementKey)
    : !catalogMeasurementKey && new Set(prior.map(savedKey)).size === 1
      ? prior[0]
      : undefined;
  if (savedMeasurementKey && !retained) return null;
  if (!savedMeasurementKey && !catalogMeasurementKey && prior.length && !retained) return null;
  if (catalogMeasurementKey && (!live || abilityMeasurementKey(live) !== catalogMeasurementKey))
    return null;
  if (!retained && !live) return null;

  const measurement = retained ? retained.measurement : live;
  const usable = measurement ?? live;
  if (
    (input.basisMode === 'team' && input.target === null) ||
    (input.basisMode === 'system' && input.target !== null)
  )
    return null;
  if (input.target !== null && !usable?.allowsTarget) {
    // 保留已不可解析的旧指标和原有后备目标，避免阻断其他维度的编辑。
    if (!retained || input.target !== retained.target || input.basisMode !== retained.basisMode)
      return null;
  }
  return { ...config, ...(measurement && { measurement }) };
}

export function registerAbilityModelRoutes(app: Express) {
  const path = '/api/athletes/:id/ability-models';
  app.get(path, requireAuth, (req, res) => {
    const s = scope(req, res);
    if (!s) return;
    res.setHeader('Cache-Control', 'no-store');
    if (!s.athlete) {
      return res.json({
        models: [],
        catalog: [],
        canEdit: false,
        selectedId: null,
        result: null,
      } satisfies AbilityModelsPayload);
    }
    const models = teamModels(s.athlete.teamId);
    const selected = s.modelId ? models.find((model) => model.id === s.modelId) : models[0];
    if (s.modelId && !selected)
      return res.status(404).json({ message: '当前队伍没有该能力模型。' });
    const catalog =
      s.canEdit || selected ? metricCatalog(s.athlete) : new Map<string, AbilityMetricOption>();
    const result = selected
      ? evaluateAbilityModel(db, s.athleteId, s.athlete, s.from, s.to, selected, catalog)
      : null;
    return res.json({
      models,
      result,
      selectedId: selected?.id ?? null,
      canEdit: s.canEdit,
      catalog: s.canEdit ? [...catalog.values()] : [],
    } satisfies AbilityModelsPayload);
  });
  app.post(path, requireAuth, requireRole(...editors), (req, res) => write(req, res, false));
  app.put(path, requireAuth, requireRole(...editors), (req, res) => write(req, res, true));

  function write(req: Request, res: Response, save: boolean) {
    const s = scope(req, res);
    if (!s) return;
    if (!s.athlete || !s.canEdit)
      return res.status(403).json({ message: '无权配置该运动员队伍的能力模型。' });
    const parsed = saveSchema.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ message: '请填写模型名称，配置至少三个有指标的维度，并核对重复指标和目标值。' });
    }
    const { name, dimensions } = parsed.data;
    const id =
      'id' in parsed.data && typeof parsed.data.id === 'string' ? parsed.data.id : undefined;
    const revision =
      'revision' in parsed.data && typeof parsed.data.revision === 'number'
        ? parsed.data.revision
        : undefined;
    const teamId = s.athlete.teamId;
    if (parsed.data.teamId !== teamId)
      return res.status(409).json({ message: '运动员队伍已变更，请刷新档案后重试。' });
    const current = id ? teamModels(teamId).find((model) => model.id === id) : undefined;
    if (id && !current) return res.status(404).json({ message: '当前队伍没有该能力模型。' });
    if (current && current.revision !== revision)
      return res.status(409).json({
        code: 'ABILITY_REVISION_CONFLICT',
        message: '能力模型已更新，请查看最新版本后重试。',
      });

    const catalog = metricCatalog(s.athlete);
    const previous = current?.dimensions.flatMap((dimension) => dimension.metrics) ?? [];
    const resolved = dimensions.map(({ name, metrics }) => ({
      name,
      metrics: metrics.flatMap((input) => resolveDraftMetric(input, catalog, previous) ?? []),
    }));
    if (
      resolved.some(
        (dimension, index) => dimension.metrics.length !== dimensions[index].metrics.length
      )
    )
      return res.status(400).json({ message: '请核对测试指标、侧别、所选版本及评分依据。' });

    const draft = { name, dimensions: resolved };
    res.setHeader('Cache-Control', 'no-store');
    if (!save)
      return res.json(
        evaluateAbilityModel(db, s.athleteId, s.athlete, s.from, s.to, draft, catalog)
      );
    if (id && revision !== undefined) {
      const update = db
        .prepare(
          `
        UPDATE athlete_ability_models SET name=?,dimensions_json=?,revision=revision+1
        WHERE id=? AND team_id=? AND revision=?
      `
        )
        .run(name, JSON.stringify(resolved), id, teamId, revision);
      if (!update.changes)
        return res.status(409).json({
          code: 'ABILITY_REVISION_CONFLICT',
          message: '能力模型已更新，请查看最新版本后重试。',
        });
      return res.json({ ...draft, id, revision: revision + 1 } satisfies AbilityModel);
    }
    const newId = randomUUID();
    db.prepare(
      'INSERT INTO athlete_ability_models (id,team_id,name,dimensions_json) VALUES (?,?,?,?)'
    ).run(newId, teamId, name, JSON.stringify(resolved));
    return res.json({ ...draft, id: newId, revision: 1 } satisfies AbilityModel);
  }
}
