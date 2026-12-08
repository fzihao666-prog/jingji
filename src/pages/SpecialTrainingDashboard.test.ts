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
import { StrengthDayStatusPanel } from './StrengthDayStatusPanel';
function render(project: Project) {
  return renderToStaticMarkup(createElement(SpecialTrainingDashboard, { project, from: '2026-10-01', to: '2026-10-31' }));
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
    project: 'ROWING', teamId: 12, from: '2026-10-01', to: '2026-10-31',
  }));
  expect(html).not.toContain('专项训练队伍筛选');
  expect(html).toContain('正在同步专项训练数据');
});

it('专项首页下线训练计划入口后保留全局筛选', () => {
  const filters = createElement('div', null, '全局训练筛选');
  const shared = { project: 'ROWING' as const, from: '2026-10-01', to: '2026-10-31', filters };
  const html = renderToStaticMarkup(createElement(SpecialTrainingDashboard, shared));
  const header = html.match(/<header[^>]*>[\s\S]*?<\/header>/)?.[0] ?? '';
  expect(header).toMatch(/训练<\/h1>[\s\S]*app-page-header-filter-row[\s\S]*全局训练筛选/);
  expect(header).not.toContain('训练计划</button>');
});

it('体能总览在顶部提供单一运动员筛选', () => {
  const html = renderToStaticMarkup(createElement(StrengthTrainingDashboard, {
    project: 'ROWING', athletes: [],
    renderFilters: (filters) => createElement('div', null, '全局训练筛选', filters),
  }));
  const header = html.match(/<header[^>]*>[\s\S]*?<\/header>/)?.[0] ?? '';
  expect(header).toContain('体能训练</h1>');
  expect(html).toMatch(/体能训练<\/h1>[\s\S]*strength-overview-fixed[\s\S]*全局训练筛选[\s\S]*运动员：/);
  expect(html).toMatch(/回到今日<\/button>[\s\S]*aria-label="训练日期"[\s\S]*aria-label="日历视图"/);
  expect(header).not.toMatch(/训练情况|训练计划|Enode VBT/);
  expect(html).not.toContain('athlete-analysis-selector');
});

it('训练数据加载时仍可访问分析标签，默认选中训练分析', () => {
  const html = renderToStaticMarkup(createElement(StrengthTrainingDashboard, {
    project: 'ROWING', athletes: [], renderFilters: (filters) => filters,
  }));
  expect(html).toMatch(/role="tablist" aria-label="体能分析模块"/);
  expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>训练分析<\/button>/);
  expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*>能力与测试<\/button>/);
  expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*>冠军模型<\/button>/);
  expect(html).toMatch(/role="tabpanel"[^>]*>[^]*正在同步分析数据/);
  expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*>计划情况<\/button>/);
  expect(html.match(/role="tabpanel"[^>]*\bhidden=""/g)).toHaveLength(3);
  expect(html).not.toContain('aria-label="训练计划区"');
});

it.each([
  [undefined, '在训'],
  ['在训', '在训'],
  ['休息日', '休息日'],
  ['伤病限制', '伤病限制'],
  ['康复训练', '康复训练'],
  ['缺席', '缺席'],
  ['临时调整', '临时调整'],
  ['未安排训练', '未安排训练'],
  ['训练数据未录入', '训练数据未录入'],
] as const)('训练状态 %s 显示为 %s，添加计划保持可点击', (status, label) => {
  const date = '2026-12-04';
  const html = renderToStaticMarkup(createElement(StrengthDayStatusPanel, {
    project: 'ROWING', athleteId: 1, name: '测试运动员', date, dateLabel: date,
    canEdit: true, canEditStatus: true,
    days: status ? [{ date, status, hasPlan: false, actualComplete: false }] : [],
    refresh() {}, showPlanMessage() {},
  }));
  expect(html).toContain('<button type="button" class="primary-button">添加计划</button>');
  const select = html.match(/<select[^>]*aria-label="训练状态"[^>]*>(.*?)<\/select>/)?.[1];
  expect(select?.match(/<option(?: selected="")?>[^<]+<\/option>/g)).toHaveLength(8);
  expect(select).toContain(`<option selected="">${label}</option>`);
});
