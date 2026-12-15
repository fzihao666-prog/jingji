import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AbilityEditor, ChampionAbilityPanel } from './AthleteAbilityCard';

function render(options: Pick<ComponentProps<typeof ChampionAbilityPanel>, 'kind' | 'testView' | 'preferredId'>) {
  return renderToStaticMarkup(
    createElement(ChampionAbilityPanel, {
      teamId: 10,
      from: '2026-01-01',
      to: '2026-01-31',
      athletes: [
        { id: 1, name: '甲队一号', teamId: 10 },
        { id: 2, name: '甲队二号', teamId: 10 },
        { id: 3, name: '乙队队员', teamId: 11 },
      ],
      ...options,
    })
  );
}

it.each([
  ['fitness', '体能'],
  ['special', '专项'],
] as const)('%s 测试固定类型和当前运动员', (kind, label) => {
  const html = render({ kind, testView: true, preferredId: 2 });
  expect(html).toContain(label + '冠军模型');
  expect(html).toContain('甲队二号');
  expect(html).not.toMatch(/甲队一号|乙队队员|测试类型|录入评分/);
});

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

it('体能冠军模型仅可切换本队运动员', () => {
  const html = render({ kind: 'fitness' });
  for (const text of ['体能队伍能力模型', '甲队一号', '甲队二号']) expect(html).toContain(text);
  expect(html).not.toMatch(/乙队队员|测试类型/);
});

it('所选运动员不在队伍范围时不回退到他人', () => {
  const html = render({ preferredId: 3, kind: 'special', testView: true });
  expect(html).toContain('当前范围暂无可对标的运动员');
  expect(html).not.toMatch(/甲队|乙队|配置能力模型/);
});
