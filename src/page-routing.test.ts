import { expect, it } from 'vitest';
import { pageFromLocation } from './page-routing';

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
  ['/', '#/data-import', '', 'data-import'],
  ['/', '#/team-training-stats', '', 'special-overview'],
  ['/', '#/data-import-history', '', 'data-import'],
])('路径 %s、片段 %s、查询 %s 打开 %s', (pathname, hash, search, page) => {
  expect(pageFromLocation({ pathname, hash, search })).toBe(page);
});
