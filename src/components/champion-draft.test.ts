import { expect, it } from 'vitest';
import { abilityMeasurementKey, abilityMetricKey } from '../../shared/ability-model';
import type { ChampionChoice } from './ChampionProjectPicker';
import {
  buildDraftDimensions,
  changeProjectStandard,
  draftForReference,
  hasNewMeasurement,
  moveProject,
  newProjectDimension,
  removeProject,
  storedDraftMetric,
} from './champion-draft';

const measurement = {
  label: '握力',
  unit: 'kg',
  direction: 'higher_better' as const,
  protocol: '坐姿',
  protocolVersion: '1',
  testType: '体能测试',
  testContext: '',
  trialMode: 'single' as const,
  allowsTarget: true,
};

function choice(side: ChampionChoice['side']): ChampionChoice {
  const selection = { code: 'grip', projectId: 'p1', side };
  return {
    key: abilityMetricKey(selection),
    selection,
    side,
    metric: { ...measurement, code: 'grip', measurement, editable: true, valueKind: 'number' },
  };
}

it('按所选项目自动命名，保留两侧的独立身份和目录版本', () => {
  const left = newProjectDimension(30, choice('left'));
  const right = newProjectDimension(31, choice('right'));
  const { dimensions } = buildDraftDimensions([left, right]);
  expect(dimensions.map((d) => d.name)).toEqual(['握力 · 左侧', '握力 · 右侧']);
  expect(dimensions.map((d) => d.metrics[0].side)).toEqual(['left', 'right']);
  expect(dimensions[0].metrics[0]).toEqual({
    code: 'grip',
    projectId: 'p1',
    side: 'left',
    target: null,
    basisMode: 'system',
    catalogMeasurementKey: abilityMeasurementKey(measurement),
  });
  expect(hasNewMeasurement(left.metrics[0], measurement)).toBe(false);
  expect(hasNewMeasurement(left.metrics[0], { ...measurement, protocol: '站姿' })).toBe(true);
});

it('未命名时也能读取标准，待提交的自定义计时值不会进入预览', () => {
  const project = newProjectDimension(31, {
    label: '500 米冲刺',
    unit: '秒',
    direction: 'lower_better',
  });
  project.metrics[0].addition!.standard = '1:01.5';
  const draft = { name: '', kind: 'special' as const, ...buildDraftDimensions([project]) };
  const preview = draftForReference(draft);
  expect(preview.name).toBeTruthy();
  expect(preview.additions?.[0]).not.toHaveProperty('standard');
  expect(draft.name).toBe('');
  expect(draft.additions?.[0]).toMatchObject({
    code: 'inline:31',
    label: '500 米冲刺',
    unit: '秒',
    standard: 61.5,
  });
  expect(draft.dimensions[0]).toEqual({
    name: '500 米冲刺',
    metrics: [{ code: 'inline:31', side: 'center', target: null, basisMode: 'system' }],
  });
});

it('组合内调序和移除不改变原有评分、测量版本或已输入的标准', () => {
  const a = storedDraftMetric(
    { ...choice('left').selection, target: 42, basisMode: 'team', measurement },
    0
  );
  const b = storedDraftMetric(
    { ...choice('right').selection, target: null, basisMode: 'system', measurement },
    1
  );
  b.championStandard = {
    text: '45',
    reference: { label: '手填参考', value: 41, unit: 'kg', token: 'token', revision: 3 },
  };
  const composite = { key: 0, name: '双侧力量', metrics: [a, b] };
  const single = newProjectDimension(30, { label: '纵跳', unit: 'cm', direction: 'higher_better' });
  const changed = moveProject([composite, single], 0, 1, -1);
  expect(changed[0].metrics).toEqual([b, a]);
  expect(composite.metrics).toEqual([a, b]);
  expect(buildDraftDimensions(changed).dimensions[0].metrics[0]).not.toHaveProperty('standard');
  const saved = buildDraftDimensions(changed, true, true);
  expect(saved.dimensions[0].metrics[0]).toMatchObject({
    standard: 45,
    expectedRevision: 3,
    standardToken: 'token',
    savedMeasurementKey: abilityMeasurementKey(measurement),
  });
  expect(saved.dimensions[0].metrics[1]).toMatchObject({ basisMode: 'team', target: 42 });
  expect(saved.additions?.[0].standard).toBeUndefined();
  const moved = moveProject(changed, 1, 0, -1);
  expect(moved.map((d) => d.name)).toEqual(['纵跳', '双侧力量']);
  const reduced = removeProject(moved, 1, 0);
  expect(reduced[1]).toEqual({ ...composite, metrics: [a] });
  expect(removeProject(reduced, 1, 0)).toEqual([single]);
});

it('多个组合复用同一标准时同步改动，区分左右侧', () => {
  const left = newProjectDimension(30, choice('left'));
  const right = newProjectDimension(31, choice('right'));
  const reference = { label: '握力', value: 40, unit: 'kg', token: 'left', revision: 2 };
  left.metrics[0].championStandard = { text: '42', reference };
  right.metrics[0].championStandard = { text: '45', reference: { ...reference, token: 'right' } };
  const axes = [left, { key: 32, name: '力量', metrics: [...left.metrics, ...right.metrics] }];
  const result = changeProjectStandard(axes, undefined, reference, '50');
  expect(result.flatMap((d) => d.metrics.map((m) => m.championStandard?.text))).toEqual([
    '50',
    '50',
    '45',
  ]);
  expect(left.metrics[0].championStandard?.text).toBe('42');
});
