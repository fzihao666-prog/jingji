import { z } from 'zod';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import type { Server } from 'node:http';
import jwt from 'jsonwebtoken';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { initializeDatabase } from '../core/db-initialize.ts';
const fixture = vi.hoisted(() => ({ db: null as DatabaseSync | null }));
vi.mock('../core/db.ts', () => ({ get db() { return fixture.db; } }));
let db: DatabaseSync, server: Server, url: string;
const secret = 'synthetic-strength-context-test';
beforeEach(async () => {
  vi.stubEnv('JWT_SECRET', secret);
  db = new DatabaseSync(':memory:'); fixture.db = db;
  initializeDatabase(db, { databasePath: ':memory:', databaseExistedBeforeStartup: true });
  db.exec(`INSERT INTO athletes(id,name,project) VALUES(9201,'合成测试人员','VOLLEYBALL');
    INSERT INTO users(id,username,password_hash,display_name,role) VALUES(9201,'strength_context','synthetic','合成管理员','DMD');
    INSERT INTO user_project_permissions(user_id,project,granted_by) VALUES(9201,'*',9201);
    INSERT INTO user_area_permissions(user_id,area_level,province,city,county,granted_by) VALUES(9201,'national','','','',9201);
    INSERT INTO user_team_permissions(user_id,project,team,granted_by) VALUES(9201,'*','*',9201);`);
  const { registerStrengthTestRoutes } = await import('./strength-test-routes.ts');
  const app = express(); app.use(express.json()); registerStrengthTestRoutes(app);
  server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('测试端口不可用');
  url = `http://127.0.0.1:${address.port}/api/strength-tests`;
});
afterEach(async () => { await new Promise<void>(resolve => server.close(() => resolve())); db.close(); vi.unstubAllEnvs(); });
function save(extra: Record<string, unknown> = {}) {
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt.sign({ id: 9201, sessionVersion: 1 }, secret)}` },
    body: JSON.stringify({ athleteId: 9201, testDate: '2026-01-02', notes: 'CMJ', metrics: { verticalJumpCm: 40 }, targets: {}, ...extra }) });
}
it('手工创建保留完整协议身份，同日不同版本条件和试次不覆盖', async () => {
  for (const input of [ { protocolVersion: 'v1' }, { protocolVersion: 'v2' }, { protocolVersion: 'v2', contextKey: '疲劳后' }, { protocolVersion: 'v2', attemptOrder: 2 } ]) {
    expect((await save(input)).status).toBe(200);
  }
  expect(db.prepare('SELECT COUNT(*) AS n FROM test_sessions WHERE athlete_id=9201').get()).toEqual({ n: 4 });
  expect(db.prepare('SELECT COUNT(*) AS n FROM test_measurements tm JOIN test_sessions ts ON ts.id=tm.test_session_id WHERE ts.athlete_id=9201').get()).toEqual({ n: 4 });
});
it('无协议的旧客户端仍可采集，非法试次和不存在的日期拒绝', async () => {
  expect((await save({ notes: '' })).status).toBe(200);
  expect((await save({ attemptOrder: 0 })).status).toBe(400);
  expect((await save({ testDate: '2026-02-31' })).status).toBe(400);
});

it('批量查询按周期过滤并拒绝任一无权限ID', async () => {
  await save({ testDate: '2026-01-02' });
  await save({ testDate: '2026-02-02' });
  const headers = { Authorization: `Bearer ${jwt.sign({ id: 9201, sessionVersion: 1 }, secret)}` };
  const response = await fetch(`${url}?athleteIds=9201&from=2026-01-01&to=2026-01-31`, { headers });
  expect(response.status).toBe(200);
  const data = z.object({ tests: z.array(z.object({ metrics: z.object({ verticalJumpCm: z.number() }) })) }).parse(await response.json());
  expect(data.tests).toHaveLength(1);
  expect(data.tests[0].metrics.verticalJumpCm).toBe(40);
  expect((await fetch(`${url}?athleteIds=9201,999999`, { headers })).status).toBe(403);
  expect((await fetch(`${url}?athleteIds=bad`, { headers })).status).toBe(400);
});

it('按类型读取历史值；覆盖保留导入来源与批次，无原记录则新增并记审计，且不串类型', async () => {
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${jwt.sign({ id: 9201, sessionVersion: 1 }, secret)}`,
  };
  // 体能测试：导入来源 + 批次；专项测试：不同值。
  db.exec(`INSERT INTO test_sessions(id,athlete_id,test_date,test_type,protocol,source,quality) VALUES
    (9701,9201,'2026-01-02','体能测试','导入','file_import','valid'),
    (9702,9201,'2026-01-02','专项测试','导入','file_import','valid');
    INSERT INTO test_measurements(test_session_id,metric_code,value_num,target_value,unit,side,quality,source,data_import_batch_id)
      VALUES(9701,'vertical_jump_cm',40,50,'cm','center','valid','file_import','batch-A'),
            (9702,'vertical_jump_cm',30,NULL,'cm','center','valid','file_import','batch-B');`);

  const history = await fetch(`${url}/history?athleteId=9201&testDate=2026-01-02&testType=体能测试`, { headers });
  expect(history.status).toBe(200);
  expect(((await history.json()) as { values: Record<string, number> }).values.vertical_jump_cm).toBe(40);
  const specialHistory = await fetch(`${url}/history?athleteId=9201&testDate=2026-01-02&testType=专项测试`, { headers });
  expect(((await specialHistory.json()) as { values: Record<string, number> }).values.vertical_jump_cm).toBe(30);
  expect((await fetch(`${url}/history?athleteId=9201&testDate=2026-01-02&testType=力量素质测试`, { headers })).status).toBe(400);

  const overwrite = await fetch(`${url}/overwrite`, {
    method: 'POST', headers,
    body: JSON.stringify({
      athleteId: 9201, testDate: '2026-01-02', testType: '体能测试', notes: '',
      metrics: { verticalJumpCm: 45, benchPullKg: 60 }, targets: {},
    }),
  });
  expect(overwrite.status).toBe(200);
  expect(await overwrite.json()).toMatchObject({ updated: 1, created: 1 });

  const covered = db.prepare("SELECT value_num AS v, source AS s, data_import_batch_id AS b FROM test_measurements WHERE test_session_id=9701 AND metric_code='vertical_jump_cm'").get() as { v: number; s: string; b: string };
  expect(covered).toEqual({ v: 45, s: 'file_import', b: 'batch-A' });
  // 另一类型不受影响。
  expect((db.prepare("SELECT value_num AS v FROM test_measurements WHERE test_session_id=9702 AND metric_code='vertical_jump_cm'").get() as { v: number }).v).toBe(30);
  // 新增项挂到当天体能测试 session，来源为手工。
  const added = db.prepare("SELECT test_session_id AS sid, source AS s, value_num AS v FROM test_measurements WHERE metric_code='bench_pull_kg'").get() as { sid: number; s: string; v: number };
  expect(added).toMatchObject({ sid: 9701, s: 'manual', v: 60 });
  // 审计日志记录一次覆盖。
  expect((db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action='OVERWRITE_TEST_HISTORY'").get() as { n: number }).n).toBe(1);
});

it('覆盖接口拒绝非法类型与空数据', async () => {
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${jwt.sign({ id: 9201, sessionVersion: 1 }, secret)}`,
  };
  const base = { athleteId: 9201, testDate: '2026-01-02', notes: '', metrics: { verticalJumpCm: 45 } };
  expect((await fetch(`${url}/overwrite`, { method: 'POST', headers, body: JSON.stringify({ ...base, testType: '力量素质测试' }) })).status).toBe(400);
  expect((await fetch(`${url}/overwrite`, { method: 'POST', headers, body: JSON.stringify({ ...base, testType: '体能测试', metrics: {} }) })).status).toBe(400);
});
