import { expect, it } from 'vitest';
import {
  previousProfilePeriod,
  profilePeriodChange,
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

it('清空日期或颠倒日期时不请求上一周期', () => {
  expect(previousProfilePeriod('', '2026-12-01')).toBeNull();
  expect(previousProfilePeriod('2026-12-02', '2026-12-01')).toBeNull();
});
