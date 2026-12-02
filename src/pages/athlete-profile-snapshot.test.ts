import { expect, it } from 'vitest';
import {
  previousProfilePeriod,
  profilePeriodChange,
  profileTestHighlights,
} from './athlete-profile-snapshot';

it('上一等长周期的两端都包含在内，跨月和闰日仍连续', () => {
  expect(previousProfilePeriod('2024-03-01', '2024-03-03')).toEqual({
    from: '2024-02-27',
    to: '2024-02-29',
  });
  expect(previousProfilePeriod('2026-01-01', '2026-01-01')).toEqual({
    from: '2025-12-31',
    to: '2025-12-31',
  });
});

it('保留零值变化，跳过零分母、无数据和不完整覆盖', () => {
  expect(profilePeriodChange(0, 20, true)).toBe(-100);
  expect(profilePeriodChange(20, 0, true)).toBeNull();
  expect(profilePeriodChange(null, 20, true)).toBeNull();
  expect(profilePeriodChange(30, 20, false)).toBeNull();
});

it('只比较协议完整的同一指标，保留真实的零值成绩', () => {
  const series = {
    key: 'pull',
    label: '卧拉',
    unit: 'kg',
    testType: 'physical',
    protocol: '1rm',
    protocolVersion: '2',
    testContext: '',
    side: 'center',
    points: [
      { date: '2026-12-01', value: 0 },
      { date: '2026-11-30', value: 50 },
    ],
  };
  const physical = {
    kind: 'physical' as const,
    dimensions: [],
    series: [series, { ...series, key: 'jump', protocolVersion: null }],
  };
  expect(
    profileTestHighlights({ physical, special: { kind: 'special', dimensions: [] } })
  ).toMatchObject([
    { value: 0, difference: -50 },
    { value: 0, difference: null },
  ]);
});

it('清空日期或颠倒日期时不请求上一周期', () => {
  expect(previousProfilePeriod('', '2026-12-01')).toBeNull();
  expect(previousProfilePeriod('2026-12-02', '2026-12-01')).toBeNull();
});

it('同日有多个实测试次时不擅自选取一个作为正式成绩', () => {
  const metric = {
    key: 'cmj',
    label: '纵跳',
    unit: 'cm',
    testType: 'physical',
    protocol: 'cmj',
    protocolVersion: '1',
    testContext: '',
    side: 'center',
    points: [
      { date: '2026-12-01', value: 41 },
      { date: '2026-12-01', value: 45 },
      { date: '2026-11-30', value: 40 },
    ],
  };
  const result = profileTestHighlights({
    special: { kind: 'special', dimensions: [] },
    physical: { kind: 'physical', dimensions: [], series: [metric] },
  });
  expect(result[0]).toMatchObject({
    date: '2026-12-01',
    value: null,
    attemptCount: 2,
    difference: null,
  });
});
