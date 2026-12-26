import { expect, it } from 'vitest';
import {
  championGap,
  championUnit,
  formatChampionValue,
  isTimedMetric,
  parseChampionValue,
} from './champion-values';

it.each(['秒', 's', 's/500m', '秒 / 500米'])('%s 允许分秒、中文冒号和总秒数', (unit) => {
  expect(parseChampionValue(' 6:05.3 ', unit)).toBe(365.3);
  expect(parseChampionValue('6：05.30', unit)).toBe(365.3);
  expect(parseChampionValue('365.3', unit)).toBe(365.3);
  expect(formatChampionValue(365.3, unit)).toBe('6:05.3');
  expect(formatChampionValue(59.99999999, unit)).toBe('1:00');
  expect(formatChampionValue(0, unit)).toBe('0:00');
  expect(championUnit(unit)).toContain('分:秒');
});

it.each(['1:61', '5:60.5', '1:3', '1:2:3', '一分', 'Infinity', '0x50', 'NaN'])(
  '拒绝无效计时 %s',
  (raw) => expect(parseChampionValue(raw, 's')).toBeNaN()
);

it('保持单位与测试方向，区分缺失和实测零值', () => {
  expect(isTimedMetric('m/s')).toBe(false);
  expect(isTimedMetric('ms')).toBe(false);
  expect(parseChampionValue('0:45', 'kg')).toBeNaN();
  expect(parseChampionValue(' ', 'kg')).toBeNull();
  expect(parseChampionValue('0', 'kg')).toBe(0);
  expect(parseChampionValue('-3.2', 'cm')).toBe(-3.2);
  expect(formatChampionValue(undefined, 'kg')).toBe('—');
  expect(championGap(null, 50, 'kg')).toBe('');
  expect(championGap(0, 50, 'kg')).toBe('低 50 千克');
  expect(championGap(60, 60, 'kg')).toBe('持平');
  expect(championGap(361.2, 360, 's', 'lower_better')).toBe('慢 1.2 秒');
  expect(championGap(90, 93.5, 's/500m', 'lower_better')).toBe('快 3.5 秒/500米');
});
