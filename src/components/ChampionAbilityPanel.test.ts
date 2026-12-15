import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ChampionAbilityPanel } from './AthleteAbilityCard';

function render(options: Partial<ComponentProps<typeof ChampionAbilityPanel>>) {
  return renderToStaticMarkup(createElement(ChampionAbilityPanel, {
    teamId: 10, from: '2026-01-01', to: '2026-01-31',
    athletes: [
      { id: 1, name: '甲队一号', teamId: 10 },
      { id: 2, name: '甲队二号', teamId: 10 },
      { id: 3, name: '乙队队员', teamId: 11 },
    ],
    ...options,
  }));
}

it.each([['fitness', '体能'], ['special', '专项']] as const)('%s 测试固定类型和当前运动员', (kind, label) => {
  const html = render({ kind, testView: true, preferredId: 2 });
  expect(html).toContain(label + '冠军模型');
  expect(html).toContain('甲队二号');
  expect(html).not.toMatch(/甲队一号|乙队队员|测试类型|录入评分/);
});

it('训练总览提供两类模型，队伍范围内可切换运动员', () => {
  const html = render({});
  for (const text of ['体能测试', '专项测试', '甲队一号', '甲队二号']) expect(html).toContain(text);
  expect(html).not.toContain('乙队队员');
});

it('所选运动员不在队伍范围时不回退到他人', () => {
  const html = render({ preferredId: 3, kind: 'special', testView: true });
  expect(html).toContain('当前范围暂无可对标的运动员');
  expect(html).not.toMatch(/甲队|乙队|配置能力模型/);
});
