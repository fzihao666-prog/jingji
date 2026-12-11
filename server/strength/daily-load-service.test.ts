import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { initializeDatabase } from '../core/db-initialize.ts';
import { dailySrpeByAthletes } from './daily-load-service.ts';
import { strengthActualDuration } from '../../shared/strength-day-plan.ts';
import { strengthDaySnapshot } from './strength-day-actual.ts';

const fixture = vi.hoisted(() => ({ db: null as DatabaseSync | null }));
vi.mock('../core/db.ts', () => ({
  get db() {
    return fixture.db;
  },
}));
let db: DatabaseSync;

beforeAll(() => {
  vi.stubEnv('JWT_SECRET', 'daily-load-service-test-secret');
  db = new DatabaseSync(':memory:');
  fixture.db = db;
  initializeDatabase(db, { databasePath: ':memory:', databaseExistedBeforeStartup: true });
  db.exec(`INSERT INTO athletes(id,name,project) VALUES(99011,'聚合测试运动员','ROWING');
    INSERT INTO strength_day_statuses(project,athlete_id,training_date,status)
      VALUES('ROWING',99011,'2026-12-10','在训'),('ROWING',99011,'2026-12-11','在训');`);
  db.prepare(
    `INSERT INTO strength_day_actual_inputs
    (project,athlete_id,training_date,plan_set_id,duration_min,rpe)
    VALUES('ROWING',99011,'2026-12-10',?,30,7)`
  ).run('11111111-1111-4111-8111-111111111111');
  db.prepare(
    `INSERT INTO strength_day_actual_inputs
    (project,athlete_id,training_date,plan_set_id,duration_min,rpe)
    VALUES('ROWING',99011,'2026-12-10',?,20,5)`
  ).run('22222222-2222-4222-8222-222222222222');
  db.prepare(
    `INSERT INTO strength_day_actual_inputs
    (project,athlete_id,training_date,plan_set_id,duration_min,rpe)
    VALUES('ROWING',99011,'2026-12-11',?,10,0)`
  ).run('33333333-3333-4333-8333-333333333333');
  db.prepare(
    `INSERT INTO strength_day_actual_inputs
    (project,athlete_id,training_date,plan_set_id,duration_min,rpe)
    VALUES('ROWING',99011,'2026-12-11',?,NULL,8)`
  ).run('44444444-4444-4444-8444-444444444444');
});

afterAll(() => {
  db?.close();
  vi.unstubAllEnvs();
});

it('按日聚合组级 SRPE，不依赖课次', () => {
  expect(dailySrpeByAthletes([99011], 'ROWING', '2026-12-10', '2026-12-11')).toEqual([
    { date: '2026-12-10', srpe: 310 },
    { date: '2026-12-11', srpe: 0 },
  ]);
});

it('范围与运动员筛选生效，空输入返回空数组', () => {
  expect(dailySrpeByAthletes([99011], 'ROWING', '2026-12-11', '2026-12-11')).toEqual([
    { date: '2026-12-11', srpe: 0 },
  ]);
  expect(dailySrpeByAthletes([], 'ROWING', '2026-12-10', '2026-12-11')).toEqual([]);
});

it('同一运动员其他项目的组级记录不混入', () => {
  db.exec(`INSERT INTO strength_day_statuses(project,athlete_id,training_date,status) VALUES('VOLLEYBALL',99011,'2026-12-10','在训');
    INSERT INTO strength_day_actual_inputs(project,athlete_id,training_date,plan_set_id,duration_min,rpe)
      VALUES('VOLLEYBALL',99011,'2026-12-10','other',100,5);`);
  expect(dailySrpeByAthletes([99011], 'ROWING', '2026-12-10', '2026-12-10')).toEqual([
    { date: '2026-12-10', srpe: 310 },
  ]);
});

it('导入组参与汇总，历史课次保留标记，已关联组不会重复计入', () => {
  const insert =
    db.prepare(`INSERT INTO training_sessions(athlete_id,session_date,session_order,training_type,structure_type,intensity_zone,project_code,project_status,source,rpe,srpe,duration_min,duration_reported)
    VALUES(99011,?,1,'力量训练','体能训练','','ROWING','confirmed','file_import',5,150,30,1) RETURNING id`);
  const group = db.prepare(
    `INSERT INTO strength_result_sets(training_session_id,set_index,exercise_name,actual_reps,actual_weight_kg,duration_min,rpe) VALUES(?,1,'深蹲',10,10,?,?) RETURNING id`
  );
  const imported = insert.get('2026-12-12') as { id: number };
  group.get(imported.id, 30, 5);
  const historical = insert.get('2026-12-13') as { id: number };
  group.get(historical.id, 0, null);
  const linked = insert.get('2026-12-10') as { id: number };
  const result = group.get(linked.id, 30, 7) as { id: number };
  db.prepare('UPDATE strength_day_actual_inputs SET result_set_id=? WHERE plan_set_id=?').run(
    result.id,
    '11111111-1111-4111-8111-111111111111'
  );
  expect(dailySrpeByAthletes([99011], 'ROWING', '2026-12-10', '2026-12-13')).toEqual([
    { date: '2026-12-10', srpe: 310 },
    { date: '2026-12-11', srpe: 0 },
    { date: '2026-12-12', srpe: 150 },
    { date: '2026-12-13', srpe: 150, legacySrpe: 150 },
  ]);
});

it('旧整日时长保留，组时间显式清空与真实零分别处理', () => {
  expect(strengthActualDuration([{ id: 'a', durationMin: null }], [{ id: 'a' }], 100)).toBe(100);
  expect(
    strengthActualDuration([{ id: 'a', durationMin: null }], [{ id: 'a', durationMin: 30 }], 30)
  ).toBeNull();
  expect(
    strengthActualDuration([{ id: 'a', durationMin: 0 }], [{ id: 'a', durationMin: 30 }], 30)
  ).toBe(0);
  expect(
    strengthDaySnapshot([
      { id: 'a', actualReps: null, actualWeightKg: null, durationMin: 0, rpe: 5 },
    ])
  ).toEqual({ rpe: null, srpe: 0 });
});
