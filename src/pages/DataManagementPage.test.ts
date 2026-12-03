import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DataManagementPage } from './DataManagementPage';

it('指标与标准直接展示共享测试项目库，不要求选队或配置成绩模板', () => {
  const html = renderToStaticMarkup(createElement(DataManagementPage));
  expect(html).toContain('测试项目库');
  expect(html).toContain('type="search"');
  for (const removed of [
    '运动项目',
    '队伍',
    '配置范围',
    '测试模板',
    '数据标准模块',
    '训练动作库',
    '评价标准',
    '数据映射',
    '单位与校验',
  ]) {
    expect(html).not.toContain(removed);
  }
});
