import { describe, expect, it } from 'vitest';
import { buildErgResult, emptyErgResult, isErgSession, parseErgTime } from './erg-result.js';

const valid = () => ({
  ...emptyErgResult(2000),
  time: '6:40.0',
  rate: '24',
  power: '300',
  splits: ['1:40', '1:40', '1:40', '1:40'],
  rates: ['24', '24', '24', '24'],
});

describe('小程序测功仪成绩解析', () => {
  it('识别课程是否测功仪', () => {
    expect(isErgSession('测功仪 2000 m × 4', 'unknown')).toBe(true);
    expect(isErgSession('水上技术', 'ergometer')).toBe(true);
    expect(isErgSession('水上技术', 'on_water')).toBe(false);
  });

  it('解析中英文冒号、纯秒与非法时间', () => {
    expect(parseErgTime('6:40.0')).toBe(400);
    expect(parseErgTime('6：40.5')).toBe(400.5);
    expect(parseErgTime('400')).toBe(400);
    expect(parseErgTime('6:60.0')).toBeNull();
    expect(parseErgTime('')).toBeNull();
  });

  it('构造完整成绩并在缺项时提示', () => {
    expect(buildErgResult(valid())).toEqual({
      distance: 2000,
      time: 400,
      rate: 24,
      power: 300,
      splits: [100, 100, 100, 100],
      rates: [24, 24, 24, 24],
    });
    expect(() => buildErgResult({ ...valid(), power: '' })).toThrow('平均功率');
    expect(() => buildErgResult({ ...valid(), time: '1:00' })).toThrow('第 1 段');
  });
});
