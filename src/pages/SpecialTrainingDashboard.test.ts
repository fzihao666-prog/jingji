import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Project } from '../types';
vi.mock('../components/SpecialChampionModel', () => ({
  SpecialChampionModel: ({ project }: { project: string }) => createElement('section', { 'data-champion-project': project }, '冠军模型：世界最好成绩与男女陆上模型'),
}));
vi.mock('../components/EChart', () => ({ EChart: () => null }));
import { SpecialTrainingDashboard } from './SpecialTrainingDashboard';
import { StrengthTrainingDashboard } from './TrainingDashboards';
function render(project: Project) {
  return renderToStaticMarkup(createElement(SpecialTrainingDashboard, { project, from: '2026-10-01', to: '2026-10-31', onPlanOpen() {} }));
}
it('赛艇专项首页在训练数据未加载时也挂载原冠军模型', () => {
  const html = render('ROWING');
  expect(html).toContain('data-champion-project="ROWING"');
  expect(html).not.toContain('专业参考标准需审核');
});
it.each(['CYCLING_ROAD', 'VOLLEYBALL'] as const)('%s不装配水上专项冠军模型', project => {
  expect(render(project)).not.toContain('data-champion-project');
});

it('全局队伍筛选由应用维护，专项首页不再显示局部队伍选择', () => {
  const html = renderToStaticMarkup(createElement(SpecialTrainingDashboard, {
    project: 'ROWING', teamId: 12, from: '2026-10-01', to: '2026-10-31', onPlanOpen() {},
  }));
  expect(html).not.toContain('专项训练队伍筛选');
  expect(html).toContain('正在同步专项训练数据');
});

it('专项首页将训练计划放到筛选栏同一组', () => {
  const filters = createElement('div', null, '全局训练筛选');
  const shared = { project: 'ROWING' as const, from: '2026-10-01', to: '2026-10-31', filters };
  const html = renderToStaticMarkup(createElement(SpecialTrainingDashboard, { ...shared, onPlanOpen() {} }));
  const header = html.match(/<header[^>]*>[\s\S]*?<\/header>/)?.[0] ?? '';
  expect(header).toMatch(/训练<\/h1>[\s\S]*app-page-header-filter-row[\s\S]*全局训练筛选[\s\S]*app-page-header-filter-actions[\s\S]*训练计划<\/button>/);
});

it('体能总览在顶部提供单一运动员筛选', () => {
  const html = renderToStaticMarkup(createElement(StrengthTrainingDashboard, {
    project: 'ROWING', athletes: [],
    renderFilters: (filters) => createElement('div', null, '全局训练筛选', filters),
  }));
  const header = html.match(/<header[^>]*>[\s\S]*?<\/header>/)?.[0] ?? '';
  expect(header).toContain('体能训练</h1>');
  expect(html).toMatch(/体能训练<\/h1>[\s\S]*strength-overview-fixed[\s\S]*全局训练筛选[\s\S]*运动员：/);
  expect(header).not.toMatch(/训练情况|训练计划|Enode VBT/);
  expect(html).not.toContain('athlete-analysis-selector');
});

it('训练计划区直接使用所选队伍名称，包括队伍暂无运动员时', () => {
  const html = renderToStaticMarkup(createElement(StrengthTrainingDashboard, {
    project: 'ROWING',
    teamId: 12,
    teamName: '测试队',
    athletes: [],
    renderFilters: (filters) => filters,
  }));
  expect(html).toContain('测试队 当日训练计划情况');
});
