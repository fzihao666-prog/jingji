import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AbilityEditor, AbilityModelWorkspace } from './AthleteAbilityCard';

it.each(['fitness', 'special'] as const)(
  '档案 %s 模型编辑器同时提供选择和新增指标入口',
  (fixedKind) => {
    const html = renderToStaticMarkup(
      createElement(AbilityEditor, {
        fixedKind,
        model: null,
        catalog: [],
        onClose: () => {},
        onSaved: () => {},
        loadModel: async () => ({ models: [], catalog: [] }),
        saveDraft: async () => {
          throw new Error('仅渲染表单');
        },
      })
    );
    expect(html).toContain('选择已有指标');
    expect(html).toContain('新增测试指标');
    expect(html).toContain('保存模型');
  }
);

it.each(['fitness', 'special'] as const)(
  '%s 队伍视图不挂载个人档案或第二个运动员选择器',
  (kind) => {
    const html = renderToStaticMarkup(
      createElement(AbilityModelWorkspace, {
        kind,
        teamId: 10,
        athleteId: 1,
        from: '2026-01-01',
        to: '2026-01-31',
        renderTeam: () => null,
      })
    );
    expect(html).toContain('正在读取队伍模型');
    expect(html).not.toMatch(/对标运动员|个人雷达图|录入测试结果|personal-ability-card/);
  }
);
