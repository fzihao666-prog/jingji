import type { DatabaseSync } from 'node:sqlite';
import {
  abilityMeasurementKey,
  abilityMetricKind,
  type AbilityMetricOption,
  type AbilityModel,
  type AbilityStandardChange,
} from '../../shared/ability-model.ts';
import { testTemplateFieldKey } from '../../shared/test-template.ts';
import { ImportRequestError } from '../data-import/import-request-error.ts';
import { evaluateAbilityModel, type AbilityAthlete } from './ability-model-service.ts';
import { abilityStandard } from './ability-standards.ts';
import { readPhysicalReferences } from './physical-champion-service.ts';

export type ModelStandardChange = Omit<AbilityStandardChange, 'token'> & {
  /** 直接新增指标时没有旧版本；表格提交必须带令牌。 */
  token?: string;
};

/** 调用方持有写事务。先核对整批口径、修订与重复指标，再写入参考及审计。 */
export function saveModelStandards(
  db: DatabaseSync,
  actorId: number,
  athleteId: number,
  athlete: AbilityAthlete,
  model: AbilityModel,
  from: string,
  to: string,
  catalog: Map<string, AbilityMetricOption>,
  changes: ModelStandardChange[]
) {
  if (!changes.length) return;
  const { project, teamId } = athlete;
  const refs = readPhysicalReferences(db, project);
  const evaluated = evaluateAbilityModel(db, athleteId, athlete, from, to, model, catalog);
  const updates = new Map<string, { value: number; previous: number | null; revision: number }>();
  for (const change of changes) {
    const { dimension, metric, value, expectedRevision, token } = change;
    const input = model.dimensions[dimension]?.metrics[metric];
    const snapshot = input?.measurement;
    const live = input && catalog.get(testTemplateFieldKey(input));
    if (
      !live ||
      !snapshot ||
      abilityMeasurementKey(live.measurement) !== abilityMeasurementKey(snapshot) ||
      abilityMetricKind(live.measurement.testType) !== (model.kind ?? 'fitness')
    ) {
      throw new ImportRequestError('测试指标或测量口径已更新，请刷新后重试。', 409);
    }
    const result = evaluated.dimensions[dimension].metrics[metric];
    const date = result.date ?? to;
    const { identity, display } = abilityStandard(
      db,
      athleteId,
      athlete,
      model,
      input,
      snapshot,
      date,
      refs
    );
    if (
      !identity ||
      !display.token ||
      result.standard?.token !== display.token ||
      (token && display.token !== token) ||
      display.revision !== expectedRevision
    ) {
      throw new ImportRequestError('冠军标准或适用分组已更新，请重新加载。', 409);
    }
    if (!Number.isFinite(value) || value <= 0)
      throw new ImportRequestError('冠军标准必须为正数。', 400);
    if (updates.has(identity) && updates.get(identity)?.value !== value)
      throw new ImportRequestError('同一测试指标的冠军值不能冲突。', 400);
    updates.set(identity, {
      value,
      previous: result.standard.value,
      revision: expectedRevision + 1,
    });
  }
  const save =
    db.prepare(`INSERT INTO ability_test_references(project,identity_key,value_num) VALUES(?,?,?)
    ON CONFLICT(project,identity_key) DO UPDATE SET value_num=excluded.value_num,revision=revision+1`);
  const audit = db.prepare(
    'INSERT INTO audit_logs(user_id,action,entity_type,detail) VALUES(?,?,?,?)'
  );
  for (const [identity, update] of updates) {
    save.run(project, identity, update.value);
    audit.run(
      actorId,
      'SAVE_TEST_REFERENCE',
      'ability_test_references',
      JSON.stringify({ project, teamId, modelId: model.id, identity, ...update })
    );
  }
}

/** 仅复制该队原模型下的手填标准，保留原适用分组，不复制实测、历史评分或默认标记。 */
export function copyModelStandards(
  db: DatabaseSync,
  project: string,
  teamId: number,
  source: AbilityModel,
  copy: AbilityModel
) {
  const rows = db
    .prepare(
      `SELECT identity_key,value_num FROM ability_test_references
    WHERE project=? AND CASE WHEN json_valid(identity_key) THEN
      json_extract(identity_key,'$[0]')='team-model' AND json_extract(identity_key,'$[1]')=?
      AND json_extract(identity_key,'$[2]')=? END`
    )
    .all(project, teamId, source.id);
  const insert = db.prepare(
    'INSERT INTO ability_test_references(project,identity_key,value_num) VALUES(?,?,?)'
  );
  let count = 0;
  for (const row of rows) {
    const key = JSON.parse(String(row.identity_key)) as unknown[];
    if (
      (source.gender && key[4] !== source.gender) ||
      (source.event && key[5] !== source.event) ||
      (copy.gender && key[4] !== copy.gender) ||
      (copy.event && key[5] !== copy.event)
    )
      continue;
    key[2] = copy.id;
    insert.run(project, JSON.stringify(key), row.value_num);
    count++;
  }
  return count;
}
