import { expect, it } from 'vitest';
import type { TeamPlanInput } from '../../shared/team-plan';
import { emptyPlanWeek, newWeekSession } from '../../shared/team-plan-week';
import {
  getWeekPlanImportChanges,
  prepareWeekPlanImport,
  weekPlanHasChanges,
} from './special-week-plan-editing';

const monday = '2026-12-07';
const tuesday = '2026-12-08';
const unchanged = {
  ...newWeekSession('keep', monday, 'morning'),
  content: '技术练习',
  distanceKm: 5,
};
const removed = { ...newWeekSession('remove', tuesday, 'afternoon'), content: '力量练习' };
const override = (sessionId: string) => ({
  athleteId: 1,
  sessionId,
  changes: { durationMin: 35 },
  reason: '调整',
  createdBy: 1,
  updatedBy: 1,
  createdAt: '',
  updatedAt: '',
});
const base: TeamPlanInput = {
  title: '周计划',
  startDate: monday,
  endDate: '2026-12-13',
  data: {
    goal: '目标',
    focus: '重点',
    week: { ...emptyPlanWeek(), slots: { [monday + ':evening']: 'rest' } },
    sessions: [unchanged, removed],
    overrides: [override('keep'), override('remove')],
  },
};

it('导入留空会标出清空，未改的训练保留原 ID、额外数据和个人调整', () => {
  const imported: TeamPlanInput = {
    ...base,
    data: {
      goal: '',
      focus: '',
      week: emptyPlanWeek(),
      sessions: [
        { ...newWeekSession('excel-1', monday, 'morning'), content: '技术练习' },
        { ...newWeekSession('excel-2', tuesday, 'morning'), content: '恢复' },
      ],
      overrides: [],
    },
  };
  const prepared = prepareWeekPlanImport(imported, base);
  expect(prepared.data.sessions[0]).toEqual(unchanged);
  expect(prepared.data.overrides).toEqual([override('keep')]);
  expect(getWeekPlanImportChanges(base, prepared)).toMatchObject({
    slots: {
      [monday + ':evening']: '清空',
      [tuesday + ':morning']: '新增',
      [tuesday + ':afternoon']: '清空',
    },
    removedOverrides: 1,
    metadata: ['本周重点'],
  });
});

it('未改内容、跨时段顺序及旧空格标记不触发保存，时段内内容改变仍触发', () => {
  const same: TeamPlanInput = {
    ...base,
    title: '周计划 ',
    data: {
      ...base.data,
      sessions: [removed, unchanged],
      week: {
        ...emptyPlanWeek(),
        slots: { [monday + ':morning']: 'unscheduled', [monday + ':evening']: 'rest' },
      },
    },
  };
  expect(weekPlanHasChanges(base, same)).toBe(false);
  expect(
    weekPlanHasChanges(base, {
      ...same,
      data: {
        ...same.data,
        sessions: [removed, { ...unchanged, durationMin: 10 }],
      },
    })
  ).toBe(true);
});

it('旧数字周次与同义文本等价，自定义周次仍会标出变更', () => {
  const withPhaseWeek = (phaseWeek: number | string): TeamPlanInput => ({
    ...base,
    data: { ...base.data, week: { ...emptyPlanWeek(), phaseWeek } },
  });
  const previous = withPhaseWeek(1);
  for (const phaseWeek of ['1', '第1周']) {
    const same = withPhaseWeek(phaseWeek);
    expect(weekPlanHasChanges(previous, same)).toBe(false);
    expect(getWeekPlanImportChanges(previous, same).metadata).toEqual([]);
  }
  const adjusted = withPhaseWeek('调整周');
  expect(weekPlanHasChanges(previous, adjusted)).toBe(true);
  expect(getWeekPlanImportChanges(previous, adjusted).metadata).toEqual(['阶段周次']);
});
