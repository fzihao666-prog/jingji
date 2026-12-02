import { describe, expect, it } from 'vitest';
import { needsTrainingRecords } from './training-record-scope';

describe('页面训练记录请求范围', () => {
  it.each([
    'overview',
    'special-overview',
    'special-schedule',
    'strength-overview',
    'strength-records',
    'training-plans',
    'physiology-biochemistry',
    'personal',
    'athletes',
    'coaches',
    'teams',
    'accounts',
    'reports',
  ] as const)('%s 不加载全局训练记录', (page) => {
    expect(needsTrainingRecords(page)).toBe(false);
  });
  it.each(['special-volume', 'special-records'] as const)(
    '%s 加载项目范围记录',
    (page) => {
      expect(needsTrainingRecords(page)).toBe(true);
    }
  );
});
