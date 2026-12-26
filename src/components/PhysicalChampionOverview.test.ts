import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import {
  PHYSICAL_CHAMPION_DIMENSIONS,
  type PhysicalChampionPayload,
  type PhysicalReference,
} from '../../shared/physical-champion';
import { PhysicalChampionOverview } from './PhysicalChampionOverview';

const reference: PhysicalReference = {
  id: 1,
  revision: 0,
  key: 'vertical_jump',
  label: '纵跳',
  unit: 'cm',
  value: 50,
  protocol: 'CMJ双手叉腰',
  protocolVersion: '',
  testContext: '',
  side: 'center',
  direction: 'higher_better',
  sourceType: 'estimated',
  sourceNote: '估算资料',
  project: 'ROWING',
  reviewStatus: 'reviewed',
  sourceNature: 'estimated',
  version: 1,
  effectiveFrom: '2026-01-01',
  effectiveTo: null,
  position: 'open',
  referenceLevel: 'open',
  referenceLabel: '纵跳参考',
  dimensionVersion: 'v1',
  measurementCodes: ['vertical_jump_cm'],
  measurementUnit: 'cm',
  weightRelative: false,
  gender: '男',
  event: 'open',
  weightClass: 'open',
  ageGroup: 'adult',
};
it.each([
  [null, null],
  [null, 0],
  [null, 120],
  [1, null],
  [1, 0],
  [1, 120],
] as const)(
  '两行模型按权限提供编辑入口，团队值保留缺失和真实0（权限标记%s，达成度%s）',
  (athleteId, achieved) => {
    const dimension = {
      key: reference.key,
      value: achieved === null ? null : achieved / 2,
      achievedPercent: achieved,
      difference: achieved === null ? null : achieved / 2 - 50,
      scoringEligible: false,
      testDate: null,
      pendingReason: null,
      referenceId: 1,
      referenceVersion: 1,
      factMeasurementId: null,
      calculationVersion: 'test',
      appliedReference: reference,
    };
    const group: PhysicalChampionPayload['groups'][number] = {
      id: 'g',
      label: '男子',
      gender: '男',
      event: 'open',
      weightClass: 'open',
      ageGroup: 'adult',
      referenceLevel: 'open',
      references: [reference],
      team: [{ ...dimension, sampleCount: achieved === null ? 0 : 1 }],
      athletes: [
        {
          athleteId: 1,
          athleteName: '合成运动员',
          score: achieved,
          scoringEligible: false,
          coverage: achieved === null ? 0 : 1,
          dimensions: [dimension],
        },
      ],
      trend: [
        {
          date: '2026-10-01',
          score: achieved,
          scoringEligible: false,
          sampleCount: achieved === null ? 0 : 1,
          athleteId: null,
          coverage: achieved === null ? 0 : 1,
        },
      ],
    };
    const html = renderToStaticMarkup(
      createElement(PhysicalChampionOverview, {
        group,
        canEdit: athleteId === 1,
        onSave: async () => {},
      })
    );
    expect(html.match(/<th scope="row">/g) || []).toHaveLength(2);
    expect(html).toContain('<th scope="row">冠军模型</th>');
    expect(html).toContain('<th scope="row">团队平均</th>');
    expect(html).toContain('估算参考，不参与正式评分');
    expect(html).not.toContain('<details');
    expect(html).not.toContain('展示性达成度');
    expect(html).not.toContain('趋势');
    expect(html).not.toContain('参考差距分析');
    expect(html).not.toContain('<input');
    if (athleteId === 1) expect(html).toContain('修改冠军标准');
    else expect(html).not.toContain('修改冠军标准');
    expect(html).toContain(achieved === null ? '<td>—</td>' : '<td>' + achieved / 2 + '</td>');
  }
);

it.each([
  ['CYCLING_ROAD', true],
  ['CYCLING_ROAD', false],
  ['CYCLING_TRACK', true],
  ['CYCLING_TRACK', false],
  ['VOLLEYBALL', true],
  ['VOLLEYBALL', false],
] as const)(
  '%s未配置冠军值仍显示通用两行、真实团队数据和编辑入口（可编辑%s）',
  (project, canEdit) => {
    const group: PhysicalChampionPayload['groups'][number] = {
      id: 'g',
      label: '女子成人组',
      gender: '女',
      event: 'open',
      weightClass: 'open',
      ageGroup: 'adult',
      referenceLevel: 'open',
      references: [],
      team: [],
      athletes: [],
      trend: [],
      modelDimensions: PHYSICAL_CHAMPION_DIMENSIONS.map((item) => ({
        id: null,
        revision: 0,
        key: item.key,
        label: item.label,
        unit: item.unit,
        value: null,
        estimated: false,
      })),
    };
    group.team.push({
      key: 'vertical_jump',
      value: 40,
      achievedPercent: null,
      scoringEligible: false,
      difference: null,
      testDate: null,
      pendingReason: '冠军值待配置',
      referenceId: null,
      referenceVersion: null,
      factMeasurementId: null,
      calculationVersion: 'test',
      appliedReference: null,
      sampleCount: 1,
    });
    const html = renderToStaticMarkup(
      createElement(PhysicalChampionOverview, { group, canEdit, onSave: async () => {} })
    );
    expect(html.match(/<th scope="row">/g) || []).toHaveLength(2);
    expect(html).toContain('相对深蹲');
    expect(html).toContain('有氧能力');
    expect(html).toContain('最大摄氧量');
    expect(html).toContain('厘米');
    expect(html).toContain('瓦/千克');
    expect(html).toContain('毫升/千克/分钟');
    expect(html).not.toContain('<small>cm</small>');
    expect(html).not.toContain('VO₂max');
    expect(html).toContain('<td>40</td>');
    expect(html).not.toContain('<td>0</td>');
    expect(html).not.toContain('<td>55</td>');
    expect(html).toContain('未配置冠军值的指标暂不对比');
    expect(html.includes('修改冠军标准')).toBe(canEdit);
  }
);

it('小队对标复用冠军表，少于三项只显示实测均值并保留真实零', () => {
  const html = renderToStaticMarkup(
    createElement(PhysicalChampionOverview, {
      group: {
        references: [],
        modelDimensions: [
          {
            id: null,
            key: 'grip',
            revision: 0,
            label: '握力',
            value: 50,
            unit: 'kg',
            estimated: false,
          },
        ],
        team: [{ key: 'grip', value: 0, sampleCount: 1, achievedPercent: 0 }],
      },
      canEdit: true,
      editableKeys: ['grip'],
      onSave: async () => {},
    })
  );
  expect(html).toContain('修改冠军标准');
  expect(html).toContain('<td>50</td>');
  expect(html).toContain('<td>0</td>');
  expect(html).not.toMatch(/physical-champion-chart|对标运动员/);
});
