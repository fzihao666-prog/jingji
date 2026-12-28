import { expect, it } from 'vitest';
import { FMS_TEMPLATE_METRICS } from '../../shared/data-import-template';
import type { Athlete } from '../types';
import { completeness } from './completeness';

const athletes = [1, 2, 3, 4].map(
  (id) => ({ id, teamId: 1, project: 'ROWING', birthDate: '2006-01-01' }) as Athlete
);
const today = '2026-01-02';

it('同日按人合并，保留无记录队员并识别缺项', () => {
  const tests = FMS_TEMPLATE_METRICS.map(([, code]) => ({
    athleteId: 1,
    day: today,
    kind: 'fms',
    code,
  }));
  const rows = completeness(athletes, {
    today,
    tests: [...tests, ...tests, { ...tests[0], athleteId: 2 }],
  });
  expect(rows[0]).toMatchObject({ fms: 1, gaps: [] });
  expect(rows[1].gaps).toHaveLength(1);
  expect(rows[2]).toMatchObject({ fitness: 0, fms: 0 });
  expect(rows[2].missing).toContain('输送单位');
});

it('连续日期不跨队，未来及生日日期独立标记', () => {
  const tests = athletes.map(({ id }) => ({
    athleteId: id,
    kind: 'fitness',
    day: id === 4 ? '2006-01-01' : '2026-01-0' + id,
    code: null,
  }));
  const rows = completeness(athletes, { today, tests });
  expect(rows[0].issues.has('2026-01-01 连续日期')).toBe(true);
  expect(rows[2].issues.has('2026-01-03 未来日期')).toBe(true);
  expect(rows[3].issues.has('2006-01-01 与生日相同')).toBe(true);
  expect(
    completeness(
      athletes.map((a) => ({ ...a, teamId: a.id })),
      { today, tests }
    )[0].issues.size
  ).toBe(0);
});

import { report, type Results } from './completenessReport';
it('体测按日保留不同成绩和零，按指定对象和周期判断缺项', () => {
  const test = {
    athleteId: 1,
    kind: 'fitness',
    code: 'jump',
    label: '纵跳',
    day: today,
    unit: 'cm',
    value: 0,
  };
  const results: Results = {
    today,
    tests: [
      test,
      { ...test, value: 32 },
      { ...test, day: '2026-01-01', code: 'other', label: '其他' },
    ],
    plans: [
      { ...test, start: '2026-01-01', end: today },
      { ...test, start: '2026-01-01', end: today, code: 'bench', label: '卧推', unit: 'kg' },
    ],
  };
  const people = completeness(athletes, results);
  const grid = report(people, results, '体能测试', true, '', '', false);
  expect(grid.head).not.toContain('教练员');
  expect(grid.head).not.toContain('周期完整度');
  expect(grid.head).toContain('备注');
  expect(grid.lines[0].cells).toContain('0 / 32');
  expect(grid.lines[0].missing).toEqual(['卧推 (kg)']);
  expect(grid.lines[0].day).toBe('2026-01-02');
  expect(grid.lines[2].state).toBe('未测试');
  expect(report(people, results, '体能测试', true, '', '', true).lines).toHaveLength(4);
  expect(report(people, results, '体能测试', true, today, '', true).lines[0].state).toBe('未配置');
});
it('七项含零可合计，跨日期不拼分，共同带队按教练筛选', () => {
  const results = {
    today,
    tests: FMS_TEMPLATE_METRICS.map(([, code], i) => ({
      athleteId: 1,
      kind: 'fms',
      day: today,
      code,
      value: i ? 2 : 0,
    })),
  };
  const people = completeness(
    [
      {
        ...athletes[0],
        coachUsers: [
          { id: 1, displayName: '甲' },
          { id: 2, displayName: '乙' },
        ],
      },
    ],
    results
  );
  expect(report(people, results, 'FMS', false, '', '', false).lines[0].cells.slice(-4)).toEqual([
    12,
    '7/7',
    '',
    '',
  ]);
  expect(report(people, results, '综合统计', false, '', '', false, '1').lines.length).toBe(1);
  results.tests[0].day = '2026-01-01';
  expect(
    report(people, results, 'FMS', false, '', '', false).lines.map((l) => l.missing.length)
  ).toEqual([1, 6]);
});
it('数据异常保留单条异常标识并提供操作列', () => {
  const results: Results = {
    today,
    tests: [
      { athleteId: 1, kind: 'fitness', day: '2026-01-05', code: 'jump', label: '纵跳', value: 10 },
    ],
  };
  const grid = report(completeness(athletes, results), results, '数据异常', true, '', '', false);
  expect(grid.head.at(-1)).toBe('操作');
  expect(grid.head).not.toContain('备注');
  expect(grid.lines).toHaveLength(1);
  expect(grid.lines[0].issue).toBe('2026-01-05 未来日期');
  expect(grid.lines[0].cells.at(-1)).toBe('');
});
it('基础信息与 FMS 均提供备注列，基础信息按运动员行记录', () => {
  const results: Results = {
    today,
    tests: [{ athleteId: 1, kind: 'fms', day: today, code: 'fms_deep_squat', value: 2 }],
  };
  const people = completeness(athletes, results);
  const basic = report(people, results, '基础信息', true, '', '', false);
  expect(basic.head.at(-1)).toBe('备注');
  expect(basic.lines[0].day).toBe('');
  expect(basic.lines[0].cells.at(-1)).toBe('');
  const fms = report(people, results, 'FMS', true, '', '', false);
  expect(fms.head.at(-1)).toBe('备注');
  expect(fms.lines[0].day).toBe(today);
});
it('基础信息、体能测试、FMS 同名列位置统一，汇总列固定在末尾', () => {
  const results: Results = { today, tests: [] };
  const people = completeness(athletes, results);
  const basic = report(people, results, '基础信息', true, '', '', false).head;
  const fitness = report(people, results, '体能测试', true, '', '', false).head;
  const fmsGrid = report(people, results, 'FMS', true, '', '', false);
  for (const head of [basic, fitness, fmsGrid.head])
    expect(head.slice(-2)).toEqual(['缺失项', '备注']);
  expect(basic.at(-3)).toBe('完整度');
  expect(fmsGrid.head.at(-3)).toBe('完整度');
  expect(fitness.indexOf('测试日期')).toBe(3);
  expect(fmsGrid.head.indexOf('测试日期')).toBe(3);
  expect(fmsGrid.columns).toHaveLength(7);
  const fmsStart = fmsGrid.head.indexOf('测试日期') + 1;
  expect(fmsGrid.head.slice(fmsStart, fmsStart + 7)).toEqual(fmsGrid.columns);
});
