import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { ProjectNameCatalog } from '../../shared/project-name-catalog';
import { ProjectCatalogEditor } from './ProjectCatalogEditor';
import { ProjectNameCatalogPanel } from './ProjectNameCatalogPanel';

it('目录在同一导航直接显示名称映射、训练项目和测试项目', () => {
  const markup = renderToStaticMarkup(
    createElement(ProjectNameCatalogPanel, { editable: true, revision: 0 })
  );
  expect([...markup.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((match) => match[1])).toEqual([
    '名称映射',
    '训练项目',
    '测试项目',
  ]);
  expect(markup).toContain('aria-current="true">名称映射');
});

it('项目编辑展示已有字段和高级配置，初始无可保存改动', () => {
  const project = {
    kind: 'test' as const,
    name: '跳跃测试',
    sources: ['模板配置'],
    recordCount: 3,
  };
  const catalog: ProjectNameCatalog = {
    projects: [project],
    metrics: [],
    mappings: [],
    settings: [
      {
        kind: 'test',
        name: project.name,
        fields: [{ source: '实测', name: '跳高', unit: 'cm', protocol: '反向纵跳', version: '2' }],
      },
    ],
  };
  const markup = renderToStaticMarkup(
    createElement(ProjectCatalogEditor, {
      project,
      catalog,
      onClose: () => {},
      onSaved: () => {},
    })
  );
  expect(markup).toContain('value="实测"');
  expect(markup).toContain('value="反向纵跳"');
  expect(markup).toContain('value="2"');
  expect(markup).toContain('type="submit" disabled=""');
  expect(markup).not.toContain('<table');
});
