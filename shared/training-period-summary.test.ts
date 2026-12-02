import { expect, it } from 'vitest';
import { trainingPeriodSummary } from './training-period-summary.js';

it('实际课次按编号去重，恢复日报缺失不删除课次，实测零值保留', () => {
  const first = {
    id: 1,
    durationMin: 40,
    durationReported: true,
    srpe: 200,
    rpe: 5,
    trainingCategory: 'physical',
  };
  const sameSession = { ...first, status: 'missing' };
  expect(
    trainingPeriodSummary([
      first,
      sameSession,
      {
        id: 2,
        durationMin: 0,
        durationReported: true,
        srpe: 0,
        rpe: 0,
        trainingCategory: 'special',
      },
      { id: 3, durationMin: 90, durationReported: false, srpe: 999, rpe: null },
    ])
  ).toEqual({
    sessions: 3,
    totalDurationMin: 40,
    totalSrpe: 200,
    durationSampleCount: 2,
    loadSampleCount: 2,
    durationByCategory: { physical: 40, special: 0, recovery: null, unclassified: null },
  });
});

it('缺少时长和 RPE 保持空值', () => {
  expect(trainingPeriodSummary([])).toMatchObject({
    sessions: null,
    totalDurationMin: null,
    totalSrpe: null,
  });
  expect(
    trainingPeriodSummary([{ id: 1, durationMin: 30, durationReported: false, srpe: 150, rpe: 5 }])
  ).toMatchObject({ sessions: 1, totalDurationMin: null, totalSrpe: null });
  expect(
    trainingPeriodSummary([{ id: 1, durationMin: 0, durationReported: true, srpe: 0, rpe: 0 }])
  ).toMatchObject({ sessions: 1, totalDurationMin: 0, totalSrpe: 0 });
});
