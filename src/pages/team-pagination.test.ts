import { describe, expect, it } from 'vitest';
import { teamCoachLabel, teamLeaderLabel, uniqueTeams } from './team-pagination';

describe('队伍分页', () => {
  const rows = [
    {
      id: 1,
      name: '男子单双组',
      coaches: [{ id: 10, name: '刘剑峰', leader: '张教练' }],
    },
    {
      id: 1,
      name: '男子单双组',
      coaches: [{ id: 11, name: '王教练', leader: '' }],
    },
    {
      id: 2,
      name: '女子双单组',
      coaches: [{ id: 10, name: '刘剑峰', leader: '张教练' }],
    },
  ];

  it('按队伍 id 去重并保持首次出现顺序', () => {
    expect(uniqueTeams(rows).map((t) => [t.id, t.name])).toEqual([
      [1, '男子单双组'],
      [2, '女子双单组'],
    ]);
  });

  it('汇总队伍教练员与区域负责人', () => {
    const team = {
      ...rows[0],
      coaches: [
        { id: 10, name: '刘剑峰', leader: '张教练' },
        { id: 11, name: '王教练', leader: '张教练' },
        { id: 12, name: '李教练', leader: '' },
      ],
    };
    expect(teamCoachLabel(team)).toBe('刘剑峰、王教练、李教练');
    expect(teamLeaderLabel(team)).toBe('张教练');
    expect(teamCoachLabel({ ...team, coaches: [] })).toBe('—');
    expect(teamLeaderLabel({ ...team, coaches: [] })).toBe('—');
  });
});
