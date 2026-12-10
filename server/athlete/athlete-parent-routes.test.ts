import { DatabaseSync } from 'node:sqlite';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { bodyCompositionFields } from '../../shared/body-composition.ts';
import type { FmsEditSession } from '../../shared/fms-edit.ts';
import type { BiochemistryHistory } from '../../shared/athlete-biochemistry.ts';
import { initializeAthleteBiochemistry } from '../core/athlete-biochemistry-migration.ts';
import type { AuthUser } from '../core/shared-server.ts';

const fixture = vi.hoisted(() => ({ db: null as DatabaseSync | null }));
vi.mock('../core/db.ts', () => ({
  get db() {
    return fixture.db;
  },
  upsertAthleteOrigin(input: {
    athleteId: number;
    province: string;
    city: string;
    county: string;
  }) {
    fixture
      .db!.prepare(
        `INSERT INTO athlete_origins VALUES (?, ?, ?, ?)
      ON CONFLICT(athlete_id) DO UPDATE SET province=excluded.province, city=excluded.city, county=excluded.county`
      )
      .run(input.athleteId, input.province, input.city, input.county);
  },
}));
let database: DatabaseSync;
let server: Server;
let baseUrl: string;
let secret: string;
let accessibleAthleteIds: typeof import('../core/permissions.ts').accessibleAthleteIds;

beforeAll(async () => {
  vi.stubEnv('JWT_SECRET', 'test-athlete-parent-not-for-deployment');
  database = new DatabaseSync(':memory:');
  fixture.db = database;
  database.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, display_name TEXT, role TEXT,
      athlete_id INTEGER, active INTEGER DEFAULT 1, session_version INTEGER DEFAULT 0);
    CREATE TABLE user_area_permissions (user_id INTEGER, area_level TEXT, province TEXT, city TEXT, county TEXT, granted_by INTEGER);
    CREATE TABLE user_project_permissions (user_id INTEGER, project TEXT, granted_by INTEGER);
    CREATE TABLE user_team_permissions (user_id INTEGER, project TEXT, team TEXT, granted_by INTEGER);
    CREATE TABLE account_profiles (user_id INTEGER PRIMARY KEY, parent_user_id INTEGER, account_code TEXT, updated_at TEXT);
    CREATE TABLE audit_logs (user_id INTEGER, action TEXT, entity_type TEXT, entity_id INTEGER, detail TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE project_teams (id INTEGER PRIMARY KEY, project TEXT, name TEXT, active INTEGER);
    CREATE TABLE athletes (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, project TEXT, team TEXT, team_id INTEGER,
      active INTEGER DEFAULT 1, gender TEXT, birth_date TEXT, region TEXT, city TEXT, county TEXT, profile_status TEXT, source TEXT);
    CREATE TABLE training_sessions (athlete_id INTEGER, session_date TEXT, is_demo INTEGER DEFAULT 0);
    CREATE TABLE athlete_origins (athlete_id INTEGER PRIMARY KEY, province TEXT, city TEXT, county TEXT);
    CREATE TABLE test_sessions (id INTEGER PRIMARY KEY, athlete_id INTEGER, test_date TEXT, test_type TEXT,
      protocol TEXT, protocol_version TEXT, context_key TEXT DEFAULT '', attempt_order INTEGER, project_code TEXT, project_status TEXT,
      duration_min REAL, protocol_code TEXT, project_source TEXT, created_by INTEGER,
      is_demo INTEGER DEFAULT 0, quality TEXT DEFAULT 'valid', source TEXT DEFAULT 'file_import');
    CREATE TABLE test_measurements (test_session_id INTEGER, metric_code TEXT, side TEXT, value_num REAL,
      unit TEXT, quality TEXT DEFAULT 'valid', source TEXT DEFAULT 'file_import', is_demo INTEGER DEFAULT 0,
      UNIQUE(test_session_id, metric_code, side));
    CREATE TABLE fms_import_observations (test_session_id INTEGER, metric_code TEXT, observation_json TEXT, data_import_batch_id TEXT,
      PRIMARY KEY(test_session_id, metric_code));
    CREATE TABLE metric_definitions (code TEXT PRIMARY KEY);
    INSERT INTO metric_definitions VALUES ('fms_shoulder_mobility'), ('fms_deep_squat');
    CREATE TABLE data_import_items (batch_id TEXT, athlete_id INTEGER, event_date TEXT, metric_code TEXT, source_sheet TEXT, payload_json TEXT);
    CREATE TABLE athlete_body_measurements (
      id INTEGER PRIMARY KEY, athlete_id INTEGER, measurement_date TEXT,
      ${bodyCompositionFields.map(([, column]) => `${column} REAL`).join(', ')},
      note TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'manual',
      quality TEXT NOT NULL DEFAULT 'valid', is_demo INTEGER NOT NULL DEFAULT 0,
      UNIQUE (athlete_id, measurement_date)
    );
    CREATE TABLE injury_records (id INTEGER PRIMARY KEY, athlete_id INTEGER, status TEXT, created_at TEXT);
    CREATE TABLE athlete_profiles (athlete_id INTEGER PRIMARY KEY, ethnicity TEXT, phone TEXT,
      blood_type TEXT, emergency_contact TEXT, emergency_phone TEXT, education TEXT, technical_level TEXT,
      position TEXT, health_status TEXT, best_result TEXT, native_place TEXT, home_address TEXT,
      athlete_status TEXT, start_sport_date TEXT, training_venue TEXT, current_event TEXT, training_phase TEXT,
      camp_period TEXT, origin_place TEXT, origin_unit TEXT, origin_coach TEXT, specialties TEXT, notes TEXT,
      training_start_year INTEGER, updated_at TEXT);
  `);
  initializeAthleteBiochemistry(database);
  initializeAthleteBiochemistry(database);
  const { registerAthleteRoutes } = await import('./athlete-routes.ts');
  secret = (await import('../core/auth.ts')).jwtSecret;
  accessibleAthleteIds = (await import('../core/permissions.ts')).accessibleAthleteIds;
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
  DELETE FROM users; DELETE FROM user_area_permissions; DELETE FROM user_project_permissions;
  DELETE FROM user_team_permissions; DELETE FROM account_profiles; DELETE FROM audit_logs;
  DELETE FROM training_sessions; DELETE FROM project_teams; DELETE FROM athletes; DELETE FROM athlete_origins; DELETE FROM athlete_profiles;
  DELETE FROM athlete_body_measurements; DELETE FROM injury_records;
  DELETE FROM athlete_biochemistry_records; DELETE FROM athlete_biochemistry_references;
  DELETE FROM test_measurements; DELETE FROM test_sessions; DELETE FROM fms_import_observations; DELETE FROM data_import_items;
  INSERT INTO users (id, username, display_name, role, athlete_id) VALUES
    (1,'manager','管理者','DMD',NULL),(2,'old','原队教练','SCC',NULL),
    (3,'new','新队教练','SCC',NULL),(4,'athlete','测试队员','ATL',101),(5,'regional','区域管理','REG',NULL);
  INSERT INTO user_area_permissions VALUES (1,'national','','','',1), (2,'province','浙江','','',1),
    (3,'province','浙江','','',1),(4,'county','四川','成都市','武侯区',1),(5,'province','四川','','',1);
  INSERT INTO user_project_permissions VALUES (1,'*',1),(2,'ROWING',1),(3,'ROWING',1),(4,'ROWING',1),(5,'ROWING',1);
  INSERT INTO user_team_permissions VALUES (1,'*','*',1),(2,'ROWING','A队',1),(3,'ROWING','B队',1),
    (4,'ROWING','A队',1),(5,'ROWING','*',1);
  INSERT INTO account_profiles VALUES (4,2,'test',NULL);
  INSERT INTO project_teams VALUES (10,'ROWING','A队',1),(11,'ROWING','B队',1);
  INSERT INTO athletes VALUES (101,'测试队员','ROWING','A队',10,1,'男','2000-01-01','四川','成都市','武侯区','complete','manual');
  INSERT INTO athlete_origins VALUES (101,'四川','成都市','武侯区');
`)
);
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  database.close();
  vi.unstubAllEnvs();
});
const payload = {
  name: '测试队员',
  project: 'ROWING',
  team: 'B队',
  gender: '男',
  birthDate: '2000-01-01',
  region: '四川',
  city: '成都市',
  county: '武侯区',
};
function update(body: Record<string, unknown> = payload, actor = 1) {
  return fetch(`${baseUrl}/api/admin/athletes/101`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${jwt.sign({ id: actor, sessionVersion: 0 }, secret, { expiresIn: '5m' })}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}
function coach(id: number): AuthUser {
  return {
    id,
    username: 'coach',
    displayName: '测试教练',
    role: 'SCC',
    athleteId: null,
    sessionVersion: 0,
  };
}

describe('生理生化档案', () => {
  const record = {
    date: '2026-10-20', testosterone: null, cortisol: null, urea: 5, ck: null,
    hemoglobin: null, note: '测试记录',
  };
  const reference = { metric: 'ck', lower: 1, upper: 3, unit: 'µkat/L', institution: '测试机构', population: '测试人群' };

  function call(actor: number, method = 'GET', suffix = '', input?: object, athleteId = 101) {
    return fetch(`${baseUrl}/api/athletes/${athleteId}/biochemistry${suffix}`, {
      method,
      headers: { Authorization: `Bearer ${jwt.sign({ id: actor, sessionVersion: 0 }, secret)}`, 'Content-Type': 'application/json' },
      body: input ? JSON.stringify(input) : undefined,
    });
  }
  async function history() {
    const response = await call(4);
    expect(response.status).toBe(200);
    return await response.json() as BiochemistryHistory;
  }

  it('独立录入、保留同日记录、排序、编辑及删除，阻止越权读写', async () => {
    database.exec(`INSERT INTO athletes SELECT 102,'另一测试队员','CANOE',team,team_id,active,gender,birth_date,region,city,county,profile_status,source FROM athletes WHERE id=101`);
    expect((await call(4, 'POST', '', { ...record, urea: -1 })).status).toBe(400);
    expect((await call(4, 'POST', '', { ...record, urea: null })).status).toBe(400);
    expect((await call(4, 'POST', '', record)).status).toBe(201);
    expect((await call(4, 'POST', '', { ...record, urea: 6 })).status).toBe(201);
    expect((await call(4, 'POST', '', { ...record, date: '2026-10-19' })).status).toBe(201);
    const { records } = await history();
    expect(records.map(({ date, urea }) => [date, urea]))
      .toEqual([['2026-10-20', 6], ['2026-10-20', 5], ['2026-10-19', 5]]);
    const path = `/records/${records[0].id}`;
    expect((await call(4, 'GET', '', undefined, 102)).status).toBe(403);
    expect((await call(1, 'PUT', path, record, 102)).status).toBe(404);
    expect((await call(1, 'DELETE', path, undefined, 102)).status).toBe(404);
    expect((await call(4, 'PUT', path, { ...record, urea: 0 })).status).toBe(200);
    expect((await history()).records[0].urea).toBe(0);
    expect((await call(4, 'DELETE', path)).status).toBe(200);
    expect((await history()).records).toHaveLength(2);
    database.exec("INSERT INTO users (id, username, display_name, role) VALUES (6,'test-observer','测试观察员','OBS')");
    expect((await call(6)).status).toBe(403);
    expect((await call(6, 'POST', '', record)).status).toBe(403);
  });

  it('只返回同单位的有效测试库实测，并保存、校验和移除参考范围', async () => {
    database.exec(`
      INSERT INTO test_sessions (id, athlete_id, test_date, quality, is_demo) VALUES (1,101,'2026-10-18','valid',0),(2,101,'2026-10-21','valid',1);
      INSERT INTO test_measurements (test_session_id, metric_code, value_num, unit, quality, is_demo, side) VALUES
        (1,'hemoglobin_g_l',140,'g/L','valid',0,'center'),
        (1,'creatine_kinase_u_l',5,'µkat/L','valid',0,'center'),
        (2,'hemoglobin_g_l',150,'g/L','valid',0,'center');
    `);
    const { records } = await history();
    expect(records).toEqual([expect.objectContaining({ id: -1, imported: true, hemoglobin: 140, ck: null })]);
    expect((await call(4, 'DELETE', '/records/-1')).status).toBe(404);
    expect((await call(4, 'PUT', '/references', { ...reference, lower: 4 })).status).toBe(400);
    expect((await call(4, 'PUT', '/references', reference)).status).toBe(200);
    expect((await history()).references).toEqual([reference]);
    expect((await call(4, 'DELETE', '/references/ck')).status).toBe(200);
    expect((await history()).references).toEqual([]);
  });
});

describe('身体成分保存', () => {
  const measurementDate = '2026-10-22';

  function save(actor: number, values: Record<string, unknown>, method = 'PATCH') {
    return fetch(`${baseUrl}/api/athletes/101/body-composition`, {
      method,
      headers: {
        Authorization: `Bearer ${jwt.sign({ id: actor, sessionVersion: 0 }, secret, { expiresIn: '5m' })}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ measurementDate, ...values }),
    });
  }

  it('补录和同日更正保留其他实测，按登录账号记录操作时间', async () => {
    expect((await save(2, { weightKg: 71, bodyFatPct: 18, note: '实测' })).status).toBe(200);
    database.prepare("UPDATE athlete_body_measurements SET source = 'import', quality = 'partial'").run();
    expect((await save(4, { weightKg: 72 })).status).toBe(200);
    expect(database.prepare('SELECT weight_kg, body_fat_pct, note, source, quality FROM athlete_body_measurements').all())
      .toEqual([{ weight_kg: 72, body_fat_pct: 18, note: '实测', source: 'import', quality: 'partial' }]);
    expect(database.prepare('SELECT user_id, entity_id, action, detail, created_at FROM audit_logs ORDER BY rowid').all())
      .toEqual([2, 4].map((user_id) => ({
        user_id, entity_id: 101, action: 'UPSERT_BODY_COMPOSITION',
        detail: JSON.stringify({ measurementDate }),
        created_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),
      })));
  });

  it('拒绝越权和非法字段，保留已有记录', async () => {
    expect((await save(3, { weightKg: 72 })).status).toBe(403);
    expect((await save(2, { weightKg: 72, userId: 1 })).status).toBe(400);
    expect((await save(2, { weightKg: '72' })).status).toBe(400);
    database.prepare(
      "INSERT INTO athlete_body_measurements (athlete_id, measurement_date, weight_kg, quality) VALUES (101, ?, 71, 'outlier')"
    ).run(measurementDate);
    expect((await save(2, { weightKg: 72 })).status).toBe(409);
    expect(database.prepare('SELECT weight_kg, quality FROM athlete_body_measurements').all())
      .toEqual([{ weight_kg: 71, quality: 'outlier' }]);
    expect(database.prepare('SELECT * FROM audit_logs').all()).toEqual([]);
  });

  it('审计写入失败时回滚测量记录，小程序 PUT 仍可重试保存', async () => {
    database.exec(`
      CREATE TRIGGER reject_body_audit BEFORE INSERT ON audit_logs
      WHEN NEW.action = 'UPSERT_BODY_COMPOSITION'
      BEGIN SELECT RAISE(ABORT, '测试审计写入失败'); END;
    `);
    try {
      expect((await save(4, { weightKg: 72 })).status).toBe(500);
      expect(database.prepare('SELECT * FROM athlete_body_measurements').all()).toEqual([]);
    } finally {
      database.exec('DROP TRIGGER reject_body_audit');
    }
    expect((await save(4, { weightKg: 72 }, 'PUT')).status).toBe(200);
    expect(database.prepare('SELECT weight_kg FROM athlete_body_measurements').get())
      .toEqual({ weight_kg: 72 });
  });
});
describe('运动员档案初始训练年份', () => {
  const profile = { ...payload, team: 'A队' };
  const storedYear = () =>
    database.prepare('SELECT training_start_year AS year FROM athlete_profiles WHERE athlete_id = 101').get();

  it('可填写和清空年份，旧客户端省略字段时保留原值', async () => {
    expect((await update({ ...profile, trainingStartYear: 2018 }, 2)).status).toBe(200);
    expect(storedYear()).toEqual({ year: 2018 });
    expect((await update(profile, 2)).status).toBe(200);
    expect(storedYear()).toEqual({ year: 2018 });
    expect((await update({ ...profile, trainingStartYear: null }, 2)).status).toBe(200);
    expect(storedYear()).toEqual({ year: null });
  });

  it('拒绝非四位年份及越权写入，保留原值', async () => {
    expect((await update({ ...profile, trainingStartYear: 2018 }, 2)).status).toBe(200);
    expect((await update({ ...profile, trainingStartYear: 2018.5 }, 2)).status).toBe(400);
    expect((await update({ ...profile, trainingStartYear: 2019 }, 3)).status).toBe(404);
    expect(storedYear()).toEqual({ year: 2018 });
  });

  it('初始训练年月优先，清空时不会回退到旧年份', async () => {
    expect((await update({ ...profile, trainingStartYear: 2018 }, 2)).status).toBe(200);
    expect((await update({ ...profile, trainingStartMonth: '2020-13' }, 2)).status).toBe(400);
    expect((await update({ ...profile, trainingStartMonth: '2020-09' }, 2)).status).toBe(200);
    const stored = () => database.prepare(
      'SELECT start_sport_date AS date, training_start_year AS year FROM athlete_profiles WHERE athlete_id = 101'
    ).get();
    expect(stored()).toEqual({ date: '2020-09-01', year: null });
    expect((await update({ ...profile, trainingStartMonth: '' }, 2)).status).toBe(200);
    expect(stored()).toEqual({ date: '', year: null });
  });
});

describe('档案编辑的归属和身体状态锁定', () => {
  it('拒绝在档案编辑中转队，保留父级和账号范围', async () => {
    const response = await update();
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ message: expect.stringContaining('队伍管理') });
    expect(database.prepare('SELECT team, team_id FROM athletes WHERE id=101').get())
      .toEqual({ team: 'A队', team_id: 10 });
    expect(database.prepare('SELECT parent_user_id FROM account_profiles WHERE user_id=4').get())
      .toEqual({ parent_user_id: 2 });
    expect(database.prepare('SELECT team FROM user_team_permissions WHERE user_id=4').get())
      .toEqual({ team: 'A队' });
    expect(accessibleAthleteIds(coach(2))).toEqual([101]);
    expect(accessibleAthleteIds(coach(3))).toEqual([]);
    expect(database.prepare('SELECT action FROM audit_logs').all()).toEqual([]);
  });

  it('拒绝修改身体状态，保留伤病模块同步的状态', async () => {
    database.exec("INSERT INTO injury_records VALUES (1,101,'rehab','2026-10-22')");
    const profile = { ...payload, team: 'A队', name: '修改队员' };
    const response = await update({ ...profile, healthStatus: '健康' }, 2);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ message: expect.stringContaining('伤病模块') });
    expect((await update({ ...profile, healthStatus: '康复中' }, 2)).status).toBe(200);
    expect(database.prepare('SELECT name, team FROM athletes WHERE id=101').get())
      .toEqual({ name: '修改队员', team: 'A队' });
  });
});

function creationRequest(path: string, actor = 2, body?: Record<string, unknown>) {
  return fetch(`${baseUrl}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${jwt.sign({ id: actor, sessionVersion: 0 }, secret, { expiresIn: '5m' })}`,
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
const minimalAthlete = { name: '新建队员', project: 'ROWING', team: 'A队', createAccount: false };

describe('小程序复用运动员创建接口', () => {
  it('创建选项仅返回授权队伍，无创建角色被拒绝', async () => {
    const response = await creationRequest('/api/admin/athletes/create-options');
    expect(response.status).toBe(200);
    const result = await response.json() as { teams: Array<{ id: number; project: string; name: string }>; areas: unknown[] };
    expect(result.teams).toEqual([{ id: 10, project: 'ROWING', name: 'A队' }]);
    expect(result).not.toHaveProperty('areas');
    expect((await creationRequest('/api/admin/athletes/create-options', 4)).status).toBe(403);
  });
  it('读取选项后撤销队伍授权，原有创建接口仍拒绝保存', async () => {
    expect((await creationRequest('/api/admin/athletes/create-options')).status).toBe(200);
    database.prepare('DELETE FROM user_team_permissions WHERE user_id=2').run();
    expect((await creationRequest('/api/admin/athletes', 2, minimalAthlete)).status).toBe(400);
    expect(database.prepare('SELECT COUNT(*) AS count FROM athletes').get()).toEqual({ count: 1 });
  });
  it('区域管理者指定授权归属后可立即查询新增档案', async () => {
    const response = await creationRequest('/api/admin/athletes', 5, { ...minimalAthlete, region: '四川' });
    expect(response.status).toBe(201);
    const { id } = await response.json() as { id: number };
    expect(accessibleAthleteIds({ ...coach(5), role: 'REG' })).toContain(id);
  });
  it('最少字段创建独立档案并立即进入本队教练范围，不创建账号', async () => {
    const response = await creationRequest('/api/admin/athletes', 2, minimalAthlete);
    expect(response.status).toBe(201);
    const { id, accountId } = await response.json() as { id: number; accountId: number | null };
    expect(accountId).toBeNull();
    expect(database.prepare('SELECT COUNT(*) AS count FROM users').get()).toEqual({ count: 5 });
    expect(accessibleAthleteIds(coach(2))).toContain(id);
    expect(accessibleAthleteIds(coach(3))).not.toContain(id);
    expect(database.prepare('SELECT notes FROM athlete_profiles WHERE athlete_id=?').get(id)).toEqual({ notes: '' });
  });
  it('允许同队同名并发创建，同时拒绝越权队伍、项目和角色', async () => {
    const responses = await Promise.all(Array.from({ length: 5 }, () => creationRequest('/api/admin/athletes', 2, minimalAthlete)));
    expect(responses.map(response => response.status)).toEqual([201, 201, 201, 201, 201]);
    const created = await Promise.all(responses.map(response => response.json() as Promise<{ id: number }>));
    expect(new Set(created.map(athlete => athlete.id)).size).toBe(created.length);
    expect((await creationRequest('/api/admin/athletes', 2, { ...minimalAthlete, team: 'B队' })).status).toBe(400);
    expect((await creationRequest('/api/admin/athletes', 2, { ...minimalAthlete, project: 'CANOE' })).status).toBe(400);
    expect((await creationRequest('/api/admin/athletes', 4, minimalAthlete)).status).toBe(403);
    expect(database.prepare('SELECT COUNT(*) AS count FROM athletes').get()).toEqual({ count: 6 });
  });
  it('无效日期、不支持字段和教练创建账号均拒绝，不部分写入', async () => {
    for (const body of [
      { ...minimalAthlete, birthDate: '2026-02-30' },
      { ...minimalAthlete, unexpectedField: '拒绝未知字段' },
      { ...minimalAthlete, createAccount: true },
    ]) expect((await creationRequest('/api/admin/athletes', 2, body)).status).toBe(400);
    expect(database.prepare('SELECT COUNT(*) AS count FROM athletes').get()).toEqual({ count: 1 });
  });
  it('资料写入失败回滚档案、行政归属与审计', async () => {
    database.exec("CREATE TRIGGER fail_create_profile BEFORE INSERT ON athlete_profiles BEGIN SELECT RAISE(ABORT, 'fixture failure'); END");
    try {
      expect((await creationRequest('/api/admin/athletes', 2, minimalAthlete)).status).toBe(409);
      expect(database.prepare('SELECT COUNT(*) AS count FROM athletes').get()).toEqual({ count: 1 });
      expect(database.prepare('SELECT COUNT(*) AS count FROM athlete_origins').get()).toEqual({ count: 1 });
      expect(database.prepare('SELECT COUNT(*) AS count FROM audit_logs').get()).toEqual({ count: 0 });
    } finally { database.exec('DROP TRIGGER fail_create_profile'); }
  });
});

describe('小程序管理者复用运动员编辑接口', () => {
  it.each([2, 5, 1])('管理者 %s 可更新已有运动员，保留档案 ID 和账号关联', async (actor) => {
    const response = await update({ ...payload, team: 'A队', name: '更新队员', notes: '完善资料', phone: '13800000000', currentEvent: '单人双桨' }, actor);
    expect(response.status).toBe(200);
    expect(database.prepare('SELECT id, name, team_id FROM athletes WHERE id=101').get()).toEqual({ id: 101, name: '更新队员', team_id: 10 });
    expect(database.prepare('SELECT notes, phone, current_event FROM athlete_profiles WHERE athlete_id=101').get()).toEqual({ notes: '完善资料', phone: '13800000000', current_event: '单人双桨' });
    expect(database.prepare('SELECT username, display_name, athlete_id FROM users WHERE id=4').get()).toEqual({ username: 'athlete', display_name: '更新队员', athlete_id: 101 });
    expect(database.prepare('SELECT display_name FROM users WHERE id=?').get(actor)).not.toEqual({ display_name: '更新队员' });
    expect(database.prepare('SELECT COUNT(*) AS count FROM athletes').get()).toEqual({ count: 1 });
    expect(database.prepare('SELECT COUNT(*) AS count FROM users').get()).toEqual({ count: 5 });
  });
  it('TD 沿用相同的权限范围规则维护档案', async () => {
    database.exec("UPDATE users SET role='TD' WHERE id=1");
    expect((await update({ ...payload, team: 'A队', notes: '技术负责人完善' }, 1)).status).toBe(200);
  });
  it('拒绝其他队伍教练、运动员角色和无权目标队伍，不部分更新', async () => {
    expect((await update({ ...payload, team: 'A队', name: '拒绝修改' }, 3)).status).toBe(404);
    expect((await update({ ...payload, team: 'A队', name: '拒绝修改' }, 4)).status).toBe(403);
    expect((await update({ ...payload, name: '拒绝修改' }, 2)).status).toBe(400);
    expect(database.prepare('SELECT name, team_id FROM athletes WHERE id=101').get()).toEqual({ name: '测试队员', team_id: 10 });
  });
});


describe('教练删除队员权限', () => {
  function remove(actor: number, ids?: number[]) {
    return fetch(`${baseUrl}/api/admin/athletes/${ids ? 'bulk/delete' : '101'}`, {
      method: ids ? 'POST' : 'DELETE',
      headers: {
        Authorization: `Bearer ${jwt.sign({ id: actor, sessionVersion: 0 }, secret, { expiresIn: '5m' })}`,
        'Content-Type': 'application/json',
      },
      body: ids ? JSON.stringify({ ids }) : undefined,
    });
  }

  it.each([false, true])('教练删除本队队员并停用账号，批量=%s', async (bulk) => {
    expect((await remove(2, bulk ? [101] : undefined)).status).toBe(200);
    expect(database.prepare('SELECT active FROM athletes WHERE id=101').get()).toEqual({ active: 0 });
    expect(database.prepare('SELECT active, session_version FROM users WHERE id=4').get()).toEqual({ active: 0, session_version: 1 });
    expect(database.prepare('SELECT COUNT(*) AS count FROM athletes WHERE id=101').get()).toEqual({ count: 1 });
  });

  it('其他队伍和运动员本人均不能删除', async () => {
    expect((await remove(3)).status).toBe(404);
    expect((await remove(4)).status).toBe(403);
    expect((await remove(3, [101])).status).toBe(400);
    expect(database.prepare('SELECT active FROM athletes WHERE id=101').get()).toEqual({ active: 1 });
  });

  it('批量包含越权成员时整体拒绝', async () => {
    expect((await remove(2, [101, 999])).status).toBe(400);
    expect(database.prepare('SELECT active FROM athletes WHERE id=101').get()).toEqual({ active: 1 });
  });

  it('审计写入失败时恢复队员和账号状态', async () => {
    database.exec("CREATE TRIGGER reject_delete_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT, 'test rollback'); END");
    try {
      expect((await remove(2)).status).toBe(500);
      expect(database.prepare('SELECT active FROM athletes WHERE id=101').get()).toEqual({ active: 1 });
      expect(database.prepare('SELECT active, session_version FROM users WHERE id=4').get()).toEqual({ active: 1, session_version: 0 });
    } finally {
      database.exec('DROP TRIGGER reject_delete_audit');
    }
  });
});

describe('停用运动员恢复', () => {
  it('保留训练记录，校验原队及目标队权限，转队恢复后账号仍停用', async () => {
    database.exec(`
      UPDATE athletes SET active = 0 WHERE id = 101;
      UPDATE users SET active = 0 WHERE id = 4;
      UPDATE project_teams SET active = 0 WHERE id = 10;
      INSERT INTO training_sessions VALUES (101, '2026-11-24', 0);
      UPDATE user_team_permissions SET team = 'B队' WHERE user_id = 5;
    `);
    const list = await creationRequest('/api/admin/athletes/inactive', 1);
    expect(await list.json()).toMatchObject({ athletes: [{ id: 101, sessionCount: 1, recentSessionDates: '2026-11-24' }] });
    const hidden = await creationRequest('/api/admin/athletes/inactive', 5);
    expect(await hidden.json()).toEqual({ athletes: [] });
    expect((await creationRequest('/api/admin/athletes/101/restore', 5, { teamId: 11 })).status).toBe(404);
    expect((await creationRequest('/api/admin/athletes/101/restore', 1, { teamId: 10 })).status).toBe(400);
    expect((await creationRequest('/api/admin/athletes/101/restore', 1, { teamId: 11 })).status).toBe(200);
    expect(database.prepare('SELECT active, team_id FROM athletes WHERE id = 101').get()).toEqual({ active: 1, team_id: 11 });
    expect(database.prepare('SELECT active FROM users WHERE id = 4').get()).toEqual({ active: 0 });
    expect(database.prepare('SELECT team FROM user_team_permissions WHERE user_id = 4').get()).toEqual({ team: 'B队' });
    expect(database.prepare('SELECT athlete_id FROM training_sessions').all()).toEqual([{ athlete_id: 101 }]);
  });
});

describe('运动员档案 FMS 编辑', () => {
  function requestFms(actor: number, session?: number, input?: unknown) {
    return fetch(`${baseUrl}/api/athletes/101/fms${session ? `/${session}` : ''}`, {
      method: input ? (session ? 'PATCH' : 'POST') : 'GET',
      headers: {
        Authorization: `Bearer ${jwt.sign({ id: actor, sessionVersion: 0 }, secret, { expiresIn: '5m' })}`,
        'Content-Type': 'application/json',
      },
      body: input ? JSON.stringify(input) : undefined,
    });
  }

  beforeEach(() => database.exec(`
    INSERT INTO test_sessions (id, athlete_id, test_date, test_type, protocol, protocol_version, attempt_order, project_code, project_status)
      VALUES (71,101,'2026-10-21','FMS测试','标准协议','',1,'ROWING','confirmed'),
        (72,101,'2026-10-21','FMS测试','其他项目','',1,'SWIMMING','confirmed'),
        (73,101,'2026-10-22','FMS测试','旧协议','',1,'ROWING','confirmed');
    INSERT INTO test_measurements (test_session_id,metric_code,side,value_num,unit)
      VALUES (71,'fms_shoulder_mobility','center',2,'分'), (72,'fms_deep_squat','center',3,'分'),
        (73,'fms_deep_squat','center',2,'分');
    INSERT INTO fms_import_observations VALUES (71,'fms_shoulder_mobility',
      '{"left":3,"right":2,"clearingLeft":"阴性","clearingRight":"阴性"}','test-batch');
  `));

  it('更正疼痛筛查会同步原始记录和最终分，并拒绝覆盖他人已保存的新版', async () => {
    const response = await requestFms(2);
    expect(response.status).toBe(200);
    const { sessions } = (await response.json()) as { sessions: FmsEditSession[] };
    expect(sessions.map((session) => session.id)).toEqual([73, 71]);
    const input = {
      revision: sessions[1].revision,
      changes: {
        fms_shoulder_mobility: { kind: 'raw', observation: {
          left: 3, right: 2, clearingLeft: '阳性', clearingRight: '阴性',
        } },
      },
    };
    expect((await requestFms(2, 71, input)).status).toBe(200);
    expect(database.prepare('SELECT value_num FROM test_measurements WHERE test_session_id=71').get())
      .toEqual({ value_num: 0 });
    expect(database.prepare('SELECT observation_json FROM fms_import_observations').get())
      .toMatchObject({ observation_json: expect.stringContaining('阳性') });
    expect((await requestFms(2, 71, input)).status).toBe(409);
    expect(database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='UPDATE_FMS'").get())
      .toEqual({ count: 1 });
  });

  it('支持旧记录的最终分并拒绝越权、转项目和超范围评分', async () => {
    const { sessions } = (await (await requestFms(2)).json()) as { sessions: FmsEditSession[] };
    const input = (score: number) => ({
      revision: sessions[0].revision, changes: { fms_deep_squat: { kind: 'final', score } },
    });
    expect((await requestFms(3)).status).toBe(403);
    expect((await requestFms(4, 73, input(1))).status).toBe(403);
    expect((await requestFms(2, 72, input(1))).status).toBe(404);
    expect((await requestFms(2, 73, input(4))).status).toBe(400);
    expect((await requestFms(2, 73, input(1))).status).toBe(200);
    expect(database.prepare('SELECT value_num FROM test_measurements WHERE test_session_id=73').get())
      .toEqual({ value_num: 1 });
  });

  it('沿用基础模板的选填疼痛口径，缺少一侧评分时停用旧最终分并允许恢复', async () => {
    database.prepare('INSERT INTO data_import_items VALUES (?,?,?,?,?,?)').run(
      'test-batch', 101, '2026-10-21', 'fms_shoulder_mobility', '自定义表名',
      JSON.stringify({ templateSheet: '功能筛查' })
    );
    const { sessions } = (await (await requestFms(2)).json()) as { sessions: FmsEditSession[] };
    const revise = (revision: string, left: number, right?: number) => requestFms(2, 71, {
      revision, changes: { fms_shoulder_mobility: { kind: 'raw', observation: { left, right } } },
    });
    const readScore = () => database.prepare('SELECT value_num, quality FROM test_measurements WHERE test_session_id=71').get();
    const incomplete = await revise(sessions[1].revision, 3);
    expect(incomplete.status).toBe(200);
    expect(readScore()).toEqual({ value_num: 2, quality: 'insufficient' });
    const { session } = (await incomplete.json()) as { session: FmsEditSession };
    expect((await revise(session.revision, 3, 3)).status).toBe(200);
    expect(readScore()).toEqual({ value_num: 3, quality: 'valid' });
  });

  it('可新增场次并补录未记录动作，保留零分和部分原始记录', async () => {
    const input = {
      testDate: '2026-10-24',
      changes: { fms_deep_squat: { kind: 'raw', observation: { score: 0 } } },
    };
    expect((await requestFms(3, undefined, input)).status).toBe(403);
    expect((await requestFms(2, undefined, { ...input, testDate: '2026-02-30' })).status).toBe(400);
    expect((await requestFms(2, undefined, { ...input, changes: {} })).status).toBe(400);
    const created = await requestFms(2, undefined, input);
    expect(created.status).toBe(201);
    const { session } = (await created.json()) as { session: FmsEditSession };
    expect(database.prepare('SELECT project_code, created_by FROM test_sessions WHERE id=?').get(session.id))
      .toEqual({ project_code: 'ROWING', created_by: 2 });
    expect((await requestFms(2, undefined, input)).status).toBe(409);
    const amended = await requestFms(2, session.id, {
      revision: session.revision,
      changes: { fms_shoulder_mobility: { kind: 'raw', observation: { left: 3 } } },
    });
    expect(amended.status).toBe(200);
    const { session: updated } = (await amended.json()) as { session: FmsEditSession };
    expect(updated.actions.fms_shoulder_mobility).toEqual({ kind: 'raw', observation: { left: 3 } });
    expect(database.prepare('SELECT metric_code, value_num FROM test_measurements WHERE test_session_id=?').all(session.id))
      .toEqual([{ metric_code: 'fms_deep_squat', value_num: 0 }]);
  });
});
