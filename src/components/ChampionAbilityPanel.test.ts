import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AbilityEditor, AbilityModelWorkspace, championStandardPatch } from './AthleteAbilityCard';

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
    expect(html).toContain('新建测试指标');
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

it.each(['fitness', 'special'] as const)(
  '%s 编辑冠军模型默认展示项目清单，保留原有组合和适用范围',
  (fixedKind) => {
    const html = renderToStaticMarkup(
      createElement(AbilityEditor, {
        fixedKind,
        teamView: true,
        group: { gender: '女', event: '单人艇' },
        model: {
          id: 'example',
          revision: 1,
          kind: fixedKind,
          name: '青年组',
          dimensions: [
            {
              name: '速度',
              metrics: [
                { code: 'first', side: 'center', target: null },
                { code: 'second', side: 'center', target: null },
              ],
            },
          ],
        },
        catalog: [],
        onClose: () => {},
        onSaved: () => {},
        loadModel: async () => ({ models: [], catalog: [] }),
        saveDraft: async () => {
          throw new Error('仅渲染表单');
        },
        previewDraft: async () => {
          throw new Error('仅渲染表单');
        },
      })
    );
    expect(html).toContain('编辑冠军模型');
    expect(html).toContain('适用分组');
    expect(html).toContain('性别不限');
    expect(html.includes('小项不限')).toBe(fixedKind === 'special');
    expect(html.includes('单人艇')).toBe(fixedKind === 'special');
    expect(html).toContain('class="jm-group-label">速度');
    expect(html).toContain('已选 2 项');
    expect(html.match(/更多操作/g)).toHaveLength(2);
    expect(html).toContain('添加测试项目');
    expect(html).toContain('高级设置');
    expect(html).not.toMatch(/维度名称|上移指标|删除指标|新建测试指标|雷达图预览|评分依据/);
  }
);

it.each(['fitness', 'special'] as const)(
  '%s 新建冠军模型直接选项目，默认当前分组，不在空表单提示错误',
  (fixedKind) => {
    const html = renderToStaticMarkup(
      createElement(AbilityEditor, {
        fixedKind,
        teamView: true,
        teamName: '示例队',
        project: 'ROWING',
        canEditStandards: true,
        group: { gender: '女', event: '单人艇' },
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
    expect(html).toContain('新建冠军模型');
    expect(html).toContain(fixedKind === 'special' ? '示例队 · 专项训练' : '示例队 · 体能训练');
    expect(html).toContain(fixedKind === 'special' ? '适用分组，女子 · 单人艇' : '适用分组，女子');
    expect(html.includes('单人艇')).toBe(fixedKind === 'special');
    expect(html).toContain('搜索测试项目');
    expect(html).toContain('自定义项目');
    expect(html).toContain('已选 0 项 · 已填 0 项标准');
    expect(html).toContain('保存模型');
    expect(html).not.toMatch(/aria-invalid="true"|维度 1|添加维度|评分依据|选择已有指标/);
  }
);

it('模型保存时只提交已改动的本队标准，计时统一保存为秒', () => {
  const reference = { label: '冠军标准', value: 62, unit: 's', revision: 4, token: 'team-scope' };
  expect(championStandardPatch(undefined, true)).toEqual({});
  expect(championStandardPatch({ text: '', reference }, true)).toEqual({});
  expect(championStandardPatch({ text: '1:02', reference }, true)).toEqual({});
  expect(championStandardPatch({ text: '1:01.5', reference }, true)).toEqual({
    standard: 61.5,
    standardToken: 'team-scope',
    expectedRevision: 4,
  });
  expect(championStandardPatch({ text: '1:01.5', reference }, false)).toEqual({
    standard: 61.5,
    expectedRevision: 0,
  });
  expect(() => championStandardPatch({ text: '1:89', reference }, true)).toThrow();
  expect(() => championStandardPatch({ text: '0', reference }, true)).toThrow();
});
