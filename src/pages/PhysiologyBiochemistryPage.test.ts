import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Athlete, User } from '../types';
import { PhysiologyBiochemistryPage } from './PhysiologyBiochemistryPage';

const athletes = [
  { id: 1, name: '张三', project: 'ROWING', team: '一队', teamId: 1, gender: 'M' },
  { id: 2, name: '李四', project: 'ROWING', team: '二队', teamId: 2, gender: 'F' },
] as Athlete[];

function makeUser(role: User['role'], athleteId: number | null = null): User {
  return { id: 99, username: 'tester', displayName: '测试用户', role, athleteId };
}

const baseProps = {
  project: 'ROWING' as const,
  from: '2026-01-01',
  to: '2026-01-03',
  teamId: null,
  athletes,
};

it('OBS 角色只保留团队热力图，不显示个人指标选择', () => {
  const html = renderToStaticMarkup(createElement(PhysiologyBiochemistryPage, {
    ...baseProps,
    user: makeUser('OBS'),
  }));
  expect(html).toContain('生理生化团队状态');
  expect(html).toContain('正在读取生理生化数据');
  expect(html).not.toContain('physiology-athlete-select');
});

it('非 OBS 角色保留全局筛选和运动员选择入口', () => {
  const html = renderToStaticMarkup(createElement(PhysiologyBiochemistryPage, {
    ...baseProps,
    user: makeUser('SCC'),
    filters: createElement('div', null, '全局训练筛选'),
  }));
  expect(html).toContain('全局训练筛选');
  expect(html).toContain('physiology-athlete-select');
  expect(html).toContain('张三');
});
