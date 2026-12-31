import { expect, it } from 'vitest';
import { strengthWorkbenchRows, type WorkbenchEntry } from './strength-workbench';

const actions = [{ id: 'action', name: '深蹲', sets: [{ id: 'set', plannedReps: 6, plannedWeightKg: 80 }] }];

it('未参加已登记，部分完成即使次数达标也不计为已完成', () => {
  const members = [1, 2].map(id => ({ id, name: String(id), injuryStatus: null, hasPhysicalSession: false }));
  const rows = strengthWorkbenchRows(members, [
    { athleteId: 1, status: '在训', actions, actual: [], completionStatus: '未参加' },
    { athleteId: 2, status: '在训', actions, actual: [{ id: 'set', actualReps: 6, actualWeightKg: 80 }], completionStatus: '部分完成' },
  ]);
  expect(rows[0].matches).toMatchObject({ missing: false, completed: false, incomplete: true });
  expect(rows[1].matches).toMatchObject({ missing: false, completed: false, incomplete: true });
});

it('逐日状态、计划与实录筛出对应运动员，伤病限制按训练情况统计', () => {
  const members = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(id => ({
    id, name: String(id), injuryStatus: id === 4 ? 'rehab' as const : null, hasPhysicalSession: id === 3,
  }));
  const entries: WorkbenchEntry[] = [
    { athleteId: 2, status: '在训', actions: [], actual: [] },
    { athleteId: 3, status: '在训', actions, actual: [] },
    { athleteId: 4, status: '在训', actions, actual: [{ id: 'set', actualReps: 4, actualWeightKg: null }] },
    { athleteId: 5, status: '在训', actions, actual: [{ id: 'set', actualReps: 0, actualWeightKg: 0 }] },
    { athleteId: 6, status: '在训', actions, actual: [{ id: 'set', actualReps: 6, actualWeightKg: 75 }] },
    { athleteId: 7, status: '休息日', actions, actual: [] },
    { athleteId: 8, status: '在训', actions, actual: [{ id: 'other-set', actualReps: 6, actualWeightKg: 80 }] },
    { athleteId: 9, status: '伤病限制', actions: [], actual: [] },
  ];
  const rows = strengthWorkbenchRows(members, entries);
  expect(rows.filter(row => row.matches.expected).map(row => row.id)).toEqual([1, 2, 3, 4, 5, 6, 8]);
  expect(rows.filter(row => row.matches.planned).map(row => row.id)).toEqual([3, 4, 5, 6, 8]);
  expect(rows.filter(row => row.matches.unplanned).map(row => row.id)).toEqual([1, 2]);
  expect(rows.filter(row => row.matches.missing).map(row => row.id)).toEqual([3, 4, 8]);
  expect(rows.filter(row => row.matches.incomplete).map(row => row.id)).toEqual([5]);
  expect(rows.filter(row => row.matches.completed).map(row => row.id)).toEqual([6]);
  expect(rows.filter(row => row.matches.injury).map(row => row.id)).toEqual([9]);
  expect(rows[3]).toMatchObject({ hasActualInput: true, recordedCount: 0 });
});
