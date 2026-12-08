import { describe, expect, it } from 'vitest';
import { ageAtDate } from './age.js';

describe('年龄计算', () => {
  it('生日未到时按周岁减少一岁', () => {
    expect(ageAtDate('2006-12-09', '2026-12-08')).toBe(19);
    expect(ageAtDate('2006-12-08', '2026-12-08')).toBe(20);
  });

  it('拒绝非法日期、未来出生日期和空值', () => {
    expect(ageAtDate('2000-02-30', '2026-12-08')).toBeNull();
    expect(ageAtDate('2027-01-01', '2026-12-08')).toBeNull();
    expect(ageAtDate('', '2026-12-08')).toBeNull();
  });
});
