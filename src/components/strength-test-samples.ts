import { metricAppliesToProject } from '../../shared/import-metric-choice';
import {
  STRENGTH_METRICS,
  strengthMetricCodeOf,
  type StrengthCatalogMetric,
  type StrengthMetricKey,
} from '../../shared/strength-model';
import type { Project, StrengthTest } from '../types';

export function latestStrengthMetricTests(tests: StrengthTest[], key: StrengthMetricKey) {
  const latest = new Map<number, StrengthTest>();
  for (const test of tests) {
    const value = test.metrics[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    const previous = latest.get(test.athleteId);
    if (!previous || test.testDate > previous.testDate ||
        (test.testDate === previous.testDate && test.id > previous.id)) {
      latest.set(test.athleteId, test);
    }
  }
  return [...latest.values()];
}

// 接口不可用时退回固定清单，保证卡片/画像仍可查看历史成绩。
export function legacyCatalog(project: Project): StrengthCatalogMetric[] {
  return STRENGTH_METRICS.filter((metric) => metricAppliesToProject(metric, project)).map(
    (metric) => ({
      code: strengthMetricCodeOf(metric.key),
      key: metric.key,
      label: metric.label,
      unit: metric.unit,
      group: metric.group,
      min: metric.min,
      max: metric.max,
      targetEnabled: metric.targetEnabled,
      direction: 'higher_better',
      source: 'legacy',
    })
  );
}

export function metricValue(test: StrengthTest, metric: StrengthCatalogMetric) {
  if (metric.key) return test.metrics[metric.key];
  return test.extraMetrics?.[metric.code]?.value;
}

export function metricTarget(test: StrengthTest, metric: StrengthCatalogMetric) {
  if (metric.key) return test.targets[metric.key];
  return test.extraMetrics?.[metric.code]?.target ?? undefined;
}

// 每人取最近一条有效实测，规则与固定清单指标保持一致。
export function latestMetricTests(tests: StrengthTest[], metric: StrengthCatalogMetric) {
  const latest = new Map<number, StrengthTest>();
  for (const test of tests) {
    const value = metricValue(test, metric);
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    const previous = latest.get(test.athleteId);
    if (
      !previous ||
      test.testDate > previous.testDate ||
      (test.testDate === previous.testDate && test.id > previous.id)
    ) {
      latest.set(test.athleteId, test);
    }
  }
  return [...latest.values()];
}
