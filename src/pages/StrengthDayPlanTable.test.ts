import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { StrengthDayPlanTable, type StrengthDayPlanAction } from './StrengthDayPlanTable';

function render(actions?: StrengthDayPlanAction[]) {
  return renderToStaticMarkup(createElement(StrengthDayPlanTable, { actions }));
}

it('日计划为空时仍显示计划与实际分组表头', () => {
  const html = render();
  expect(html).toContain('scope="colgroup" colSpan="3">计划');
  expect(html).toContain('scope="colgroup" colSpan="3">实际');
  expect(html).toContain('实际负荷完成率');
  expect(html).toContain('暂无当日训练计划');
  expect(html).not.toContain('<tfoot>');
});

it('逐组展示数据，合计完成率按次数计算', () => {
  const html = render([
    { id: 'bench', name: '卧推', sets: [
      { id: 'a', plannedReps: 6, plannedWeightKg: 60, actualReps: 5, actualWeightKg: 60 },
      { id: 'b', plannedReps: 6, plannedWeightKg: 60, actualReps: 5, actualWeightKg: 60 },
    ] },
    { id: 'squat', name: '深蹲', sets: [
      { id: 'c', plannedReps: 12, plannedWeightKg: 80, actualReps: 12, actualWeightKg: 80 },
    ] },
  ]);
  expect(html).toMatch(/rowSpan="2">.*?>卧推<\/span>/);
  expect(html).toContain('第 2 组');
  expect(html).toContain('83.3%');
  expect(html).toMatch(/<tfoot>.*合计.*1,680.*1,560.*<td>91\.7%<\/td><td>92\.9%<\/td>/);
});

it('保留实际缺失，区分未填写的负荷和明确录入的零值', () => {
  const actions: StrengthDayPlanAction[] = [
    { id: 'bench', name: '卧推', sets: [
      { id: 'first', plannedReps: 10, plannedWeightKg: 22.5, actualReps: null, actualWeightKg: null },
    ] },
  ];
  expect(render(actions)).toMatch(/<tfoot>.*225.*<td>—<\/td><td>—<\/td>/);
  actions[0].sets[0].actualReps = 0;
  actions[0].sets[0].actualWeightKg = 22.5;
  expect(render(actions)).toMatch(/<tfoot>.*225.*<td>0<\/td><td>0%<\/td><td>0%<\/td>/);
});

it('仅补录实际次数时可计算次数完成率，实际负荷仍缺失', () => {
  const html = render([
    { id: 'bench', name: '卧推', sets: [
      { id: 'first', plannedReps: 10, plannedWeightKg: 20, actualReps: 8, actualWeightKg: null },
      { id: 'second', plannedReps: 10, plannedWeightKg: 20, actualReps: null, actualWeightKg: null },
    ] },
  ]);
  expect(html).toMatch(/<tfoot>.*400.*<td>—<\/td><td>40%<\/td><td>—<\/td>/);
});

it('计划负荷为零时不计算负荷完成率，超计划负荷可超过 100%', () => {
  const html = render([
    { id: 'bench', name: '卧推', sets: [
      { id: 'first', plannedReps: 10, plannedWeightKg: 0, actualReps: 10, actualWeightKg: 0 },
      { id: 'second', plannedReps: 10, plannedWeightKg: 20, actualReps: 10, actualWeightKg: 25 },
    ] },
  ]);
  expect(html).toMatch(/第 1 组.*?<td class="strength-rate-complete">100%<\/td><td>—<\/td><\/tr>/);
  expect(html).toMatch(/第 2 组.*?<td class="strength-rate-complete">100%<\/td><td>125%<\/td><\/tr>/);
  expect(html).toMatch(/<tfoot>.*<td>100%<\/td><td>125%<\/td>/);
});
