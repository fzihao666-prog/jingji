import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { EChartsOption } from 'echarts';
import { init, use as registerCharts } from 'echarts/core';
import { RadarChart } from 'echarts/charts';
import { RadarComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import type { AbilityModelsPayload, AbilityResult } from '../../shared/ability-model';
import { readEarlierAbility } from './ability-history';
import { AbilityRadar, abilityRadarScale } from './AthleteAbilityCard';

registerCharts([RadarChart, RadarComponent, SVGRenderer]);
const chart = vi.hoisted(() => ({ option: {} as EChartsOption }));
vi.mock('./EChart', () => ({
  EChart: ({ option, label }: { option: EChartsOption; label: string }) => {
    chart.option = option;
    return createElement('div', { role: 'img', 'aria-label': label });
  },
}));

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

const renderProfile = (result: AbilityResult) =>
  renderToStaticMarkup(createElement(AbilityRadar, { result, profile: true }));

function testedOn(date: string, value: number) {
  return ['卧推', '卧拉', '深蹲'].map((name) => {
    const row = axis(name, value, 100, value);
    row.metrics[0].date = date;
    return row;
  });
}

it('档案默认选中两次对比，展开的明细按日期显示对应实测值和评分', () => {
  const html = renderProfile({
    dimensions: testedOn('2026-01-15', 111),
    beforeDimensions: testedOn('2026-01-08', 93),
  });
  expect(html.match(/type="radio"/g)).toHaveLength(2);
  expect(html).toContain('最近一次');
  expect(html).toContain('两次对比');
  expect(html.match(/<input[^>]*checked[^>]*>/g)).toEqual([
    expect.stringContaining('value="compare"'),
  ]);
  expect(html).toContain('>01/08</time>');
  expect(html).toContain('>01/15</time>');
  expect(html).toMatch(/<details[^>]* open[^>]*><summary>测试明细/);
  expect(html).not.toContain('ability-radar-reference-list');
  expect(html).toContain('<td>93 kg<small>93 分</small></td><td>111 kg<small>111 分</small></td>');
});

it('只有本次时隐藏切换，维度不足时可对比表格，保留真实零值和缺测', () => {
  const dimensions = testedOn('2026-01-15', 0);
  const html = renderProfile({ dimensions, beforeDimensions: [] });
  expect(html).not.toMatch(/radiogroup|上次|上一次测试/);
  expect(html).toContain('0 kg<small>0 分</small>');
  const partial = renderProfile({
    dimensions: dimensions.slice(0, 2),
    beforeDimensions: testedOn('2026-01-08', 90).slice(0, 2),
  });
  expect(partial).toContain('两次对比');
  expect(partial).not.toContain('role="img"');
  expect(partial).toContain('90 kg');
  const unscored = renderProfile({ dimensions: missing, beforeDimensions: [] });
  expect(unscored).toContain('0 kg<small>缺评分参考</small>');
  expect(unscored).toContain('<td>未测</td>');
});

it('同一轮测试分天完成时逐项显示日期，不用某一项的日期代表全图', () => {
  const dimensions = testedOn('2026-01-15', 90);
  dimensions[0].metrics[0].date = '2026-01-14';
  const html = renderProfile({ dimensions, beforeDimensions: testedOn('2025-12-20', 80) });
  const [legend, details] = html.split('<details');
  expect(legend).not.toMatch(/01-1[45]/);
  expect(legend).toContain('2025-12-20');
  expect(details).toContain('2026-01-14</time></td>');
  expect(details).toContain('2026-01-15</time></td>');
});

it('只读历史评分按手工记录日期展示，未测项目不会误当成实测明细', () => {
  const dimensions = testedOn('2026-01-15', 75).map((row) => ({ ...row, metrics: [] }));
  const html = renderProfile({
    dimensions,
    beforeDimensions: dimensions.map((row) => ({ ...row, score: 65 })),
    scoreDates: { current: '2026-01-15', previous: '2025-01-15' },
  });
  expect(html).toContain('历史满分');
  expect(html).toContain('>2025-01-15</time>');
  expect(html).toContain('>2026-01-15</time>');
  expect(html).toContain('<td>65 分</td><td>75 分</td>');
  expect(html).not.toMatch(/kg|未测/);
});

it('去掉重复的本队来源文案，保留参考值和两轮不同的标准', () => {
  const dimensions = testedOn('2026-01-15', 92);
  const beforeDimensions = testedOn('2026-01-08', 90);
  for (const d of [...dimensions, ...beforeDimensions]) {
    d.metrics[0].standard = { label: '手填参考', source: '本队模型', value: 100, unit: 'kg' };
  }
  beforeDimensions[0].metrics[0].standard!.value = 95;
  const html = renderProfile({ dimensions, beforeDimensions });
  expect(html).not.toMatch(/本队模型|手填参考/);
  expect(html).toContain('参考值');
  expect(html).toContain('上次 95 kg');
  expect(html).toContain('本次 100 kg');
  dimensions[1].metrics[0].standard = { label: '冠军标准', value: 101, unit: 'kg' };
  expect(renderProfile({ dimensions, beforeDimensions })).toContain('冠军标准 · 101 kg');
});

it('有两轮实测但没有评分时，切换用于明细，图例不声称有得分', () => {
  const html = renderProfile({ dimensions: missing, beforeDimensions: missing });
  expect(html).toContain('最近一次');
  expect(html).toContain('两次对比');
  expect(html).not.toContain('aria-label="图例"');
  expect(html.match(/300 s/g)).toHaveLength(2);
});

it.each([90, 100, 115, 1100])(
  '最高 %i 分时只绘制一条灰色虚线作为 100 分参考，红实线和蓝虚线保留',
  (score) => {
    const html = renderProfile({
      dimensions: testedOn('2026-01-15', score),
      beforeDimensions: testedOn('2026-01-08', 75),
    });
    const radar = init(null, undefined, { renderer: 'svg', ssr: true, width: 400, height: 300 });
    try {
      radar.setOption(chart.option);
      const svg = radar.renderToSVGString();
      const strokes = (color: string) =>
        (svg.match(/<(?:path|polyline)\b[^>]*>/g) ?? []).filter((path) =>
          path.includes('stroke="' + color + '"')
        );
      const reference = strokes('#858e9c');
      expect(reference).toHaveLength(1);
      expect(reference[0]).toContain('stroke-dasharray');
      expect(strokes('#2563d4').some((p) => p.includes('stroke-dasharray'))).toBe(true);
      expect(strokes('#c52e3a').some((p) => !p.includes('stroke-dasharray'))).toBe(true);
      if (score <= 100) {
        expect(html).toContain('外圈 100 分');
        expect(html).not.toContain('冠军标准（100 分）');
      } else {
        expect(html).toContain('冠军标准（100 分）');
      }
    } finally {
      radar.dispose();
    }
  }
);

function period(dimensions: Axis[]): AbilityModelsPayload {
  return {
    teamId: 9, project: 'ROWING', models: [], selectedId: null, catalog: [], canEdit: false,
    result: { dimensions, beforeDimensions: [] },
  };
}

it('当期有一项实测（含零值）或已有档案评分时，不用旧成绩补空项', async () => {
  const read = vi.fn(async () => period(missing));
  const scored = period([]);
  scored.result!.scoreDates = { current: '2026-02-01' };
  for (const data of [period(missing.slice(0, 2)), scored, { ...scored, result: null }]) {
    expect(await readEarlierAbility(data, '2026-02-01', read)).toBeUndefined();
  }
  expect(read).not.toHaveBeenCalled();
});

it('只读取所选时段之前的实测，日期按原指标分组且当期内容不变', async () => {
  const current = period([axis('握力', null, null, null)]);
  const old = axis('深蹲', 30, null, null);
  old.metrics[0].date = '2025-12-17';
  const previous = period([...missing, old]);
  const read = vi.fn(async () => previous);
  const result = await readEarlierAbility(current, '2026-03-01', read);
  expect(read).toHaveBeenCalledWith('0001-01-01', '2026-02-28');
  expect(result?.dates).toEqual([
    ['2025-12-17', new Set(['深蹲'])],
    ['2026-01-15', new Set(['握力', '测功仪'])],
  ]);
  expect(result?.data).toBe(previous);
  expect(current.result?.dimensions[0].metrics[0].value).toBeNull();
});

it('历史响应只有评分、没有实测、队伍或项目已变化、日期越界时不展示历史成绩', async () => {
  const current = period([]);
  const previous = period(missing);
  const scored = period([]);
  scored.result!.scoreDates = { current: '2025-12-01' };
  for (const data of [scored, current, { ...previous, teamId: 3 }, { ...previous, project: 'OTHER' }]) {
    expect(await readEarlierAbility(current, '2026-02-01', async () => data)).toBeUndefined();
  }
  expect(await readEarlierAbility(current, '2026-01-15', async () => previous)).toBeUndefined();
});
