import { DatabaseSync } from 'node:sqlite';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initializeDatabase } from '../core/db-initialize.ts';

const fixture = vi.hoisted(() => ({ db: null as DatabaseSync | null }));
vi.mock('../core/db.ts', () => ({ get db() { return fixture.db; } }));

let db: DatabaseSync;
let server: Server;
let baseUrl: string;
const secret = 'synthetic-erg-training-secret';
const auth = { Authorization: 'Bearer ' + jwt.sign({ id: 9002, sessionVersion: 1 }, secret) };
const headers = {
  Authorization: 'Bearer ' + jwt.sign({ id: 9001, sessionVersion: 1 }, secret),
  'Content-Type': 'application/json',
};
const payload = {
  date: '2026-12-17',
  startTime: '08:00',
  trainingType: '专项训练',
  intensityZone: 'U2',
  content: '测功仪 2000 m',
  duration: 60,
  rpe: 6,
};
const erg = (time = 400) => ({
  distance: 2000,
  time,
  rate: 24,
  power: 300,
  splits: [100, 100, 100, 100],
  rates: [24, 24, 24, 24],
});
const query = (source: string) =>
  `/api/special-tests/erg?from=2026-12-01&to=2026-12-31&distance=2000&source=${source}`;

beforeAll(async () => {
  vi.stubEnv('JWT_SECRET', secret);
  db = new DatabaseSync(':memory:');
  fixture.db = db;
  initializeDatabase(db, { databasePath: ':memory:', databaseExistedBeforeStartup: true });
  db.exec('DELETE FROM strength_result_sets; DELETE FROM training_sessions;');
  db.prepare('INSERT INTO athletes (id, name, project) VALUES (9001, ?, ?)').run('合成测功仪运动员', 'ROWING');
  db.prepare(`INSERT INTO users (id, username, password_hash, display_name, role, athlete_id)
    VALUES (9001, 'synthetic_erg', 'synthetic_hash', '合成账号', 'ATL', 9001)`).run();
  db.prepare(`INSERT INTO users (id, username, password_hash, display_name, role)
    VALUES (9002, 'synthetic_coach', 'synthetic_hash', '合成教练', 'TD')`).run();
  db.prepare("INSERT INTO user_project_permissions (user_id, project, granted_by) VALUES (9002, 'ROWING', 9002)").run();
  db.prepare("INSERT INTO user_team_permissions (user_id, project, team, granted_by) VALUES (9002, 'ROWING', '*', 9002)").run();
  const { registerSelfTrainingRoutes } = await import('./self-training-routes.ts');
  const { registerErgTests } = await import('../special/erg-tests.ts');
  const app = express();
  app.use(express.json());
  registerSelfTrainingRoutes(app);
  registerErgTests(app);
  app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    void next;
    res.status(500).json({ message: String(error) });
  });
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('测试端口不可用');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

beforeEach(() => {
  db.exec('DELETE FROM test_measurements; DELETE FROM test_sessions; DELETE FROM training_sessions;');
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
  vi.unstubAllEnvs();
});

describe('训练填报测功仪成绩同步', () => {
  it('填报带 ergResult 时同步写成绩表，并在来源筛选中可见且不可手工覆盖', async () => {
    const created = await fetch(`${baseUrl}/api/me/training-sessions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...payload, ergResult: erg() }),
    });
    expect(created.status).toBe(201);
    const training = await (await fetch(`${baseUrl + query('training')}`, { headers: auth })).json() as {
      time: number; rate: number; power: number; splits: number[]; editable: boolean;
    }[];
    expect(training).toHaveLength(1);
    expect(training[0]).toMatchObject({ time: 400, rate: 24, power: 300, editable: false });
    expect(training[0].splits).toEqual([100, 100, 100, 100]);
    const manual = await (await fetch(`${baseUrl + query('manual')}`, { headers: auth })).json();
    expect(manual).toEqual([]);
    const all = await (await fetch(`${baseUrl + query('all')}`, { headers: auth })).json();
    expect(all).toHaveLength(1);
  });

  it('同人同天同时存在测试录入与平时训练时，全部来源只采用测试录入', async () => {
    await fetch(`${baseUrl}/api/me/training-sessions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...payload, ergResult: erg(405) }),
    });
    const saved = await fetch(`${baseUrl}/api/special-tests/erg`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: auth.Authorization },
      body: JSON.stringify({
        date: '2026-12-17', distance: 2000, from: '2026-12-01', to: '2026-12-31', teamId: null,
        rows: [{ athleteId: 9001, time: 395, rate: 25, power: 310, splits: [99, 99, 99, 98], rates: [25, 25, 25, 25] }],
      }),
    });
    expect(saved.status).toBe(200);
    const all = await (await fetch(`${baseUrl + query('all')}`, { headers: auth })).json() as {
      time: number; editable: boolean;
    }[];
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ time: 395, editable: true });
    const training = await (await fetch(`${baseUrl + query('training')}`, { headers: auth })).json() as { time: number }[];
    expect(training[0].time).toBe(405);
  });

  it('修改训练记录同步更新成绩，删除时级联删除训练来源成绩', async () => {
    const created = await fetch(`${baseUrl}/api/me/training-sessions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...payload, ergResult: erg(400) }),
    });
    const { session } = await created.json() as { session: { id: number } };
    const updated = await fetch(`${baseUrl}/api/me/training-sessions/${session.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...payload, ergResult: erg(410) }),
    });
    expect(updated.status).toBe(200);
    const training = await (await fetch(`${baseUrl + query('training')}`, { headers: auth })).json() as { time: number }[];
    expect(training).toHaveLength(1);
    expect(training[0].time).toBe(410);
    const removed = await fetch(`${baseUrl}/api/me/training-sessions/${session.id}`, {
      method: 'DELETE',
      headers: { Authorization: headers.Authorization },
    });
    expect(removed.status).toBe(200);
    const after = await (await fetch(`${baseUrl + query('all')}`, { headers: auth })).json();
    expect(after).toEqual([]);
    const orphan = db.prepare('SELECT COUNT(*) AS n FROM test_measurements').get() as { n: number };
    expect(orphan.n).toBe(0);
  });
});
