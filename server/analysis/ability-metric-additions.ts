import {
  abilityMeasurementKey,
  abilityMetricKey,
  abilityMetricKind,
  type AbilityMetricAddition,
  type AbilityModelDraft,
  type AbilityModelInput,
} from '../../shared/ability-model.ts';
import { isProject } from '../../shared/projects.ts';
import { db } from '../core/db.ts';
import { saveTestProject, testProjectDirectory, testProjectSchema } from '../data-import/test-project-store.ts';
import { testTemplateFieldKey } from '../../shared/test-template.ts';
import { groupNameKey } from '../data-import/test-template-store.ts';
import { ImportRequestError } from '../data-import/import-request-error.ts';
import { metricCatalog } from './ability-model-store.ts';
import type { AbilityAthlete } from './ability-model-service.ts';
import { abilityStandard } from './ability-standards.ts';
import { readPhysicalReferences } from './physical-champion-service.ts';

function metricName(name: string) {
  return groupNameKey(name).replace(/^2(?:km|公里|000m)测功仪$/, '2000米测功仪');
}

// 临时编码只在本次请求使用。保存前替换为目录中的正式编码与测量快照。
export function attachMetrics(
  athlete: Pick<AbilityAthlete, 'project' | 'teamId'>,
  draft: AbilityModelDraft,
  additions: AbilityMetricAddition[]
) {
  const { project, teamId } = athlete;
  if (!isProject(project) || !teamId) throw new ImportRequestError('请核对运动项目与队伍。', 400);
  const kind = draft.kind ?? 'fitness';
  let catalog = metricCatalog(athlete);
  const standards = new Map<string, number>();
  const aliases = new Map<string, string>();
  const inputs = draft.dimensions.flatMap((d) => d.metrics);
  for (const item of additions) {
    const rows = inputs.filter((m) => m.code === item.code);
    if (
      rows.length !== 1 ||
      rows[0].side !== 'center' ||
      rows[0].projectId ||
      (rows[0].target !== null &&
        !(kind === 'special' && rows[0].basisMode === 'team' && item.standard === undefined)) ||
      rows[0].savedMeasurementKey ||
      rows[0].catalogMeasurementKey ||
      (rows[0].target === null && rows[0].basisMode !== 'system')
    )
      throw new ImportRequestError('请核对新增测试指标。', 400);
    const { label, unit, direction } = item;
    const parsed = testProjectSchema.safeParse({
      name: label,
      category: kind,
      active: true,
      aliases: [],
      fields: [
        {
          definition: {
            label,
            unit,
            direction,
            measurementMode: 'single',
            protocol: '',
            minimum: null,
            maximum: null,
          },
        },
      ],
    });
    if (!parsed.success) throw new ImportRequestError('请核对指标名称、单位和成绩方向。', 400);
    const matches = [...catalog.values()].filter(
      (option) =>
        !option.templateProjectId &&
        abilityMetricKind(option.measurement.testType) === kind &&
        option.measurementMode === 'single' &&
        metricName(option.label) === metricName(label) &&
        option.unit === unit &&
        option.direction === direction
    );
    if (matches.length > 1)
      throw new ImportRequestError('同名指标有多个测试口径，请在已有指标中选择。', 409);
    let option = matches[0];
    if (!option) {
      const scope = { project, teamId, canManageProject: false };
      if (kind === 'special') {
        // 同名指标改单位或方向时另存测试口径，保留原项目和历史测量。
        const names = new Set(testProjectDirectory(db, scope).projects.map(p => groupNameKey(p.name)));
        if (names.has(groupNameKey(label))) {
          const suffix = ' · ' + unit + (direction === 'lower_better' ? ' 越小越好' : ' 越大越好');
          const base = label.slice(0, 72 - suffix.length) + suffix;
          let name = base;
          for (let i = 2; names.has(groupNameKey(name)); i++) name = base + ' ' + i;
          parsed.data.name = name;
        }
      }
      const saved = saveTestProject(db, scope, parsed.data);
      catalog = metricCatalog(athlete);
      option = [...catalog.values()].find(
        (m) => m.code === saved.fields[0]?.code && !m.templateProjectId
      )!;
    }
    if (
      !option ||
      abilityMetricKind(option.measurement.testType) !== kind ||
      option.unit !== unit ||
      option.direction !== direction
    )
      throw new ImportRequestError('指标类型或口径不匹配，请核对测试项目库。', 409);
    rows[0].code = option.code;
    rows[0].catalogMeasurementKey = abilityMeasurementKey(option.measurement);
    if (option.label !== label || (kind === 'special' && option.measurement.label !== label))
      aliases.set(option.code, label);
    if (item.standard !== undefined) {
      const prior = standards.get(option.code);
      if (prior !== undefined && prior !== item.standard)
        throw new ImportRequestError('同一指标的冠军标准不能冲突。', 400);
      standards.set(option.code, item.standard);
    }
  }
  for (const { metrics } of draft.dimensions) {
    if (new Set(metrics.map(abilityMetricKey)).size !== metrics.length)
      throw new ImportRequestError('同一维度已包含该测试指标。', 400);
  }
  // 复用已有编码时只调整本次模型快照的显示名，原目录和成绩保持不变。
  for (const [code, label] of aliases) {
    const key = testTemplateFieldKey({ code });
    const option = catalog.get(key)!;
    catalog.set(key, { ...option, measurement: { ...option.measurement, label } });
  }
  return { catalog, standards };
}

export function addStandards(
  athleteId: number,
  athlete: AbilityAthlete,
  model: AbilityModelInput,
  date: string,
  standards: Map<string, number>
) {
  if (!standards.size) return;
  const refs = readPhysicalReferences(db, athlete.project);
  for (const [code, value] of standards) {
    const input = model.dimensions
      .flatMap((d) => d.metrics)
      .find((m) => m.code === code && !m.projectId && m.side === 'center' && m.measurement)!;
    const { identity, display } = abilityStandard(
      db,
      athleteId,
      athlete,
      model,
      input,
      input.measurement!,
      date,
      refs
    );
    if (display.value === value && (display.physicalId || display.revision)) continue;
    if (!identity || display.revision)
      throw new ImportRequestError(
        '该指标已有标准或适用范围不明确。可留空沿用原配置，在指标明细中维护标准。',
        409
      );
    db.prepare(
      'INSERT INTO ability_test_references(project,identity_key,value_num) VALUES(?,?,?)'
    ).run(athlete.project, identity, value);
  }
}
