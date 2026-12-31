import { DatabaseSync } from 'node:sqlite';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { initializeDatabase } from '../core/db-initialize.ts';
import type { StrengthDayPlan } from '../../shared/strength-day-plan.ts';

const fixture = vi.hoisted(() => ({ db: null as DatabaseSync | null }));
// 数据库连接作为测试边界，认证、迁移和保存接口均使用真实实现。
vi.mock('../core/db.ts', () => ({
  get db() {
    return fixture.db;
  },
}));
let db: DatabaseSync;
let server: Server;
let baseUrl: string;
const secret = 'synthetic-strength-migration-secret';
const options = { databasePath: ':memory:', databaseExistedBeforeStartup: true };
const setId = '11111111-1111-4111-8111-111111111111';
const actionId = '22222222-2222-4222-8222-222222222222';

beforeAll(async () => {
  vi.stubEnv('JWT_SECRET', secret);
  db = new DatabaseSync(':memory:');
  fixture.db = db;
  initializeDatabase(db, options);
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO athletes(id,name,project) VALUES(99001,'合成迁移测试运动员','ROWING');
    INSERT INTO users(id,username,password_hash,display_name,role)
      VALUES(99001,'synthetic_migration_coach','synthetic_hash','合成测试管理账号','DMD');
    INSERT INTO user_project_permissions(user_id,project,granted_by) VALUES(99001,'ROWING',99001);
    INSERT INTO user_team_permissions(user_id,project,team,granted_by) VALUES(99001,'ROWING','*',99001);
    PRAGMA foreign_keys=OFF; PRAGMA legacy_alter_table=ON;`);
  const schema = (
    db.prepare("SELECT sql FROM sqlite_master WHERE name='strength_day_statuses'").get() as {
      sql: string;
    }
  ).sql;
  db.exec('ALTER TABLE strength_day_statuses RENAME TO test_current_statuses');
  db.exec(
    schema.replace(
      /CHECK\(status IN \([^)]*\)\)/u,
      "CHECK(status IN ('在训','集训','休整','离队'))"
    )
  );
  db.exec(
    'INSERT INTO strength_day_statuses SELECT * FROM test_current_statuses; DROP TABLE test_current_statuses; PRAGMA legacy_alter_table=OFF; PRAGMA foreign_keys=ON;'
  );
  const actions = [
    { id: actionId, name: '深蹲', sets: [{ id: setId, plannedReps: 10, plannedWeightKg: 10 }] },
  ];
  db.prepare(
    `INSERT INTO strength_day_statuses(project,athlete_id,training_date,status,plan_json,planned_duration_min,plan_version)
    VALUES('ROWING',99001,'2026-12-11','集训',?,60,1)`
  ).run(JSON.stringify(actions));
  db.prepare(
    `INSERT INTO strength_day_actual_inputs(project,athlete_id,training_date,plan_set_id,partial_reps)
    VALUES('ROWING',99001,'2026-12-11',?,8)`
  ).run(setId);

  initializeDatabase(db, options);
  initializeDatabase(db, options);
  const { registerStrengthDayStatusRoutes } = await import('./strength-day-status-routes.ts');
  const app = express();
  app.use(express.json());
  registerStrengthDayStatusRoutes(app);
  app.use(
    (error: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(500).json({ message: error.message });
    }
  );
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('测试端口不可用');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  db?.close();
  vi.unstubAllEnvs();
});

it('每日SRPE校验登录、项目和人员范围，阅览账号可读取授权数据', async () => {
  const path = `${baseUrl}/api/strength/daily-srpe?athleteIds=99001&project=ROWING&from=2026-12-11&to=2026-12-11`;
  const headers = { Authorization: `Bearer ${jwt.sign({ id: 99001, sessionVersion: 1 }, secret)}` };
  expect((await fetch(path)).status).toBe(401);
  expect(
    (await fetch(path.replace('project=ROWING', 'project=VOLLEYBALL'), { headers })).status
  ).toBe(403);
  expect((await fetch(path.replace('project=ROWING', 'project=invalid'), { headers })).status).toBe(
    400
  );
  db.exec(`INSERT INTO project_teams(id,project,name) VALUES(99031,'ROWING','阅览测试队');
    UPDATE athletes SET team_id=99031,team='阅览测试队' WHERE id=99001;
    INSERT INTO users(id,username,password_hash,display_name,role) VALUES(99031,'srpe_observer','synthetic','合成阅览账号','OBS');
    INSERT INTO user_project_permissions(user_id,project,granted_by) VALUES(99031,'ROWING',99001);
    INSERT INTO user_team_permissions(user_id,project,team,granted_by) VALUES(99031,'ROWING','阅览测试队',99001);
    INSERT INTO athletes(id,name,project) VALUES(99032,'无权测试队员','ROWING');`);
  const observer = {
    Authorization: `Bearer ${jwt.sign({ id: 99031, sessionVersion: 1 }, secret)}`,
  };
  expect((await fetch(path, { headers: observer })).status).toBe(200);
  expect(
    (await fetch(path.replace('athleteIds=99001', 'athleteIds=99032'), { headers: observer }))
      .status
  ).toBe(403);
});

it('旧库升级及重复启动后通过实际完成接口保存、读取和重试，保留原关联与时长', async () => {
  expect(
    db.prepare('SELECT status FROM strength_day_statuses WHERE athlete_id=99001').get()
  ).toEqual({ status: '在训' });
  expect(
    db.prepare('SELECT partial_reps FROM strength_day_actual_inputs WHERE athlete_id=99001').get()
  ).toEqual({ partial_reps: 8 });
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${jwt.sign({ id: 99001, sessionVersion: 1 }, secret)}`,
  };
  const body = {
    project: 'ROWING',
    date: '2026-12-11',
    version: 1,
    actualDurationMin: 100,
    sets: [{ id: setId, actualReps: 10, actualWeightKg: 10, durationMin: 30, rpe: 7 }],
  };
  const response = await fetch(`${baseUrl}/api/athletes/99001/strength-day-actual`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(body),
  });
  expect(await response.json()).toMatchObject({
    actualDurationMin: 100,
    plannedDurationMin: 60,
    version: 2,
    actual: [{ id: setId, actualReps: 10, actualWeightKg: 10, durationMin: 30, rpe: 7 }],
  });
  expect(response.status).toBe(200);
  expect(
    db
      .prepare('SELECT duration_min, rpe FROM strength_day_actual_inputs WHERE athlete_id=99001')
      .get()
  ).toEqual({ duration_min: 30, rpe: 7 });
  expect(
    db
      .prepare(
        'SELECT duration_min, rpe FROM strength_result_sets WHERE training_session_id IN (SELECT id FROM training_sessions WHERE athlete_id=99001)'
      )
      .get()
  ).toEqual({ duration_min: 30, rpe: 7 });
  expect(
    db.prepare('SELECT rpe, srpe FROM training_sessions WHERE athlete_id=99001').get()
  ).toEqual({ rpe: 7, srpe: 210 });
  const retry = await fetch(`${baseUrl}/api/athletes/99001/strength-day-actual`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(body),
  });
  expect(retry.status).toBe(200);
  expect(await retry.json()).toMatchObject({
    actualDurationMin: 100,
    plannedDurationMin: 60,
    version: 2,
  });
  const read = await fetch(
    `${baseUrl}/api/athletes/99001/strength-day-plan?project=ROWING&date=2026-12-11`,
    { headers }
  );
  expect(await read.json()).toMatchObject({
    actualDurationMin: 100,
    plannedDurationMin: 60,
    version: 2,
    actual: [{ id: setId, actualReps: 10, actualWeightKg: 10 }],
  });
  expect(read.status).toBe(200);
  expect(
    db
      .prepare(
        'SELECT planned_duration_min,actual_duration_min,plan_version FROM strength_day_statuses WHERE athlete_id=99001'
      )
      .get()
  ).toEqual({ planned_duration_min: 60, actual_duration_min: 100, plan_version: 2 });
  expect(
    db
      .prepare('SELECT COUNT(*) AS count FROM strength_day_actual_inputs WHERE athlete_id=99001')
      .get()
  ).toEqual({ count: 1 });
  expect(
    db
      .prepare(
        'SELECT duration_min,duration_reported,smvl FROM training_sessions WHERE athlete_id=99001'
      )
      .all()
  ).toEqual([{ duration_min: 100, duration_reported: 1, smvl: 100 }]);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  expect(
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE sql LIKE '%strength_day_statuses_legacy_status%'"
      )
      .all()
  ).toEqual([]);
});

it.each([0, null])('保存后重新读取并原值重存，计划与实际时长保留 %s', async (minutes) => {
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${jwt.sign({ id: 99001, sessionVersion: 1 }, secret)}`,
  };
  const planUrl = `${baseUrl}/api/athletes/99001/strength-day-plan?project=ROWING&date=2026-12-11`;
  const current = (await (await fetch(planUrl, { headers })).json()) as StrengthDayPlan;
  const savedPlan = await fetch(`${baseUrl}/api/athletes/99001/strength-day-plan`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      project: 'ROWING',
      date: '2026-12-11',
      version: current.version,
      actions: current.actions,
      plannedDurationMin: minutes,
    }),
  });
  expect(savedPlan.status).toBe(200);
  const plan = (await savedPlan.json()) as StrengthDayPlan;
  const actualUrl = `${baseUrl}/api/athletes/99001/strength-day-actual`;
  const payload = {
    project: 'ROWING',
    date: '2026-12-11',
    version: plan.version,
    actualDurationMin: minutes,
    sets: [{ id: setId, actualReps: 10, actualWeightKg: 10 }],
  };
  const savedActual = await fetch(actualUrl, {
    method: 'PUT',
    headers,
    body: JSON.stringify(payload),
  });
  expect(await savedActual.json()).toMatchObject({
    plannedDurationMin: minutes,
    actualDurationMin: minutes,
  });
  expect(savedActual.status).toBe(200);
  const read = (await (await fetch(planUrl, { headers })).json()) as StrengthDayPlan;
  expect(read).toMatchObject({ plannedDurationMin: minutes, actualDurationMin: minutes });
  const retry = await fetch(actualUrl, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      ...payload,
      version: read.version,
      actualDurationMin: read.actualDurationMin,
    }),
  });
  expect(retry.status).toBe(200);
  expect(await retry.json()).toMatchObject({
    plannedDurationMin: minutes,
    actualDurationMin: minutes,
    version: read.version,
  });
  expect(
    db
      .prepare(
        'SELECT duration_min,duration_reported FROM training_sessions WHERE athlete_id=99001'
      )
      .get()
  ).toEqual({ duration_min: 0, duration_reported: minutes === null ? 0 : 1 });
});

function actualFixture() {
  const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const project = 'ROWING';
  const headers = {
    'Content-Type': 'application/json',
    Authorization: 'Bearer ' + jwt.sign({ id: 99001, sessionVersion: 1 }, secret),
  };
  const rows = (['完成', '部分完成', '未参加'] as const).map((status, index) => {
    const athleteId = 99101 + index;
    db.prepare('INSERT INTO athletes(id,name,project) VALUES(?,?,?)').run(
      athleteId,
      '演示' + '甲乙丙'[index],
      project
    );
    const actions = [
      { id: actionId, name: '深蹲', sets: [{ id: setId, plannedReps: 10, plannedWeightKg: 20 }] },
    ];
    db.prepare(
      "INSERT INTO strength_day_statuses(project,athlete_id,training_date,status,plan_json,plan_version) VALUES(?,?,?,'在训',?,1)"
    ).run(project, athleteId, date, JSON.stringify(actions));
    return {
      athleteId,
      version: 1,
      status,
      note: '备注' + index,
      actualDurationMin: 5,
      sets: [
        { id: setId, actualReps: index === 1 ? 6 : 10, actualWeightKg: 20, durationMin: 5, rpe: 4 },
      ],
    };
  });
  return { date, project, headers, rows };
}

it('批量实录回滚、三种状态回读、单人仅改备注和改为未参加', async () => {
  const { date, project, headers, rows } = actualFixture();
  const put = (path: string, body: object) =>
    fetch(baseUrl + path, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ date, project, ...body }),
    });
  const batch = '/api/strength-day-actual-batch';
  const path = '/api/athletes/99101/strength-day-actual';
  const read = async () =>
    (
      await fetch(
        baseUrl + '/api/athletes/99101/strength-day-plan?project=' + project + '&date=' + date,
        { headers }
      )
    ).json();
  expect((await put(batch, { rows: [rows[0], rows[0]] })).status).toBe(400);
  expect((await put(batch, { rows: [rows[0], { ...rows[1], version: 0 }] })).status).toBe(409);
  expect((await put(batch, { rows: [rows[0], { ...rows[2], sets: [] }] })).status).toBe(409);
  expect((await put(batch, { rows: [rows[0], { ...rows[1], athleteId: 999999 }] })).status).toBe(
    403
  );
  expect(await read()).toMatchObject({ version: 1, actual: [] });
  expect((await put(batch, { rows })).status).toBe(200);
  const summary = await (
    await fetch(
      baseUrl + '/api/strength-day-summary?project=' + project + '&from=' + date + '&to=' + date,
      { headers }
    )
  ).json();
  expect(summary).toMatchObject({
    entries: expect.arrayContaining([
      expect.objectContaining({ athleteId: 99101, completionStatus: '完成', actualNote: '备注0' }),
      expect.objectContaining({
        athleteId: 99102,
        completionStatus: '部分完成',
        actualNote: '备注1',
        actual: [expect.objectContaining({ actualReps: 6 })],
      }),
      expect.objectContaining({
        athleteId: 99103,
        completionStatus: '未参加',
        actualNote: '备注2',
        actual: [],
        actualDurationMin: null,
      }),
    ]),
  });
  const single = { sets: rows[0].sets, actualDurationMin: 5, version: 2, actualNote: '新备注' };
  expect((await put(path, single)).status).toBe(200);
  expect(await read()).toMatchObject({ version: 3, actualNote: '新备注', actual: rows[0].sets });
  expect((await put(path, { ...single, version: 3, completionStatus: '未参加' })).status).toBe(200);
  expect(await read()).toMatchObject({
    version: 4,
    completionStatus: '未参加',
    actual: [],
    actualDurationMin: null,
  });
  expect(db.prepare('SELECT id FROM training_sessions WHERE athlete_id=99101').all()).toEqual([]);
});
