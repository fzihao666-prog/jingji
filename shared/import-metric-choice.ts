import { BODY_TEMPLATE_FIELDS, FITNESS_TEMPLATE_METRICS, FMS_TEMPLATE_METRICS, EVALUATION_SCORE_METRICS, canonicalImportMetricCode } from './data-import-template.js';
import { canConvertMeasurementUnit } from './measurement-normalization.js';
import { normalizeProject } from './projects.js';

export type ImportMetricDefinition = { code: string; label: string; unit: string; projects?: readonly string[] };
const aliases: Record<string, string> = { verticalJumpCm: 'vertical_jump_cm', pullUpsReps: 'pull_ups_reps', benchPressKg: 'bench_press_kg', benchPullKg: 'bench_pull_kg', frontPlankSec: 'front_plank_sec', squatKg: 'squat_kg', deadliftKg: 'deadlift_kg', highPullKg: 'clean_kg' };
export const normalizeMetricName = (value: string) => value.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const normalized = normalizeMetricName;
const choiceName = (metric: ImportMetricDefinition) => metric.unit ? `${metric.label}（${metric.unit}）` : metric.label;
function uniqueMetrics(metrics: readonly ImportMetricDefinition[]) {
  const result = new Map<string, ImportMetricDefinition>();
  for (const metric of metrics) {
    const code = aliases[metric.code] || canonicalImportMetricCode(metric.code);
    const key = `${code}|${normalized(metric.label)}|${normalized(metric.unit)}`;
    result.set(key, { ...metric, code });
  }
  return [...result.values()];
}
export function metricAppliesToProject(metric: { projects?: readonly string[] }, project: string) {
  const canonical=normalizeProject(project);
  return canonical!==null && (!metric.projects?.length || metric.projects.some(value=>value==='*'||normalizeProject(value)===canonical));
}
export function resolveImportMetricName(name: string, unit: string, definitions: readonly ImportMetricDefinition[]): { metric?: ImportMetricDefinition; error?: string } {
  const candidates = uniqueMetrics(definitions).filter(metric => normalized(name) === normalized(metric.label) || normalized(name) === normalized(choiceName(metric)));
  const matches = unit ? candidates.filter(metric => unit === metric.unit || canConvertMeasurementUnit(unit, metric.unit)) : candidates;
  if (!matches.length) return { error: candidates.length ? '错误：单位与系统中的测试指标不一致，请核对填写的单位' : '错误：未识别测试项目，请核对名称，或在「指标与标准」中新建测试项目' };
  if (matches.length !== 1) return { error: '错误：测试项目对应多个定义，请选择带单位的完整项目名称；仍重名时请管理员确认' };
  return { metric: matches[0] };
}
export function importMetricChoices(definitions: readonly ImportMetricDefinition[]) {
  const metrics = uniqueMetrics(definitions);
  return metrics.filter(metric => resolveImportMetricName(choiceName(metric), '', metrics).metric).map(metric => ({ ...metric, name: choiceName(metric) }));
}
export const DEFAULT_IMPORT_METRICS: ImportMetricDefinition[] = [
  ...BODY_TEMPLATE_FIELDS.map(([, , code, label, unit]) => ({ code, label, unit })),
  ...FITNESS_TEMPLATE_METRICS.map(([, code, label, unit]) => ({ code, label, unit })),
  ...FMS_TEMPLATE_METRICS.map(([, code, label]) => ({ code, label, unit: '分' })),
  ...EVALUATION_SCORE_METRICS.map(([, code, label, unit]) => ({ code, label, unit })),
  ...[['squat_kg', '深蹲', 'kg'], ['deadlift_kg', '硬拉', 'kg'], ['bench_press_kg', '卧推', 'kg'], ['bench_pull_kg', '卧拉', 'kg'], ['vertical_jump_cm', '纵跳', 'cm']].map(([code, label, unit]) => ({ code, label, unit })),
];

export type MetricAliasRule = {
  normalizedAlias: string; metricCode: string; side: 'center' | 'left' | 'right' | 'bilateral';
  source: string; project: string; protocol: string;
};
export type MetricLookup = { name: string; unit: string; source: string; project: string; protocol: string; side: string };
export function resolveMetricAlias(input: MetricLookup, definitions: readonly ImportMetricDefinition[], rules: readonly MetricAliasRule[]):
  { metric?: ImportMetricDefinition; side?: MetricAliasRule['side']; error?: string } | undefined {
  const named = rules.filter(rule => rule.normalizedAlias === normalizeMetricName(input.name) &&
    (!rule.project || rule.project === normalizeProject(input.project)));
  if (!named.length) return;
  const compatible = named.filter(rule => (!rule.source || rule.source === normalizeMetricName(input.source)) &&
    (!rule.protocol || rule.protocol === input.protocol));
  if (!compatible.length) return { error: '错误：此别名的来源或协议不匹配，请核对测试指标' };
  const priority = (rule: MetricAliasRule) => Number(Boolean(rule.source)) + Number(Boolean(rule.protocol)) + Number(Boolean(rule.project));
  const best = Math.max(...compatible.map(priority));
  const candidates = compatible.filter(rule => priority(rule) === best);
  const rule = candidates[0];
  if (candidates.some(candidate => candidate.metricCode !== rule.metricCode || candidate.side !== rule.side))
    return { error: '错误：测试别名对应多个定义，请核对来源、项目和协议' };
  const metric = definitions.find(entry => entry.code === rule.metricCode);
  if (!metric) return { error: '错误：别名对应的指标已停用或不适用于当前项目' };
  if (input.unit && input.unit !== metric.unit && !canConvertMeasurementUnit(input.unit, metric.unit))
    return { error: '错误：单位与系统中的测试指标不一致，请核对填写的单位' };
  if (input.side && input.side !== rule.side)
    return { error: '错误：填报侧别与指标别名的侧别矛盾' };
  return { metric, side: rule.side };
}
