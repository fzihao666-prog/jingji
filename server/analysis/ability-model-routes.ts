import { createHash, randomUUID } from 'node:crypto';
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
  resolveTestTemplateField,
  testMeasurementSides,
  testTemplateBodyField,
  testTemplateFieldKey,
  testTemplateMetricContext,
} from '../../shared/test-template.ts';
import { requireAuth, requireRole } from '../core/auth.ts';
import { isValidIsoDate } from '../core/date-utils.ts';
import { db } from '../core/db.ts';
import { logger } from '../core/logger.ts';
import {
  accessibleTeams,
  accountPermissions,
  hasAthleteAccess,
  permissionsAllowProjectTeam,
} from '../core/permissions.ts';
import { testTemplateCatalog, testTemplateGroups, wasLegacySpecialMetric } from '../data-import/test-template-store.ts';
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
    .min(3)
    .max(20)
    .refine((dimensions) => dimensions.some(({ metrics }) => metrics.length > 0)),
});
const numericId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const revisionSchema = z.strictObject({ id: modelId.optional(), revision: numericId.optional() });
const pairedRevision = ({ id, revision }: { id?: string; revision?: number }) =>
  Boolean(id) === Boolean(revision);
const saveSchema = modelSchema.extend(revisionSchema.shape).refine(pairedRevision);
const athleteSaveSchema = modelSchema
  .extend({ ...revisionSchema.shape, teamId: numericId })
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

function metricCatalog({ project, teamId }: Pick<AbilityAthlete, 'project' | 'teamId'>) {
  const negativeMetrics = new Set(
    db
      .prepare('SELECT code FROM metric_definitions WHERE minimum<0')
      .all()
      .map((row) => String(row.code))
  );
  const base = testTemplateCatalog(db, project, undefined, teamId ?? undefined);
  const byCode = new Map(base.map((metric) => [metric.code, metric]));
  const groups = testTemplateGroups(db, project, base, teamId ?? undefined, true);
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
            protocol: metric.code === 'body_fat_pct' ? '' : metric.protocol,
            protocolVersion: metric.code === 'body_fat_pct' ? '' : metric.protocolVersion,
            testType: testTemplateBodyField(metric.code) ? '身体测量' : metric.testType,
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

function teamModels(teamId: number): AbilityModel[] {
  return db
    .prepare(
      `
    SELECT id,name,model_kind AS kind,erg_level AS ergLevel,dimensions_json AS dimensions,revision FROM athlete_ability_models
    WHERE team_id=? ORDER BY name,id
  `
    )
    .all(teamId)
    .map((row) => ({
      id: String(row.id),
      kind: (row.kind ?? undefined) as AbilityModel['kind'],
      ergLevel: (row.ergLevel ?? undefined) as AbilityModel['ergLevel'],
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

function resolveModel(
  { name, dimensions, kind, ergLevel }: AbilityModelInput<AbilityDraftMetric>,
  catalog: ReadonlyMap<string, AbilityMetricOption>,
  current?: AbilityModel
): AbilityModelInput | null {
  const previous = current?.dimensions.flatMap((dimension) => dimension.metrics) ?? [];
  if (current && kind && kind !== current.kind) return null;
  kind ??= current?.kind;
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

function storeModel(
  teamId: number,
  draft: AbilityModelInput,
  current?: AbilityModel
): AbilityModel | null {
  const dimensions = JSON.stringify(draft.dimensions);
  if (current) {
    const update = db
      .prepare(
        `
      UPDATE athlete_ability_models SET name=?,dimensions_json=?,erg_level=?,revision=revision+1
      WHERE id=? AND team_id=? AND revision=?
    `
      )
      .run(draft.name, dimensions, draft.ergLevel ?? null, current.id, teamId, current.revision);
    return update.changes ? { ...draft, id: current.id, revision: current.revision + 1 } : null;
  }
  const id = randomUUID();
  db.prepare(
    'INSERT INTO athlete_ability_models (id,team_id,name,dimensions_json,model_kind,erg_level) VALUES (?,?,?,?,?,?)'
  ).run(id, teamId, draft.name, dimensions, draft.kind ?? null, draft.ergLevel ?? null);
  return { ...draft, id, revision: 1 };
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

export function registerAbilityModelRoutes(app: Express) {
  registerAbilityManagementRoutes(app);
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
    const models = s.athlete.teamId === null ? [] : teamModels(s.athlete.teamId).filter(m => !s.kind || m.kind === s.kind);
    const selected = s.modelId ? models.find((model) => model.id === s.modelId) : models[0];
    if (s.modelId && !selected)
      return res.status(404).json({ message: '当前队伍没有该能力模型。' });
    const catalog = metricCatalog(s.athlete);
    if (s.kind && !selected) return res.json({ models, teamId:s.athlete.teamId, selectedId:null, result:null, canEdit:s.canEdit,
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
    const result = recorded.length && !s.kind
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
      teamId: s.athlete.teamId,
      canEditStandards: s.canEdit && canEditPhysicalChampionValues(req.authUser!.role, accountPermissions(req.authUser!.id), s.athlete.project),
      modelKey: s.canEdit ? modelKey : undefined,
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
      if (!model?.kind || model.revision !== body.revision || !input?.measurement) return revisionConflict(res);
      const { project } = s.athlete;
      const live = metricCatalog(s.athlete).get(testTemplateFieldKey(input));
      if (!live || abilityMeasurementKey(live.measurement) !== abilityMeasurementKey(input.measurement) ||
          abilityMetricKind(live.measurement.testType) !== model.kind) return revisionConflict(res);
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
      const models = teamModels(teamId);
      const selected = s.modelId ? models.find(({ id }) => id === s.modelId) : models[0];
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
        .json({ message: '请填写模型名称，配置至少三个维度及一项指标，并核对重复指标和目标值。' });
    }
    const { id, revision } = parsed.data;
    const teamId = s.athlete.teamId;
    if (parsed.data.teamId !== teamId)
      return res.status(409).json({ message: '运动员队伍已变更，请刷新档案后重试。' });
    const current = id ? teamModels(teamId).find((model) => model.id === id) : undefined;
    if (id && !current) return res.status(404).json({ message: '当前队伍没有该能力模型。' });
    if (current && current.revision !== revision) return revisionConflict(res);
    const catalog = metricCatalog(s.athlete);
    const draft = resolveModel(parsed.data, catalog, current);
    if (!draft) return res.status(400).json({ message: invalidDraft });
    res.setHeader('Cache-Control', 'no-store');
    if (!save)
      return res.json(
        evaluateAbilityModel(db, s.athleteId, s.athlete, s.from, s.to, draft, catalog)
      );
    const saved = storeModel(teamId, draft, current);
    return saved ? res.json(saved) : revisionConflict(res);
  }
}
