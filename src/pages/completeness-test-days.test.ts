import { describe, expect, it } from 'vitest';
import { teamTestDays } from './completeness-test-days';

describe('teamTestDays', () => {
  const tests = [
    { athleteId: 1, day: '2026-12-10', kind: 'fitness', value: 12 },
    { athleteId: 1, day: '2026-12-15', kind: 'fitness', value: 15 },
    { athleteId: 2, day: '2026-12-15', kind: 'fitness', value: null },
    { athleteId: 3, day: '2026-12-20', kind: 'fitness', value: 20 },
    { athleteId: 1, day: '2026-12-18', kind: 'fms', value: 3 },
  ];

  it('只取当前队伍、当前类别且有实际成绩的日期，倒序去重', () => {
    expect(teamTestDays(tests, new Set([1, 2]), 'fitness')).toEqual([
      '2026-12-15',
      '2026-12-10',
    ]);
    expect(teamTestDays(tests, new Set([1]), 'fms')).toEqual(['2026-12-18']);
  });

  it('当前队伍无有效上传时返回空数组', () => {
    expect(teamTestDays(tests, new Set([2]), 'fitness')).toEqual([]);
    expect(teamTestDays(tests, new Set(), 'fms')).toEqual([]);
  });
});
