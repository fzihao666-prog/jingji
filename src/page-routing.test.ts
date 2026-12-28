import { expect, it } from 'vitest';
import { pageFromLocation, pageNeedsProject } from './page-routing';

it.each(['athletes', 'coaches', 'teams', 'regions', 'accounts', 'ai-management', 'bluetooth', 'data-completeness'] as const)(
  '没有可访问项目时仍可进入 %s',
  (page) => expect(pageNeedsProject(page)).toBe(false)
);

it.each(['overview', 'personal', 'special-records', 'strength-overview', 'data-import', 'data-management', 'reports'] as const)(
  '%s 需要选定项目',
  (page) => expect(pageNeedsProject(page)).toBe(true)
);

it.each([
  ['/training-plans', '', '', 'overview'],
  ['/training-plans', '', '?type=physical', 'strength-overview'],
  ['/', '#/training-plans', '', 'overview'],
  ['/', '#/training-plans?type=special', '', 'special-overview'],
  ['/', '#/training-plans?source=strength-analysis', '', 'strength-overview'],
  ['/', '#/training-plans?source=special-records', '', 'special-overview'],
  ['/', '#strength-plan', '', 'strength-overview'],
  ['/', '#/strength-records', '', 'strength-overview'],
  ['/', '#/strength-analysis', '', 'strength-overview'],
  ['/', '#/strength-assessment', '', 'strength-overview'],
  ['/', '#/special-schedule', '', 'special-overview'],
  ['/training-plans', '#/strength-enode', '', 'strength-enode'],
  ['/', '#/special-records', '', 'special-records'],
  ['/', '#/data-completeness', '', 'data-completeness'],
  ['/', '#/data-import', '', 'data-import'],
  ['/', '#/team-training-stats', '', 'special-overview'],
  ['/', '#/data-import-history', '', 'data-import'],
])('路径 %s、片段 %s、查询 %s 打开 %s', (pathname, hash, search, page) => {
  expect(pageFromLocation({ pathname, hash, search })).toBe(page);
});
