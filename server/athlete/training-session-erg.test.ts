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
  const {registerWeekActual}=await import('../training-plan/week-actual.ts');
  registerWeekActual(app);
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
  it('一堂课三个子项只登记一次，按计划区分距离、间歇与时间', async()=>{
    db.exec("INSERT INTO project_teams(id,project,name) VALUES(9001,'ROWING','测试组'); INSERT INTO athletes(id,name,team_id,project) VALUES(9003,'甲',9001,'ROWING')");
    const items=[{id:'a',metres:250,groups:2},{id:'b',ergMode:'time',durationMin:20},{id:'c',metres:2000,groups:1}].map(item=>({...item,title:'测功仪',description:''}));
    const session={id:'s1',content:'测功仪',period:'早操',category:'special',date:'2026-12-17',items};
    db.prepare("INSERT INTO training_plans(id,athlete_id,model,team_id,root_id,status,published_at,plan_data,plan_date,created_by,updated_by,start_date,end_date) VALUES(900,9003,'team',9001,900,'published','2026-12-14',?,'2026-12-14',9002,9002,'2026-12-14','2026-12-20')").run(JSON.stringify({sessions:[session],overrides:[]}));
    const score=(itemId:string,time:number,distance:number,values:number[])=>({
      itemId,time,distance,values,rates:values.map(()=>30),powers:values.map(()=>null),hearts:values.map(()=>null),
      heart:null,peak:null,power:null,rate:30,elapsed:null
    });
    const ergItems=[score('a',82,500,[40,42]),score('b',1135.9,4011,[861,1108,1103,939]),score('c',400,2000,[100,100,100,100])];
    const send=()=>fetch(baseUrl+'/api/team-plans/900/actual',{method:'POST',headers:{...headers,...auth},body:JSON.stringify({
      kind:'save',sessionId:'s1',rows:[{athleteId:9003,distance:null,duration:45,rpe:5,ergItems}]
    })});
    ergItems[2].itemId='bad';
    expect((await send()).status).toBe(409);
    expect(db.prepare('SELECT count(*) n FROM test_sessions').get()).toMatchObject({n:0});
    ergItems[2].itemId='c';
    const response=await send();
    const snapshot=await response.json();
    expect(snapshot).toMatchObject({records:[{distance:6.511}]});
    const saved=(await (await fetch(baseUrl+'/api/team-plans/900/actual',{headers:auth})).json() as {records:{ergScores:unknown[]}[]});
    expect(saved).toEqual(snapshot);
    expect(saved.records[0].ergScores).toEqual(expect.arrayContaining([
      expect.objectContaining({itemId:'a',metrics:expect.objectContaining({split_0:40,rate_1:30})}),
      expect.objectContaining({itemId:'b',metrics:expect.objectContaining({distance_3:939})}),
      expect.objectContaining({itemId:'c',metrics:expect.objectContaining({sec:400})})
    ]));
    expect(await (await fetch(baseUrl+query('training')+'&details=1',{headers:auth})).json()).toHaveLength(2);
    expect(await (await fetch(baseUrl+query('training'),{headers:auth})).json()).toHaveLength(1);
  });

  it('一次保存跨日期和跨项目成绩，遇到冲突时整批不写入', async () => {
    const row = { athleteId: 9001, date: '2026-12-17', metres: 2000, groups: 1, restSeconds: null,
      splits: [{seconds: 400, strokeRate: 24, heartRate: null}] };
    const interval = { ...row, date: '2026-12-18', metres: 500, groups: 2, restSeconds: 60,
      splits: [{seconds: 100, strokeRate: 24, heartRate: 140}, {seconds: 101, strokeRate: 24, heartRate: 142}] };
    const save = (rows: unknown[]) => fetch(baseUrl + '/api/special-tests/erg/batch', {
      method: 'POST', headers: {...headers, ...auth}, body: JSON.stringify({teamId: null, rows}),
    }).then(response => response.json());
    expect(await save([row, interval])).toEqual({conflicts: []});
    expect(await save([row, {...interval, date: '2026-12-19'}])).toEqual({conflicts: [0]});
    expect(db.prepare('SELECT count(*) AS count FROM test_sessions').get()).toMatchObject({count: 2});
  });
  it('按组成绩不计入连续距离并保留心率',async()=>{
    const response=await fetch(baseUrl+'/api/me/training-sessions',{method:'POST',headers,body:JSON.stringify({...payload,averageHeartRate:null,ergResult:{distance:2000,groupMetres:250,time:350,elapsed:800,rate:null,power:null,averageHeartRate:145,splits:Array(8).fill(null),rates:Array(8).fill(null),hearts:Array(8).fill(145)}})});
    expect(response.status).toBe(201);
    expect(db.prepare('SELECT average_heart_rate FROM training_sessions').get()).toMatchObject({average_heart_rate:145});
    expect(db.prepare("SELECT value_num FROM test_measurements WHERE metric_code='erg_interval_hr_7'").get()).toMatchObject({value_num:145});
    expect(await (await fetch(baseUrl+query('training'),{headers:auth})).json()).toEqual([]);
  });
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
