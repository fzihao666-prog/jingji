import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { abilityMetricKey } from '../../shared/ability-model';
import {
  ChampionProjectPicker,
  championProjectOptions,
  customProjectIssue,
  type ChampionChoice,
} from './ChampionProjectPicker';

function choice(
  code: string,
  side: ChampionChoice['side'] = 'center',
  protocol = ''
): ChampionChoice {
  const selection = { code, side };
  const measurement = {
    label: '握力',
    unit: 'kg',
    direction: 'higher_better' as const,
    protocol,
    protocolVersion: 'V2',
    testType: '体能测试',
    testContext: '',
    trialMode: 'single' as const,
    allowsTarget: true,
  };
  return {
    key: abilityMetricKey(selection),
    side,
    selection,
    metric: { ...measurement, code, measurement, editable: true, valueKind: 'number' },
  };
}

it('重名测试过滤后仍保留口径、侧别、单位和方向', () => {
  const standing = choice('standing', 'left', '站姿');
  const sitting = choice('sitting', 'left', '坐姿');
  const options = [sitting, standing, choice('right', 'right', '站姿')];
  expect(championProjectOptions(options, ' 坐 姿 ')).toEqual([
    {
      option: sitting,
      name: '握力 · 左侧',
      hint: '千克 · 越大越好 · 坐姿 · V2',
    },
  ]);
  expect(championProjectOptions(options, '右侧')).toEqual([
    {
      option: options[2],
      name: '握力 · 右侧',
      hint: '千克 · 越大越好',
    },
  ]);
  expect(championProjectOptions(options, 'ＫＧ')).toHaveLength(3);
  expect(championProjectOptions(options, '臂力')).toEqual([]);
});

it('专项计时清楚展示分秒、成绩方向和多试次取值方式', () => {
  const test = choice('sprint');
  Object.assign(test.metric.measurement, {
    label: '500 米冲刺',
    unit: 's',
    trialMode: 'best',
    direction: 'lower_better',
    testType: '专项测试',
  });
  expect(championProjectOptions([test], '500米')).toEqual([
    {
      option: test,
      name: '500 米冲刺',
      hint: '分:秒 · 越小越好 · 多次取最佳值',
    },
  ]);
});

it.each([
  [' ', 'kg', '请填写项目名称。'],
  ['握力', ' ', '请填写项目单位。'],
  ['握力', 'k?g', '请检查单位，例如米、秒或 kg。'],
  ['握力', 'kg', ''],
  ['配速', '秒/500米', ''],
  ['功率', 'W/kg', ''],
  ['最大摄氧量', 'ml/kg/min', ''],
])('自定义「%s」的单位「%s」随项目校验', (label, unit, issue) => {
  expect(customProjectIssue(label, unit)).toBe(issue);
});

function render(options: ChampionChoice[], selected: ReadonlySet<string>, atLimit: boolean) {
  return renderToStaticMarkup(
    createElement(ChampionProjectPicker, {
      options,
      selected,
      atLimit,
      onCreate: () => {},
      onClose: () => {},
      onToggle: () => {},
      onDraftChange: () => {},
    })
  );
}

it('无目录也可以创建自定义项目，内嵌操作不会直接提交外层表单', () => {
  const html = render([], new Set(), false);
  expect(html).toContain('搜索测试项目');
  expect(html).toContain('自定义项目');
  expect(html).not.toMatch(/<form|type="submit"/);
});

it('达到上限时只能取消已选项，不能增加项目', () => {
  const first = choice('grip', 'left');
  const html = render([first, choice('grip', 'right')], new Set([first.key]), true);
  const boxes = html.match(/<input type="checkbox"[^>]*>/g);
  expect(boxes).toHaveLength(2);
  expect(boxes?.[0]).toContain('checked');
  expect(boxes?.[0]).not.toContain('disabled');
  expect(boxes?.[1]).toContain('disabled');
  expect(html).toContain('已达上限');
});
