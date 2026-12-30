import {
  abilityMetricKey,
  abilityMeasurementKey,
  legacyAbilityMeasurementKey,
  type AbilityResult,
  type AbilityDraftMetric,
  type AbilityMeasurement,
  type AbilityMetricAddition,
  type AbilityMetricInput,
  type AbilityModel,
  type AbilityModelDraft,
  type AbilityStandard,
} from '../../shared/ability-model';
import { testMeasurementSideLabels } from '../../shared/test-template';
import { formatChampionValue, parseChampionValue } from './champion-values';
import type { ChampionChoice } from './ChampionProjectPicker';

export function metricLabel(label: string, side: AbilityMetricInput['side']) {
  const suffix = testMeasurementSideLabels[side];
  return suffix ? `${label} · ${suffix}` : label;
}

type MetricIdentity = Pick<AbilityMetricInput, 'code' | 'projectId' | 'side'>;
export type DraftMetric = {
  addition?: Omit<AbilityMetricAddition, 'standard'> & { standard: string };
  key: number;
  selection: MetricIdentity | null;
  target: string;
  basisMode?: AbilityMetricInput['basisMode'];
  measurement?: AbilityMeasurement;
  source?: 'saved' | 'catalog';
  championStandard?: { text: string; reference: AbilityStandard };
};
export function hasNewMeasurement(row: DraftMetric, current?: AbilityMeasurement) {
  return (
    !!current &&
    (!row.measurement || abilityMeasurementKey(current) !== abilityMeasurementKey(row.measurement))
  );
}

export function invalidStandard(value?: number | null) {
  return value != null && (!Number.isFinite(value) || value <= 0);
}

export function championStandardPatch(
  edit: DraftMetric['championStandard'],
  existingModel: boolean
): Pick<AbilityDraftMetric, 'standard' | 'standardToken' | 'expectedRevision'> {
  if (!edit) return {};
  const { text, reference } = edit;
  if (
    reference.value != null &&
    text.trim() === formatChampionValue(reference.value, reference.unit)
  )
    return {};
  const standard = parseChampionValue(text, reference.unit);
  if (standard === null || standard === reference.value) return {};
  if (invalidStandard(standard)) throw new Error('冠军标准须大于零。');
  return {
    standard,
    expectedRevision: existingModel ? (reference.revision ?? 0) : 0,
    ...(existingModel && reference.token && { standardToken: reference.token }),
  };
}

export type DraftDimension = { key: number; name: string; metrics: DraftMetric[] };
export const blankMetric = (key: number): DraftMetric => ({
  key,
  selection: null,
  target: '',
  basisMode: 'system',
});

export function storedDraftMetric(
  {
    target,
    basisMode,
    measurement,
    ...selection
  }: AbilityModel['dimensions'][number]['metrics'][number],
  key: number,
  source: DraftMetric['source'] = 'saved'
): DraftMetric {
  return {
    key,
    selection,
    target: target?.toString() ?? '',
    basisMode,
    measurement,
    source,
  };
}

// 同一测试项目用于多个维度时，本队标准仍只有一份。按服务端标识同步，左右侧及不同口径保持独立。
export function changeProjectStandard(
  dimensions: DraftDimension[],
  preview: AbilityResult | undefined,
  reference: AbilityStandard,
  text: string
) {
  if (!reference.token) return dimensions;
  return dimensions.map((dimension, i) => ({
    ...dimension,
    metrics: dimension.metrics.map((row) => {
      if (!row.selection) return row;
      const key = abilityMetricKey(row.selection);
      const current =
        row.championStandard?.reference ??
        preview?.dimensions[i]?.metrics.find((m) => abilityMetricKey(m) === key)?.standard;
      return current && current.token === reference.token
        ? { ...row, championStandard: { reference: current, text } }
        : row;
    }),
  }));
}

// 两种编辑视图使用同一份草稿。只有明确保存才把本队标准及版本号一起提交。
export function buildDraftDimensions(
  dimensions: DraftDimension[],
  includeStandards = false,
  editing = false
): Pick<AbilityModelDraft, 'dimensions' | 'additions'> {
  const additions: AbilityMetricAddition[] = [];
  const axes = dimensions.map((dimension) => ({
    name: dimension.name.trim(),
    metrics: dimension.metrics.flatMap((item): AbilityDraftMetric[] => {
      if (item.addition) {
        const { label, unit, standard, code, direction } = item.addition;
        additions.push({
          label: label.trim(),
          unit: unit.trim(),
          standard: parseChampionValue(standard, unit) ?? undefined,
          code,
          direction,
        });
        return [{ code, side: 'center', target: null, basisMode: 'system' }];
      }
      if (!item.selection) return [];
      const measurementKey = item.measurement && abilityMeasurementKey(item.measurement);
      return [
        {
          ...item.selection,
          basisMode: item.basisMode,
          target: item.target ? Number(item.target) : null,
          ...(item.source === 'saved' && {
            savedMeasurementKey: measurementKey ?? legacyAbilityMeasurementKey,
          }),
          ...(item.source === 'catalog' && { catalogMeasurementKey: measurementKey }),
          ...(includeStandards && championStandardPatch(item.championStandard, editing)),
        },
      ];
    }),
  }));
  return { dimensions: axes, ...(additions.length && { additions }) };
}

// 获取单位与适用的标准无需等待命名，也不提交尚在输入的冠军值。预览请求由服务端回滚。
export function draftForReference(draft: AbilityModelDraft): AbilityModelDraft {
  return {
    ...draft,
    name: '冠军模型预览',
    additions: draft.additions?.map(({ code, label, unit, direction }) => ({
      code,
      label,
      unit,
      direction,
    })),
  };
}

export function newProjectDimension(
  key: number,
  item: ChampionChoice | Omit<AbilityMetricAddition, 'code' | 'standard'>
): DraftDimension {
  if ('selection' in item) {
    const measurement = item.metric.measurement;
    const suffix = testMeasurementSideLabels[item.side];
    const name = suffix
      ? metricLabel(measurement.label.slice(0, 37 - suffix.length), item.side)
      : measurement.label.slice(0, 40);
    return {
      key,
      name,
      metrics: [{ ...blankMetric(key), selection: item.selection, measurement, source: 'catalog' }],
    };
  }
  return {
    key,
    name: item.label.slice(0, 40),
    metrics: [
      {
        ...blankMetric(key),
        addition: { ...item, code: 'inline:' + key, standard: '' },
      },
    ],
  };
}

export function removeProject(dimensions: DraftDimension[], axis: number, row: number) {
  const group = dimensions[axis];
  if (group.metrics.length === 1) return dimensions.filter((_, i) => i !== axis);
  return dimensions.map((d, i) =>
    i === axis ? { ...d, metrics: d.metrics.filter((_, j) => j !== row) } : d
  );
}

// 单项随整个维度移动，组合内只调整该组的顺序，避免改变组合评分。
export function moveProject(
  dimensions: DraftDimension[],
  axis: number,
  row: number,
  offset: -1 | 1
) {
  function swap<T>(list: T[], from: number) {
    const to = from + offset;
    if (to < 0 || to >= list.length) return list;
    const next = [...list];
    [next[from], next[to]] = [next[to], next[from]];
    return next;
  }
  if (dimensions[axis].metrics.length === 1) return swap(dimensions, axis);
  return dimensions.map((d, i) => (i === axis ? { ...d, metrics: swap(d.metrics, row) } : d));
}
