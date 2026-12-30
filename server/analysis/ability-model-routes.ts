import { buildRadarComparison } from '../../shared/athlete-radar-model.ts';
import { createHash } from 'node:crypto';
import { metricCatalog, teamModels, storeModel } from './ability-model-store.ts';
import { readProfileRadarMeasurements } from './profile-radar-measurements.ts';
import { prepareAbilityEntry } from './ability-result-entry.ts';
import { attachMetrics } from './ability-metric-additions.ts';
import { copyModelStandards, saveModelStandards, type ModelStandardChange } from './ability-standard-writes.ts';
import { ImportRequestError } from '../data-import/import-request-error.ts';
import { MetricDefinitionError } from '../data-import/data-management-store.ts';
import { dataImportScope } from '../data-import/data-import-access.ts';
import { ERGOMETER_LEVELS } from '../../shared/champion-model.ts';
import { canEditPhysicalChampionValues } from '../../shared/physical-champion-policy.ts';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import {
  abilityMeasurementKey,
  abilityMetricKind,
  abilityMetricKey,
  defaultAbilityDimensions,
  defaultAbilityModelName,
  legacyAbilityMeasurementKey,
  type AbilityDraftMetric,
  type AbilityStoredMetric,
  type AbilityMetricOption,
  type AbilityModel,
  type AbilityModelInput,
  type AbilityModelsPayload,
  type AbilityResult,
} from '../../shared/ability-model.ts';
import {
  testMeasurementSides,
  testTemplateFieldKey,
} from '../../shared/test-template.ts';
import { requireAuth, requireRole } from '../core/auth.ts';
import { isValidIsoDate } from '../core/date-utils.ts';
import { db } from '../core/db.ts';
import { logger } from '../core/logger.ts';
import {
  accessibleAthleteIds,
  accessibleTeams,
  accountPermissions,
  hasAthleteAccess,
  permissionsAllowProjectTeam,
} from '../core/permissions.ts';
import { wasLegacySpecialMetric } from '../data-import/test-template-store.ts';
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
    kind: z.enum(['fitness','special']).optional(),
    profile: z.literal('1').optional(),
    comparison: z.literal('1').optional(),
    personal: z.literal('1').optional(),
    teamId: idSchema.optional(),
  })
  .refine(({ from, to }) => from <= to);
const modelSchema = z.strictObject({
  gender: z.enum(['男','女']).nullish(),
  event: z.string().trim().min(1).max(120).nullish(),
  ergLevel: z.enum(ERGOMETER_LEVELS.map(level => level.code)).optional(),
  kind: z.enum(['fitness', 'special']).optional(),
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
              standard: z.number().finite().positive().optional(),
              expectedRevision: z.number().int().nonnegative().optional(),
              standardToken: z.string().regex(/^[a-f0-9]{64}$/).optional(),
            })
          )
          .max(30)
          .refine((metrics) => new Set(metrics.map(abilityMetricKey)).size === metrics.length),
      })
    )
    .min(1)
    .max(20)
    .refine((dimensions) => dimensions.some(({ metrics }) => metrics.length > 0)),
});
const numericId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const revisionSchema = z.strictObject({ id: modelId.optional(), revision: numericId.optional() });
const pairedRevision = ({ id, revision }: { id?: string; revision?: number }) =>
  Boolean(id) === Boolean(revision);
const saveSchema = modelSchema.extend(revisionSchema.shape).refine(pairedRevision)
  .refine(({ dimensions }) => dimensions.every(d => d.metrics.every(m =>
    m.standard == null && m.expectedRevision == null && !m.standardToken)));
const athleteSaveSchema = modelSchema
  .extend({ ...revisionSchema.shape, teamId: numericId,
    additions: z.array(z.strictObject({
      code: z.string().regex(/^inline:[0-9]+$/),
      label: z.string().trim().min(1).max(80),
      unit: z.string().trim().min(1).max(24),
      direction: z.enum(['higher_better','lower_better']),
      standard: z.number().finite().positive().optional(),
    })).min(1).max(600).optional(),
  })
  .refine(pairedRevision);
const deleteSchema = z.strictObject({ teamId: numericId, id: modelId, revision: numericId });
const copySchema = modelSchema.pick({ name: true, gender: true, event: true }).extend({
  teamId: numericId, revision: numericId,
});
const standardChange = z.strictObject({
  token: z.string().regex(/^[a-f0-9]{64}$/),
  expectedRevision: z.number().int().nonnegative(), value: z.number().finite().positive(),
  dimension: z.number().int().nonnegative(), metric: z.number().int().nonnegative(),
});
const standardScope = z.strictObject({ teamId: numericId, revision: numericId });
const standardSchema = standardScope.extend(standardChange.shape);
const standardsSchema = standardScope.extend({ values: z.array(standardChange).min(1).max(600) });
const scoreSchema = z.strictObject({
  teamId: numericId,
  modelKey: z.string().regex(/^[a-f0-9]{64}$/),
  date: z.string().length(10).refine(isValidIsoDate),
  scores: z.array(z.number().min(0).max(100)).min(3).max(20),
});
const scoreKey = (id: string | undefined, model: AbilityModelInput) =>
  createHash('sha256')
    .update(JSON.stringify([id ?? '', model.dimensions]))
    .digest('hex');
const syncSchema = z
  .strictObject({
    sourceTeamId: numericId,
    sourceId: modelId,
    sourceRevision: numericId,
    targets: z.array(revisionSchema.extend({ teamId: numericId }).refine(pairedRevision)).min(1),
  })
  .refine(
    ({ sourceTeamId, targets }) =>
      targets.every(({ teamId }) => teamId !== sourceTeamId) &&
      new Set(targets.map(({ teamId }) => teamId)).size === targets.length
  );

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
    SELECT a.project,a.gender,a.birth_date AS birthDate,t.id AS teamId,COALESCE(t.name,'') AS teamName,
      COALESCE(p.event_item,'') AS event,COALESCE(p.position,'') AS position,
      COALESCE(p.technical_level,'') AS level
    FROM athletes a LEFT JOIN project_teams t ON t.id=a.team_id AND t.project=a.project AND t.active=1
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
    !!athlete?.teamId &&
    editors.some((role) => role === user.role) &&
    permissionsAllowProjectTeam(accountPermissions(user.id), athlete.project, athlete.teamName);
  return { ...query.data, athleteId: id.data, athlete, canEdit };
}

function defaultModel(catalog: ReadonlyMap<string, AbilityMetricOption>): AbilityModelInput {
  return {
    name: defaultAbilityModelName,
    dimensions: defaultAbilityDimensions.map(({ name, codes }) => {
      const metric = codes
        .map((code) => catalog.get(testTemplateFieldKey({ code })))
        .find((option) => option?.allowsTarget && option.measurementMode === 'single');
      return {
        name,
        metrics: metric
          ? [
              {
                code: metric.code,
                side: 'center',
                basisMode: 'system',
                target: null,
                measurement: metric.measurement,
              },
            ]
          : [],
      };
    }),
  };
}

function resolveDraftMetric(
  input: AbilityDraftMetric,
  catalog: ReadonlyMap<string, AbilityMetricOption>,
  previous: readonly AbilityStoredMetric[]
): AbilityStoredMetric | null {
  const { savedMeasurementKey, catalogMeasurementKey, ...config } = input;
  // 输入值独立存入本队模型参考，不能改变维度快照和历史评分的键。
  delete config.standard;
  delete config.expectedRevision;
  delete config.standardToken;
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

function resolveModel(
  { name, dimensions, kind, ergLevel, gender, event }: AbilityModelInput<AbilityDraftMetric>,
  catalog: ReadonlyMap<string, AbilityMetricOption>,
  current?: AbilityModel
): AbilityModelInput | null {
  const previous = current?.dimensions.flatMap((dimension) => dimension.metrics) ?? [];
  if (current && kind && kind !== current.kind) return null;
  kind ??= current?.kind;
  if (gender === undefined) gender = current?.gender;
  if (event === undefined) event = current?.event;
  if (event && kind !== 'special') return null;
  if (!kind && !current && dimensions.length < 3) return null;
  if (ergLevel && kind !== 'special') return null;
  const resolved: AbilityModelInput['dimensions'] = [];
  for (const dimension of dimensions) {
    const metrics: AbilityStoredMetric[] = [];
    for (const input of dimension.metrics) {
      const metric = resolveDraftMetric(input, catalog, previous);
      if (!metric) return null;
      const option = catalog.get(testTemplateFieldKey(input));
      const measurement = metric.measurement ?? option?.measurement;
      if (kind && (!measurement || abilityMetricKind(measurement.testType) !== kind)) return null;
      if (!kind && option && metric.measurement === option.measurement && wasLegacySpecialMetric(option)) {
        metric.measurement = { ...option.measurement, legacySpecial: true };
      }
      metrics.push(metric);
    }
    resolved.push({ name: dimension.name, metrics });
  }
  return { name, kind, dimensions: resolved, ergLevel: ergLevel ?? current?.ergLevel, gender, event };
}

function revisionConflict(res: Response, message = '能力模型已更新，请查看最新版本后重试。') {
  return res.status(409).json({ code: 'ABILITY_REVISION_CONFLICT', message });
}

const invalidDraft = '请核对模型类型、测试指标、侧别、所选版本及评分依据。';

function registerAbilityManagementRoutes(app: Express) {
  const path = '/api/admin/ability-models';
  const admin = [requireAuth, requireRole('DMD')];
  app.get(path, ...admin, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const teams = accessibleTeams(req.authUser!);
    const summaries = db
      .prepare(
        `
      SELECT team_id AS teamId,id,name,revision,model_kind AS kind FROM athlete_ability_models
      WHERE team_id IN (SELECT value FROM json_each(?)) ORDER BY name,id
    `
      )
      .all(JSON.stringify(teams.map(({ id }) => id))) as Array<
      Pick<AbilityModel, 'id' | 'name' | 'revision'> & { teamId: number; kind: AbilityModel['kind'] | null }
    >;
    const byTeam = new Map<number, Array<Pick<AbilityModel, 'id' | 'name' | 'revision' | 'kind'>>>();
    for (const { teamId, kind, ...model } of summaries) {
      const models = byTeam.get(teamId) ?? [];
      models.push({ ...model, ...(kind && { kind }) });
      byTeam.set(teamId, models);
    }
    return res.json(teams.map((team) => ({ ...team, models: byTeam.get(team.id) ?? [] })));
  });

  app.put(`${path}/sync`, ...admin, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const parsed = syncSchema.safeParse(req.body);
    if (!parsed.success)
      return res.status(400).json({ message: '请选择有效的来源模型和目标队伍。' });
    const { sourceTeamId, sourceId, sourceRevision, targets } = parsed.data;
    const user = req.authUser!;
    db.exec('BEGIN IMMEDIATE');
    let committed = false;
    try {
      const teams = new Map(accessibleTeams(user).map((team) => [team.id, team]));
      const sourceTeam = teams.get(sourceTeamId);
      if (!sourceTeam || targets.some(({ teamId }) => !teams.has(teamId)))
        return res.status(403).json({ message: '无权管理所选队伍。' });
      if (targets.some(({ teamId }) => teams.get(teamId)?.project !== sourceTeam.project))
        return res.status(400).json({ message: '请选择与来源队伍同项目的目标队伍。' });
      const source = teamModels(sourceTeamId).find(({ id }) => id === sourceId);
      if (!source || source.revision !== sourceRevision)
        return revisionConflict(res, '来源模型已变更，请刷新后重新选择。');
      const sourceCatalog = metricCatalog({ project: sourceTeam.project, teamId: sourceTeamId });
      const batchDraft: AbilityModelInput<AbilityDraftMetric> = {
        name: source.name,
        kind: source.kind,
        gender: source.gender,
        event: source.event,
        ergLevel: source.ergLevel,
        dimensions: source.dimensions.map(({ name, metrics }) => ({
          name,
          metrics: metrics.map(({ measurement, ...input }) => {
            const resolved =
              measurement ?? resolveDraftMetric(input, sourceCatalog, [])?.measurement;
            return {
              ...input,
              catalogMeasurementKey: resolved
                ? abilityMeasurementKey(resolved)
                : legacyAbilityMeasurementKey,
            };
          }),
        })),
      };
      const updates = [];
      for (const target of targets) {
        const team = teams.get(target.teamId)!;
        const models = teamModels(team.id);
        const current = models.find(({ id }) => id === target.id);
        if (
          (target.id && (!current || current.kind !== source.kind || current.revision !== target.revision)) ||
          (!target.id && models.some(({ name, kind }) => name === source.name && kind === source.kind))
        )
          return revisionConflict(
            res,
            `「${team.name}」的目标模型已变更或已有同名模型，请刷新后重新选择。`
          );
        const draft = resolveModel(
          batchDraft,
          metricCatalog({ project: team.project, teamId: team.id })
        );
        if (!draft)
          return res
            .status(400)
            .json({ message: `「${team.name}」缺少与来源模型匹配的测试指标、侧别或有效版本。` });
        const saved = storeModel(
          team.id,
          current ? { ...draft, name: current.name } : draft,
          current
        );
        if (!saved) return revisionConflict(res);
        updates.push({ teamId: team.id, modelId: saved.id });
      }
      db.prepare('INSERT INTO audit_logs (user_id,action,entity_type,detail) VALUES (?,?,?,?)').run(
        user.id,
        'SYNC_ABILITY_MODELS',
        'athlete_ability_models',
        JSON.stringify({ sourceId, sourceTeamId, updates })
      );
      db.exec('COMMIT');
      committed = true;
      return res.json({ count: updates.length });
    } finally {
      if (!committed) db.exec('ROLLBACK');
    }
  });

  function teamScope(req: Request, res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    const id = idSchema.safeParse(req.params.teamId);
    if (!id.success) {
      res.status(400).json({ message: '请选择有效队伍。' });
      return;
    }
    const team = accessibleTeams(req.authUser!).find((item) => item.id === id.data);
    if (!team) {
      res.status(403).json({ message: '无权管理所选队伍。' });
      return;
    }
    return { teamId: team.id, project: team.project };
  }

  app.get(`${path}/:teamId`, ...admin, (req, res) => {
    const team = teamScope(req, res);
    if (team)
      return res.json({
        models: teamModels(team.teamId),
        catalog: [...metricCatalog(team).values()],
      });
  });
  app.put(`${path}/:teamId`, ...admin, (req, res) => {
    const team = teamScope(req, res);
    if (!team) return;
    const parsed = saveSchema.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ message: '请填写模型名称，配置至少三个维度及一项指标，并核对重复指标和目标值。' });
    const { id, revision } = parsed.data;
    const current = id ? teamModels(team.teamId).find((model) => model.id === id) : undefined;
    if (id && (!current || current.revision !== revision)) return revisionConflict(res);
    const draft = resolveModel(parsed.data, metricCatalog(team), current);
    if (!draft) return res.status(400).json({ message: invalidDraft });
    const saved = storeModel(team.teamId, draft, current);
    return saved ? res.json(saved) : revisionConflict(res);
  });
}

function appliesTo(model: AbilityModelInput, athlete: AbilityAthlete) {
  return (!model.gender || model.gender === athlete.gender) &&
    (!model.event || (model.kind === 'special' && model.event === athlete.event));
}

function visibleModels(teamId: number | null, {kind, athlete}: {kind?: AbilityModel['kind']; athlete?: AbilityAthlete}) {
  if (!teamId) return [];
  const models = teamModels(teamId).filter(model => !!athlete && appliesTo(model, athlete));
  if (!kind) return models;
  const typed = models.filter(model => model.kind === kind);
  // 未分类的历史模型沿用档案体能卡片入口，各页面均可切换，不更改历史类型。
  return kind === 'fitness' ? [...typed, ...models.filter(model => !model.kind)] : typed;
}

function preferredModel(models: AbilityModel[], id: number, athlete: AbilityAthlete, from: string, to: string) {
  if (!athlete.teamId || models.length < 2) return models[0];
  const rows = readProfileRadarMeasurements(db, id, athlete.project, from, to, {
    teamId: athlete.teamId, teamName: athlete.teamName,
  }).filter(row => row.batchId && row.measurementQuality === 'valid' && abilityMetricKind(row.testType));
  const latest = rows.find(row => models.some(m => m.kind === abilityMetricKind(row.testType)));
  if (!latest) return models[0];
  const keys = new Set(rows.filter(r => r.batchId === latest.batchId).map(r =>
    JSON.stringify([r.code,r.side,r.unit,r.protocol,r.protocolVersion,r.testContext,r.testType])));
  let best = models[0], count = 0;
  for (const model of models) {
    if (model.kind !== abilityMetricKind(latest.testType)) continue;
    const matches = new Set<string>();
    for (const metric of model.dimensions.flatMap(d => d.metrics)) {
      const m = metric.measurement;
      if (!m) continue;
      const key = JSON.stringify([metric.code,metric.side,m.unit,m.protocol,m.protocolVersion,m.testContext,m.testType]);
      if (keys.has(key)) matches.add(key);
    }
    if (matches.size > count) {
      count = matches.size;
      best = model;
    }
  }
  return best;
}

// 只比较本次请求已获授权的适用模型。评分、参考值和导入批次都不能替代实测。
function preferredMeasuredModel(
  models: AbilityModel[],
  teamDefault: AbilityModel | undefined,
  evaluate: (model: AbilityModel) => AbilityResult,
  savedProfileModel: () => AbilityModel | undefined
) {
  if (models.length < 2) return models[0];
  const candidates = teamDefault ? [teamDefault, ...models.filter(m => m !== teamDefault)] : models;
  let best: AbilityModel | undefined;
  let latest = '', count = 0;
  for (const model of candidates) {
    const metrics = evaluate(model).dimensions.flatMap(d => d.metrics)
      .filter(metric => metric.value !== null && metric.date);
    if (!metrics.length) continue;
    if (model === teamDefault) return model;
    const date = metrics.reduce((last, m) => m.date! > last ? m.date! : last, '');
    const matched = new Set(metrics.map(abilityMetricKey)).size;
    if (date > latest || (date === latest && matched > count)) {
      best = model;
      latest = date;
      count = matched;
    }
  }
  return best ?? savedProfileModel() ?? teamDefault ?? models[0];
}

export function registerAbilityModelRoutes(app: Express) {
  registerAbilityManagementRoutes(app);
  const path = '/api/athletes/:id/ability-models';
  app.put(`${path}/default`, requireAuth, (req, res) => {
    const s = scope(req, res);
    if (!s) return;
    if (!s.canEdit || !s.athlete?.teamId || s.athlete.teamId !== s.teamId)
      return res.status(403).json({message:'无权配置该队伍默认模型。'});
    const body = z.strictObject({ id: modelId.nullable() }).safeParse(req.body);
    if (!s.kind || !body.success) return res.status(400).json({message:'请选择测试类型和模型。'});
    const id = body.data.id;
    const applicable = visibleModels(s.teamId, s);
    if (id && !applicable.some(model => model.id === id))
      return res.status(404).json({message:'当前队伍或分组没有该类型的模型。'});
    if (id === null) {
      db.prepare(`DELETE FROM team_ability_defaults WHERE team_id=? AND kind=? AND
        model_id IN (SELECT value FROM json_each(?))`).run(s.teamId,s.kind,JSON.stringify(applicable.map(m=>m.id)));
    } else {
      const result = db.prepare(`INSERT INTO team_ability_defaults(team_id,kind,model_id)
        SELECT team_id,?,id FROM athlete_ability_models
        WHERE team_id=? AND id=? AND COALESCE(model_kind,'fitness')=?
        ON CONFLICT(team_id,kind) DO UPDATE SET model_id=excluded.model_id`).run(s.kind,s.teamId,id,s.kind);
      if (!result.changes) return res.status(404).json({message:'当前队伍没有该类型的模型。'});
    }
    return res.json({message:'队伍默认模型已更新。'});
  });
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
    const models = visibleModels(s.athlete.teamId, s);
    const defaultId = s.kind && s.athlete.teamId
      ? db.prepare('SELECT model_id FROM team_ability_defaults WHERE team_id=? AND kind=?')
          .get(s.athlete.teamId, s.kind)?.model_id as string | undefined
      : undefined;
    const teamDefault = models.find(m => m.id === defaultId);
    const teamDefaultId = teamDefault?.id;
    const personal = !!s.personal || !!s.profile;
    const athlete = s.athlete;
    const catalog = metricCatalog(athlete);
    // 复用实际展示的计算结果，确保单位、试次、协议及来源过滤与雷达图完全一致。
    const resultsByModel = new Map<string, AbilityResult>();
    const evaluate = (model: AbilityModel) => {
      const cached = resultsByModel.get(model.id);
      if (cached) return cached;
      const result = evaluateAbilityModel(db, s.athleteId, athlete, s.from, s.to, model, catalog);
      resultsByModel.set(model.id, result);
      return result;
    };
    const savedProfileModel = () => {
      if (!s.profile) return undefined;
      const keys = new Map(models.map(model => [scoreKey(model.id, model), model]));
      const row = db.prepare(`SELECT model_key FROM athlete_ability_scores
        WHERE athlete_id=? AND team_id=? AND test_date BETWEEN ? AND ?
          AND model_key IN (SELECT value FROM json_each(?))
        ORDER BY test_date DESC, model_key LIMIT 1`)
        .get(s.athleteId, athlete.teamId, s.from, s.to, JSON.stringify([...keys.keys()]));
      return row && keys.get(String(row.model_key));
    };
    const selected = s.modelId ? models.find(model => model.id === s.modelId)
      : personal && s.kind ? preferredMeasuredModel(models, teamDefault, evaluate, savedProfileModel)
      : teamDefault ?? (s.comparison && !personal ? models[0]
        : preferredModel(models, s.athleteId, athlete, s.from, s.to));
    if (s.modelId && !selected)
      return res.status(404).json({ message: '当前队伍没有该能力模型。' });
    const context = {
      models, teamDefaultId, gender: s.athlete.gender, event: s.athlete.event,
      project: s.athlete.project, teamId: s.athlete.teamId, canEdit: s.canEdit,
      canEditStandards: s.canEdit && canEditPhysicalChampionValues(req.authUser!.role,
        accountPermissions(req.authUser!.id), s.athlete.project),
      catalog: s.canEdit ? [...catalog.values()] : [],
    };
    if (s.kind && !selected && !(s.profile && s.kind === 'fitness')) return res.json({
      ...context, selectedId:null, result:null,
    } satisfies AbilityModelsPayload);
    const displayed = selected ?? defaultModel(catalog);
    const modelKey = scoreKey(selected?.id, displayed);
    const recorded = db
      .prepare(
        `SELECT test_date AS date, scores_json AS scores FROM athlete_ability_scores
      WHERE athlete_id=? AND team_id=? AND model_key=? AND test_date BETWEEN ? AND ?
      ORDER BY test_date DESC LIMIT 2`
      )
      .all(s.athleteId, s.athlete.teamId, modelKey, s.from, s.to) as Array<{
      date: string;
      scores: string;
    }>;
    // 默认模板和首次配置预览使用相同的临时范围，不授予项目参考写入标识。
    const evaluationModel = selected ?? { ...displayed, id: 'preview' };
    const evaluated = selected ? evaluate(selected)
      : evaluateAbilityModel(db, s.athleteId, athlete, s.from, s.to, evaluationModel, catalog);
    let comparison: AbilityModelsPayload['comparison'];
    if (s.comparison && s.kind && selected && s.athlete.teamId) {
      const {project, teamId, gender, event} = s.athlete;
      // 同一项目、队伍、参考分组内每人只取一次有效实测。权限在服务器端取交集。
      const members = personal ? [] : db.prepare(`SELECT a.id,a.project,a.gender,a.birth_date AS birthDate,
        a.team_id AS teamId,t.name AS teamName,COALESCE(p.event_item,'') AS event,
        COALESCE(p.position,'') AS position,COALESCE(p.technical_level,'') AS level
        FROM athletes a JOIN project_teams t ON t.id=a.team_id AND t.project=a.project AND t.active=1
        LEFT JOIN athlete_profiles p ON p.athlete_id=a.id
        WHERE a.active=1 AND a.project=? AND a.team_id=? AND a.gender IS ?
          AND (?='fitness' OR COALESCE(p.event_item,'')=?)
          AND a.id IN (SELECT value FROM json_each(?))`).all(project,teamId,gender ?? null,s.kind,event,
            JSON.stringify(accessibleAthleteIds(req.authUser!))) as Array<AbilityAthlete & {id:number}>;
      const results = personal ? [evaluated] : members.map(member => member.id === s.athleteId ? evaluated :
        evaluateAbilityModel(db, member.id, member, s.from, s.to, selected, catalog));
      comparison = evaluated.dimensions.flatMap((axis, dimension) => axis.metrics.map((item,metric) => {
        const definition = selected.dimensions[dimension].metrics[metric];
        const direction = definition.measurement?.direction ?? catalog.get(testTemplateFieldKey(definition))?.measurement.direction;
        const samples = results.map(row => row.dimensions[dimension].metrics[metric]);
        const compatible = samples.every(sample => sample.standard?.unit === item.standard?.unit
          && sample.standard?.token === item.standard?.token);
        const unit = compatible ? item.standard?.unit ?? item.unit : item.unit;
        const canSetStandard = context.canEditStandards && compatible && !!item.standard?.token &&
          !!definition.measurement && !!direction && direction !== 'neutral';
        const mixed = !compatible || samples.some(sample => sample.standard?.value !== item.standard?.value ||
          sample.standard?.scope !== item.standard?.scope || sample.standard?.unit !== item.standard?.unit);
        const standard = mixed ? null : item.standard?.value ?? null;
        const values = samples.flatMap(sample => {
          const value = unit === sample.unit ? sample.value :
            sample.standard?.unit === unit ? sample.evaluatedValue : null;
          return value === null ? [] : [value];
        });
        const average = values.length ? values.reduce((a,b) => a+b,0) / values.length : null;
        const percent = average !== null && average >= 0 && standard !== null && direction && direction !== 'neutral'
          ? buildRadarComparison(direction, average, standard).achievedPercent : null;
        return {dimension,metric,label:item.label,unit,standard,average,percent,sampleCount:values.length,mixed,
          date: personal ? item.date : null, direction, canSetStandard};
      }));
    }
    const measured = evaluated.dimensions.some(d => d.metrics.some(m => m.value !== null));
    const result = recorded.length && (!s.kind || (s.profile && !measured))
      ? {
          dimensions: displayed.dimensions.map(({ name }, index) => ({
            name,
            score: (JSON.parse(recorded[0].scores) as number[])[index],
            metrics: evaluated.dimensions[index].metrics,
            validCount: 0,
          })),
          beforeDimensions: displayed.dimensions.map(({ name }, index) => ({
            name,
            score: recorded[1] ? (JSON.parse(recorded[1].scores) as number[])[index] : null,
            metrics: [],
            validCount: 0,
          })),
          scoreDates: { current: recorded[0].date, previous: recorded[1]?.date },
        }
      : evaluated;
    return res.json({
      ...context, comparison,
      modelKey: s.canEdit ? modelKey : undefined,
      historicalScores: s.profile && measured && recorded.length
        ? recorded.map(row => ({date:row.date,scores:JSON.parse(row.scores)})) : undefined,
      defaultModel: selected ? undefined : displayed,
      result,
      selectedId: selected?.id ?? null,
    } satisfies AbilityModelsPayload);
  });
  function updateStandards(req: Request, res: Response, batch: boolean) {
    const parsed = (batch ? standardsSchema : standardSchema).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: '请核对模型和参考数值。' });
    const body = parsed.data;
    const values = 'values' in body ? body.values : [body];
    db.exec('BEGIN IMMEDIATE');
    try {
      const s = scope(req, res);
      if (!s) return;
      const user = req.authUser!;
      if (!s.canEdit || !s.athlete || s.athlete.teamId !== body.teamId ||
          !canEditPhysicalChampionValues(user.role, accountPermissions(user.id), s.athlete.project))
        return res.status(403).json({ message: '无权修改该队伍冠军标准。' });
      const model = visibleModels(body.teamId, s).find(m => m.id === s.modelId);
      if (!model || model.revision !== body.revision) return revisionConflict(res);
      saveModelStandards(db, user.id, s.athleteId, s.athlete, model, s.from, s.to,
        metricCatalog(s.athlete), values);
      db.exec('COMMIT');
      return res.json({ message: '本队冠军标准已保存。' });
    } catch (error) {
      if (error instanceof ImportRequestError) return res.status(error.status).json({message:error.message});
      logger.error('ability standards save failed');
      return res.status(500).json({message:'冠军标准保存失败，请重试。'});
    } finally {
      if (db.isTransaction) db.exec('ROLLBACK');
    }
  }
  app.put(`${path}/standard`, requireAuth, requireRole(...editors), (req,res) => updateStandards(req,res,false));
  app.put(`${path}/standards`, requireAuth, requireRole(...editors), (req,res) => updateStandards(req,res,true));
  app.post(`${path}/copy`, requireAuth, requireRole(...editors), (req, res) => {
    const parsed = copySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({message:'请核对副本名称和适用范围。'});
    const { teamId, revision, name, gender, event } = parsed.data;
    db.exec('BEGIN IMMEDIATE');
    try {
      const s = scope(req, res);
      if (!s) return;
      if (!s.canEdit || !s.athlete || s.athlete.teamId !== teamId ||
          !canEditPhysicalChampionValues(req.authUser!.role, accountPermissions(req.authUser!.id), s.athlete.project))
        return res.status(403).json({message:'无权复制该队伍模型。'});
      const source = visibleModels(teamId, s).find(m => m.id === s.modelId);
      if (!source || source.revision !== revision) return revisionConflict(res);
      const draft = {
        name, kind: source.kind, dimensions: source.dimensions, ergLevel: source.ergLevel,
        gender: gender === undefined ? source.gender : gender,
        event: event === undefined ? source.event : event,
      };
      if (!appliesTo(draft, s.athlete))
        return res.status(400).json({message:'请选择与当前分组一致的性别和小项。'});
      const copy = storeModel(teamId, draft);
      if (!copy) return revisionConflict(res);
      const count = copyModelStandards(db, s.athlete.project, teamId, source, copy);
      db.prepare('INSERT INTO audit_logs(user_id,action,entity_type,detail) VALUES(?,?,?,?)')
        .run(req.authUser!.id,'COPY_ABILITY_MODEL','athlete_ability_models',JSON.stringify({
          teamId, sourceId:source.id, revision, modelId:copy.id, gender:copy.gender, event:copy.event, count,
        }));
      db.exec('COMMIT');
      return res.json(copy);
    } catch {
      logger.error('ability model copy failed');
      return res.status(500).json({message:'复制模型失败，请重试。'});
    } finally {
      if (db.isTransaction) db.exec('ROLLBACK');
    }
  });
  const entryPath = `${path}/results/:date/:attempt`;
  const entrySchema = z.strictObject({
    token: z.string().regex(/^[a-f0-9]{64}$/),
    changes: z.array(z.strictObject({key:z.string().min(1),value:z.number().finite()})).min(1).max(600)
      .refine(rows => new Set(rows.map(row => row.key)).size === rows.length),
  });
  function results(req: Request, res: Response) {
    const write = req.method === 'PUT';
    const date = String(req.params.date);
    const attempt = idSchema.safeParse(req.params.attempt);
    if (!attempt.success || attempt.data>10000 || !isValidIsoDate(date))
      return res.status(400).json({message:'请核对测试日期和试次。'});
    res.setHeader('Cache-Control','no-store');
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const s = scope(req,res);
      if (!s) return;
      if (!s.canEdit || !s.athlete || !s.teamId) return res.status(403).json({message:'无权维护该运动员的测试结果。'});
      if (!s.kind || date<s.from || date>s.to) return res.status(400).json({message:'请选择测试类型及周期内的日期。'});
      const models = visibleModels(s.teamId,s);
      const selected = models.find(m=>m.id===s.modelId);
      if (!selected && (s.modelId || models.length || s.kind!=='fitness' || !s.profile)) return revisionConflict(res);
      const catalog = metricCatalog(s.athlete);
      const model = selected ?? defaultModel(catalog);
      const prepared = prepareAbilityEntry(s.athleteId,s.athlete,model,catalog,date,attempt.data,
        scoreKey(selected?.id,model),req.authUser!.id);
      if (!write) return res.json(prepared.entry);
      const parsed = entrySchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({message:'请填写有效且不重复的测试结果。'});
      if (parsed.data.token !== prepared.entry.token) return revisionConflict(res,'模型或当日测试结果已更新，请重新打开后核对。');
      const issue = prepared.save(parsed.data.changes);
      if (issue) return res.status(400).json({message:issue});
      db.prepare(`INSERT INTO audit_logs(user_id,action,entity_type,entity_id,detail)
        VALUES(?,'SAVE_ABILITY_RESULTS','athlete',?,?)`).run(req.authUser!.id,s.athleteId,
          JSON.stringify({date,attempt:attempt.data,teamId:s.teamId,modelId:s.modelId,kind:s.kind,count:parsed.data.changes.length}));
      db.exec('COMMIT');
      return res.json({message:'测试结果已保存。'});
    } catch {
      logger.error('ability results failed');
      return res.status(500).json({message:'测试结果处理失败，请重试。'});
    } finally {
      if (db.isTransaction) db.exec('ROLLBACK');
    }
  }
  app.get(entryPath,requireAuth,requireRole(...editors),results);
  app.put(entryPath,requireAuth,requireRole(...editors),results);
  app.put(`${path}/scores`, requireAuth, requireRole(...editors), (req, res) => {
    const body = scoreSchema.safeParse(req.body);
    if (!body.success)
      return res.status(400).json({ message: '请填写测试日期及 0–100 分的维度评分。' });
    const { teamId, modelKey, date, scores } = body.data;
    db.exec('BEGIN IMMEDIATE');
    try {
      const s = scope(req, res);
      if (!s) return;
      if (!s.athlete || !s.canEdit)
        return res.status(403).json({ message: '无权录入该运动员的评分。' });
      if (s.athlete.teamId !== teamId)
        return res.status(409).json({ message: '运动员队伍已变更。' });
      const models = visibleModels(teamId, s);
      const selected = s.modelId ? models.find(({ id }) => id === s.modelId)
        : preferredModel(models, s.athleteId, s.athlete, s.from, s.to);
      if (s.modelId && !selected) return revisionConflict(res);
      const model = selected ?? defaultModel(metricCatalog(s.athlete));
      if (scoreKey(selected?.id, model) !== modelKey) return revisionConflict(res);
      if (scores.length !== model.dimensions.length || date < s.from || date > s.to)
        return res.status(400).json({ message: '请选择当前周期内的日期，并填写所有维度。' });
      db.prepare(
        `INSERT INTO athlete_ability_scores (athlete_id,team_id,model_key,test_date,scores_json,user_id)
        VALUES (?,?,?,?,?,?) ON CONFLICT (athlete_id,team_id,model_key,test_date) DO UPDATE SET
        scores_json=excluded.scores_json,user_id=excluded.user_id,updated_at=CURRENT_TIMESTAMP`
      ).run(s.athleteId, teamId, modelKey, date, JSON.stringify(scores), req.authUser!.id);
      db.exec('COMMIT');
      return res.json({ message: '评分已保存。' });
    } catch {
      logger.error('ability scores save failed');
      return res.status(500).json({ message: '评分保存失败，请重试。' });
    } finally {
      if (db.isTransaction) db.exec('ROLLBACK');
    }
  });
  app.post(path, requireAuth, requireRole(...editors), (req, res) => write(req, res, false));
  app.put(path, requireAuth, requireRole(...editors), (req, res) => write(req, res, true));
  app.delete(path, requireAuth, requireRole(...editors), (req, res) => {
    const parsed = deleteSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: '请选择有效的队伍能力模型。' });
    const { id, teamId, revision } = parsed.data;
    db.exec('BEGIN IMMEDIATE');
    try {
      const s = scope(req, res);
      if (!s) return;
      if (!s.canEdit || !s.athlete || s.athlete.teamId === null)
        return res.status(403).json({ message: '无权删除该运动员队伍的能力模型。' });
      if (teamId !== s.athlete.teamId)
        return res.status(409).json({ message: '运动员队伍已变更，请刷新档案后重试。' });
      if (!visibleModels(teamId, s).some(m => m.id === id))
        return res.status(404).json({ code:'ABILITY_MODEL_NOT_FOUND', message:'当前队伍没有该能力模型。' });
      const removed = db
        .prepare('DELETE FROM athlete_ability_models WHERE id=? AND team_id=? AND revision=?')
        .run(id, teamId, revision);
      if (!removed.changes) {
        const model = db
          .prepare('SELECT 1 FROM athlete_ability_models WHERE id=? AND team_id=?')
          .get(id, teamId);
        return model
          ? revisionConflict(res)
          : res.status(404).json({
              code: 'ABILITY_MODEL_NOT_FOUND',
              message: '当前队伍没有该能力模型。',
            });
      }
      db.prepare('INSERT INTO audit_logs (user_id,action,entity_type,detail) VALUES (?,?,?,?)').run(
        req.authUser!.id,
        'DELETE_ABILITY_MODEL',
        'athlete_ability_models',
        JSON.stringify({ modelId: id, teamId, revision })
      );
      db.exec('COMMIT');
      return res.setHeader('Cache-Control', 'no-store').json({ message: '能力模型已删除。' });
    } catch {
      logger.error('ability model delete failed');
      return res.status(500).json({ message: '能力模型删除失败，请重试。' });
    } finally {
      if (db.isTransaction) db.exec('ROLLBACK');
    }
  });

  function write(req: Request, res: Response, save: boolean) {
    const parsed = athleteSaveSchema.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ message: '请核对模型名称、维度、指标、单位及标准值。' });
    }
    const { id, revision } = parsed.data;
    const { additions } = parsed.data;
    const hasStandards = parsed.data.dimensions.some(d => d.metrics.some(m => m.standard !== undefined)) ||
      additions?.some(m => m.standard !== undefined);
    db.exec(save || additions || hasStandards ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const s = scope(req, res);
      if (!s) return;
      if (!s.athlete || s.athlete.teamId === null || !s.canEdit)
        return res.status(403).json({ message: '无权配置该运动员队伍的能力模型。' });
      const teamId = s.athlete.teamId;
      if (parsed.data.teamId !== teamId)
        return res.status(409).json({ message: '运动员队伍已变更，请刷新档案后重试。' });
      if (hasStandards && !canEditPhysicalChampionValues(req.authUser!.role,
        accountPermissions(req.authUser!.id), s.athlete.project))
        return res.status(403).json({message:'无权维护该队伍的冠军标准。'});
      if (additions) {
        const user = req.authUser!;
        const { project,teamName } = s.athlete;
        const access = dataImportScope(user,project);
        if (!access.allowed || !access.allowedTeams.has(teamName))
          return res.status(403).json({message:'无权新增该队伍测试指标。'});
      }
      const current = id ? visibleModels(teamId, s).find((model) => model.id === id) : undefined;
      if (id && !current) return res.status(404).json({ message: '当前队伍或分组没有该能力模型。' });
      if (current && current.revision !== revision) return revisionConflict(res);
      parsed.data.kind ??= current?.kind;
      const linked = additions ? attachMetrics(s.athlete,parsed.data,additions) : undefined;
      const catalog = linked?.catalog ?? metricCatalog(s.athlete);
      const draft = resolveModel(parsed.data, catalog, current);
      if (!draft || (s.kind && (draft.kind ?? 'fitness') !== s.kind))
        return res.status(400).json({ message: invalidDraft });
      if (!appliesTo(draft, s.athlete))
        return res.status(400).json({ message: '请选择与当前分组一致的性别和小项。' });
      const model = save ? storeModel(teamId, draft, current)
        : { ...draft, id: current?.id ?? 'preview', revision: current?.revision ?? 0 };
      if (!model) return revisionConflict(res);
      const changes: ModelStandardChange[] = [];
      parsed.data.dimensions.forEach((axis, dimension) => axis.metrics.forEach((item, metric) => {
        const added = !item.projectId && item.side === 'center' ? linked?.standards.get(item.code) : undefined;
        if (item.standard !== undefined && added !== undefined && item.standard !== added)
          throw new ImportRequestError('同一指标的冠军标准不能冲突。', 400);
        const value = item.standard ?? added;
        if (value !== undefined) changes.push({
          dimension, metric, value, token: item.standardToken,
          expectedRevision:item.expectedRevision ?? 0,
        });
      }));
      saveModelStandards(db, req.authUser!.id, s.athleteId, s.athlete, model, s.from, s.to,
        catalog, changes);
      res.setHeader('Cache-Control', 'no-store');
      if (!save)
        return res.json(evaluateAbilityModel(db, s.athleteId, s.athlete, s.from, s.to, model, catalog));
      if (linked)
        db.prepare('INSERT INTO audit_logs(user_id,action,entity_type,detail) VALUES(?,?,?,?)')
          .run(req.authUser!.id,'ADD_ABILITY_METRICS','athlete_ability_models',JSON.stringify({
            teamId,modelId:model.id,kind:draft.kind ?? 'fitness',standards:[...linked.standards.keys()],
          }));
      db.exec('COMMIT');
      return res.json(model);
    } catch (error) {
      if (error instanceof ImportRequestError || error instanceof MetricDefinitionError)
        return res.status(error.status).json({message:error.message});
      logger.error('ability model write failed');
      return res.status(500).json({message:'能力模型保存失败，请重试。'});
    } finally {
      if (db.isTransaction) db.exec('ROLLBACK');
    }
  }
}
