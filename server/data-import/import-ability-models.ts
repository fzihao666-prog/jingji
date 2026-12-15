import {
  abilityKindLabels,
  abilityMeasurementKey,
  abilityMetricKey,
  abilityMetricKind,
  type AbilityStoredMetric,
  type AbilityKind,
} from '../../shared/ability-model.ts';
import { testMeasurementSideLabels, type TestMeasurementSide } from '../../shared/test-template.ts';
import { metricCatalog, storeModel, teamModels } from '../analysis/ability-model-store.ts';
import { db } from '../core/db.ts';
import type { TestTemplateColumn } from './test-template-store.ts';

function signature(metric: AbilityStoredMetric) {
  return JSON.stringify([
    abilityMetricKey(metric),
    metric.measurement && abilityMeasurementKey(metric.measurement),
  ]);
}

// 只在确认导入的事务中处理实际落库的测试项，沿用下载时的测试口径。
export function ensureImportModels(
  project: string,
  entries: Map<number, TestTemplateColumn | undefined>
) {
  if (!entries.size) return [];
  const rows = db
    .prepare(
      `SELECT m.id, a.team_id AS teamId, m.metric_code AS code, m.side, m.unit,
      s.test_type AS testType, s.protocol, s.protocol_version AS version, s.context_key AS context,
      d.label, s.attempt_order AS attempt
    FROM test_measurements m JOIN test_sessions s ON s.id=m.test_session_id
    JOIN athletes a ON a.id=s.athlete_id AND a.project=s.project_code
    JOIN project_teams t ON t.id=a.team_id AND t.project=a.project AND t.active=1
    JOIN metric_definitions d ON d.code=m.metric_code
    WHERE m.id IN (SELECT value FROM json_each(?)) AND s.project_code=? AND s.project_status='confirmed'
      AND s.is_demo=0 AND m.is_demo=0 AND m.value_num IS NOT NULL AND m.quality='valid'
      AND s.quality IN ('valid','partial') ORDER BY a.team_id, m.metric_code, m.side, m.id`
    )
    .all(JSON.stringify([...entries.keys()]), project) as Array<{
    id: number;
    teamId: number;
    code: string;
    side: TestMeasurementSide;
    unit: string;
    testType: string;
    protocol: string;
    version: string;
    context: string;
    label: string;
    attempt: number;
  }>;
  const created: string[] = [];
  for (const teamId of new Set(rows.map((row) => row.teamId))) {
    const catalog = new Map(
      [...metricCatalog({ project, teamId }).values()].map((option) => [
        JSON.stringify([option.code, option.measurement.testContext]),
        option,
      ])
    );
    const groups = new Map<AbilityKind, Map<string, AbilityStoredMetric>>();
    for (const row of rows) {
      const kind = abilityMetricKind(row.testType);
      if (row.teamId !== teamId || !kind || !Object.hasOwn(testMeasurementSideLabels, row.side))
        continue;
      const column = entries.get(row.id);
      const live = catalog.get(JSON.stringify([row.code, row.context]));
      const current = live?.measurement;
      const compatible =
        current &&
        current.unit === row.unit &&
        current.testType === row.testType &&
        current.protocol === row.protocol &&
        current.protocolVersion === row.version;
      const trialMode = column?.trialMode ?? current?.trialMode ?? 'single';
      if (trialMode === 'single' && row.attempt !== 1) continue;
      const metric: AbilityStoredMetric = {
        code: row.code,
        side: row.side,
        target: null,
        basisMode: 'system',
        projectId: live?.templateProjectId ?? (row.context ? column?.templateProjectId : undefined),
        measurement: compatible
          ? { ...current, trialMode }
          : {
              label: column?.label || row.label,
              unit: row.unit,
              protocol: row.protocol,
              protocolVersion: row.version,
              testContext: row.context,
              testType: row.testType,
              trialMode,
              direction: 'neutral',
              allowsTarget: false,
            },
      };
      const group = groups.get(kind) ?? new Map<string, AbilityStoredMetric>();
      group.set(signature(metric), metric);
      groups.set(kind, group);
    }
    const models = teamModels(teamId);
    for (const [kind, group] of groups) {
      const known = models
        .filter((m) => m.kind === kind)
        .map((model) => new Set(model.dimensions.flatMap((d) => d.metrics.map(signature))));
      const remaining = [...group.entries()];
      while (remaining.length) {
        // 与编辑器共用每个模型最多二十个维度的上限。
        const chunk = remaining.splice(0, 20);
        if (known.some((keys) => chunk.every(([key]) => keys.has(key)))) continue;
        const dimensions = chunk.map(([, metric]) => ({
          name: (testMeasurementSideLabels[metric.side] + metric.measurement!.label).slice(0, 40),
          metrics: [metric],
        }));
        const prefix = abilityKindLabels[kind] + '测试 · ' + dimensions[0].name;
        const base = dimensions.length === 1 ? prefix : prefix + '等' + dimensions.length + '项';
        let name = base;
        for (let n = 2; models.some((m) => m.name === name); n++) name = base + '（' + n + '）';
        const model = storeModel(teamId, { kind, name, dimensions });
        if (model) {
          models.push(model);
          created.push(model.id);
        }
      }
    }
  }
  return created;
}
