import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Project } from '../types';
vi.mock('../components/EChart', () => ({ EChart: () => null }));
import * as controls from './TrainingControls';
import { SpecialTrainingDashboard } from './SpecialTrainingDashboard';
import { StrengthTrainingDashboard } from './TrainingDashboards';
import { StrengthDayStatusPanel } from './StrengthDayStatusPanel';
it.each(['ROWING', 'CYCLING_ROAD', 'VOLLEYBALL'] as const)('%s 专项训练复用顶部筛选、日历和四个功能标签', (project: Project) => {
  const html = renderToStaticMarkup(createElement(SpecialTrainingDashboard, {
    project, teamId: 12, athletes: [],
    renderFilters: controls => createElement('div', null, '全局训练筛选', controls),
  }));
  expect(html).toMatch(/strength-overview-fixed[\s\S]*全局训练筛选[\s\S]*运动员：[\s\S]*回到今日/);
  expect(html.match(/aria-label="搜索运动员"/g)).toHaveLength(1);
  expect(html).toContain('aria-label="专项训练日历"');
  expect(html).toContain('aria-label="日历视图"');
  expect(html).toContain('正在同步专项训练数据');
  expect(html).toMatch(/aria-selected="true"[^>]*>训练分析<\/button>/);
  for (const label of ['计划情况','能力与测试','冠军模型']) expect(html).toContain('>'+label+'</button>');
  expect(html).not.toMatch(/athlete-analysis-selector|对标运动员|选择周日期|体能训练日历/);
});

it('从队伍统计入口打开专项页时日历定位到目标日期，不沿用体能状态', () => {
  const html = renderToStaticMarkup(createElement(SpecialTrainingDashboard, {
    project: 'ROWING', teamId: 12, athletes: [],
    renderFilters: controls => controls,
    teamTraining: {teamId: 12, date: '2026-12-15', focus: true},
  }));
  expect(html).toMatch(/aria-label="训练日期"[^>]+value="2026-12-15"/);
  expect(html).toMatch(/aria-label="2026-12-15"[^>]+aria-pressed="true"/);
  expect(html).toContain('队伍有计划');
  expect(html).toContain('有实训记录');
  expect(html).not.toContain('未完成');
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
  expect(html).toContain('<button type="button" class="primary-button" data-action="edit">添加计划</button>');
  const select = html.match(/<select[^>]*aria-label="训练状态"[^>]*>(.*?)<\/select>/)?.[1];
  expect(select?.match(/<option(?: selected="")?>[^<]+<\/option>/g)).toHaveLength(8);
  expect(select).toContain(`<option selected="">${label}</option>`);
});

it.each([
  ['专项', SpecialTrainingDashboard],
  ['体能', StrengthTrainingDashboard],
] as const)('%s冠军模型页只显示队伍模型，不再附加项目参考资料', (label, Dashboard) => {
  const { TrainingTabs } = controls;
  const tabs = vi.spyOn(controls, 'TrainingTabs').mockImplementation((props) =>
    createElement(TrainingTabs, { ...props, analysisTab: 'champion' })
  );
  try {
    const html = renderToStaticMarkup(
      createElement(Dashboard, {
        project: 'ROWING',
        teamId: 12,
        athletes: [],
        renderFilters: (filters) => filters,
      })
    );
    expect(html).toContain(label + '冠军模型');
    expect(html).not.toMatch(/项目参考资料|champion-reference/);
  } finally {
    tabs.mockRestore();
  }
});
