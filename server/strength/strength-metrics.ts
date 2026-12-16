import { STRENGTH_METRICS } from '../../shared/strength-model.ts';
import { strengthMetricCodeOf } from '../../shared/strength-model.ts';

export function strengthMetricCode(key: string) {
  return strengthMetricCodeOf(key);
}

/** 历史数据同时存在 snake_case 与 camelCase 两种指标编码，两种都归一到固定清单的 key。 */
export const strengthMetricKeyByCode = new Map(
  STRENGTH_METRICS.flatMap((metric) => [
    [strengthMetricCode(metric.key), metric.key] as const,
    [metric.key, metric.key] as const,
  ])
);

export const legacyStrengthMetricCodes = new Set(
  STRENGTH_METRICS.flatMap((metric) => [strengthMetricCode(metric.key), metric.key])
);
