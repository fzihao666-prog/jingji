import { expect, it } from 'vitest';
import { measure, plannedResults, rowState, type GridDraft } from './PlannedErgGrid';
const item = { id: 'main', title: '主训练', description: '', metres: 500, groups: 8 };
const cells = Object.fromEntries(
  ['1:45.1', '1:44.8', '1:44.6', '1:44.4', '1:44.6', '1:44.6', '1:44.5', '1:44.3'].flatMap(
    (v, i) => [
      ['v' + i, v],
      ['r' + i, [1, 5].includes(i) ? '24' : '25'],
    ]
  )
);
const row: GridDraft = {
  status: '完成',
  duration: '',
  distance: '',
  note: '',
  rpe: '',
  parts: { main: cells },
};
it('逐组成绩汇总精度和保存一致', () => {
  const result = measure(item, cells);
  expect(result.mean).toBeCloseTo(104.6125);
  expect(result.average).toBe(24.75);
  expect(plannedResults([item], row, '甲').ergItems?.[0]).toMatchObject({
    time: 836.9,
    distance: 4000,
    rate: 24.75,
  });
});
it('未录齐不推断完成，确认后按实做数量保存', () => {
  const main = { ...cells, v6: '', v7: '', r6: '', r7: '' };
  const draft = { ...row, parts: { main } };
  expect(rowState(item, draft)).toBe('待核对');
  expect(() => plannedResults([item], draft, '甲')).toThrow();
  expect(
    plannedResults([item], { ...draft, parts: { main: { ...main, count: '6' } } }, '甲')
  ).toMatchObject({ distance: 3, status: '部分完成' });
});
it('按时间间歇以距离为逐组成绩', () => {
  expect(
    measure(
      { ...item, ergMode: 'timedInterval', minutesPerGroup: 3, durationMin: 6, groups: 2 },
      { v0: '650', v1: '630' }
    )
  ).toMatchObject({ time: 360, distance: 1280, mean: 640 });
});
