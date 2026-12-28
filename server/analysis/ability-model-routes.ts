import { buildRadarComparison } from '../../shared/athlete-radar-model.ts';
import { createHash } from 'node:crypto';
import { metricCatalog, teamModels, storeModel } from './ability-model-store.ts';
import { readProfileRadarMeasurements } from './profile-radar-measurements.ts';
import { prepareAbilityEntry } from './ability-result-entry.ts';
import { addStandards, attachMetrics } from './ability-metric-additions.ts';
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
import { abilityStandard } from './ability-standards.ts';
import { readPhysicalReferences } from './physical-champion-service.ts';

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
    teamId: idSchema.optional(),
  })
  .refine(({ from, to }) => from <= to);
const modelSchema = z.strictObject({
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
const saveSchema = modelSchema.extend(revisionSchema.shape).refine(pairedRevision);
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

function scope(req: Request, res: Response, athleteId = req.params.id) {
  const id = idSchema.safeParse(athleteId);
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
  { name, dimensions, kind, ergLevel }: AbilityModelInput<AbilityDraftMetric>,
  catalog: ReadonlyMap<string, AbilityMetricOption>,
  current?: AbilityModel
): AbilityModelInput | null {
  const previous = current?.dimensions.flatMap((dimension) => dimension.metrics) ?? [];
  if (current && kind && kind !== current.kind) return null;
  kind ??= current?.kind;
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
  return { name, kind, dimensions: resolved, ergLevel: ergLevel ?? current?.ergLevel };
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
    return { teamId: team.id, project: team.project, teamName: team.name };
  }

  // 小队模型属于队伍。未录入运动员时也能配置，不创建占位运动员或虚构成绩。
  const specialPath = '/api/teams/:teamId/special-models';
  app.get(specialPath, requireAuth, requireRole(...editors), (req,res) => {
    const team = teamScope(req,res);
    if (!team) return;
    return res.json({
      models: teamModels(team.teamId).filter(m => m.kind === 'special'),
      catalog: [...metricCatalog(team).values()].filter(m => m.measurement.testType === '专项测试'),
    });
  });
  app.put(specialPath, requireAuth, requireRole(...editors), (req,res) => {
    const team = teamScope(req,res);
    if (!team) return;
    const parsed = athleteSaveSchema.safeParse(req.body);
    if (!parsed.success || parsed.data.teamId !== team.teamId || parsed.data.kind !== 'special' ||
        parsed.data.additions?.some(item => item.standard !== undefined))
      return res.status(400).json({message:'请核对专项模型及小队目标。'});
    const {id,revision,additions} = parsed.data;
    const user = req.authUser!;
    const access = dataImportScope(user,team.project);
    if (!access.allowed || !access.allowedTeams.has(team.teamName))
      return res.status(403).json({message:'无权配置该队专项模型。'});
    db.exec('BEGIN IMMEDIATE');
    try {
      const current = id ? teamModels(team.teamId).find(m=>m.id===id && m.kind==='special') : undefined;
      if (id && (!current || current.revision !== revision)) return revisionConflict(res);
      const catalog = additions ? attachMetrics(team,parsed.data,additions).catalog : metricCatalog(team);
      const draft = resolveModel(parsed.data,catalog,current);
      if (!draft) return res.status(400).json({message:invalidDraft});
      const saved = storeModel(team.teamId,draft,current);
      if (!saved) return revisionConflict(res);
      db.prepare('INSERT INTO audit_logs(user_id,action,entity_type,detail) VALUES(?,?,?,?)')
        .run(user.id,'SAVE_SPECIAL_MODEL','athlete_ability_models',JSON.stringify({teamId:team.teamId,modelId:saved.id}));
      db.exec('COMMIT');
      return res.json(saved);
    } catch (error) {
      if (error instanceof ImportRequestError || error instanceof MetricDefinitionError)
        return res.status(error.status).json({message:error.message});
      logger.error('special team model write failed');
      return res.status(500).json({message:'专项模型保存失败，请重试。'});
    } finally {
      if (db.isTransaction) db.exec('ROLLBACK');
    }
  });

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

function visibleModels(teamId: number | null, {kind}: z.infer<typeof querySchema>) {
  if (!teamId) return [];
  const models = teamModels(teamId);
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
    if (id === null) {
      db.prepare('DELETE FROM team_ability_defaults WHERE team_id=? AND kind=?').run(s.teamId,s.kind);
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
    const teamDefaultId = s.kind && s.athlete.teamId
      ? db.prepare('SELECT model_id FROM team_ability_defaults WHERE team_id=? AND kind=?')
          .get(s.athlete.teamId, s.kind)?.model_id as string | undefined
      : undefined;
    const selected = s.modelId ? models.find(model => model.id === s.modelId)
      : models.find(model => model.id === teamDefaultId) ??
        (s.comparison ? models[0] : preferredModel(models, s.athleteId, s.athlete, s.from, s.to));
    if (s.modelId && !selected)
      return res.status(404).json({ message: '当前队伍没有该能力模型。' });
    const catalog = metricCatalog(s.athlete);
    if (s.kind && !selected && !(s.profile && s.kind === 'fitness')) return res.json({ models, teamId:s.athlete.teamId, selectedId:null, result:null, canEdit:s.canEdit,
      catalog:s.canEdit ? [...catalog.values()] : [] } satisfies AbilityModelsPayload);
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
    const evaluated = evaluateAbilityModel(db, s.athleteId, s.athlete, s.from, s.to, displayed, catalog);
    let comparison: AbilityModelsPayload['comparison'];
    if (s.comparison && s.kind && selected && s.athlete.teamId) {
      const {project, teamId, gender, event} = s.athlete;
      // 同一项目、队伍、参考分组内每人只取一次有效实测。权限在服务器端取交集。
      const members = db.prepare(`SELECT a.id,a.project,a.gender,a.birth_date AS birthDate,
        a.team_id AS teamId,t.name AS teamName,COALESCE(p.event_item,'') AS event,
        COALESCE(p.position,'') AS position,COALESCE(p.technical_level,'') AS level
        FROM athletes a JOIN project_teams t ON t.id=a.team_id AND t.project=a.project AND t.active=1
        LEFT JOIN athlete_profiles p ON p.athlete_id=a.id
        WHERE a.active=1 AND a.project=? AND a.team_id=? AND a.gender IS ?
          AND (?='fitness' OR COALESCE(p.event_item,'')=?)
          AND a.id IN (SELECT value FROM json_each(?))`).all(project,teamId,gender ?? null,s.kind,event,
            JSON.stringify(accessibleAthleteIds(req.authUser!))) as Array<AbilityAthlete & {id:number}>;
      const results = members.map(member => member.id === s.athleteId ? evaluated :
        evaluateAbilityModel(db, member.id, member, s.from, s.to, selected, catalog));
      comparison = evaluated.dimensions.flatMap((axis, dimension) => axis.metrics.map((item,metric) => {
        const definition = selected.dimensions[dimension].metrics[metric];
        const direction = definition.measurement?.direction ?? catalog.get(testTemplateFieldKey(definition))?.measurement.direction;
        const teamTarget = s.kind === 'special' && definition.basisMode === 'team';
        const unit = teamTarget ? item.unit : item.standard?.unit ?? item.unit;
        const samples = results.map(row => row.dimensions[dimension].metrics[metric]);
        const mixed = !teamTarget && samples.some(sample => sample.standard?.value !== item.standard?.value ||
          sample.standard?.scope !== item.standard?.scope || sample.standard?.unit !== item.standard?.unit);
        // 专项小队目标保存在模型内，不写入跨队共享的项目参考标准。
        const standard = teamTarget
          ? definition.target : mixed ? null : item.standard?.value ?? null;
        const values = samples.flatMap(sample => {
          const value = unit === sample.unit ? sample.value :
            sample.referenceUnit === unit ? sample.evaluatedValue : null;
          return value === null ? [] : [value];
        });
        const average = values.length ? values.reduce((a,b) => a+b,0) / values.length : null;
        const percent = average !== null && average >= 0 && standard !== null && direction && direction !== 'neutral'
          ? buildRadarComparison(direction, average, standard).achievedPercent : null;
        return {dimension,metric,label:item.label,unit,standard,average,percent,sampleCount:values.length,mixed};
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
      models,
      project: s.athlete.project,
      teamDefaultId, comparison,
      teamId: s.athlete.teamId,
      canEditStandards: s.canEdit && canEditPhysicalChampionValues(req.authUser!.role, accountPermissions(req.authUser!.id), s.athlete.project),
      modelKey: s.canEdit ? modelKey : undefined,
      historicalScores: s.profile && measured && recorded.length
        ? recorded.map(row => ({date:row.date,scores:JSON.parse(row.scores)})) : undefined,
      defaultModel: selected ? undefined : displayed,
      result,
      selectedId: selected?.id ?? null,
      canEdit: s.canEdit,
      catalog: s.canEdit ? [...catalog.values()] : [],
    } satisfies AbilityModelsPayload);
  });
  app.put(`${path}/standard`, requireAuth, requireRole(...editors), (req, res) => {
    const parsed = z.strictObject({
      teamId: numericId, revision: numericId, token: z.string().regex(/^[a-f0-9]{64}$/),
      expectedRevision: z.number().int().nonnegative(), value: z.number().finite().positive(),
      dimension: z.number().int().nonnegative(), metric: z.number().int().nonnegative(),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: '请核对模型和参考数值。' });
    const body = parsed.data;
    db.exec('BEGIN IMMEDIATE');
    try {
      const s = scope(req, res);
      if (!s) return;
      const user = req.authUser!;
      if (!s.canEdit || !s.athlete || s.athlete.teamId !== body.teamId ||
          !canEditPhysicalChampionValues(user.role, accountPermissions(user.id), s.athlete.project))
        return res.status(403).json({ message: '无权修改该项目标准。' });
      const model = teamModels(body.teamId).find(m => m.id === s.modelId);
      const input = model?.dimensions[body.dimension]?.metrics[body.metric];
      if (!model || model.revision !== body.revision || !input?.measurement) return revisionConflict(res);
      const { project } = s.athlete;
      const live = metricCatalog(s.athlete).get(testTemplateFieldKey(input));
      if (!live || abilityMeasurementKey(live.measurement) !== abilityMeasurementKey(input.measurement) ||
          abilityMetricKind(live.measurement.testType) !== (model.kind ?? 'fitness')) return revisionConflict(res);
      const { identity, display } = abilityStandard(db, s.athleteId, s.athlete, model, input,
        input.measurement, s.to, readPhysicalReferences(db,project));
      if (!identity || display.token !== body.token || display.revision !== body.expectedRevision)
        return revisionConflict(res, '标准或适用范围已更新，请重新加载。');
      db.prepare(`INSERT INTO ability_test_references(project,identity_key,value_num) VALUES(?,?,?)
        ON CONFLICT(project,identity_key) DO UPDATE SET value_num=excluded.value_num,revision=revision+1`)
        .run(project,identity,body.value);
      db.prepare('INSERT INTO audit_logs(user_id,action,entity_type,detail) VALUES(?,?,?,?)')
        .run(user.id,'SAVE_TEST_REFERENCE','ability_test_references',JSON.stringify({
          project,identity,previous:display.value,value:body.value,revision:body.expectedRevision+1,
        }));
      db.exec('COMMIT');
      return res.json({ message: '已保存共享参考。' });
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
  const batchPath = '/api/ability-models/batch/:date/:attempt';
  const batchSchema = z.strictObject({
    revision: numericId,
    rows: z.array(entrySchema.extend({athleteId:numericId})).min(1)
      .refine(rows=>new Set(rows.map(r=>r.athleteId)).size===rows.length),
  });
  const readBatch = z.strictObject({
    revision: numericId,
    athleteIds: z.array(numericId).min(1).refine(ids=>new Set(ids).size===ids.length),
  });
  function batchResults(req:Request,res:Response) {
    const date=String(req.params.date);
    const attempt=idSchema.safeParse(req.params.attempt);
    const query=querySchema.safeParse(req.query);
    const write=req.method==='PUT';
    const input=write ? batchSchema.safeParse(req.body) : readBatch.safeParse(req.body);
    if(!input.success || !query.success || !attempt.success || attempt.data>10000 ||
      !isValidIsoDate(date) || date<query.data.from || date>query.data.to ||
      !query.data.teamId || !query.data.kind || !query.data.modelId)
      return res.status(400).json({message:'请核对队伍、模型、运动员和测试日期。'});
    const {teamId,kind,modelId}=query.data;
    const body=input.data;
    const ids='rows' in body ? body.rows.map(r=>r.athleteId) : body.athleteIds;
    res.setHeader('Cache-Control','no-store');
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const first=scope(req,res,String(ids[0]));
      if(!first)return;
      if(!first.canEdit || !first.athlete)return res.status(403).json({message:'无权录入该队成绩。'});
      const model=visibleModels(teamId,query.data).find(m=>m.id===modelId);
      if(!model || model.revision!==body.revision)return revisionConflict(res);
      const catalog=metricCatalog(first.athlete);
      const key=scoreKey(model.id,model);
      const entries=[];
      for(const [i,id] of ids.entries()){
        const s=i===0 ? first : scope(req,res,String(id));
        if(!s)return;
        if(!s.canEdit || !s.athlete || s.athlete.project!==first.athlete.project)
          return res.status(403).json({message:'无权录入所选运动员成绩。'});
        const prepared=prepareAbilityEntry(id,s.athlete,model,catalog,date,attempt.data,key,req.authUser!.id);
        if(!('rows' in body)){
          entries.push({athleteId:id,...prepared.entry});
          continue;
        }
        const row=body.rows[i];
        if(row.token!==prepared.entry.token)return revisionConflict(res,'已有成绩发生变化，请重新打开批量录入核对。');
        const issue=prepared.save(row.changes);
        if(issue)return res.status(400).json({message:issue});
        db.prepare(`INSERT INTO audit_logs(user_id,action,entity_type,entity_id,detail)
          VALUES(?,'SAVE_ABILITY_RESULTS','athlete',?,?)`).run(req.authUser!.id,id,
          JSON.stringify({date,attempt:attempt.data,teamId,modelId,kind,count:row.changes.length}));
      }
      db.exec('COMMIT');
      return res.json(write ? {count:ids.length} : {entries});
    } catch {
      logger.error('batch ability results failed');
      return res.status(500).json({message:'本批次未保存，请重试。'});
    } finally {
      if(db.isTransaction)db.exec('ROLLBACK');
    }
  }
  app.post(batchPath,requireAuth,requireRole(...editors),batchResults);
  app.put(batchPath,requireAuth,requireRole(...editors),batchResults);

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
    const s = scope(req, res);
    if (!s) return;
    if (!s.athlete || s.athlete.teamId === null || !s.canEdit)
      return res.status(403).json({ message: '无权配置该运动员队伍的能力模型。' });
    const parsed = athleteSaveSchema.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ message: '请核对模型名称、维度、指标、单位及标准值。' });
    }
    const { id, revision } = parsed.data;
    const teamId = s.athlete.teamId;
    if (parsed.data.teamId !== teamId)
      return res.status(409).json({ message: '运动员队伍已变更，请刷新档案后重试。' });
    const { additions } = parsed.data;
    if (additions) {
      const user = req.authUser!;
      const { project,teamName } = s.athlete;
      const access = dataImportScope(user,project);
      if (!access.allowed || !access.allowedTeams.has(teamName) ||
          (additions.some(m=>m.standard!==undefined) && !canEditPhysicalChampionValues(user.role,accountPermissions(user.id),project)))
        return res.status(403).json({message:'无权新增该队伍测试指标或维护项目标准。'});
      db.exec('BEGIN IMMEDIATE');
    }
    try {
    const current = id ? teamModels(teamId).find((model) => model.id === id) : undefined;
    if (id && !current) return res.status(404).json({ message: '当前队伍没有该能力模型。' });
    if (current && current.revision !== revision) return revisionConflict(res);
    parsed.data.kind ??= current?.kind;
    const linked = additions ? attachMetrics(s.athlete,parsed.data,additions) : undefined;
    const catalog = linked?.catalog ?? metricCatalog(s.athlete);
    const draft = resolveModel(parsed.data, catalog, current);
    if (!draft) return res.status(400).json({ message: invalidDraft });
    if (linked) addStandards(s.athleteId,s.athlete,draft,s.to,linked.standards);
    res.setHeader('Cache-Control', 'no-store');
    if (!save)
      return res.json(
        evaluateAbilityModel(db, s.athleteId, s.athlete, s.from, s.to, draft, catalog)
      );
    const saved = storeModel(teamId, draft, current);
    if (saved && linked) {
      db.prepare('INSERT INTO audit_logs(user_id,action,entity_type,detail) VALUES(?,?,?,?)')
        .run(req.authUser!.id,'ADD_ABILITY_METRICS','athlete_ability_models',JSON.stringify({
          teamId,modelId:saved.id,kind:draft.kind ?? 'fitness',standards:[...linked.standards.keys()],
        }));
      db.exec('COMMIT');
    }
    return saved ? res.json(saved) : revisionConflict(res);
    } catch (error) {
      if (error instanceof ImportRequestError || error instanceof MetricDefinitionError)
        return res.status(error.status).json({message:error.message});
      logger.error('ability model write failed');
      return res.status(500).json({message:'能力模型保存失败，请重试。'});
    } finally {
      if (additions && db.isTransaction) db.exec('ROLLBACK');
    }
  }
}
