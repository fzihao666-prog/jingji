import { createElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { TestProjectDirectory } from '../../shared/test-template';
import { ManagementTable } from '../components/DataManagementWorkspace';
import { DataManagementPage } from './DataManagementPage';

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState) };
});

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

it('分类筛选只列出项目中实际存在的类别，并显示中文名称', () => {
  const directory: TestProjectDirectory = {
    categories: ['fitness', 'special', 'flexibility'],
    canManageProject: false,
    metrics: [],
    projects: ['fitness', 'fitness', 'flexibility'].map((category, index) => ({
      id: String(index),
      name: `测试项目 ${index}`,
      category,
      active: true,
      editable: false,
      teamScoped: false,
      aliases: [],
      fields: [],
    })),
  };
  vi.mocked(useState).mockReturnValueOnce([directory, vi.fn()]);

  const html = renderToStaticMarkup(createElement(DataManagementPage));
  expect(html).not.toContain('<option value="special">');
  expect(html.match(/<option value="fitness">体能测试<\/option>/g)).toHaveLength(1);
  expect(html).toContain('<option value="flexibility">柔韧性</option>');
});

it('选中的类别消失时按全部类别显示项目', async () => {
  const react = await vi.importActual<typeof import('react')>('react');
  vi.mocked(useState)
    .mockImplementationOnce(() => react.useState<unknown>(''))
    .mockImplementationOnce(() => react.useState<unknown>(['special']));

  const html = renderToStaticMarkup(createElement(ManagementTable, {
    title: '测试项目库',
    columns: ['测试项目'],
    filters: [{ label: '分类', options: [['fitness', '体能测试']] }],
    rows: [{ key: 'test', cells: ['深蹲'], searchable: ['深蹲'], filters: [['fitness']] }],
  }));

  expect(html).toContain('<option value="" selected="">全部</option>');
  expect(html).toContain('符合条件 1 / 1 项');
});
