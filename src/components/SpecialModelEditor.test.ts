import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TeamChampionModel } from './TeamChampionModel';

it('激流队伍没有运动员时仍显示队伍选择框，默认加载首支授权队伍', () => {
  const html = renderToStaticMarkup(
    createElement(TeamChampionModel, {
      project: 'CANOE_SLALOM',
      kind: 'special',
      athletes: [],
      teamId: null,
      canEditEntry: true,
      from: '2026-01-01',
      to: '2026-01-02',
      teams: [
        { project: 'CANOE_SLALOM', id: 10, name: '甲队', athleteCount: 0 },
        { project: 'CANOE_SLALOM', id: 12, name: '乙队', athleteCount: 0 },
        { project: 'ROWING', id: 14, name: '其他项目', athleteCount: 0 },
      ],
    })
  );
  expect(html).toContain('配置队伍');
  expect(html).toContain('甲队');
  expect(html).toContain('乙队');
  expect(html).toContain('正在读取队伍模型');
  expect(html).not.toContain('其他项目');
  expect(html).not.toContain('选择队伍查看小队冠军模型');
});
import type { AbilityModel } from '../../shared/ability-model';
import { modelRows, specialDraft } from './SpecialModelEditor';

it('自定义名称、单位、方向和标准，拒绝无效标准及重复行', () => {
  const row = {
    ...modelRows()[0],
    label: '折返计时',
    unit: '秒',
    direction: 'lower_better' as const,
    value: '42.5',
  };
  const draft = specialDraft('绕标', [row]);
  expect(draft.additions).toEqual([
    { code: 'inline:0', label: '折返计时', unit: '秒', direction: 'lower_better' },
  ]);
  expect(draft.dimensions[0].metrics[0]).toMatchObject({ target: 42.5, basisMode: 'team' });
  expect(() => specialDraft('绕标', [row, row])).toThrow('重复');
  expect(() => specialDraft('绕标', [{ ...row, value: '0' }])).toThrow('正数');
});
it('调整标准、排序和复制不新建测试指标，复制不覆盖来源模型', () => {
  const model: AbilityModel = {
    kind: 'special',
    name: '小队模型',
    revision: 4,
    id: 'old',
    dimensions: ['绕标', '冲刺'].map((name, i) => ({
      name,
      metrics: [
        {
          code: 'm' + i,
          side: 'center',
          target: 8,
          basisMode: 'team',
          measurement: {
            label: name,
            direction: 'lower_better',
            unit: '秒',
            protocol: '',
            protocolVersion: '',
            testType: '专项测试',
            testContext: '',
            trialMode: 'single',
            allowsTarget: true,
          },
        },
      ],
    })),
  };
  const rows = modelRows(model).reverse();
  rows[0].value = '7';
  const edit = specialDraft('调整', rows, model);
  expect(edit).toMatchObject({ id: 'old', revision: 4 });
  expect(edit.dimensions[0].metrics[0]).toMatchObject({
    code: 'm1',
    target: 7,
    savedMeasurementKey: expect.any(String),
  });
  const copy = specialDraft('副本', rows, model, true);
  expect(copy.id).toBeUndefined();
  expect(copy.additions).toBeUndefined();
  expect(copy.dimensions[0].metrics[0]).toMatchObject({
    code: 'm1',
    target: 7,
    catalogMeasurementKey: expect.any(String),
  });
});
