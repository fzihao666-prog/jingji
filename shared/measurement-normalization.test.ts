import { expect, it } from 'vitest';
import { convertMeasurementUnit, parseMeasurementNumber } from './measurement-normalization.js';

it('严格解析输入，保留合法零值与负值', () => {
  for (const raw of ['', null, '3kg', '1,2', true, Infinity])
    expect(parseMeasurementNumber(raw)).toBeNull();
  expect(parseMeasurementNumber('0')).toBe(0);
  expect(parseMeasurementNumber('-1,234.5')).toBe(-1234.5);
});
it('按来源量纲归一，保留有效精度', () => {
  expect(convertMeasurementUnit(100, 'lb', 'kg')).toBe(45.359237);
  expect(convertMeasurementUnit(1500, '米', 'km')).toBe(1.5);
  expect(convertMeasurementUnit(75, 's', '分钟')).toBe(1.25);
  expect(convertMeasurementUnit(0, '磅', 'kg')).toBe(0);
  expect(convertMeasurementUnit(100, 'W', 'W/kg')).toBeNull();
});
