import { expect, it } from 'vitest';
import { buildRadarComparison } from './athlete-radar-model.js';

it('按成绩方向计算雷达达成率和差值', () => {
  expect(buildRadarComparison('lower_better', 388, 372)).toEqual({
    achievedPercent: 95.9, signedDifference: 16, comparable: true,
  });
  expect(buildRadarComparison('higher_better', 1.7, 1.5)).toEqual({
    achievedPercent: 113.3, signedDifference: 0.2, comparable: true,
  });
});

it('真实零值可用于正向得分，不能作为反向公式的除数', () => {
  expect(buildRadarComparison('higher_better', 0, 1)).toEqual({
    achievedPercent: 0, signedDifference: -1, comparable: true,
  });
  expect(buildRadarComparison('lower_better', 0, 372).comparable).toBe(false);
  expect(buildRadarComparison('higher_better', 42, 0).comparable).toBe(false);
});

it.each([null, undefined, NaN, Infinity])('缺失或无效成绩 (%s) 不生成达成率', value => {
  expect(buildRadarComparison('higher_better', value, 1)).toEqual({
    achievedPercent: null, signedDifference: null, comparable: false,
  });
});
