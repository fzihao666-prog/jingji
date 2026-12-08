import { expect, it } from 'vitest';
import {
  parseTrainingStartMonth,
  parseTrainingYears,
  resolveTrainingStartMonth,
  trainingYearsFromDate,
} from './training-years.js';

it('初始训练时间兼容年份、年月和Excel常见文本，月份省略时使用一月', () => {
  expect([2018, '2018年', '2018-9', '2018/09', '2018年9月'].map(parseTrainingStartMonth)).toEqual([
    '2018-01',
    '2018-01',
    '2018-09',
    '2018-09',
    '2018-09',
  ]);
  expect(['', '2018-00', '2018-13', '2018-9-31', '18-09'].map(parseTrainingStartMonth)).toEqual([
    null,
    null,
    null,
    null,
    null,
  ]);
  expect(resolveTrainingStartMonth('2018-09-18', 2017)).toBe('2018-09');
  expect(resolveTrainingStartMonth('', 2017)).toBe('2017-01');
  expect(resolveTrainingStartMonth(null, null)).toBeNull();
});
it.each([
  [2, 2],
  ['2年', 2],
  ['2年8个月', 2 + 8 / 12],
  ['8个月', 8 / 12],
  ['2.5', 2.5],
  ['０年', 0],
  ['2年整', 2],
  ['2.5年8个月', null],
  ['-1', null],
  ['', null],
  ['2026-01-01', null],
  ['未知', null],
])('解析 %s', (input, expected) => {
  expect(parseTrainingYears(input)).toBe(expected);
});
it('自然月计算尊重筛选日期及缺失、未来和无效日期', () => {
  expect(trainingYearsFromDate('2020-11-18', '2026-11-17')).toBe(71 / 12);
  expect(trainingYearsFromDate('2020-11-18', '2026-11-18')).toBe(6);
  expect(trainingYearsFromDate('2027-01-01', '2026-11-18')).toBeNull();
  expect(trainingYearsFromDate('2020-02-30', '2026-11-18')).toBeNull();
  expect(trainingYearsFromDate(null, '2026-11-18')).toBeNull();
});
