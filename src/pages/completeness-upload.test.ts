import { expect, it } from 'vitest';
import type { Athlete } from '../types';
import { completeness } from './completeness';
import { uploadByDay } from './completeness-upload';

const today = '2026-01-02';
const athletes = [
  { id: 1, project: 'ROWING', teamId: 10, team: 'A队' },
  { id: 2, project: 'ROWING', teamId: 10, team: 'A队' },
  { id: 3, project: 'ROWING', teamId: 11, team: 'B队' },
] as Athlete[];

it('按队伍和测试日期统计体能测试与 FMS 上传人数，忽略范围外运动员', () => {
  const tests = [
    { athleteId: 1, day: '2026-01-01', kind: 'fitness', code: 'jump', value: 30 },
    { athleteId: 1, day: '2026-01-01', kind: 'fitness', code: 'run', value: 12 },
    { athleteId: 2, day: '2026-01-01', kind: 'fms', code: 'fms_deep_squat', value: 2 },
    { athleteId: 99, day: '2026-01-01', kind: 'fitness', code: 'jump', value: 20 },
    { athleteId: 3, day: '2026-01-02', kind: 'fms', code: 'fms_deep_squat', value: 3 },
  ];
  expect(uploadByDay(completeness(athletes, { today, tests }), tests)).toEqual([
    { project: 'ROWING', teamId: 10, team: 'A队', day: '2026-01-01', total: 2, fitness: 1, fms: 1 },
    { project: 'ROWING', teamId: 11, team: 'B队', day: '2026-01-02', total: 1, fitness: 0, fms: 1 },
  ]);
});
