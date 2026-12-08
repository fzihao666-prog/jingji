import { expect, it } from 'vitest';
import { appendProjectMetrics, moveTemplateProject } from './test-template-fields';

const load = { projectId: 'strength', code: 'weight' };
const relative = { projectId: 'strength', code: 'relative' };
const time = { projectId: 'speed', code: 'time' };
const height = { code: 'height' };

it('增补的指标插在已有测试项目后，新项目加在末尾', () => {
  expect(appendProjectMetrics([load, time, height], 'strength', [relative])).toEqual([
    load,
    relative,
    time,
    height,
  ]);
  expect(appendProjectMetrics([load], 'speed', [time])).toEqual([load, time]);
});

it('整组移动保留项目内指标顺序，也保留其他列之间原有的顺序', () => {
  expect(moveTemplateProject([load, time, relative, height], 'strength', 'speed', 1)).toEqual([
    time,
    load,
    relative,
    height,
  ]);
  expect(moveTemplateProject([time, load, relative, height], 'strength', 'speed', -1)).toEqual([
    load,
    relative,
    time,
    height,
  ]);
});
