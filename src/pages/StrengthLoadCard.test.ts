import { expect, it } from 'vitest';
import { summarizeStrengthLoad } from './StrengthLoadCard';

it('按周期合计负荷并以较大值为共用刻度，完成率可超过 100%', () => {
  expect(summarizeStrengthLoad([
    { plannedLoad: 30, actualLoad: 100 },
    { plannedLoad: 50, actualLoad: null },
  ])).toEqual({ planned: 80, actual: 100, scale: 100, completion: 125 });
});

it('区分实际负荷为零和未记录', () => {
  expect(summarizeStrengthLoad([{ plannedLoad: 80, actualLoad: 0 }]))
    .toEqual({ planned: 80, actual: 0, scale: 80, completion: 0 });
  expect(summarizeStrengthLoad([{ plannedLoad: 80, actualLoad: null }]))
    .toEqual({ planned: 80, actual: null, scale: 80, completion: null });
});

it('在没有计划负荷时保留实际值且不计算完成率', () => {
  expect(summarizeStrengthLoad([{ plannedLoad: 0, actualLoad: 50 }]))
    .toEqual({ planned: 0, actual: 50, scale: 50, completion: null });
  expect(summarizeStrengthLoad([]))
    .toEqual({ planned: 0, actual: null, scale: 0, completion: null });
});
