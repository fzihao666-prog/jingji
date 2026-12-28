import { DatabaseSync } from 'node:sqlite';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ db: null as DatabaseSync | null }));
vi.mock('../core/db.ts', () => ({
  get db() {
    return fixture.db;
  },
  upsertAthleteOrigin() {},
}));

let database: DatabaseSync;
let server: Server;
let baseUrl: string;
let secret: string;

function request(path: string, actor: number, body?: Record<string, unknown>) {
  return fetch(`${baseUrl}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${jwt.sign({ id: actor, sessionVersion: 0 }, secret, { expiresIn: '5m' })}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
async function completeness(actor: number) {
  const res = await request('/api/data-completeness', actor);
  if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
  return (await res.json()) as {
    resolvedAnomalies: Array<{ athleteId: number; issue: string; resolvedBy?: number }>;
    notes: Array<{ athleteId: number; category: string; day: string; note: string; updatedBy?: number }>;
  };
}

beforeAll(async () => {
  vi.stubEnv('JWT_SECRET', 'test-data-completeness-not-for-deployment');
  database = new DatabaseSync(':memory:');
  fixture.db = database;
  database.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, display_name TEXT, role TEXT,
      athlete_id INTEGER, active INTEGER DEFAULT 1, session_version INTEGER DEFAULT 0);
    CREATE TABLE user_area_permissions (user_id INTEGER, area_level TEXT, province TEXT, city TEXT, county TEXT, granted_by INTEGER);
    CREATE TABLE user_project_permissions (user_id INTEGER, project TEXT, granted_by INTEGER);
    CREATE TABLE user_team_permissions (user_id INTEGER, project TEXT, team TEXT, granted_by INTEGER);
    CREATE TABLE audit_logs (user_id INTEGER, action TEXT, entity_type TEXT, entity_id INTEGER, detail TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE project_teams (id INTEGER PRIMARY KEY, project TEXT, name TEXT, active INTEGER);
    CREATE TABLE athletes (id INTEGER PRIMARY KEY, name TEXT, project TEXT, team TEXT, team_id INTEGER, active INTEGER DEFAULT 1);
    CREATE TABLE test_sessions (id INTEGER PRIMARY KEY, athlete_id INTEGER, test_date TEXT, test_type TEXT,
      project_code TEXT, project_status TEXT, is_demo INTEGER DEFAULT 0, quality TEXT DEFAULT 'valid');
    CREATE TABLE test_measurements (id INTEGER PRIMARY KEY, test_session_id INTEGER, metric_code TEXT, side TEXT, value_num REAL,
      unit TEXT, quality TEXT DEFAULT 'valid', is_demo INTEGER DEFAULT 0);
    CREATE TABLE metric_definitions (code TEXT PRIMARY KEY, label TEXT);
    CREATE TABLE test_collection_expectations (team_id INTEGER, from_date TEXT, to_date TEXT,
      athlete_ids_json TEXT, metric_codes_json TEXT, confirmed_by INTEGER);
    CREATE TABLE test_anomaly_resolutions (
      athlete_id INTEGER NOT NULL, issue TEXT NOT NULL, resolved_by INTEGER NOT NULL,
      resolved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (athlete_id, issue),
      FOREIGN KEY (athlete_id) REFERENCES athletes(id) ON DELETE CASCADE,
      FOREIGN KEY (resolved_by) REFERENCES users(id)
    );
    CREATE TABLE test_collection_notes (
      athlete_id INTEGER NOT NULL, category TEXT NOT NULL CHECK(category IN ('basic', 'fitness', 'fms')),
      day TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', updated_by INTEGER NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (athlete_id, category, day),
      FOREIGN KEY (athlete_id) REFERENCES athletes(id) ON DELETE CASCADE,
      FOREIGN KEY (updated_by) REFERENCES users(id)
    );
  `);
  const { registerAthleteRoutes } = await import('./athlete-routes.ts');
  secret = (await import('../core/auth.ts')).jwtSecret;
  const app = express();
  app.use(express.json());
  registerAthleteRoutes(app);
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('测试端口不可用');
  baseUrl = `http://127.0.0.1:${address.port}`;
});
beforeEach(() =>
  database.exec(`
    DELETE FROM test_anomaly_resolutions; DELETE FROM test_collection_notes; DELETE FROM audit_logs;
    DELETE FROM users; DELETE FROM user_area_permissions; DELETE FROM user_project_permissions;
    DELETE FROM user_team_permissions;
    DELETE FROM test_measurements; DELETE FROM test_sessions; DELETE FROM test_collection_expectations;
    DELETE FROM project_teams; DELETE FROM athletes;
    INSERT INTO users (id, username, display_name, role, active, session_version) VALUES
      (1,'admin','管理员','DMD',1,0),(2,'coach','A队教练','SCC',1,0);
    INSERT INTO user_area_permissions VALUES (1,'national','','','',1);
    INSERT INTO user_project_permissions VALUES (1,'*',1),(2,'ROWING',1);
    INSERT INTO user_team_permissions VALUES (1,'*','*',1),(2,'ROWING','A队',1);
    INSERT INTO project_teams VALUES (10,'ROWING','A队',1),(11,'ROWING','B队',1);
    INSERT INTO athletes VALUES (101,'甲','ROWING','A队',10,1),(102,'乙','ROWING','B队',11,1);
  `)
);
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  database.close();
  vi.unstubAllEnvs();
});

describe('异常消除记录', () => {
  const issue = '2026-01-05 未来日期';
  it('消除与恢复写入消除表与审计日志，并按数据权限返回已消除记录', async () => {
    const resolve = await request('/api/data-completeness/anomalies', 1, {
      athleteId: 101,
      issue,
      resolved: true,
    });
    expect(resolve.status).toBe(200);
    await request('/api/data-completeness/anomalies', 1, { athleteId: 102, issue, resolved: true });

    const admin = await completeness(1);
    expect(admin.resolvedAnomalies).toHaveLength(2);
    const coach = await completeness(2);
    expect(coach.resolvedAnomalies).toEqual([
      expect.objectContaining({ athleteId: 101, issue, resolvedBy: 1 }),
    ]);
    expect(
      database.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action='RESOLVE_TEST_ANOMALY'").get()
    ).toEqual({ n: 2 });

    const restore = await request('/api/data-completeness/anomalies', 1, {
      athleteId: 101,
      issue,
      resolved: false,
    });
    expect(restore.status).toBe(200);
    const after = await completeness(2);
    expect(after.resolvedAnomalies).toEqual([]);
    expect(
      database.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action='RESTORE_TEST_ANOMALY'").get()
    ).toEqual({ n: 1 });
  });

  it('拒绝范围外运动员与无效异常参数', async () => {
    expect(
      (await request('/api/data-completeness/anomalies', 2, { athleteId: 102, issue })).status
    ).toBe(403);
    expect(
      (await request('/api/data-completeness/anomalies', 1, { athleteId: 101, issue: '' })).status
    ).toBe(400);
    expect(
      (await request('/api/data-completeness/anomalies', 1, { athleteId: 0, issue })).status
    ).toBe(400);
  });
});

describe('未上传原因备注', () => {
  it('按运动员、类别与日期保存、更新和清除备注，并按权限返回与记录审计', async () => {
    const save = (body: Record<string, unknown>, actor = 1) =>
      request('/api/data-completeness/notes', actor, body);
    expect(
      (await save({ athleteId: 101, category: 'fitness', day: '2026-01-01', note: '伤病停训' })).status
    ).toBe(200);
    expect(
      (await save({ athleteId: 101, category: 'fitness', day: '2026-01-02', note: '请假' })).status
    ).toBe(200);
    expect(
      (await save({ athleteId: 102, category: 'basic', day: '', note: '待补录' })).status
    ).toBe(200);
    expect(
      (await save({ athleteId: 101, category: 'fitness', day: '2026-01-01', note: '伤病恢复中' })).status
    ).toBe(200);

    const coach = await completeness(2);
    expect(coach.notes).toEqual([
      expect.objectContaining({
        athleteId: 101, category: 'fitness', day: '2026-01-01', note: '伤病恢复中', updatedBy: 1,
      }),
      expect.objectContaining({ athleteId: 101, category: 'fitness', day: '2026-01-02', note: '请假' }),
    ]);
    expect((await completeness(1)).notes).toHaveLength(3);
    expect(
      database.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action='SAVE_TEST_COLLECTION_NOTE'").get()
    ).toEqual({ n: 4 });

    expect(
      (await save({ athleteId: 101, category: 'fitness', day: '2026-01-01', note: '' })).status
    ).toBe(200);
    expect((await completeness(2)).notes.map((n) => n.day)).toEqual(['2026-01-02']);
  });

  it('拒绝范围外运动员与无效类别、缺失日期', async () => {
    expect(
      (await request('/api/data-completeness/notes', 2, {
        athleteId: 102, category: 'basic', day: '', note: '待补录',
      })).status
    ).toBe(403);
    expect(
      (await request('/api/data-completeness/notes', 1, {
        athleteId: 101, category: 'other', day: '2026-01-01', note: '备注',
      })).status
    ).toBe(400);
    expect(
      (await request('/api/data-completeness/notes', 1, {
        athleteId: 101, category: 'fms', day: '', note: '备注',
      })).status
    ).toBe(400);
  });
});
