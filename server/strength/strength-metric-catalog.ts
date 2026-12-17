import type { DatabaseSync } from 'node:sqlite';
import { metricAppliesToProject } from '../../shared/import-metric-choice.ts';
import {
  STRENGTH_METRICS,
  type StrengthCatalogMetric,
} from '../../shared/strength-model.ts';
import { testTemplateCatalog } from '../data-import/test-template-store.ts';
import { legacyStrengthMetricCodes, strengthMetricCode } from './strength-metrics.ts';

// 卡片只收体能类测试指标；专项测试与 FMS 由各自模块展示。
const CARD_TEST_TYPES = new Set(['体能测试', '力量素质测试']);
const generatedCode = /^(?:excel_global_|custom_import_)/;

/**
 * 体能测试卡片可选指标 = 固定清单（兼容历史成绩）+ 当前项目测试模板里的指标字典。
 * 同名同单位的字典指标只保留一个，优先保留人工维护的编码。
 */
export function strengthMetricCatalog(db: DatabaseSync, project: string): StrengthCatalogMetric[] {
  const definitions = new Map(
    (
      db.prepare('SELECT code, direction, minimum, maximum FROM metric_definitions').all() as Array<{
        code: string;
        direction: 'higher_better' | 'lower_better' | 'neutral';
        minimum: number | null;
        maximum: number | null;
      }>
    ).map((row) => [row.code, row])
  );
  const legacy: StrengthCatalogMetric[] = STRENGTH_METRICS.filter((metric) =>
    metricAppliesToProject(metric, project)
  ).map((metric) => {
    const code = strengthMetricCode(metric.key);
    const direction = definitions.get(code)?.direction ?? 'higher_better';
    return {
      code,
      key: metric.key,
      label: metric.label,
      unit: metric.unit,
      group: metric.group,
      min: metric.min,
      max: metric.max,
      targetEnabled: metric.targetEnabled && direction !== 'neutral',
      direction,
      source: 'legacy',
    };
  });
  const seen = new Set(legacy.map((metric) => `${metric.label}|${metric.unit}`));
  const ranges = definitions;
  const dynamic = testTemplateCatalog(db, project)
    .filter((metric) => CARD_TEST_TYPES.has(metric.testType) && !legacyStrengthMetricCodes.has(metric.code))
    .sort(
      (left, right) =>
        Number(generatedCode.test(left.code)) - Number(generatedCode.test(right.code)) ||
        left.code.localeCompare(right.code)
    )
    .flatMap((metric) => {
      const dedupeKey = `${metric.label}|${metric.unit}`;
      if (seen.has(dedupeKey)) return [];
      seen.add(dedupeKey);
      const range = ranges.get(metric.code);
      return [
        {
          code: metric.code,
          label: metric.label,
          unit: metric.unit,
          group: metric.testType,
          min: range?.minimum ?? null,
          max: range?.maximum ?? null,
          targetEnabled: metric.direction !== 'neutral',
          direction: metric.direction,
          source: 'dictionary' as const,
        },
      ];
    });
  return [...legacy, ...dynamic];
}
