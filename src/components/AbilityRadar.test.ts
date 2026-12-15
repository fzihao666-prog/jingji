import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { AbilityResult } from '../../shared/ability-model';
import { AbilityRadar, abilityRadarScale } from './AthleteAbilityCard';

type Axis = AbilityResult['dimensions'][number];
function axis(
  name: string,
  value: number | null,
  reference: number | null,
  score: number | null,
  lower = false
): Axis {
  const unit = lower ? 's' : 'kg';
  return {
    name,
    score,
    validCount: score === null ? 0 : 1,
    metrics: [
      {
        label: name,
        code: name,
        side: 'center',
        value,
        unit,
        reference,
        referenceUnit: unit,
        score,
        standard: { label: reference === null ? '未配置' : '冠军标准', value: reference, unit },
        date: value === null ? null : '2026-01-15',
        target: null,
        protocol: '',
        basis: null,
        status: value === null ? 'unmeasured' : reference === null ? 'no_reference' : 'scored',
        method: score === null ? null : lower ? 'lower_better' : 'higher_better',
        basisSource: score === null ? null : 'system',
        evaluatedValue: null,
      },
    ],
  };
}
const missing = [
  axis('握力', 0, null, null),
  axis('深蹲', null, null, null),
  axis('测功仪', 300, null, null, true),
];
const render = (dimensions: Axis[], beforeDimensions = missing) =>
  renderToStaticMarkup(createElement(AbilityRadar, { result: { dimensions, beforeDimensions } }));

it('无标准时保留实测、未测及真实零值，不绘制虚构的标准线', () => {
  const html = render(missing);
  expect(html).toContain('握力 · 0 kg · 未配置冠军标准');
  expect(html).toContain('深蹲 · 未测');
  expect(html).toContain('测功仪 · 300 s');
  expect(html).not.toMatch(/100 分|达成率|本次测试 0 分/);
});

it('达标和超过标准分别标注，同一量程覆盖上次和本次的最大值', () => {
  const dimensions = [
    axis('握力', 60, 50, 120),
    axis('深蹲', 100, 100, 100),
    axis('测功仪', 300, 360, 120, true),
  ];
  const beforeDimensions = [axis('握力', 72, 50, 144), ...missing.slice(1)];
  expect(abilityRadarScale({ dimensions, beforeDimensions })).toEqual({ max: 160, splitNumber: 8 });
  const html = render(dimensions, beforeDimensions);
  expect(html).toContain('冠军标准（100 分）');
  expect(html).toContain('外圈 160 分');
  expect(html).toContain('达成率 120% · 优于标准 10 kg');
  expect(html).toContain('达成率 120% · 优于标准 60 s');
  expect(html).toContain('达成率 100% · 达标');
  expect(html).toContain('上一次测试 144 分');
});

it('缺少部分指标标准时保留有效分数，完整零分可区分', () => {
  const html = render([axis('握力', 0, 50, 0), ...missing.slice(1)]);
  expect(html).toContain('达成率 0%');
  expect(html).toContain('本次测试 0 分');
  expect(html).toContain('本次测试 —');
  expect(html).not.toContain('冠军标准（100 分）');
});
