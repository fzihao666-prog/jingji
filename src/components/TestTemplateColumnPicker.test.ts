import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { searchTestTemplateChoices, TestTemplateColumnPicker } from './TestTemplateColumnPicker';

it('搜索优先匹配测试名称，并能通过项目内的指标找到测试', () => {
  const choices = [
    { id: 'rowing', name: '赛艇测功仪', indicators: ['峰值功率'] },
    { id: 'series', name: '跳远系列测试', indicators: ['实测距离'] },
    { id: 'jump', name: '跳远', indicators: ['有效距离'] },
  ];
  expect(searchTestTemplateChoices(choices, '跳 远').map(({ id }) => id)).toEqual([
    'jump',
    'series',
  ]);
  expect(searchTestTemplateChoices(choices, '功率').map(({ id }) => id)).toEqual(['rowing']);
  expect(searchTestTemplateChoices(choices, '')).toEqual([]);
});

it('搜索单元格与队员信息和指标在同一行', () => {
  const html = renderToStaticMarkup(
    createElement(TestTemplateColumnPicker, {
      headers: ['姓名', '所属队伍', '测试日期', '跳远 · 有效距离（cm）'],
      fixedColumns: 3,
      choices: [],
      disabled: false,
      onChoose: () => true,
    })
  );
  expect(html.match(/<tr>/g)).toHaveLength(1);
  expect(html).toMatch(/<tr>.*测试日期.*有效距离（cm）.*role="combobox".*<\/tr>/);
});
