import { templateHeaderKey } from '../../shared/import-template-fields.ts';
import ExcelJS from 'exceljs';
import { formatAthleteNumber, parseAthleteNumber } from '../../shared/athlete-number.ts';
import { readFileSync } from 'node:fs';

import express from 'express';
import jwt from 'jsonwebtoken';
import type { Server } from 'node:http';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import * as XLSX from '@e965/xlsx';

vi.mock('../core/db.ts', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  return { db: new DatabaseSync(':memory:') };
});
import { db } from '../core/db.ts';
import { initializeStartupDatabase } from '../core/db-startup.ts';
import { BASIC_DOWNLOAD_SHEETS, ATHLETE_PROFILE_HEADERS, ATHLETE_PROFILE_SHEET, BASIC_PROFILE_HEADERS, BASIC_TEST_SHEET, BASIC_SCREENING_SHEET } from './basic-profile-workbook.ts';
import type { DataImportPreview } from './data-import.ts';
import type { AbilityModel, AbilityModelInput, AbilityModelsPayload } from '../../shared/ability-model.ts';
import type { ImportStatistics } from '../../shared/import-statistics.js';
import type { StrengthDayPlan } from '../../shared/strength-day-plan.ts';

let server: Server;
let base: string;
let token: string;
let otherToken: string;
let workbookIndex = 0;

beforeAll(async () => {
  vi.stubEnv('JWT_SECRET', 'synthetic-data-import-http-test-only');
  initializeStartupDatabase(db, { databasePath: ':memory:', databaseExistedBeforeStartup: false });
  for (const id of [701, 702]) {
    db.prepare("INSERT INTO users (id, username, password_hash, display_name, role) VALUES (?, ?, 'test', '虚构管理员', 'REG')").run(id, `import-http-${id}`);
    db.prepare("INSERT INTO user_area_permissions (user_id, area_level, granted_by) VALUES (?, 'national', ?)").run(id, id);
    db.prepare("INSERT INTO user_project_permissions (user_id, project, granted_by) VALUES (?, 'ROWING', ?)").run(id, id);
    db.prepare("INSERT INTO user_team_permissions (user_id, project, team, granted_by) VALUES (?, 'ROWING', 'HTTP甲队', ?)").run(id, id);
  }
  for (const team of ['HTTP甲队', 'HTTP乙队'])
    db.prepare("INSERT INTO project_teams (project, name) VALUES ('ROWING', ?)").run(team);
  const teamId = (db.prepare("SELECT id FROM project_teams WHERE name = 'HTTP甲队'").get() as { id: number }).id;
  db.prepare("INSERT INTO athletes (id, name, project, team, team_id) VALUES (701, '虚构队员', 'ROWING', 'HTTP甲队', ?)").run(teamId);
  const { registerDataImportRoutes } = await import('./data-import-routes.ts');
  const { jwtSecret } = await import('../core/auth.ts');
  token = jwt.sign({ id: 701, sessionVersion: 1 }, jwtSecret);
  otherToken = jwt.sign({ id: 702, sessionVersion: 1 }, jwtSecret);
  const app = express();
  app.use(express.json());
  registerDataImportRoutes(app, true);
  const { registerStrengthDayStatusRoutes } = await import('../strength/strength-day-status-routes.ts');
  registerStrengthDayStatusRoutes(app);
  const currentImport = express();
  registerDataImportRoutes(currentImport);
  app.use('/current', currentImport);
  const { registerAthleteRoutes } = await import('../athlete/athlete-routes.ts');
  registerAthleteRoutes(app);
  const { registerAnalysisRoutes } = await import('../analysis/analysis-routes.ts');
  registerAnalysisRoutes(app);
  const { registerPhysicalChampionRoutes } = await import('../analysis/physical-champion-routes.ts');
  registerPhysicalChampionRoutes(app);
  const { registerStrengthTrainingRoutes } = await import('../strength/strength-training-routes.ts');
  registerStrengthTrainingRoutes(app);
  server = await new Promise<Server>(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('测试端口不可用');
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  db.close();
  vi.unstubAllEnvs();
});

async function request(path: string, method = 'GET', body?: unknown, auth = token) {
  // 既有成功流程显式使用当前修订；过期/缺失修订用例通过raw请求单独验证。
  const match = path.match(/^\/batches\/([^/]+)\/(items|athletes|commit)$/);
  if (match && body && typeof body === 'object' && !(body instanceof FormData) && !('expectedRevision' in body)) {
    const snapshot = db.prepare('SELECT summary_json AS summary FROM data_import_batches WHERE id=?').get(match[1]) as { summary: string } | undefined;
    body = { ...body, expectedRevision: Number(JSON.parse(snapshot?.summary || '{}').revision || 0) };
  }
  const response = await fetch(`${base}/api/data-import${path}`, {
    method, headers: { authorization: `Bearer ${auth}`, ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json() as { batch?: DataImportPreview; message?: string; createdRecords?: number; createdAthletes?: number; receipt?: ImportStatistics };
  return { status: response.status, body: payload };
}

it('纠错指标字典只返回授权项目，未登录和越项目请求拒绝', async () => {
  const response = await fetch(`${base}/api/data-import/metrics?project=ROWING`, { headers: { authorization: `Bearer ${token}` } });
  expect(response.status).toBe(200);
  const payload = await response.json() as { metrics: Array<{ code: string; label: string; unit: string }> };
  expect(payload.metrics.length).toBeGreaterThan(0);
  expect(payload.metrics.every(metric => typeof metric.code === 'string' && typeof metric.label === 'string' && typeof metric.unit === 'string')).toBe(true);
  expect((await request('/metrics?project=CANOE_SPRINT')).status).toBe(403);
  expect((await request('/metrics?project=not-a-project')).status).toBe(400);
  expect((await fetch(`${base}/api/data-import/metrics?project=ROWING`)).status).toBe(401);
});

it('模板按授权队伍预填，拒绝越权和非法范围，空队伍返回空模板', async () => {
  const addedTeams = ['模板虚构二队', '模板虚构空队'];
  for (const team of addedTeams) {
    db.prepare("INSERT INTO project_teams (project, name) VALUES ('ROWING', ?)").run(team);
    db.prepare("INSERT INTO user_team_permissions (user_id, project, team, granted_by) VALUES (701, 'ROWING', ?, 701)").run(team);
  }
  const teamId = (db.prepare('SELECT id FROM project_teams WHERE name=?').get(addedTeams[0]) as { id: number }).id;
  db.prepare("INSERT INTO athletes (id, name, project, team, team_id) VALUES (799, '模板虚构队员', 'ROWING', ?, ?)").run(addedTeams[0], teamId);
  try {
    for (const kind of ['profile', 'training', 'test']) {
      const response = await fetch(`${base}/api/data-import/template?${new URLSearchParams({ kind, project: 'ROWING', team: addedTeams[0] })}`, { headers: { authorization: `Bearer ${token}` } });
      expect(response.status).toBe(200);
      const buffer = await response.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const content = JSON.stringify(workbook.SheetNames.map(name => XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1 })));
      expect(content).toContain('模板虚构队员');
      expect(content).not.toContain('"虚构队员"');
      if (kind === 'profile') {
        expect(workbook.SheetNames).toEqual([ATHLETE_PROFILE_SHEET, BASIC_TEST_SHEET, BASIC_SCREENING_SHEET]);
        const rows = XLSX.utils.sheet_to_json(workbook.Sheets[ATHLETE_PROFILE_SHEET], { header: 1 }) as string[][];
        expect(rows[0]).toEqual([...BASIC_DOWNLOAD_SHEETS[0][1]]);
        const styled = new ExcelJS.Workbook();
        await styled.xlsx.load(buffer);
        expect(rows[0]).toContain('出生日期');
        expect(rows[0]).toContain('输送单位');
        expect(rows[0]).toContain('备战阶段');
        expect(rows[0]).not.toContain('年龄');
        expect(rows[0]).not.toContain('训练年限');
        expect(styled.getWorksheet(ATHLETE_PROFILE_SHEET)?.getColumn(rows[0].indexOf('出生日期') + 1).numFmt).toBe('@');
        expect(rows[1][0]).toContain('新队员由系统分配编号');
        expect(rows[2][0]).toBe('示例：示例甲');
        expect(rows[3][0]).toBe('模板虚构队员');
        expect(workbook.Sheets[ATHLETE_PROFILE_SHEET].A1.c?.[0].t).toBeTruthy();
        const screeningSheet = workbook.Sheets[BASIC_SCREENING_SHEET];
        expect(screeningSheet.C4.f).toContain('COUNTBLANK(D4:J4)+COUNTBLANK(M4:O4)+COUNTBLANK(Q4:R4)>0');
        expect(screeningSheet.T4.f).toBeTruthy();
      }
    }
    const empty = await fetch(`${base}/api/data-import/template?${new URLSearchParams({ kind: 'profile', project: 'ROWING', team: addedTeams[1] })}`, { headers: { authorization: `Bearer ${token}` } });
    expect(empty.status).toBe(200);
    const workbook = XLSX.read(await empty.arrayBuffer(), { type: 'array' });
    expect(JSON.stringify(workbook.Sheets)).not.toContain('虚构队员');
    for (const query of ['kind=profile&project=ROWING&team=HTTP乙队', 'kind=profile&project=ROWING&team=不存在的队伍'])
      expect((await request(`/template?${query}`)).status).toBe(403);
    for (const query of ['team=HTTP甲队', 'project=ROWING&team=', 'project=ROWING&team=a&team=b'])
      expect((await request(`/template?${query}`)).status).toBe(400);
  } finally {
    db.prepare('DELETE FROM athletes WHERE id=799').run();
    for (const team of addedTeams) {
      db.prepare('DELETE FROM user_team_permissions WHERE user_id=701 AND team=?').run(team);
      db.prepare('DELETE FROM project_teams WHERE name=?').run(team);
    }
  }
});

it('队伍模板按项目选择，下载仍受登录和项目权限限制', async () => {
  const path = '/api/data-import/template?kind=team&project=';
  expect((await fetch(`${base}${path}ROWING`)).status).toBe(401);
  expect((await request('/template?kind=team&project=CYCLING_ROAD')).status).toBe(403);
  db.prepare("INSERT INTO user_project_permissions (user_id, project, granted_by) VALUES (701, 'CYCLING_ROAD', 701)").run();
  db.prepare("INSERT INTO user_team_permissions (user_id, project, team, granted_by) VALUES (701, 'CYCLING_ROAD', '*', 701)").run();
  try {
    for (const [project, sheet] of [['ROWING', '全队训练负荷'], ['CYCLING_ROAD', '队伍训练统计']]) {
      const response = await fetch(`${base}${path}${project}`, { headers: { authorization: `Bearer ${token}` } });
      expect(response.status).toBe(200);
      const book = XLSX.read(await response.arrayBuffer(), { type: 'array' });
      expect(book.SheetNames).toEqual([sheet]);
      expect(JSON.stringify(book.Sheets)).not.toContain('虚构队员');
    }
  } finally {
    db.prepare("DELETE FROM user_team_permissions WHERE user_id=701 AND project='CYCLING_ROAD'").run();
    db.prepare("DELETE FROM user_project_permissions WHERE user_id=701 AND project='CYCLING_ROAD'").run();
  }
});

async function upload(rows: unknown[][], sheet = '身体测量', team?: string) {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), sheet);
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([[++workbookIndex]]), '说明');
  const form = new FormData();
  form.set('project', 'ROWING');
  if (team) form.set('team', team);
  form.set('file', new Blob([XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' })]), '虚构测试.xlsx');
  const response = await request('/analyze', 'POST', form);
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  expect(response.body.batch).toBeDefined();
  return response.body.batch!;
}

async function asCoach(id: 701 | 702, action: () => Promise<void>) {
  db.prepare("UPDATE users SET role='SCC' WHERE id=?").run(id);
  try {
    await action();
  } finally {
    db.prepare("UPDATE users SET role='REG' WHERE id=?").run(id);
  }
}

it.each(['REG', 'TD', 'DMD'])('%s 可按队伍查看其他账号已入库批次，不能查看草稿、越权或执行写操作', async role => {
  const id = 76001 + ['REG', 'TD', 'DMD'].indexOf(role);
  db.prepare("INSERT INTO users(id,username,password_hash,display_name,role) VALUES(?,?,'test','合成管理者',?)").run(id, `batch-reader-${role}`, role);
  db.prepare("INSERT INTO user_area_permissions(user_id,area_level,granted_by) VALUES(?,'national',?)").run(id, id);
  db.prepare("INSERT INTO user_project_permissions(user_id,project,granted_by) VALUES(?,'ROWING',?)").run(id, id);
  db.prepare("INSERT INTO user_team_permissions(user_id,project,team,granted_by) VALUES(?,'ROWING','HTTP甲队',?)").run(id, id);
  const { jwtSecret } = await import('../core/auth.ts');
  const manager = jwt.sign({ id, sessionVersion: 1 }, jwtSecret);
  const header = ['姓名', '测量日期', '身高cm'];
  const committed = await upload([header, ['虚构队员', '2026-06-01', 180]], '身体测量', 'HTTP甲队');
  expect((await request(`/batches/${committed.id}/commit`, 'POST', { conflictPolicy: 'update' })).status).toBe(200);
  const draft = await upload([header, ['虚构队员', '2026-06-02', 181]], '身体测量', 'HTTP甲队');
  const path = `/batches?${new URLSearchParams({ project: 'ROWING', team: 'HTTP甲队' })}`;
  const listed = await request(path, 'GET', undefined, manager);
  expect(listed.status).toBe(200);
  const ids = (listed.body as { batches: Array<{ id: string }> }).batches.map(batch => batch.id);
  expect(ids).toContain(committed.id);
  expect(ids).not.toContain(draft.id);
  const listedBatch = (listed.body as { batches: Array<{ id: string; importerName: string }> }).batches.find(batch => batch.id === committed.id);
  expect(listedBatch?.importerName).toBe('虚构管理员');
  const detail = await request(`/batches/${committed.id}`, 'GET', undefined, manager);
  expect(detail.status).toBe(200);
  expect(detail.body.batch).toMatchObject({ id: committed.id, status: 'committed', itemCount: 1 });
  expect(detail.body.batch!.items[0].committedEntityId).not.toBeNull();
  expect((await request(`/batches/${draft.id}`, 'GET', undefined, manager)).status).toBe(404);
  await asCoach(702, async () => {
    expect((await request(`/batches/${committed.id}`, 'GET', undefined, otherToken)).status).toBe(403);
  });
  for (const [suffix, method, body] of [
    ['/commit', 'POST', {}], ['/items', 'PUT', { corrections: [] }], ['/athletes', 'PUT', { corrections: [] }],
  ] as const) expect((await request(`/batches/${committed.id}${suffix}`, method, body, manager)).status).toBe(404);
  const deletion = await request(`/batches/${committed.id}?project=ROWING`, 'DELETE', undefined, manager);
  expect(deletion.status).toBe(400);
  expect(deletion.body.message).toMatch(/无权/);
  expect((await request(`/batches/${committed.id}`, 'GET', undefined, manager)).status).toBe(200);
  expect((await request(`/batches?${new URLSearchParams({ project: 'ROWING', team: 'HTTP乙队' })}`, 'GET', undefined, manager)).status).toBe(403);
  expect((await request('/batches?project=CANOE_SPRINT', 'GET', undefined, manager)).status).toBe(403);
  db.prepare("INSERT INTO user_team_permissions(user_id,project,team,granted_by) VALUES(?,'ROWING','HTTP乙队',?)").run(id, id);
  db.prepare("INSERT INTO user_team_permissions(user_id,project,team,granted_by) VALUES(701,'ROWING','HTTP乙队',701)").run();
  let outsideTeam: DataImportPreview;
  try {
    outsideTeam = await upload([header, [`隔离合成队员${role}`, '2026-06-03', 182]], '身体测量', 'HTTP乙队');
    expect((await request(`/batches/${outsideTeam.id}/athletes`, 'PUT', { corrections: [
      { id: outsideTeam.athleteCandidates[0].id, matchedAthleteId: null, confirmed: true },
    ] })).status).toBe(200);
    expect((await request(`/batches/${outsideTeam.id}/commit`, 'POST', { conflictPolicy: 'update' })).status).toBe(200);
  } finally { db.prepare("DELETE FROM user_team_permissions WHERE user_id=701 AND team='HTTP乙队'").run(); }
  const filtered = await request(path, 'GET', undefined, manager);
  expect((filtered.body as { batches: Array<{ id: string }> }).batches.map(batch => batch.id)).not.toContain(outsideTeam.id);
  db.prepare('DELETE FROM user_project_permissions WHERE user_id=?').run(id);
  expect((await request(`/batches/${committed.id}`, 'GET', undefined, manager)).status).toBe(403);
});

it('收回部分队伍权限后，历史列表只返回仍有权限的批次', async () => {
  const path = '/batches?project=ROWING';
  const headers = ['姓名', '测量日期', '身高cm'];
  const visible = await upload([headers, ['虚构队员', '2026-02-10', 180]], '身体测量', 'HTTP甲队');
  const revoke = () => db.prepare("DELETE FROM user_team_permissions WHERE user_id=701 AND team='HTTP乙队'").run();
  db.prepare("INSERT INTO user_team_permissions (user_id, project, team, granted_by) VALUES (701, 'ROWING', 'HTTP乙队', 701)").run();
  try {
    const hidden = await upload([headers, ['虚构乙队新人', '2026-02-10', 175]], '身体测量', 'HTTP乙队');
    const list = async () => {
      const result = await request(path);
      expect(result.status).toBe(200);
      return (result.body as { batches?: Array<{ id: string }> }).batches?.map(batch => batch.id);
    };
    expect(await list()).toEqual(expect.arrayContaining([visible.id, hidden.id]));
    await asCoach(702, async () => {
      expect((await request(path, 'GET', undefined, otherToken)).status).toBe(403);
    });
    revoke();
    expect((await request(`/batches/${hidden.id}`)).status).toBe(403);
    const remaining = await list();
    expect(remaining).toContain(visible.id);
    expect(remaining).not.toContain(hidden.id);
  } finally {
    revoke();
  }
});

it('名单使用页面队伍，忽略旧队伍列并阻止关联其他队伍编号', async () => {
  const denied = new FormData();
  denied.set('project', 'ROWING');
  denied.set('team', 'HTTP乙队');
  denied.set('file', new Blob(['test']), '虚构名单.xlsx');
  expect((await request('/analyze', 'POST', denied)).status).toBe(403);
  const grant = db.prepare("INSERT INTO user_team_permissions (user_id, project, team, granted_by) VALUES (701, 'ROWING', 'HTTP乙队', 701)");
  grant.run();
  try {
    const batch = await upload([
      ['系统运动员编号', '姓名', '所属队伍', '性别'],
      ['', '名单虚构新队员', 'HTTP甲队', '女'],
      [701, '虚构队员', 'HTTP乙队', '男'],
    ], '运动员基本资料', 'HTTP乙队');
    expect(batch.athleteCandidates).toHaveLength(2);
    expect(batch.athleteCandidates.find(person => person.name === '名单虚构新队员')).toMatchObject({ team: 'HTTP乙队' });
    const conflict = batch.athleteCandidates.find(person => person.name === '虚构队员')!;
    expect(conflict).toMatchObject({ status: 'pending', confirmed: false, matchedAthleteId: null });
    expect(conflict.messages.join('')).toContain('请人工确认');
    expect((await request(`/batches/${batch.id}/commit`, 'POST', {})).status).toBe(400);
    expect((await request(`/batches/${batch.id}/athletes`, 'PUT', { corrections: [{ id: conflict.id, excluded: true }] })).status).toBe(200);
    expect((await request(`/batches/${batch.id}/commit`, 'POST', {})).status).toBe(200);
    expect(db.prepare("SELECT team FROM athletes WHERE name='名单虚构新队员'").get()).toMatchObject({ team: 'HTTP乙队' });
  } finally {
    db.prepare("DELETE FROM user_team_permissions WHERE user_id=701 AND project='ROWING' AND team='HTTP乙队'").run();
  }
});

it('真实HTTP上传、校对、提交与重复提交使用最终值；未登录及跨账号请求被拒绝', async () => {
  const batch = await upload([['姓名', '日期', '体重kg'], ['虚构队员', '2026-10-01', 70]]);
  expect(batch.athleteCandidates.every(person => person.status === 'matched')).toBe(true);
  expect((await request(`/batches/${batch.id}`, 'GET', undefined, 'invalid')).status).toBe(401);
  expect((await request(`/batches/${batch.id}`, 'GET', undefined, otherToken)).status).toBe(404);
  const saved = await request(`/batches/${batch.id}/items`, 'PUT', { corrections: [{ id: batch.items[0].id, payload: { weightKg: 80 } }] });
  expect(saved.status).toBe(200);
  const result = await request(`/batches/${batch.id}/commit`, 'POST', { conflictPolicy: 'update' });
  expect(result.status).toBe(200);
  expect(result.body.createdRecords).toBe(1);
  expect(db.prepare('SELECT weight_kg FROM athlete_body_measurements WHERE athlete_id = 701').get()).toEqual({ weight_kg: 80 });
  expect((await request(`/batches/${batch.id}/commit`, 'POST', {})).body.createdRecords).toBe(1);
});

it('导入参数校验拒绝未知冲突策略并保留正式体重', async () => {
  const date = '2026-01-06';
  const initial = await upload([['姓名', '日期', '体重kg'], ['虚构队员', date, 70]]);
  expect((await request(`/batches/${initial.id}/commit`, 'POST', {})).status).toBe(200);
  const batch = await upload([['姓名', '日期', '体重kg'], ['虚构队员', date, 71]]);
  const result = await request(`/batches/${batch.id}/commit`, 'POST', { conflictPolicy: 'skpi' });
  const saved = db.prepare('SELECT weight_kg FROM athlete_body_measurements WHERE athlete_id=701 AND measurement_date=?').get(date);
  expect({ status: result.status, saved }).toEqual({ status: 400, saved: { weight_kg: 70 } });
  expect((await request(`/batches/${batch.id}`)).body.batch).toMatchObject({ status: 'reviewing', revision: batch.revision });
});

it.each(['excluded', 'confirmed'])('导入参数校验拒绝字符串布尔字段 %s', async (field) => {
  const batch = await upload([['姓名', '日期', '体重kg'], [`校验新人${field}`, '2026-01-07', 70]], '身体测量', 'HTTP甲队');
  const person = batch.athleteCandidates[0];
  expect(person.status).toBe('pending');
  const result = await request(`/batches/${batch.id}/athletes`, 'PUT', {
    corrections: [{ id: person.id, [field]: 'false' }],
  });
  const saved = (await request(`/batches/${batch.id}`)).body.batch!;
  expect({ status: result.status, revision: saved.revision, people: saved.athleteCandidates }).toEqual({
    status: 400, revision: batch.revision, people: batch.athleteCandidates,
  });
});

it('导入参数校验拒绝无效人员 ID 并回滚同次人员修改', async () => {
  const batch = await upload([['姓名', '日期', '体重kg'], ['校验回滚新人', '2026-01-08', 70]], '身体测量', 'HTTP甲队');
  const person = batch.athleteCandidates[0];
  expect(person.status).toBe('pending');
  const unknownId = 999999999;
  const result = await request(`/batches/${batch.id}/athletes`, 'PUT', {
    corrections: [{ id: person.id, excluded: true }, { id: unknownId, confirmed: true }],
  });
  expect(result.status).toBe(400);
  expect(result.body.message).toContain(String(unknownId));
  const saved = (await request(`/batches/${batch.id}`)).body.batch!;
  expect(saved.revision).toBe(batch.revision);
  expect(saved.athleteCandidates).toEqual(batch.athleteCandidates);
});

it('真实HTTP集中确认3名最小档案，不提前写正式表，提交失败整体回滚', async () => {
  const batch = await upload([['姓名', '所属队伍', '日期', '睡眠小时'], ...['虚构新人甲', '虚构新人乙', '虚构新人丙'].map(name => [name, 'HTTP甲队', '2026-10-02', 8])], '每日恢复');
  const people = await request(`/batches/${batch.id}/athletes`, 'PUT', { corrections: batch.athleteCandidates.map(person => ({ id: person.id, confirmed: true })) });
  expect(people.status).toBe(200);
  expect(db.prepare("SELECT COUNT(*) AS count FROM athletes WHERE name LIKE '虚构新人%'").get()).toEqual({ count: 0 });
  db.exec("CREATE TRIGGER fail_import_http BEFORE INSERT ON daily_wellness BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END");
  try {
    expect((await request(`/batches/${batch.id}/commit`, 'POST', {})).status).toBe(400);
    expect(db.prepare("SELECT COUNT(*) AS count FROM athletes WHERE name LIKE '虚构新人%'").get()).toEqual({ count: 0 });
  } finally { db.exec('DROP TRIGGER fail_import_http'); }
  const result = await request(`/batches/${batch.id}/commit`, 'POST', {});
  expect(result.status).toBe(200);
  expect(result.body.createdAthletes).toBe(3);
  expect(result.body.createdRecords).toBe(3);
  expect(db.prepare("SELECT gender, birth_date FROM athletes WHERE name LIKE '虚构新人%'").all()).toEqual(Array.from({ length: 3 }, () => ({ gender: null, birth_date: null })));
  const again = await upload([['姓名', '日期', '睡眠小时'], ['虚构新人甲', '2026-10-06', 7]], '每日恢复');
  expect(again.athleteCandidates[0].status).toBe('matched');
});

it('真实HTTP校对后并发更新拒绝覆盖，权限外队伍拒绝建档', async () => {
  const seed = await upload([['姓名', '日期', '体重kg'], ['虚构队员', '2026-10-05', 80]]);
  expect((await request(`/batches/${seed.id}/commit`, 'POST', {})).status).toBe(200);
  const batch = await upload([['姓名', '日期', '体重kg'], ['虚构队员', '2026-10-05', 90]]);
  db.prepare("UPDATE athlete_body_measurements SET weight_kg = 85 WHERE athlete_id = 701 AND measurement_date = '2026-10-05'").run();
  const conflict = await request(`/batches/${batch.id}/commit`, 'POST', { conflictPolicy: 'update' });
  expect(conflict.status).toBe(400);
  expect(conflict.body.message).toMatch(/变化|修改/);
  expect(db.prepare("SELECT weight_kg FROM athlete_body_measurements WHERE athlete_id = 701 AND measurement_date = '2026-10-05'").get()).toEqual({ weight_kg: 85 });
  const pending = await upload([['姓名', '所属队伍', '日期', '睡眠小时'], ['越权虚构新人', 'HTTP乙队', '2026-10-03', 8]], '每日恢复');
  expect((await request(`/batches/${pending.id}/athletes`, 'PUT', { corrections: [{ id: pending.athleteCandidates[0].id, confirmed: true }] })).status).toBe(400);
  expect((await request(`/batches/${pending.id}/commit`, 'POST', {})).status).toBe(400);
});


it('人员确认后撤回队伍授权，最终HTTP提交拒绝新建及业务写入', async () => {
  const batch = await upload([['姓名', '所属队伍', '日期', '睡眠小时'], ['撤权虚构新人', 'HTTP甲队', '2026-10-09', 8]], '每日恢复');
  expect((await request(`/batches/${batch.id}/athletes`, 'PUT', { corrections: [{ id: batch.athleteCandidates[0].id, confirmed: true }] })).status).toBe(200);
  const previousCount = db.prepare('SELECT COUNT(*) AS count FROM daily_wellness').get();
  db.prepare('DELETE FROM user_team_permissions WHERE user_id = 701').run();
  try {
    expect((await request(`/batches/${batch.id}/commit`, 'POST', {})).status).toBe(403);
    expect(db.prepare("SELECT COUNT(*) AS count FROM athletes WHERE name = '撤权虚构新人'").get()).toEqual({ count: 0 });
    expect(db.prepare('SELECT COUNT(*) AS count FROM daily_wellness').get()).toEqual(previousCount);
  } finally {
    db.prepare("INSERT INTO user_team_permissions (user_id, project, team, granted_by) VALUES (701, 'ROWING', 'HTTP甲队', 701)").run();
  }
});

it('简化模板HTTP下载预填正确，缺日期自动补齐并可校对', async () => {
  const { templateHeaderKey, IMPORT_TEMPLATE_VERSION } = await import('../../shared/import-template-fields.ts');
  for (const kind of ['training', 'test']) {
    const response = await fetch(`${base}/api/data-import/template?kind=${kind}&project=ROWING&team=${encodeURIComponent('HTTP甲队')}`, { headers: { authorization: `Bearer ${token}` } });
    expect(response.status).toBe(200);
    const workbook = XLSX.read(Buffer.from(await response.arrayBuffer()), { type: 'buffer' });
    expect(workbook.Sheets['填写说明'].B1.v).toBe(IMPORT_TEMPLATE_VERSION);
    if (kind === 'test') {
      const metricRows = XLSX.utils.sheet_to_json(workbook.Sheets['其他测试'], { header: 1 }) as unknown[][];
      const metricHeaders = metricRows[2].map(value => String(value).split('\n')[0]);
      expect(metricHeaders).toContain('测试项目');
      expect(metricHeaders).not.toContain('指标代码');
      expect(metricHeaders).not.toContain('单位');
      const dictionary = XLSX.utils.sheet_to_json(workbook.Sheets['数据字典'], { header: 1 }) as unknown[][];
      expect(dictionary.some(row => row[0] === '纵跳（cm）')).toBe(true);
    }
    if (kind !== 'training') continue;
    const sheet = workbook.Sheets['训练课次'];
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as unknown[][];
    const keys = matrix[2].map(value => templateHeaderKey(String(value)));
    const dataRow = matrix.findIndex((row, index) => index >= 3 && row[keys.indexOf('姓名')] === '虚构队员');
    expect(dataRow).toBeGreaterThanOrEqual(3);
    expect(matrix[dataRow][keys.indexOf('姓名')]).toBe('虚构队员');
    XLSX.utils.sheet_add_aoa(sheet, [[60]], { origin: { r: dataRow, c: keys.indexOf('时长分钟') } });
    const form = new FormData();
    form.set('project', 'ROWING');
    form.set('file', new Blob([new Uint8Array(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }))]), '简化下载往返.xlsx');
    const analyzed = await request('/analyze', 'POST', form);
    expect(analyzed.status).toBe(200);
    const batch = analyzed.body.batch!;
    expect(batch.errorCount).toBe(0);
    expect(batch.items[0].eventDate).toBe(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date()));
    const saved = await request(`/batches/${batch.id}/items`, 'PUT', { corrections: [{ id: batch.items[0].id, eventDate: '2026-10-15' }] });
    expect(saved.body.batch!.errorCount).toBe(0);
    expect((await request(`/batches/${batch.id}/commit`, 'POST', {})).status).toBe(200);
    expect(db.prepare("SELECT duration_min, rpe FROM training_sessions WHERE athlete_id = 701 AND session_date = '2026-10-15'").get()).toEqual({ duration_min: 60, rpe: null });
  }
  expect((await fetch(`${base}/api/data-import/template?kind=training&project=ROWING`)).status).toBe(401);
  expect((await fetch(`${base}/api/data-import/template?kind=training&project=CANOE_SLALOM`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(403);
  for (const path of ['/template', '/template?kind=unified', '/template?kind=unified&project=ROWING'])
    expect((await request(path)).status).toBe(400);
});

it('已下载的旧统一单表仍可提交，空行不入库且按姓名关联已有运动员', async () => {
  const unified = XLSX.read(readFileSync('server/data-import/fixtures/legacy-unified-template.xlsx'), { type: 'buffer' });
  const sheet = unified.Sheets['运动员基础体能测试'];
  XLSX.utils.sheet_add_aoa(sheet, [['虚构队员', 'HTTP甲队'], ['另一预填队员', 'HTTP甲队']], { origin: 'A2' });
  const rowsOf = (book: ReturnType<typeof XLSX.read>, sheetName: string) =>
    XLSX.utils.sheet_to_json(book.Sheets[sheetName], { header: 1 }) as unknown[][];
  const matrix = rowsOf(unified, '运动员基础体能测试');
  expect(matrix[0]).toHaveLength(15);
  const dataRow = matrix.findIndex(row => row[0] === '虚构队员');
  expect(dataRow).toBeGreaterThan(0);
  expect(matrix[dataRow].slice(0,2)).toEqual(['虚构队员', 'HTTP甲队']);
  expect(matrix.slice(1).filter(row => row[0]).every(row => row[1] === 'HTTP甲队')).toBe(true);

  // 仅有预填人员信息的整份模板不产生空批次
  const blank = new FormData();
  blank.set('project', 'ROWING');
  blank.set('file', new Blob([new Uint8Array(XLSX.write(unified, { type: 'buffer', bookType: 'xlsx' }))]), '统一预填空白.xlsx');
  const rejected = await request('/analyze', 'POST', blank);
  expect(rejected.status).toBe(400);
  expect(rejected.body.message).toContain('未填写业务数据');

  // 只回填一行业务数据：其余预填行不生成空记录，提交后按姓名关联已有运动员、不重复建档
  XLSX.utils.sheet_add_aoa(unified.Sheets['运动员基础体能测试'], [['2026-10-18',180]], { origin: {r:dataRow,c:2} });
  const form = new FormData();
  form.set('project', 'ROWING');
  form.set('file', new Blob([new Uint8Array(XLSX.write(unified, { type: 'buffer', bookType: 'xlsx' }))]), '统一预填往返.xlsx');
  const analyzed = await request('/analyze', 'POST', form);
  expect(analyzed.status).toBe(200);
  const batch = analyzed.body.batch!;
  expect(batch.items).toHaveLength(1);
  expect(batch.items[0].itemType).toBe('body_measurement');
  expect(batch.items[0].athleteId).toBe(701);
  const athleteCount = (db.prepare('SELECT COUNT(*) AS count FROM athletes').get() as { count: number }).count;
  const result = await request(`/batches/${batch.id}/commit`, 'POST', {});
  expect(result.status).toBe(200);
  expect(result.body.createdAthletes).toBe(0);
  expect(result.body.createdRecords).toBe(1);
  expect((db.prepare('SELECT COUNT(*) AS count FROM athletes').get() as { count: number }).count).toBe(athleteCount);
  expect(db.prepare("SELECT height_cm FROM athlete_body_measurements WHERE athlete_id = 701 AND measurement_date = '2026-10-18'").get()).toEqual({ height_cm: 180 });
});


it.each([undefined, 2])('独立体能预览的组次错误不能通过直接提交token绕过，第二组=%s', async (secondSet) => {
  const { buildStrengthImportWorkbook } = await import('./specialized-template-workbooks.ts');
  const { templateHeaderKey } = await import('../../shared/import-template-fields.ts');
  const workbook = buildStrengthImportWorkbook();
  const sheet = workbook.getWorksheet('训练结果数据')!;
  for (const row of [4, 5]) sheet.getRow(3).eachCell((cell, column) => {
    const values: Record<string, string | number> = { 运动员: '虚构队员', 训练日期: '2026-10-20', 动作: '深蹲', 实际次数: row, 实际重量kg: 60 };
    if (row === 5 && secondSet !== undefined) values['组次'] = secondSet;
    const value = values[templateHeaderKey(String(cell.value))];
    if (value !== undefined) sheet.getCell(row, column).value = value;
  });
  const form = new FormData();
  form.set('file', new Blob([new Uint8Array(await workbook.xlsx.writeBuffer())]), '体能组次缺失.xlsx');
  const previewResponse = await fetch(`${base}/api/strength-training/import/preview`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form });
  const preview = await previewResponse.json() as { token: string; invalid: number };
  expect(previewResponse.status).toBe(200);
  expect(preview.invalid).toBeGreaterThan(0);
  const response = await fetch(`${base}/api/strength-training/import/commit`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ token: preview.token }) });
  expect(response.status).toBe(400);
  expect(db.prepare("SELECT COUNT(*) AS count FROM training_sessions WHERE athlete_id = 701 AND session_date = '2026-10-20'").get()).toEqual({ count: 0 });
});

it('P0 HTTP：修订号必需，过期保存/人员确认/提交返回409且不改数据', async () => {
  const batch = await upload([['姓名', '日期', '睡眠小时'], ['虚构队员', '2026-11-11', 8]], '每日恢复');
  expect(batch.revision).toBe(0);
  const saved = await request(`/batches/${batch.id}/items`, 'PUT', { expectedRevision: batch.revision, corrections: [{ id: batch.items[0].id, payload: { sleepHours: 9 } }] });
  expect(saved.status).toBe(200);
  expect(saved.body.batch!.revision).toBe(1);
  for (const [suffix, method, data] of [
    ['items', 'PUT', { corrections: [{ id: batch.items[0].id, payload: { sleepHours: 10 } }] }],
    ['athletes', 'PUT', { corrections: [] }], ['commit', 'POST', {}],
  ] as const) {
    expect((await request(`/batches/${batch.id}/${suffix}`, method, { ...data, expectedRevision: 0 })).status).toBe(409);
  }
  expect((await request(`/batches/${batch.id}/items`, 'PUT', { expectedRevision: undefined, corrections: [] })).status).toBe(428);
  expect((await request(`/batches/${batch.id}/items`, 'PUT', { expectedRevision: -1, corrections: [] })).status).toBe(400);
  const current = await request(`/batches/${batch.id}`);
  expect(current.body.batch!.items[0].payload.sleepHours).toBe(9);
  expect(current.body.batch!.revision).toBe(1);
  expect(db.prepare("SELECT COUNT(*) AS count FROM daily_wellness WHERE athlete_id=701 AND wellness_date='2026-11-11'").get()).toEqual({ count: 0 });
  expect((await request(`/batches/${batch.id}/commit`, 'POST', { expectedRevision: 1 })).status).toBe(200);
  expect((await request(`/batches/${batch.id}/commit`, 'POST', { expectedRevision: 0 })).status).toBe(200);
});

it('P0 HTTP：队伍授权收紧后旧稿预览、错误下载、保存、提交和重传不泄露队员', async () => {
  const rows = [['姓名', '日期', '睡眠小时'], ['虚构队员', '2026-11-12', 8]];
  const batch = await upload(rows, '每日恢复');
  db.prepare("UPDATE user_team_permissions SET team='HTTP乙队' WHERE user_id=701 AND project='ROWING'").run();
  try {
    for (const [path, method, body] of [
      [`/batches/${batch.id}`, 'GET', undefined],
      [`/batches/${batch.id}/errors`, 'GET', undefined],
      [`/batches/${batch.id}/items`, 'PUT', { corrections: [] }],
      [`/batches/${batch.id}/athletes`, 'PUT', { corrections: [] }],
      [`/batches/${batch.id}/commit`, 'POST', {}],
    ] as const) {
      const result = await request(path, method, body);
      expect(result.status, path).toBe(403);
      expect(JSON.stringify(result.body)).not.toContain('虚构队员');
    }
    expect(db.prepare('SELECT status FROM data_import_batches WHERE id=?').get(batch.id)).toEqual({ status: 'reviewing' });
  } finally {
    db.prepare("UPDATE user_team_permissions SET team='HTTP甲队' WHERE user_id=701 AND project='ROWING'").run();
  }
  expect((await request(`/batches/${batch.id}`)).status).toBe(200);
});

it('P0 HTTP：相同文件不同账号独立，重复上传本人旧稿不串账号', async () => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['姓名', '日期', '睡眠小时'], ['虚构队员', '2026-11-13', 8]]), '每日恢复');
  const bytes = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  const send = async (auth: string, revision?: number) => {
    const body = new FormData();
    body.set('project', 'ROWING'); body.set('file', new Blob([bytes]), '相同文件.xlsx');
    if (revision !== undefined) { body.set('reparse', '1'); body.set('expectedRevision', String(revision)); }
    return request('/analyze', 'POST', body, auth);
  };
  const first = await send(token), other = await send(otherToken), again = await send(token);
  expect([first.status, other.status, again.status]).toEqual([200, 200, 200]);
  expect(first.body.batch!.id).not.toBe(other.body.batch!.id);
  expect(again.body.batch!.id).toBe(first.body.batch!.id);
  const reparsed = await send(token, first.body.batch!.revision);
  expect(reparsed.status).toBe(200);
  expect(reparsed.body.batch!.id).toBe(first.body.batch!.id);
  expect(reparsed.body.batch!.revision).toBe(1);
  expect((await send(token, 0)).status).toBe(409);
  db.prepare("UPDATE user_team_permissions SET team='HTTP乙队' WHERE user_id=701").run();
  try { expect((await send(token)).status).toBe(403); }
  finally { db.prepare("UPDATE user_team_permissions SET team='HTTP甲队' WHERE user_id=701").run(); }

  expect((await request(`/batches/${first.body.batch!.id}/errors`, 'GET', undefined, otherToken)).status).toBe(404);
});

it('P0 HTTP：事务中的授权变化使正式写入整体回滚', async () => {
  const batch = await upload([['姓名', '日期', '睡眠小时'], ['虚构队员', '2026-11-14', 8]], '每日恢复');
  db.exec("CREATE TRIGGER p0_revoke_in_transaction AFTER INSERT ON daily_wellness WHEN NEW.wellness_date='2026-11-14' BEGIN DELETE FROM user_team_permissions WHERE user_id=701; END");
  try {
    expect((await request(`/batches/${batch.id}/commit`, 'POST', {})).status).toBe(403);
    expect(db.prepare("SELECT COUNT(*) AS count FROM daily_wellness WHERE athlete_id=701 AND wellness_date='2026-11-14'").get()).toEqual({ count: 0 });
    expect(db.prepare('SELECT status FROM data_import_batches WHERE id=?').get(batch.id)).toEqual({ status: 'reviewing' });
    expect((await request(`/batches/${batch.id}`)).status).toBe(200);
  } finally { db.exec('DROP TRIGGER p0_revoke_in_transaction'); }
});

it('P0 HTTP：运动员停用后已提交历史批次也不能向教练泄露档案', async () => {
  const batch = await upload([['姓名', '日期', '睡眠小时'], ['虚构队员', '2026-11-15', 8]], '每日恢复');
  expect((await request(`/batches/${batch.id}/commit`, 'POST', {})).status).toBe(200);
  db.prepare('UPDATE athletes SET active=0 WHERE id=701').run();
  try {
    await asCoach(701, async () => {
      const response = await request(`/batches/${batch.id}`);
      expect(response.status).toBe(403);
      expect(JSON.stringify(response.body)).not.toContain('虚构队员');
    });
  } finally { db.prepare('UPDATE athletes SET active=1 WHERE id=701').run(); }
});

it('P0 HTTP：旧草稿没有权限快照时，待建档人员也按当前队伍范围保护', async () => {
  const batch = await upload([['姓名', '所属队伍', '日期', '睡眠小时'], ['旧草稿虚构新人', 'HTTP甲队', '2026-11-16', 8]], '每日恢复');
  db.prepare("UPDATE data_import_batches SET summary_json=json_remove(summary_json,'$.accessTeams','$.revision') WHERE id=?").run(batch.id);
  expect((await request(`/batches/${batch.id}`)).body.batch!.revision).toBe(0);
  db.prepare("UPDATE user_team_permissions SET team='HTTP乙队' WHERE user_id=701").run();
  try {
    const result = await request(`/batches/${batch.id}/errors`);
    expect(result.status).toBe(403);
    expect(JSON.stringify(result.body)).not.toContain('旧草稿虚构新人');
  } finally { db.prepare("UPDATE user_team_permissions SET team='HTTP甲队' WHERE user_id=701").run(); }
  expect((await request(`/batches/${batch.id}`)).status).toBe(200);
});

it('P1.5：新增、更新、无变化、排除及未填报口径统一，回执持久化且重试不改变', async () => {
  const initial = await upload([['姓名', '日期', '体重kg'], ['虚构队员', '2026-01-01', 70], ['虚构队员', '2026-01-02', 72]]);
  expect((await request(`/batches/${initial.id}/commit`, 'POST', {})).status).toBe(200);
  const batch = await upload([['姓名', '日期', '体重kg'],
    ['虚构队员', '2026-01-01', 71], ['虚构队员', '2026-01-02', 72],
    ['虚构队员', '2026-01-03', 73], ['虚构队员', '2026-01-04', 74],
    ['虚构队员'], ['虚构队员', '2026-01-05', '错误数值']]);
  expect(batch.summary.unfilledRows).toBe(1);
  expect(batch.counts.newCount).toBe(2);
  const difference = batch.items.find(item => item.eventDate === '2026-01-01')!.conflict!;
  expect(difference.fields.some(field => field.oldValue === '70' && field.newValue === '71')).toBe(true);
  const reportResponse = await fetch(`${base}/api/data-import/batches/${batch.id}/errors`, { headers: { authorization: `Bearer ${token}` } });
  const report = XLSX.read(Buffer.from(await reportResponse.arrayBuffer()));
  const reportRows = XLSX.utils.sheet_to_json(report.Sheets['错误清单'], { header: 1 }) as string[][];
  expect(reportRows[0].slice(-2)).toEqual(['如何修正', '可用操作']);
  expect(reportRows[1][2]).toBe('错误源行');
  const excluded = batch.items.filter(item => item.eventDate === '2026-01-04' || item.itemType === 'invalid_row');
  expect(excluded).toHaveLength(2);
  expect((await request(`/batches/${batch.id}/items`, 'PUT', { corrections: excluded.map(item => ({ id: item.id, resolution: 'skip' })) })).status).toBe(200);
  const result = await request(`/batches/${batch.id}/commit`, 'POST', {});
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  expect(result.body.receipt).toEqual({ newCount: 1, updateCount: 1, unchangedCount: 1, excludedCount: 2, unfilledRows: 1, errorCount: 0, mergedCount: 0 });
  expect(result.body.message).toContain('无变化1条、排除2条、未填报1行');
  expect((await request(`/batches/${batch.id}`)).body.batch!.summary.receipt).toEqual(result.body.receipt);
  expect((await request(`/batches/${batch.id}/commit`, 'POST', {})).body.receipt).toEqual(result.body.receipt);
  expect(db.prepare("SELECT weight_kg FROM athlete_body_measurements WHERE athlete_id=701 AND measurement_date='2026-01-01'").get()).toEqual({ weight_kg: 71 });
  expect(db.prepare("SELECT COUNT(*) AS count FROM athlete_body_measurements WHERE athlete_id=701 AND measurement_date='2026-01-04'").get()).toEqual({ count: 0 });
});

const profileSheet = '运动员基础档案';
const profileHeaders = ['运动员编号', '姓名', '运动项目', '所属队伍', '学历', '备注', '身体测量日期', '身高（cm）'];

it('基础档案合并非空资料，新建人员归入所选队伍，身高按实测日期保存', async () => {
  db.prepare("INSERT INTO athlete_profiles (athlete_id, notes) VALUES (701, '原备注') ON CONFLICT(athlete_id) DO UPDATE SET notes = '原备注'").run();
  const batch = await upload([
    profileHeaders,
    ['701', '虚构队员', '赛艇', 'HTTP甲队', '本科', '', '2026-09-18', 179],
    ['701', '虚构队员', '赛艇', 'HTTP甲队'],
    ['', '档案虚构新人'],
  ], profileSheet, 'HTTP甲队');
  expect(batch.items.map(item => item.itemType)).toEqual(['athlete_profile', 'body_measurement', 'athlete_profile']);
  expect(batch.athleteCandidates).toHaveLength(2);
  expect(db.prepare("SELECT id FROM athletes WHERE name='档案虚构新人'").get()).toBeUndefined();
  const result = await request(`/batches/${batch.id}/commit`, 'POST', {});
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  expect(result.body.createdAthletes).toBe(1);
  expect(db.prepare('SELECT education, notes FROM athlete_profiles WHERE athlete_id=701').get()).toEqual({ education: '本科', notes: '原备注' });
  expect(db.prepare("SELECT height_cm FROM athlete_body_measurements WHERE athlete_id=701 AND measurement_date='2026-09-18'").get()).toEqual({ height_cm: 179 });
  expect(db.prepare("SELECT project, team, team_id FROM athletes WHERE name='档案虚构新人'").get()).toEqual(
    db.prepare('SELECT project, team, team_id FROM athletes WHERE id=701').get(),
  );
});

it('运动员档案识别附件说明与示例并按新列入库', async () => {
  const row = (fields: Record<string, unknown>) => ATHLETE_PROFILE_HEADERS.map(header => fields[header]);
  const infos = [
    row({ 运动员编号: '使用队内固定唯一编号。按文本保存，保留前导零。新增运动员不填写', 姓名: '填写档案中使用的姓名。' }),
    row({ 运动员编号: '示例：ATL00001', 姓名: '示例：示例甲', 录入检查: '示例：留空' }),
    row({ 录入检查: '自动检查结果' }),
  ];
  db.prepare("UPDATE athletes SET birth_date='2000-08-22' WHERE id=701").run();
  try {
    const batch = await upload([[...ATHLETE_PROFILE_HEADERS], ...infos, row({
      运动员编号: 'ATL00701', 姓名: '虚构队员', 录入检查: '自动检查结果', 出生年月: '2000-08',
      运动项目: '赛艇', 代表队伍: '虚构代表队', 具体小项: '单人艇', 技术等级: '一级',
      最好成绩: '7:22.50', 最好成绩对应赛事: '虚构赛事', 成绩日期: '2026-11-10',
      初始训练时间: '2018-09', 优势项: '起跑快，\n弯道技术好', 备战赛事: '虚构目标赛事', 当前训练限制: '避免最大强度划行', '身高（cm）': 176,
      '体重（kg）': 68.5, 身体测量日期: '2026-11-12',
    })], ATHLETE_PROFILE_SHEET, 'HTTP甲队');
    expect(batch.items.map(item => item.itemType)).toEqual(['athlete_profile', 'body_measurement']);
    const result = await request(`/batches/${batch.id}/commit`, 'POST', {});
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(db.prepare('SELECT birth_date, team FROM athletes WHERE id=701').get())
      .toEqual({ birth_date: '2000-08-22', team: 'HTTP甲队' });
    expect(db.prepare('SELECT start_sport_date, specialties, event_item, representative_unit, best_result, best_result_event, current_event, notes FROM athlete_profiles WHERE athlete_id=701').get())
      .toEqual({ start_sport_date: '2018-09-01', specialties: '起跑快，\n弯道技术好', event_item: '单人艇', representative_unit: '虚构代表队', best_result: '7:22.50',
        best_result_event: '虚构赛事', current_event: '虚构目标赛事', notes: '原备注\n当前训练限制：避免最大强度划行' });
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
    expect(db.prepare('SELECT height_cm, weight_kg FROM athlete_body_measurements WHERE athlete_id=701 AND measurement_date=?').get(today))
      .toEqual({ height_cm: 176, weight_kg: 68.5 });
    for (const [headers, values] of [
      [['姓名', '初始训练时间'], ['虚构队员', '2019']],
      [['姓名', '初始训练时间', '优势项', '备战赛事'], ['虚构队员', '', '', '虚构赛事乙']],
      [['姓名', '备战赛事'], ['虚构队员', '虚构赛事丙']],
    ]) {
      const update = await upload([headers, values], ATHLETE_PROFILE_SHEET, 'HTTP甲队');
      expect((await request(`/batches/${update.id}/commit`, 'POST', {})).status).toBe(200);
      expect(db.prepare('SELECT start_sport_date, specialties FROM athlete_profiles WHERE athlete_id=701').get())
        .toEqual({ start_sport_date: '2019-01-01', specialties: '起跑快，\n弯道技术好' });
    }
    const excelDate = await upload(
      [['姓名', '初始训练时间'], ['虚构队员', new Date(2020, 5, 1)]],
      ATHLETE_PROFILE_SHEET, 'HTTP甲队',
    );
    expect((await request(`/batches/${excelDate.id}/commit`, 'POST', {})).status).toBe(200);
    expect(db.prepare('SELECT start_sport_date FROM athlete_profiles WHERE athlete_id=701').get())
      .toEqual({ start_sport_date: '2020-06-01' });
    const invalid = await upload([[...ATHLETE_PROFILE_HEADERS], row({
      姓名: '虚构队员', 出生年月: '2000-13', 初始训练时间: '2018-13', '身高（cm）': 176,
    })], ATHLETE_PROFILE_SHEET, 'HTTP甲队');
    expect(invalid.items.flatMap(item => item.messages).join(' ')).toMatch(/E2 出生年月/);
    expect(invalid.items.flatMap(item => item.messages).join(' ')).toMatch(/S2 初始训练时间/);
    expect((await request(`/batches/${invalid.id}/commit`, 'POST', {})).status).toBe(400);
  } finally {
    db.prepare("UPDATE athletes SET birth_date='' WHERE id=701").run();
    db.prepare("UPDATE athlete_profiles SET notes='原备注' WHERE athlete_id=701").run();
  }
});

it('运动员档案支持单独补录备战阶段并校验出生日期精度', async () => {
  const branch = await upload(
    [['姓名', '备战阶段'], ['虚构队员', '专项准备期']], ATHLETE_PROFILE_SHEET, 'HTTP甲队',
  );
  expect(branch.items).toHaveLength(1);
  expect(branch.items[0].payload.trainingPhase).toBe('专项准备期');
  const invalid = await upload(
    [['姓名', '出生日期'], ['虚构队员', '2004-02-30']], ATHLETE_PROFILE_SHEET, 'HTTP甲队',
  );
  expect(invalid.items.flatMap(item => item.messages).join(' ')).toContain('B2 出生日期');
});

it('基础数据工作簿一次导入档案、测试与FMS，复用同批人员并忽略公式总分', async () => {
  const book = XLSX.utils.book_new();
  for (const [sheet, headers, rows] of [
    [ATHLETE_PROFILE_SHEET, BASIC_DOWNLOAD_SHEETS[0][1], [
      { 姓名: '整表虚构新人', 出生日期: '2004-08', 备战赛事: '虚构杯', 备战阶段: '专项准备期', 输送单位: '虚构体校' },
      { 姓名: '虚构队员', 出生日期: '2000-08-22' },
    ]],
    [BASIC_TEST_SHEET, BASIC_DOWNLOAD_SHEETS[1][1], [
      { 姓名: '虚构队员', 测试日期: '2026-10-23', 测试项目: '引体向上', 实测值: 0, '备注／未测原因': '实测为零' },
      { 姓名: '整表虚构新人', 测试日期: '2026-10-23', 测试项目: '引体向上', 实测值: 5 },
      { 姓名: '整表虚构新人', 测试日期: '2026-10-24', 测试项目: '引体向上', '备注／未测原因': '未参加' },
    ]],
    [BASIC_SCREENING_SHEET, BASIC_DOWNLOAD_SHEETS[2][1], [
      { 姓名: '整表虚构新人', 筛查日期: '2026-10-23', 深蹲: 2, '跨栏步 左': 2, '跨栏步 右': 3,
        '直线弓步 左': 2, '直线弓步 右': 2, '肩灵活性 左': 3, '肩灵活性 右': 2, '肩灵活性 左筛查': '有痛',
        '肩灵活性 右筛查': '无痛', '主动直腿抬高 左': 3, '主动直腿抬高 右': 2, 躯干稳定俯卧撑: 2,
        '躯干稳定俯卧撑 筛查': '无痛', '旋转稳定 左': 2, '旋转稳定 右': 2, '旋转稳定 筛查': '无痛', 'FMS 总分': 21 },
    ]],
  ] as Array<[string, readonly string[], Array<Record<string, string | number>>]>) {
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[...headers], ...rows.map(row => headers.map(header => row[header]))]), sheet);
  }
  const form = new FormData();
  form.set('project', 'ROWING');
  form.set('team', 'HTTP甲队');
  form.set('file', new Blob([XLSX.write(book, { type: 'buffer', bookType: 'xlsx' })]), '虚构基础数据.xlsx');
  const preview = await request('/analyze', 'POST', form);
  expect(preview.status, JSON.stringify(preview.body)).toBe(200);
  const batch = preview.body.batch!;
  expect(batch.errorCount, JSON.stringify(batch.items.map(item => item.messages))).toBe(0);
  expect(batch.items).toHaveLength(11);
  expect(batch.athleteCandidates).toHaveLength(2);
  expect(batch.items.find(item => item.metricCode === 'fms_shoulder_mobility')).toMatchObject({
    sourceSheet: BASIC_SCREENING_SHEET, valueNum: 0,
    payload: { fmsObservation: { left: 3, right: 2, clearingLeft: '阳性', clearingRight: '阴性' } },
  });
  const result = await request(`/batches/${batch.id}/commit`, 'POST', {});
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  expect(result.body.createdAthletes).toBe(1);
  expect(db.prepare("SELECT a.birth_date, a.birth_month, p.training_phase, p.origin_unit FROM athletes a JOIN athlete_profiles p ON p.athlete_id=a.id WHERE a.name='整表虚构新人'").get())
    .toMatchObject({ birth_date: null, birth_month: '2004-08', training_phase: '专项准备期', origin_unit: '虚构体校' });
  expect(db.prepare('SELECT birth_date FROM athletes WHERE id=701').get()).toEqual({ birth_date: '2000-08-22' });
  const measures = db.prepare(`SELECT m.value_num AS score FROM test_measurements m JOIN test_sessions s ON s.id=m.test_session_id
    JOIN athletes a ON a.id=s.athlete_id WHERE a.name='整表虚构新人' AND s.test_date='2026-10-23' AND s.test_type='FMS测试'`).all();
  expect(measures).toHaveLength(7);
  expect(measures).toContainEqual({ score: 0 });
  expect(measures.reduce((sum, row) => sum + Number((row as { score: number }).score), 0)).toBe(12);
  const fitness = db.prepare(`SELECT a.name, m.value_num AS value FROM test_measurements m JOIN test_sessions s ON s.id=m.test_session_id
    JOIN athletes a ON a.id=s.athlete_id WHERE s.test_date IN ('2026-10-23','2026-10-24') AND m.metric_code='pull_ups_reps'
    AND a.name IN ('虚构队员','整表虚构新人') ORDER BY m.value_num`).all();
  expect(fitness).toEqual([{ name: '虚构队员', value: 0 }, { name: '整表虚构新人', value: 5 }]);
  const exported = await fetch(`${base}/api/data-import/export?format=basic&${new URLSearchParams({ project: 'ROWING', team: 'HTTP甲队' })}`, { headers: { authorization: `Bearer ${token}` } });
  expect(exported.status).toBe(200);
  const exportedBook = XLSX.read(await exported.arrayBuffer(), { type: 'array' });
  expect(exportedBook.SheetNames).toEqual([ATHLETE_PROFILE_SHEET, BASIC_TEST_SHEET, BASIC_SCREENING_SHEET]);
  const exportedProfiles = XLSX.utils.sheet_to_json<Record<string, unknown>>(exportedBook.Sheets[ATHLETE_PROFILE_SHEET]);
  expect(exportedProfiles.find(row => row.姓名 === '整表虚构新人')).toMatchObject({
    出生日期: '2004-08', 输送单位: '虚构体校', 备战阶段: '专项准备期',
  });
  expect(exportedProfiles.find(row => row.姓名 === '虚构队员')).toMatchObject({ 出生日期: '2000-08-22' });
  db.prepare("UPDATE athletes SET birth_date='' WHERE id=701").run();
  const exportedTests = XLSX.utils.sheet_to_json<unknown[]>(exportedBook.Sheets[BASIC_TEST_SHEET], { header: 1 });
  expect(exportedTests.find(row => row[0] === '整表虚构新人')).toMatchObject({ 2: '引体向上', 5: 5 });
  const screening = XLSX.utils.sheet_to_json<unknown[]>(exportedBook.Sheets[BASIC_SCREENING_SHEET], { header: 1 });
  expect(screening[2][0]).toBe('示例：示例甲');
  expect(screening.find(row => row[0] === '整表虚构新人')?.[10]).toBe('有痛');
  expect(exportedBook.Sheets[BASIC_TEST_SHEET].A1.c?.[0].t).toBeTruthy();
  const supplement = await upload(
    [['姓名', '出生日期'], ['整表虚构新人', '2004-08-21']],
    ATHLETE_PROFILE_SHEET, 'HTTP甲队',
  );
  expect((await request(`/batches/${supplement.id}/commit`, 'POST', {})).status).toBe(200);
  expect(db.prepare("SELECT birth_date, birth_month FROM athletes WHERE name='整表虚构新人'").get())
    .toEqual({ birth_date: '2004-08-21', birth_month: '2004-08' });
});

it('基础数据 FMS 仅填写动作评分也能导入七项并计算总分', async () => {
  const batch = await upload([[...BASIC_DOWNLOAD_SHEETS[2][1]],
    ['虚构队员', '2026-10-25', '', 2, 2, 3, 2, 2, 3, 2, '', '', 3, 2, 2, '', 2, 2, ''],
  ], BASIC_SCREENING_SHEET, 'HTTP甲队');
  expect(batch.errorCount).toBe(0);
  expect(batch.items.map(item => item.valueNum)).toEqual([2, 2, 2, 2, 2, 2, 2]);

  const result = await request(`/batches/${batch.id}/commit`, 'POST', {});
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  const scores = db.prepare(`SELECT COUNT(*) AS count, SUM(m.value_num) AS total
    FROM test_measurements m JOIN test_sessions s ON s.id=m.test_session_id
    WHERE s.athlete_id=701 AND s.test_date='2026-10-25' AND s.test_type='FMS测试'`).get();
  expect(scores).toEqual({ count: 7, total: 14 });
});

it('正式入口提供队伍配置的测试模板，继续支持基础数据模板', async () => {
  const headers = { authorization: `Bearer ${token}` };
  const scope = new URLSearchParams({ project: 'ROWING', team: 'HTTP甲队' });
  for (const path of [`/template?kind=test&${scope}`, `/test-template/download?${scope}`]) {
    const response = await fetch(`${base}/current/api/data-import${path}`, { headers });
    expect(response.status).toBe(path.startsWith('/test-template/') ? 200 : 410);
  }
  expect((await fetch(`${base}/current/api/data-import/template?kind=profile&${scope}`, { headers })).status).toBe(200);
});

it('基础数据确认导入时自动建立项目与指标，并在已导入列表显示', async () => {
  const name = '虚构自动建项';
  const headers = [...BASIC_DOWNLOAD_SHEETS[1][1]];
  const batch = await upload([headers,
    ['虚构队员', '2026-10-27', name, '峰值功率', '标准阻力', 250, 'W'],
    ['虚构队员', '2026-10-27', name, '持续时间', '', 60, 's'],
    ['虚构队员', '2026-10-27', '虚构未填成绩项目', '', '', '', '次'],
  ], BASIC_TEST_SHEET, 'HTTP甲队');
  expect(batch.errorCount, JSON.stringify(batch.items.map(item => item.messages))).toBe(0);
  const group = () => db.prepare('SELECT codes_json AS codes FROM test_template_groups WHERE project=? AND name=?').get('ROWING', name);
  expect(group()).toBeUndefined();

  const committed = await request(`/batches/${batch.id}/commit`, 'POST', {});
  expect(committed.status, JSON.stringify(committed.body)).toBe(200);
  expect(group()).toEqual({ codes: JSON.stringify(batch.items.map(item => item.metricCode)) });
  const response = await fetch(`${base}/api/data-management/imported-tests`, { headers: { authorization: `Bearer ${token}` } });
  const { items } = await response.json() as { items: Array<{ projectName: string }> };
  expect(items.filter(item => item.projectName === name)).toEqual(expect.arrayContaining([
    expect.objectContaining({ metricName: `${name}峰值功率`, protocol: '标准阻力', measurementCount: 1 }),
    expect.objectContaining({ metricName: `${name}持续时间`, measurementCount: 1 }),
  ]));

  const repeat = await upload([headers,
    ['虚构队员', '2026-10-28', name, '峰值功率', '标准阻力', 255, 'W'],
  ], BASIC_TEST_SHEET, 'HTTP甲队');
  expect(repeat.errorCount).toBe(0);
  expect(repeat.items[0].metricCode).toBe(batch.items[0].metricCode);
});

it('基础数据新项目的同一指标单位冲突时回滚项目、指标和成绩', async () => {
  const name = '虚构单位冲突自动建项';
  const batch = await upload([[...BASIC_DOWNLOAD_SHEETS[1][1]],
    ['虚构队员', '2026-10-27', name, '', '', 2, 'm'],
    ['虚构队员', '2026-10-28', name, '', '', 200, 'cm'],
  ], BASIC_TEST_SHEET, 'HTTP甲队');
  expect(batch.errorCount).toBe(0);
  expect(batch.items[0].metricCode).toBe(batch.items[1].metricCode);
  const committed = await request(`/batches/${batch.id}/commit`, 'POST', {});
  expect(committed.status).toBe(400);
  expect(db.prepare('SELECT 1 FROM test_template_groups WHERE project=? AND name=?').get('ROWING', name)).toBeUndefined();
  expect(db.prepare('SELECT 1 FROM metric_definitions WHERE code=?').get(batch.items[0].metricCode)).toBeUndefined();
  expect(db.prepare('SELECT 1 FROM test_measurements WHERE metric_code=?').get(batch.items[0].metricCode)).toBeUndefined();
});

it('基础数据模板可使用自行创建的测试项目、指标与协议，并分列导出', async () => {
  const created = await request('/test-template/groups?project=ROWING&team=HTTP甲队', 'POST', {
    name: '虚构划船阶梯', protocol: '标准阻力', fields: [
      { label: '峰值功率', unit: 'W', valueKind: 'number' },
      { label: '持续时间', unit: 's', valueKind: 'time' },
    ],
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const headers = [...BASIC_DOWNLOAD_SHEETS[1][1]];
  expect(headers.slice(2, 5)).toEqual(['测试项目', '指标', '测试协议']);
  const batch = await upload([headers,
    ['虚构队员', '2026-10-27', '虚构划船阶梯', '峰值功率', '高阻力', 250, 'W'],
    ['虚构队员', '2026-10-27', '虚构划船阶梯', '持续时间', '', 60, 's'],
    ['虚构队员', '2026-10-27', '虚构未测项目', '', '', '', '次'],
  ], BASIC_TEST_SHEET, 'HTTP甲队');
  expect(batch.errorCount, JSON.stringify(batch.items.map(item => item.messages))).toBe(0);
  expect(batch.items.map(item => item.payload.protocol)).toEqual(['高阻力', '标准阻力']);
  const committed = await request(`/batches/${batch.id}/commit`, 'POST', {});
  expect(committed.status, JSON.stringify(committed.body)).toBe(200);

  const team = db.prepare('SELECT team_id AS id FROM athletes WHERE id=701').get() as { id: number };
  const query = new URLSearchParams({
    project: 'ROWING', teamId: String(team.id), from: '2026-10-27', to: '2026-10-27',
    protocol: '高阻力',
  });
  const trend = await fetch(`${base}/api/athletes/701/custom-test-trend?${query}`, { headers: { authorization: `Bearer ${token}` } });
  expect(trend.status).toBe(200);
  const series = await trend.json() as import('../../shared/custom-test-trend.ts').CustomTestTrend;
  const metric = series.metrics.find(entry => entry.label === '虚构划船阶梯峰值功率');
  expect(metric).toMatchObject({ protocol: '高阻力', version: 0 });
  query.set('metricCode', metric!.code);
  const selected = await fetch(`${base}/api/athletes/701/custom-test-trend?${query}`, { headers: { authorization: `Bearer ${token}` } });
  expect(await selected.json()).toMatchObject({ points: [{ date: '2026-10-27', value: 250 }] });
  const response = await fetch(`${base}/api/data-import/export?format=basic&${new URLSearchParams({ project: 'ROWING', team: 'HTTP甲队' })}`, { headers: { authorization: `Bearer ${token}` } });
  expect(response.status).toBe(200);
  const book = XLSX.read(await response.arrayBuffer());
  const rows = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[BASIC_TEST_SHEET], { header: 1 });
  expect(rows.filter(row => row[2] === '虚构划船阶梯').map(row => row.slice(2, 6))).toEqual([
    ['虚构划船阶梯', '峰值功率', '高阻力', 250],
    ['虚构划船阶梯', '持续时间', '标准阻力', 60],
  ]);
});

it('基础档案新增字段按正式模板入库并在档案显示，空白保留原值', async () => {
  const headers = [...BASIC_PROFILE_HEADERS];
  const filled = {
    具体小项: '虚构双桨', 代表单位: '虚构代表单位', 输送单位: '虚构输送单位',
    训练年限: '3年6个月', 最好竞技成绩: '6:42.50', 对应赛事: '虚构锦标赛', 成绩日期: '2026-10-18',
  };
  const rowWith = (fields: Record<string, unknown>) => headers.map(header => fields[header] ?? (header === '姓名' ? '虚构队员' : header === '系统运动员编号' ? 'ATL00701' : undefined));
  db.prepare("INSERT INTO athlete_profiles(athlete_id,current_event,start_sport_date) VALUES(701,'虚构备战赛事','2020-01-01') ON CONFLICT(athlete_id) DO UPDATE SET current_event=excluded.current_event,start_sport_date=excluded.start_sport_date").run();
  const submit = async (fields: Record<string, unknown>) => {
    const batch = await upload([headers, rowWith(fields)], profileSheet, 'HTTP甲队');
    return request(`/batches/${batch.id}/commit`, 'POST', {});
  };
  expect((await submit(filled)).status).toBe(200);
  expect((await submit({ 籍贯: '虚构籍贯' })).status).toBe(200);
  const invalid = await upload([headers, rowWith({ 训练年限: '-2', 成绩日期: '2026-02-30' })], profileSheet, 'HTTP甲队');
  expect(invalid.items[0].messages.join('')).toMatch(/训练年限.*成绩日期/s);
  expect((await request(`/batches/${invalid.id}/commit`, 'POST', {})).status).toBe(400);

  const roster = await fetch(`${base}/api/athletes`, { headers: { authorization: `Bearer ${token}` } });
  expect(roster.status).toBe(200);
  const payload = await roster.json() as { athletes: Array<{ id: number }> };
  const { currentTrainingDate, trainingYearsFromMonth } = await import('../../shared/training-years.ts');
  expect(payload.athletes.find(athlete => athlete.id === 701)).toMatchObject({
    team: 'HTTP甲队', eventItem: '虚构双桨', representativeUnit: '虚构代表单位', originUnit: '虚构输送单位',
    trainingYears: trainingYearsFromMonth('2020-01', currentTrainingDate()),
    trainingStartMonth: '2020-01', startSportDate: '2020-01-01', currentEvent: '虚构备战赛事',
    bestResult: '6:42.50', bestResultEvent: '虚构锦标赛', bestResultDate: '2026-10-18',
  });
  const { readAthleteAdminPayload, upsertAthleteProfile } = await import('../athlete/athlete-module.ts');
  const newFields = new Set(['eventItem', 'representativeUnit', 'trainingYears', 'trainingStartMonth', 'bestResultEvent', 'bestResultDate']);
  const legacyPayload = Object.fromEntries(Object.entries(payload.athletes.find(athlete => athlete.id === 701)!)
    .filter(([key]) => !newFields.has(key)));
  upsertAthleteProfile(701, readAthleteAdminPayload(legacyPayload));
  expect(db.prepare('SELECT training_years, representative_unit FROM athlete_profiles WHERE athlete_id=701').get())
    .toEqual({ training_years: 3.5, representative_unit: '虚构代表单位' });

  expect((await submit({ 训练年限: 0 })).status).toBe(200);
  expect(db.prepare('SELECT training_years AS years FROM athlete_profiles WHERE athlete_id=701').get()).toEqual({ years: 0 });
  const exported = await fetch(`${base}/api/data-import/export?project=ROWING`, { headers: { authorization: `Bearer ${token}` } });
  expect(exported.status).toBe(200);
  const standardSheet = XLSX.read(await exported.arrayBuffer()).Sheets['运动员基本资料'];
  const standardRows = XLSX.utils.sheet_to_json(standardSheet, { header: 1 }) as unknown[][];
  expect(standardRows[2]).toContain('初始训练时间');
  expect(standardRows[2]).not.toContain('训练年限');
  const source = standardRows.find(row => row[0] === 'ATL00701')!;
  const roundTrip = await upload([standardRows[2], source], '运动员基本资料', 'HTTP甲队');
  expect(roundTrip.items[0]).toMatchObject({ quality: 'valid', payload: {
    eventItem: '虚构双桨', representativeUnit: '虚构代表单位', trainingStartMonth: '2020-01',
    bestResultEvent: '虚构锦标赛', bestResultDate: '2026-10-18',
  } });
});

it('基础档案拒绝项目队伍冲突及没有真实测量日期的身高', async () => {
  const batch = await upload([
    profileHeaders,
    ['701', '虚构队员', '举重', 'HTTP甲队', '错误项目'],
    ['', '档案错误队伍', '赛艇', 'HTTP乙队', '本科'],
    ['701', '虚构队员', '赛艇', 'HTTP甲队', '', '', '', 170],
  ], profileSheet, 'HTTP甲队');
  expect(batch.items.map(item => item.quality)).toEqual(['error', 'error', 'error']);
  expect(batch.items[0].messages.join('')).toContain('运动项目');
  expect(batch.items[1].messages.join('')).toContain('所属队伍');
  expect(batch.items[2].messages.join('')).toContain('身体测量日期');
  expect((await request(`/batches/${batch.id}/commit`, 'POST', {})).status).toBe(400);
  expect(db.prepare("SELECT id FROM athletes WHERE name='档案错误队伍'").get()).toBeUndefined();
});

it('基础档案兼容无编号和未知编号，指向其他运动员的编号仍须确认', async () => {
  const legacy = await upload([profileHeaders, ['', '虚构队员', '', '', '', '旧表档案备注']], profileSheet, 'HTTP甲队');
  expect(legacy.athleteCandidates[0]).toMatchObject({ matchedAthleteId: 701, status: 'matched' });
  expect((await request(`/batches/${legacy.id}/commit`, 'POST', {})).status).toBe(200);

  const unknown = await upload([profileHeaders, ['999999', '虚构队员', '', '', '', '编号回退']], profileSheet, 'HTTP甲队');
  expect(unknown.athleteCandidates[0]).toMatchObject({ matchedAthleteId: 701, status: 'matched' });
  const other = db.prepare("INSERT INTO athletes(name,project,team,team_id) SELECT '编号冲突合成队员',project,name,id FROM project_teams WHERE project='ROWING' AND name='HTTP甲队'").run();
  const otherCode = String(other.lastInsertRowid);
  const batch = await upload([profileHeaders, [otherCode, '虚构队员', '', '', '', '编号待核对']], profileSheet, 'HTTP甲队');
  const person = batch.athleteCandidates[0];
  expect(person).toMatchObject({ status: 'pending', matchedAthleteId: null, confirmed: false });
  const path = `/batches/${batch.id}`;
  const report = await fetch(`${base}/api/data-import${path}/errors`, { headers: { authorization: `Bearer ${token}` } });
  expect(report.status).toBe(200);
  const conflicts = XLSX.read(await report.arrayBuffer()).Sheets['运动员编号待确认'];
  expect(JSON.stringify(XLSX.utils.sheet_to_json(conflicts, { header: 1 }))).toContain(otherCode);
  expect((await request(`${path}/athletes`, 'PUT', { autoMatch: true })).body.batch?.athleteCandidates[0].confirmed).toBe(false);
  expect((await request(`${path}/commit`, 'POST', {})).status).toBe(400);
  expect((await request(`${path}/athletes`, 'PUT', {
    corrections: [{ id: person.id, matchedAthleteId: 701, confirmed: true }],
  })).status).toBe(200);
  expect((await request(`${path}/commit`, 'POST', {})).status).toBe(200);
});

it('举重与赛艇共用档案表头，按所选项目隔离同名队伍，并能回传实际下载的工作簿', async () => {
  db.exec(`
    INSERT INTO user_project_permissions (user_id, project, granted_by) VALUES (701, 'WEIGHTLIFTING', 701);
    INSERT INTO user_team_permissions (user_id, project, team, granted_by) VALUES (701, 'WEIGHTLIFTING', 'HTTP甲队', 701);
    INSERT INTO project_teams (project, name) VALUES ('WEIGHTLIFTING', 'HTTP甲队');
    INSERT INTO athletes (name, project, team, team_id)
      SELECT '举重虚构队员', project, name, id FROM project_teams WHERE project='WEIGHTLIFTING' AND name='HTTP甲队';
  `);
  const download = async (project: string, team?: string) => {
    const params = new URLSearchParams({ kind: 'profile', project });
    if (team) params.set('team', team);
    const response = await fetch(`${base}/api/data-import/template?${params}`, { headers: { authorization: `Bearer ${token}` } });
    expect(response.status).toBe(200);
    return XLSX.read(await response.arrayBuffer(), { type: 'array' });
  };
  const rowing = await download('ROWING', 'HTTP甲队');
  const lifting = await download('WEIGHTLIFTING', 'HTTP甲队');
  const sheet = lifting.Sheets[ATHLETE_PROFILE_SHEET];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as string[][];
  expect(rows[0]).toEqual((XLSX.utils.sheet_to_json(rowing.Sheets[ATHLETE_PROFILE_SHEET], { header: 1 }) as string[][])[0]);
  expect(rows.slice(3).map(row => row[0]).filter(Boolean)).toEqual(['举重虚构队员']);
  const athlete = db.prepare("SELECT id FROM athletes WHERE name='举重虚构队员' AND project='WEIGHTLIFTING'").get() as { id: number };
  expect(rows[0]).not.toContain('运动员编号');
  const empty = await download('ROWING');
  expect(empty.SheetNames).toEqual([ATHLETE_PROFILE_SHEET, BASIC_TEST_SHEET, BASIC_SCREENING_SHEET]);
  expect(XLSX.utils.sheet_to_json<unknown[]>(empty.Sheets[ATHLETE_PROFILE_SHEET], { header: 1 }).slice(3).some(row => row[0])).toBe(false);

  expect(rows[0]).not.toContain('身体测量日期');
  for (const [header, sample] of [['身高（cm）', 172.5], ['体重（kg）', 68]] as const) {
    XLSX.utils.sheet_add_aoa(sheet, [[sample]], { origin: { r: 3, c: rows[0].indexOf(header) }, cellDates: true });
  }
  const form = new FormData();
  form.set('file', new Blob([XLSX.write(lifting, { type: 'buffer', bookType: 'xlsx' })]), '举重档案.xlsx');
  form.set('project', 'WEIGHTLIFTING');
  expect((await request('/analyze', 'POST', form)).status).toBe(400);
  form.set('team', 'HTTP甲队');
  expect((await request('/analyze', 'POST', form, otherToken)).status).toBe(403);
  const preview = await request('/analyze', 'POST', form);
  expect(preview.status, JSON.stringify(preview.body)).toBe(200);
  const batch = preview.body.batch!;
  expect(batch.items).toHaveLength(1);
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
  expect(batch.items[0]).toMatchObject({ athleteId: athlete.id, eventDate: today, quality: 'valid' });
  XLSX.utils.sheet_add_aoa(sheet, [[69]], { origin: { r: 3, c: rows[0].indexOf('体重（kg）') } });
  form.set('file', new Blob([XLSX.write(lifting, { type: 'buffer', bookType: 'xlsx' })]), '举重档案更新.xlsx');
  const later = await request('/analyze', 'POST', form);
  expect(later.status).toBe(200);
  const laterBatch = later.body.batch!;
  // 模拟昨天预览、当天提交，并验证较晚提交的草稿能覆盖先提交的值。
  db.prepare("UPDATE data_import_items SET event_date='2000-01-01' WHERE batch_id=?").run(laterBatch.id);
  expect((await request(`/batches/${batch.id}/commit`, 'POST', {})).status).toBe(200);
  expect(db.prepare('SELECT height_cm, weight_kg FROM athlete_body_measurements WHERE athlete_id=? AND measurement_date=?')
    .get(athlete.id, today)).toEqual({ height_cm: 172.5, weight_kg: 68 });
  expect((await request(`/batches/${laterBatch.id}/commit`, 'POST', {})).status).toBe(200);
  expect(db.prepare('SELECT measurement_date, height_cm, weight_kg FROM athlete_body_measurements WHERE athlete_id=?').all(athlete.id))
    .toEqual([{ measurement_date: today, height_cm: 172.5, weight_kg: 69 }]);
});

it('测试模板预览列使用授权项目与队伍，交给队伍教练配置', async () => {
  const res = await fetch(`${base}/api/data-import/test-template?project=ROWING&team=HTTP甲队`, { headers: { authorization: `Bearer ${token}` } });
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ source: 'project', athleteCount: expect.any(Number), canManageProject: false });
  expect((await request('/test-template?project=ROWING&team=HTTP乙队')).status).toBe(403);
});

async function createAbilityModel(path: string, teamId: number, draft: AbilityModelInput) {
  const response = await fetch(path, {
    method: 'PUT',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ teamId, ...draft }),
  });
  expect(response.status, response.ok ? undefined : await response.clone().text()).toBe(200);
  return await response.json() as AbilityModel;
}

it('动态模板按下载时的项目、单位和协议入库，不创建或改写专项及体能模型', async () => {
  db.exec(`
    INSERT INTO project_teams (project,name) VALUES ('ROWING','动态模板甲队'),('WEIGHTLIFTING','动态模板甲队'),('ROWING','动态模板乙队');
    INSERT OR IGNORE INTO user_project_permissions (user_id,project,granted_by) VALUES (701,'WEIGHTLIFTING',701);
    INSERT INTO user_team_permissions (user_id,project,team,granted_by)
      SELECT 701,project,name,701 FROM project_teams WHERE name LIKE '动态模板%';
    INSERT INTO athletes(name,project,team,team_id)
      SELECT CASE WHEN project='ROWING' THEN '赛艇测试队员' ELSE '举重测试队员' END,project,name,id
      FROM project_teams WHERE name='动态模板甲队';
  `);
  const team = '动态模板甲队';
  const query = (project: string, name = team) => new URLSearchParams({ project, team: name }).toString();
  const scopePath = (project: string, suffix = '', name = team) => `/test-template${suffix}?${query(project, name)}`;
  const load = async (project: string) => {
    const response = await fetch(`${base}/api/data-import${scopePath(project)}`, { headers: { authorization: `Bearer ${token}` } });
    expect(response.status).toBe(200);
    return await response.json() as import('../../shared/test-template.ts').TestTemplatePreview;
  };
  const create = async (project: string, metric: import('../../shared/test-template.ts').TestTemplateMetricInput & { previousCode?: string }) => {
    const result = await request(scopePath(project, '/metrics'), 'POST', metric);
    expect(result.status, JSON.stringify(result.body)).toBe(201);
    return (result.body as unknown as { metric: import('../../shared/test-template.ts').TestTemplateMetric }).metric;
  };
  const download = async (project: string, codes: string[], saveTeam: boolean) => {
    const response = await fetch(`${base}/api/data-import${scopePath(project, '/download')}`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ codes, saveTeam }),
    });
    expect(response.status, response.ok ? undefined : await response.clone().text()).toBe(200);
    return XLSX.read(await response.arrayBuffer(), { type: 'array' });
  };
  const write = async (project: string, workbook: XLSX.WorkBook, name = team) => {
    const form = new FormData();
    form.set('file', new Blob([XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' })]), '动态测试模板.xlsx');
    form.set('project', project);
    form.set('team', name);
    return request('/analyze', 'POST', form);
  };
  const rower = 'ROWING';
  const lifter = 'WEIGHTLIFTING';
  const rowingDefault = await load(rower);
  const liftingDefault = await load(lifter);
  expect(rowingDefault.codes).toEqual(['squat_kg', 'erg_2k_sec']);
  expect(liftingDefault.codes).toEqual(['squat_kg', 'vertical_jump_cm']);
  expect(rowingDefault.athleteCount).toBe(1);

  const timed = await create(rower, { label: '2000米专项计时', unit: 's', valueKind: 'time', direction: 'lower_better', protocol: '测试协议A' });
  db.prepare("UPDATE metric_definitions SET domain='special' WHERE code=?").run(timed.code);
  const snatchInput = { label: '抓举', unit: 'kg', valueKind: 'number', direction: 'higher_better', protocol: '  ' } as const;
  const snatch = await create(lifter, snatchInput);
  expect(snatch.protocol).toBe('');
  expect(await load(rower)).toMatchObject({ codes: rowingDefault.codes, source: 'project' });
  expect((await load(lifter)).catalog.some(metric => metric.code === timed.code)).toBe(false);
  expect((await request(scopePath(rower, '/download'), 'POST', { codes: [snatch.code], saveTeam: true })).status).toBe(400);
  expect((await request(scopePath(rower, '/config'), 'PUT', { action: 'project', codes: [timed.code] })).status).toBe(403);
  expect((await request(scopePath(rower, '/metrics', 'HTTP乙队'), 'POST', snatchInput)).status).toBe(403);

  const rowing = await download(rower, [timed.code, 'squat_kg'], false);
  const lifting = await download(lifter, [snatch.code], true);
  const liftingSecondDate = await download(lifter, [snatch.code], false);
  expect(await load(rower)).toMatchObject({ codes: rowingDefault.codes, source: 'project' });
  expect(await load(lifter)).toMatchObject({ codes: [snatch.code], source: 'team' });
  const sheetName = '运动员测试成绩';
  expect(XLSX.utils.sheet_to_json(rowing.Sheets[sheetName], { header: 1 })).toEqual([
    ['运动员编号', '姓名', '所属队伍', '测试日期', '2000米专项计时（s）\n专项测试', '深蹲（kg）\n体能测试'],
    [expect.any(String), '赛艇测试队员', team],
  ]);
  expect(XLSX.utils.sheet_to_json(lifting.Sheets[sheetName], { header: 1 })).toEqual([
    ['运动员编号', '姓名', '所属队伍', '测试日期', '抓举（kg）\n体能测试'],
    [expect.any(String), '举重测试队员', team],
  ]);

  const rename = await request(scopePath(lifter, `/metrics/${snatch.code}`), 'PUT', { label: '实测抓举' });
  expect(rename.status).toBe(200);
  const revised = await create(lifter, { ...snatchInput, label: '实测抓举', protocol: '测试协议B', previousCode: snatch.code });
  expect(revised).toMatchObject({ unit: 'kg', protocol: '测试协议B', protocolVersion: '2' });
  db.prepare('UPDATE metric_definitions SET active=0 WHERE code=?').run(snatch.code);
  expect((await request(scopePath(lifter, '/config'), 'PUT', { action: 'inherit' })).status).toBe(200);
  expect(await load(lifter)).toMatchObject({ codes: liftingDefault.codes, source: 'project' });

  XLSX.utils.sheet_add_aoa(rowing.Sheets[sheetName], [['2026-11-17', '6:42.5', 0]], { origin: 'D2' });
  // 回传时仅信任服务端快照，修改表头第二行不能改变正式测试类型。
  rowing.Sheets[sheetName].E1.v = '2000米专项计时（s）\n体能测试';
  XLSX.utils.sheet_add_aoa(lifting.Sheets[sheetName], [['2026-11-17', 85]], { origin: 'D2' });
  expect((await write(rower, lifting)).status).toBe(400);
  expect((await write(rower, rowing, '动态模板乙队')).status).toBe(400);
  for (const [project, book] of [[rower, rowing], [lifter, lifting]] as const) {
    const parsed = await write(project, book);
    expect(parsed.status, JSON.stringify(parsed.body)).toBe(200);
    const batch = parsed.body.batch!;
    expect(batch.errorCount).toBe(0);
    expect(db.prepare(`SELECT 1 FROM athlete_ability_models m JOIN project_teams t ON t.id=m.team_id
      WHERE t.project=? AND t.name=?`).get(project,team)).toBeUndefined();
    const committed = await request(`/batches/${batch.id}/commit`, 'POST', {});
    expect(committed.status).toBe(200);
    expect(committed.body.receipt?.newCount).toBe(batch.itemCount);
    expect(committed.body.batch!.summary).not.toHaveProperty('createdAbilityModels');
    if (project === rower) {
      // 旧批次的模型记录只作为历史摘要回显，重复提交不重建已删除的模型。
      db.prepare("UPDATE data_import_batches SET summary_json=json_set(summary_json,'$.createdAbilityModels',json_array('old-model')) WHERE id=?")
        .run(batch.id);
      const replay = await request(`/batches/${batch.id}/commit`, 'POST', {});
      expect(replay.status).toBe(200);
      expect(replay.body.batch!.summary).toMatchObject({
        receipt: committed.body.receipt, createdAbilityModels: ['old-model'],
      });
    }
  }

  const models = () => db.prepare(`SELECT m.id, m.model_kind AS kind, m.name, m.revision, m.dimensions_json AS dimensions
    FROM athlete_ability_models m JOIN project_teams t ON t.id=m.team_id WHERE t.name=? ORDER BY t.project`).all(team);
  expect(models()).toEqual([]);
  const configure = async (project: string, kind: 'special' | 'fitness', name: string, code: string) => {
    const member = db.prepare('SELECT id, team_id AS teamId FROM athletes WHERE project=? AND team=?')
      .get(project, team) as { id: number; teamId: number };
    const path = `${base}/api/athletes/${member.id}/ability-models?from=2026-11-17&to=2026-11-20&kind=${kind}`;
    return createAbilityModel(path, member.teamId, {
      kind, name, dimensions: [{ name, metrics: [{ code, side: 'center', target: null }] }],
    });
  };
  const specialModel = await configure(rower, 'special', '自定义计时', timed.code);
  expect(specialModel.dimensions).toMatchObject([
    { metrics: [{ code: timed.code, target: null, measurement: { unit: 's', protocol: '测试协议A', protocolVersion: '1' } }] },
  ]);
  const liftingModel = await configure(lifter, 'fitness', '自定义抓举', revised.code);
  const beforeRetry = models();
  expect(beforeRetry.map(model => model.id)).toEqual([specialModel.id, liftingModel.id]);
  XLSX.utils.sheet_add_aoa(lifting.Sheets[sheetName], [[87]], { origin: 'E2' });
  const retry = await write(lifter, lifting);
  expect(retry.status).toBe(200);
  expect((await request(`/batches/${retry.body.batch!.id}/commit`, 'POST', {})).status).toBe(200);
  expect(models()).toEqual(beforeRetry);
  const revisedWorkbook = await download(lifter, [revised.code], false);
  XLSX.utils.sheet_add_aoa(revisedWorkbook.Sheets[sheetName], [['2026-11-17', 88]], { origin: 'D2' });
  const revisedUpload = await write(lifter, revisedWorkbook);
  expect(revisedUpload.status).toBe(200);
  expect((await request(`/batches/${revisedUpload.body.batch!.id}/commit`, 'POST', {})).status).toBe(200);

  expect(models()).toEqual(beforeRetry);
  expect(db.prepare(`SELECT t.test_type AS type FROM test_sessions t JOIN test_measurements m ON t.id=m.test_session_id
    WHERE m.metric_code=?`).get(timed.code)).toMatchObject({ type: '专项测试' });
  const stored = db.prepare(`SELECT a.project, a.team, t.protocol, t.protocol_version AS version,
    t.test_date AS date, m.metric_code AS code, m.unit, m.value_num AS value
    FROM test_measurements m JOIN test_sessions t ON t.id=m.test_session_id
    JOIN athletes a ON a.id=t.athlete_id WHERE a.team=? ORDER BY a.project,m.value_num`).all(team);
  expect(stored).toEqual([
    { project: rower, team, protocol: '实测1RM', version: '', date: '2026-11-17', code: 'squat_kg', unit: 'kg', value: 0 },
    { project: rower, team, protocol: '测试协议A', version: '1', date: '2026-11-17', code: timed.code, unit: 's', value: 402.5 },
    { project: lifter, team, protocol: '', version: '1', date: '2026-11-17', code: snatch.code, unit: 'kg', value: 87 },
    { project: lifter, team, protocol: '测试协议B', version: '2', date: '2026-11-17', code: revised.code, unit: 'kg', value: 88 },
  ]);

  const [lifterCode] = XLSX.utils.sheet_to_json(lifting.Sheets[sheetName], { header: 1 })[1] as string[];
  const lifterId = parseAthleteNumber(lifterCode);
  const teamId = (db.prepare('SELECT team_id AS id FROM athletes WHERE id=?').get(lifterId) as { id: number }).id;
  const trendQuery = new URLSearchParams({
    project: lifter, teamId: String(teamId), from: '2026-11-17', to: '2026-11-20', metricCode: snatch.code,
  });
  XLSX.utils.sheet_add_aoa(liftingSecondDate.Sheets[sheetName], [['2026-11-19', 0]], { origin: 'D2' });
  const zero = await write(lifter, liftingSecondDate);
  expect(zero.status).toBe(200);
  expect((await request(`/batches/${zero.body.batch!.id}/commit`, 'POST', {})).status).toBe(200);
  const readTrend = (params: URLSearchParams, auth: string) => fetch(
    `${base}/api/athletes/${lifterId}/custom-test-trend?${params}`, { headers: { authorization: `Bearer ${auth}` } },
  );
  const trend = await readTrend(trendQuery, token);
  expect(trend.status).toBe(200);
  expect(await trend.json()).toMatchObject({
    metricCode: snatch.code,
    points: [{ date: '2026-11-17', value: 87 }, { date: '2026-11-19', value: 0 }],
  });
  const missingDate = new URLSearchParams(trendQuery);
  missingDate.set('from', '2026-11-18');
  missingDate.set('to', '2026-11-18');
  const emptyTrend = await readTrend(missingDate, token);
  expect(emptyTrend.status).toBe(200);
  expect(await emptyTrend.json()).toMatchObject({ metricCode: snatch.code, points: [] });
  expect((await readTrend(trendQuery, otherToken)).status).toBe(403);
  const wrongScope = new URLSearchParams(trendQuery);
  wrongScope.set('project', rower);
  expect((await readTrend(wrongScope, token)).status).toBe(403);
  trendQuery.set('metricCode', revised.code);
  const otherVersion = await readTrend(trendQuery, token);
  expect(otherVersion.status).toBe(200);
  expect(await otherVersion.json()).toMatchObject({ points: [{ date: '2026-11-17', value: 88 }] });

  // 合成转队场景：历史测试仍归属下载时的队伍，当前可查看运动员不代表可合并其他队伍成绩。
  const oldTeam = db.prepare("INSERT INTO project_teams(project,name) VALUES ('WEIGHTLIFTING','动态模板历史队伍') RETURNING id").get() as { id: number };
  db.prepare(`UPDATE test_template_downloads SET team_id=? WHERE id=(
    SELECT json_extract(summary_json,'$.testTemplateId') FROM data_import_batches WHERE id=?
  )`).run(oldTeam.id, zero.body.batch!.id);
  trendQuery.set('metricCode', snatch.code);
  const forCurrentTeam = await readTrend(trendQuery, token);
  expect(forCurrentTeam.status).toBe(200);
  expect(await forCurrentTeam.json()).toMatchObject({ points: [{ date: '2026-11-17', value: 87 }] });
  const radar = await fetch(`${base}/api/athletes/${lifterId}/radar-models?from=2026-11-17&to=2026-11-20`, {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(await radar.json()).toMatchObject({ physical: { series: expect.arrayContaining([
    expect.objectContaining({ label: '实测抓举', protocolVersion: '1', points: [{ date: '2026-11-17', value: 87 }] }),
  ]) } });
  db.prepare(`UPDATE test_template_downloads SET team_id=? WHERE id=(
    SELECT json_extract(summary_json,'$.testTemplateId') FROM data_import_batches WHERE id=?
  )`).run(teamId, zero.body.batch!.id);
  const rosterRow = XLSX.utils.sheet_to_json(lifting.Sheets[sheetName], { header: 1 })[1] as unknown[];
  XLSX.utils.sheet_add_aoa(lifting.Sheets[sheetName], [[...rosterRow.slice(0, 4), 90]], { origin: 'A3' });
  const conflict = await write(lifter, lifting);
  expect(conflict.status).toBe(200);
  expect(conflict.body.batch!.errorCount).toBeGreaterThan(0);
  expect((await request(`/batches/${conflict.body.batch!.id}/commit`, 'POST', {})).status).toBe(400);
  expect(db.prepare("SELECT value_num FROM test_measurements m JOIN test_sessions s ON s.id=m.test_session_id WHERE m.metric_code=? AND s.test_date='2026-11-17'").get(snatch.code)).toEqual({ value_num: 87 });
  const batch = conflict.body.batch!;
  const { importReviewGroups, selectImportReviewRecord } = await import('../../shared/import-conflict-review.ts');
  const groups = importReviewGroups(batch.items);
  const selected = selectImportReviewRecord(groups, 1);
  expect(selected).toHaveLength(1);
  expect((await request(`/batches/${batch.id}/items`, 'PUT', { corrections: selected })).status).toBe(200);
  expect((await request(`/batches/${batch.id}/commit`, 'POST', {})).status).toBe(200);
  expect(db.prepare("SELECT value_num FROM test_measurements m JOIN test_sessions s ON s.id=m.test_session_id WHERE m.metric_code=? AND s.test_date='2026-11-17'").get(snatch.code)).toEqual({ value_num: 90 });

  XLSX.utils.sheet_add_aoa(rowing.Sheets[sheetName], [['2026-11-18', '6:60', 120]], { origin: 'D2' });
  const recheck = await write(rower, rowing);
  expect(recheck.status).toBe(200);
  const pending = recheck.body.batch!;
  expect(pending.items.find(item => item.metricCode === timed.code)?.messages.join('')).toContain('不是有效的秒数或分:秒');
  expect((await request(`/batches/${pending.id}/commit`, 'POST', {})).status).toBe(400);
  const rowingAthlete = pending.items.find(item => item.athleteId)!.athleteId;
  db.prepare("UPDATE athletes SET team_id=(SELECT id FROM project_teams WHERE project='ROWING' AND name='动态模板乙队') WHERE id=?").run(rowingAthlete);
  expect((await request(`/batches/${pending.id}/commit`, 'POST', {})).status).toBe(403);
  expect(db.prepare("SELECT id FROM test_sessions WHERE athlete_id=? AND test_date='2026-11-18'").get(rowingAthlete)).toBeUndefined();
});

it('获全项目队伍授权的管理员可维护项目默认，已自定义队伍独立保存', async () => {
  db.exec(`
    UPDATE users SET role='TD' WHERE id=702;
    INSERT INTO user_team_permissions (user_id,project,team,granted_by) VALUES (702,'ROWING','*',702);
  `);
  const path = '/test-template';
  const config = `${path}/config?project=ROWING&team=HTTP甲队`;
  const get = async (team: string) => {
    const res = await fetch(`${base}/api/data-import${path}?${new URLSearchParams({ project: 'ROWING', team })}`, {
      headers: { authorization: `Bearer ${otherToken}` },
    });
    expect(res.status).toBe(200);
    return res.json() as Promise<import('../../shared/test-template.ts').TestTemplatePreview>;
  };
  try {
    expect(await get('HTTP乙队')).toMatchObject({ source: 'project', canManageProject: true });
    const response = await fetch(`${base}/api/data-import${path}/download?project=ROWING&team=HTTP甲队`, {
      method: 'POST', headers: { authorization: `Bearer ${otherToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ codes: ['squat_kg'], saveTeam: true }),
    });
    expect(response.status).toBe(200);
    await response.arrayBuffer();
    const unitChange = await fetch(`${base}/api/data-management/metrics/squat_kg`, {
      method: 'PUT', headers: { authorization: `Bearer ${otherToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ label: '深蹲', unit: 'lb', active: true }),
    });
    expect(unitChange.status).toBe(409);
    expect((await request(config, 'PUT', { action: 'project', codes: ['erg_2k_sec'] }, otherToken)).status).toBe(200);
    expect(await get('HTTP甲队')).toMatchObject({ source: 'team', codes: ['squat_kg'] });
    expect(await get('HTTP乙队')).toMatchObject({ source: 'project', codes: ['erg_2k_sec'] });
    expect((await request(config, 'PUT', { action: 'inherit' }, otherToken)).status).toBe(200);
    expect(await get('HTTP甲队')).toMatchObject({ source: 'project', codes: ['erg_2k_sec'] });
  } finally {
    db.exec("UPDATE users SET role='REG' WHERE id=702; DELETE FROM user_team_permissions WHERE user_id=702 AND team='*';");
  }
});

it('管理员自建测试项目可重复选用，FMS 七项与自定义字段均从宽表写入正式指标', async () => {
  const scope = '?project=ROWING&team=HTTP甲队';
  const path = '/test-template';
  const projectInput = {
    name: '自建力量测试',
    fields: [{ label: '重量', unit: 'kg' }, { label: '组数', unit: '组' }, { label: '次数', unit: '次' }, { label: '用时', unit: '', valueKind: 'time' }],
  };
  const create = await request(`${path}/groups${scope}`, 'POST', projectInput);
  expect(create.status, JSON.stringify(create.body)).toBe(201);
  const { group, metrics } = create.body as unknown as {
    group: { name: string; codes: string[] }; metrics: Array<{ code: string; label: string; protocol: string }>;
  };
  expect(group).toEqual({ name: projectInput.name, codes: metrics.map(metric => metric.code) });
  expect(metrics.map(metric => [metric.label, metric.protocol])).toEqual([
    ['自建力量测试重量', ''], ['自建力量测试组数', ''], ['自建力量测试次数', ''], ['自建力量测试用时', ''],
  ]);
  expect((await request(`${path}/groups?project=ROWING&team=HTTP乙队`, 'POST', projectInput)).status).toBe(403);
  expect((await request(`${path}/groups${scope}`, 'POST', projectInput)).status).toBe(400);
  const duplicate = { name: '字段重复', fields: [{ label: '成绩', unit: 'kg' }, { label: '成绩', unit: 'kg' }] };
  expect((await request(`${path}/groups${scope}`, 'POST', duplicate)).status).toBe(400);
  expect(db.prepare("SELECT 1 FROM metric_definitions WHERE label='字段重复成绩'").get()).toBeUndefined();

  db.prepare("INSERT INTO user_team_permissions (user_id,project,team,granted_by) VALUES (702,'ROWING','HTTP乙队',702)").run();
  const preview = await fetch(`${base}/api/data-import${path}?project=ROWING&team=HTTP乙队`, { headers: { authorization: `Bearer ${otherToken}` } });
  expect(preview.status).toBe(200);
  const { groups } = await preview.json() as { groups: typeof group[] };
  expect(groups).toContainEqual(group);
  const fms = groups.find(entry => entry.name === 'FMS')!;
  expect(fms.codes).toHaveLength(7);

  const savedConfig = await request(`${path}/config${scope}`, 'PUT', { action: 'team', codes: [...group.codes, ...fms.codes] });
  expect(savedConfig.status).toBe(200);
  expect(savedConfig.body).toMatchObject({ source: 'team', codes: [...group.codes, ...fms.codes] });
  const response = await fetch(`${base}/api/data-import${path}/download${scope}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(response.status).toBe(200);
  const book = XLSX.read(await response.arrayBuffer(), { type: 'array' });
  const sheet = book.Sheets['运动员测试成绩'];
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as unknown[][];
  expect(matrix[0].slice(4, 8)).toEqual(['自建力量测试重量（kg）\n体能测试', '自建力量测试组数（组）\n体能测试', '自建力量测试次数（次）\n体能测试', '自建力量测试用时（s）\n体能测试']);
  expect(matrix[0].slice(8)).toHaveLength(16);
  const spreadsheetRow = matrix.findIndex(row => row[0] === 'ATL00701') + 1;
  expect(spreadsheetRow).toBeGreaterThan(1);
  const send = async () => {
    const form = new FormData();
    form.set('file', new Blob([XLSX.write(book, { type: 'buffer', bookType: 'xlsx' })]), '测试项目宽表.xlsx');
    form.set('project', 'ROWING');
    form.set('team', 'HTTP甲队');
    return request('/analyze', 'POST', form);
  };
  XLSX.utils.sheet_add_aoa(sheet, [['2026-11-19', 75, 3, 5, '1:02.5', 4, 3, 2, 2, 3, 3, 3, '阴性', '阳性', 2, 3, 3, '阴性', 1, 2, '阴性']], { origin: `D${spreadsheetRow}` });
  const invalid = await send();
  expect(invalid.status).toBe(200);
  expect(invalid.body.batch?.items.find(item => item.metricCode === 'fms_deep_squat')?.quality).toBe('error');
  expect((await request(`/batches/${invalid.body.batch!.id}/commit`, 'POST', {})).status).toBe(400);
  XLSX.utils.sheet_add_aoa(sheet, [[0]], { origin: `I${spreadsheetRow}` });
  const ready = await send();
  expect(ready.status).toBe(200);
  expect(ready.body.batch?.items).toHaveLength(11);
  expect((await request(`/batches/${ready.body.batch!.id}/commit`, 'POST', {})).status).toBe(200);
  const values = db.prepare(`SELECT m.metric_code AS code, m.value_num AS value, t.test_type AS type, t.protocol
    FROM test_measurements m JOIN test_sessions t ON t.id=m.test_session_id WHERE t.athlete_id=701 AND t.test_date='2026-11-19'`).all();
  expect(values).toHaveLength(11);
  const fmsValues = values.filter(row => row.type === 'FMS测试');
  expect(fmsValues).toHaveLength(7);
  expect(fmsValues.reduce((total, row) => total + Number(row.value), 0)).toBe(10);
  const progress = `/test-template/progress${scope}&from=2026-11-19&to=2026-11-19`;
  const collection = await request(progress);
  expect(collection.status).toBe(200);
  expect(collection.body).toMatchObject({
    athleteCount: expect.any(Number),
    metrics: expect.arrayContaining([expect.objectContaining({ code: 'fms_deep_squat', measured: 1 })]),
  });
  const confirmed = await request(progress, 'PUT', { athleteIds: [701], metricCodes: ['fms_deep_squat'] });
  expect(confirmed.status).toBe(200);
  expect(confirmed.body).toMatchObject({ metrics: expect.arrayContaining([
    expect.objectContaining({ code: 'fms_deep_squat', coverage: { total: 1, completed: 1 }, missing: [] }),
  ]) });
  expect((await request(progress, 'PUT', { athleteIds: [999999], metricCodes: ['fms_deep_squat'] })).status).toBe(400);
  expect((await request(progress.replace('HTTP甲队', '不存在的队伍'))).status).toBe(403);
  expect((await request(progress.replace('2026-11-19', '2026-11-20'))).status).toBe(400);
  expect(values).toEqual(expect.arrayContaining([
    ...group.codes.map((code, index) => ({ code, value: [75, 3, 5, 62.5][index], type: '体能测试', protocol: '' })),
    { code: 'fms_deep_squat', value: 0, type: 'FMS测试', protocol: '功能动作筛查（FMS）' },
    { code: 'fms_hurdle_step', value: 2, type: 'FMS测试', protocol: '功能动作筛查（FMS）' },
    { code: 'fms_shoulder_mobility', value: 0, type: 'FMS测试', protocol: '功能动作筛查（FMS）' },
  ]));
  const raw = db.prepare(`SELECT o.observation_json AS observation FROM fms_import_observations o JOIN test_sessions t ON t.id=o.test_session_id
    WHERE t.athlete_id=701 AND t.test_date='2026-11-19' AND o.metric_code='fms_shoulder_mobility'`).get() as { observation: string };
  expect(JSON.parse(raw.observation)).toEqual({ left: 3, right: 3, clearingLeft: '阴性', clearingRight: '阳性' });
  const trendTeam = db.prepare('SELECT team_id AS id FROM athletes WHERE id=701').get() as { id: number };
  const query = new URLSearchParams({
    project: 'ROWING', teamId: String(trendTeam.id), from: '2026-11-19', to: '2026-11-19', metricCode: group.codes[1],
  });
  const trend = await fetch(`${base}/api/athletes/701/custom-test-trend?${query}`, { headers: { authorization: `Bearer ${token}` } });
  expect(trend.status).toBe(200);
  expect(await trend.json()).toMatchObject({
    metricCode: group.codes[1],
    metrics: expect.arrayContaining(group.codes.map(code => expect.objectContaining({ code }))),
    points: [{ date: '2026-11-19', value: 3 }],
  });
  const removed = await request(`${path}/config${scope}`, 'PUT', { action: 'team', codes: [] });
  expect(removed.status).toBe(200);
  expect((await request(`${path}${scope}`)).body).toMatchObject({ codes: [] });
});

it('训练记录单表在举重和赛艇分别归并整课，保存力量组次和逐段自定义值', async () => {
  const lifting = '单表举重队';
  db.exec(`
    INSERT OR IGNORE INTO user_project_permissions(user_id,project,granted_by) VALUES(701,'WEIGHTLIFTING',701);
    INSERT INTO project_teams(project,name) VALUES('WEIGHTLIFTING','${lifting}');
    INSERT INTO user_team_permissions(user_id,project,team,granted_by) VALUES(701,'WEIGHTLIFTING','${lifting}',701);
    INSERT INTO athletes(id,name,project,team,team_id)
      SELECT 1901,'单表举重队员',project,name,id FROM project_teams WHERE name='${lifting}';
  `);
  async function roundTrip(project: string, team: string, athleteId: number, template: object, examples: Record<string, unknown>[], excludeRow?: string, expectedError?: string) {
    const query = new URLSearchParams({ project, team });
    if (!expectedError) {
      const downloadsBefore = db.prepare('SELECT COUNT(*) AS count FROM training_record_downloads').get();
      const saved = await request(`/training-template?${query}`, 'PUT', template);
      if (saved.status === 409) {
        const { name } = template as { name: string };
        expect((await request(`/training-template?${query}`, 'PUT', { ...template, sourceName: name })).status).toBe(200);
      } else {
        expect(saved.status, JSON.stringify(saved.body)).toBe(200);
        expect(saved.body).toMatchObject({ template });
      }
      expect(db.prepare('SELECT COUNT(*) AS count FROM training_record_downloads').get()).toEqual(downloadsBefore);
    }
    const response = await fetch(`${base}/api/data-import/training-template?${query}`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ...template, saveTeam: false }),
    });
    expect(response.status).toBe(200);
    const book = XLSX.read(await response.arrayBuffer());
    const sheet = book.Sheets['训练记录'];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as string[][];
    const id = formatAthleteNumber(athleteId);
    const athlete = rows.find(row => row[0] === id)!;
    XLSX.utils.sheet_add_aoa(sheet, examples.map(example => rows[0].map((header, index) => example[header] ?? (index < 2 ? athlete[index] : null))), { origin: 'A2' });
    const form = new FormData();
    form.set('project', project);
    form.set('team', team);
    form.set('file', new Blob([XLSX.write(book, { type: 'buffer', bookType: 'xlsx' })]), '单表训练.xlsx');
    const parsed = await request('/analyze', 'POST', form);
    if (expectedError) {
      expect(parsed.status).toBe(400);
      expect(parsed.body.message).toContain(expectedError);
      return;
    }
    expect(parsed.status, JSON.stringify(parsed.body)).toBe(200);
    if (excludeRow) {
      const target = parsed.body.batch!.items.find(item => item.itemType === 'training_session' && item.sourceAddress === excludeRow);
      expect(target, JSON.stringify(parsed.body.batch!.items.map(item => [item.itemType, item.sourceAddress, item.quality]))).toBeDefined();
      const excluded = await request(`/batches/${parsed.body.batch!.id}/items`, 'PUT', {
        corrections: [{ id: target!.id, resolution: 'skip' }],
      });
      expect(excluded.status, JSON.stringify(excluded.body)).toBe(200);
    }
    const result = await request(`/batches/${parsed.body.batch!.id}/commit`, 'POST', {});
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    const history = await request(`/training-template?${query}`);
    expect(history.body).toMatchObject({ templates: expect.arrayContaining([expect.objectContaining(template)]) });
  }
  const when = { 日期: '2026-11-19', 课次: '上午专项课' };
  await roundTrip('WEIGHTLIFTING', lifting, 1901, {
    name: '举重力量', standard: ['训练类型', '时长分钟', 'RPE', '动作', '组序', '实际重量kg', '实际次数'], fields: [],
  }, [
    { ...when, 训练类型: '力量训练', 时长分钟: 60, RPE: 6, 动作: '抓举', 组序: 1, 实际重量kg: 60, 实际次数: 3 },
    { ...when, 动作: '抓举', 组序: 2, 实际重量kg: 65, 实际次数: 3 },
    { ...when, 动作: '抓举', 组序: 3, 实际重量kg: 70, 实际次数: 2 },
  ]);
  const liftingSession = db.prepare("SELECT id,duration_min,srpe FROM training_sessions WHERE athlete_id=1901 AND session_date='2026-11-19'").all();
  expect(liftingSession).toEqual([{ id: expect.any(Number), duration_min: 60, srpe: 360 }]);
  expect(db.prepare('SELECT actual_weight_kg FROM strength_result_sets WHERE training_session_id=? ORDER BY set_index').all(Number(liftingSession[0].id)))
    .toEqual([{ actual_weight_kg: 60 }, { actual_weight_kg: 65 }, { actual_weight_kg: 70 }]);

  const rowingTemplate = {
    name: '赛艇分段', standard: ['时长分钟'], fields: [
      { name: '分段时间', unit: 's', kind: 'time' }, { name: '桨频', unit: '', kind: 'number' },
      { name: '备注', unit: '', kind: 'text' },
    ],
  };
  await roundTrip('ROWING', 'HTTP甲队', 701, rowingTemplate, [230, '3:52', 237, '4:02.5'].map((seconds, index) => ({
    ...when, 时长分钟: index === 0 ? 60 : undefined, 明细序号: index + 1, '分段时间（s）': seconds, 桨频: 24, 备注: '虚构段',
  })));
  for (const invalidTime of ['3:65', -1]) {
    await roundTrip('ROWING', 'HTTP甲队', 701, rowingTemplate, [
      { ...when, 明细序号: 1, '分段时间（s）': invalidTime },
    ], undefined, '须填写非负秒数或分:秒');
  }
  const rows = db.prepare(`SELECT d.detail_order, d.value_num FROM training_record_details d
    JOIN training_sessions s ON s.id=d.session_id WHERE s.athlete_id=701 AND d.field='分段时间' ORDER BY d.detail_order`).all();
  expect(rows).toEqual([230, 232, 237, 242.5].map((value_num, index) => ({ detail_order: index + 1, value_num })));
  const team = db.prepare('SELECT team_id AS id FROM athletes WHERE id=701').get() as { id: number };
  const query = new URLSearchParams({
    project: 'ROWING', teamId: String(team.id), from: '2026-11-19', to: '2026-11-19',
  });
  const headers = { authorization: `Bearer ${token}` };
  const details = await fetch(`${base}/api/athletes/701/custom-training-details?${query}`, { headers });
  expect(details.status).toBe(200);
  expect(await details.json()).toMatchObject({ truncated: false, rows: expect.arrayContaining([
    expect.objectContaining({ detailOrder: 4, field: '分段时间', unit: 's', value: 242.5 }),
    expect.objectContaining({ detailOrder: 4, field: '备注', text: '虚构段' }),
  ]) });
  query.set('project', 'WEIGHTLIFTING');
  const denied = await fetch(`${base}/api/athletes/701/custom-training-details?${query}`, { headers });
  expect(denied.status).toBe(403);
  await roundTrip('ROWING', 'HTTP甲队', 701, rowingTemplate, [
    { ...when, 时长分钟: 60, 明细序号: 5, '分段时间（s）': 246 },
    { ...when, 明细序号: 6, '分段时间（s）': 250 },
  ], 'B3');
  expect(db.prepare("SELECT detail_order FROM training_record_details WHERE field='分段时间' AND detail_order>=5").all())
    .toEqual([{ detail_order: 5 }]);

  const nextTeam = '单表赛艇转入队';
  db.prepare("INSERT INTO project_teams(project,name) VALUES('ROWING',?)").run(nextTeam);
  db.prepare("INSERT INTO user_team_permissions(user_id,project,team,granted_by) VALUES(701,'ROWING',?,701)").run(nextTeam);
  const nextId = db.prepare("SELECT id FROM project_teams WHERE project='ROWING' AND name=?").get(nextTeam) as { id: number };
  db.prepare('UPDATE athletes SET team=?,team_id=? WHERE id=701').run(nextTeam, nextId.id);
  try {
    await roundTrip('ROWING', nextTeam, 701, rowingTemplate, [
      { ...when, 时长分钟: 75, 明细序号: 1, '分段时间（s）': 260 },
    ]);
    expect(db.prepare(`SELECT scope.team_id, s.duration_min FROM training_sessions s
      JOIN training_record_session_scope scope ON scope.session_id=s.id
      WHERE s.athlete_id=701 AND s.session_date='2026-11-19' AND s.content='上午专项课'
      ORDER BY s.session_order`).all()).toEqual([
      { team_id: team.id, duration_min: 60 }, { team_id: nextId.id, duration_min: 75 },
    ]);
  } finally {
    db.prepare("UPDATE athletes SET team='HTTP甲队',team_id=? WHERE id=701").run(team.id);
  }
  const scope = '?project=ROWING&team=HTTP甲队';
  const before = await request(`/training-template${scope}`);
  expect((await request(`/training-template${scope}`, 'PUT', {
    name: '赛艇技术', standard: [], fields: [{ name: '备注', unit: '', kind: 'text' }],
  })).status).toBe(200);
  const draft = await request(`/training-template${scope}`);
  expect(draft.body).toMatchObject({ names: (before.body as { names?: string[] }).names });
  const columns = ['赛艇技术 · 备注', '赛艇分段 · 分段时间（s）', '时长分钟'];
  const config = { names: ['赛艇分段', '赛艇技术'], columns };
  expect((await request(`/training-template/config${scope}`, 'PUT', { ...config, columns: ['未知列'] })).status).toBe(400);
  expect((await request(`/training-template/config${scope}`, 'PUT', config)).status).toBe(200);
  const permission = db.prepare("INSERT OR IGNORE INTO user_team_permissions(user_id,project,team,granted_by) VALUES(702,'ROWING','HTTP甲队',701)").run();
  try {
    const otherHeaders = { authorization: `Bearer ${otherToken}` };
    const other = await fetch(`${base}/api/data-import/training-template${scope}`, { headers: otherHeaders });
    expect(other.status).toBe(200);
    expect(await other.json()).toMatchObject(config);
    const download = await fetch(`${base}/api/data-import/training-template/download${scope}`, { headers: otherHeaders });
    expect(download.status).toBe(200);
    const book = XLSX.read(await download.arrayBuffer());
    const sheet = book.Sheets['训练记录'];
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as unknown[][];
    expect(matrix[0]).toEqual(['运动员编号', '姓名', '日期', '课次', ...columns]);
    XLSX.utils.sheet_add_aoa(sheet, [
      ['701', '虚构队员', '2026-11-20', '合并课次', null, '1:02.5', 30],
      ['701', '虚构队员', '2026-11-20', '合并课次', '动作稳定'],
    ], { origin: 'A2' });
    const form = new FormData();
    form.set('project', 'ROWING');
    form.set('team', 'HTTP甲队');
    form.set('file', new Blob([XLSX.write(book, { type: 'buffer', bookType: 'xlsx' })]), '本队训练.xlsx');
    const analyzed = await request('/analyze', 'POST', form);
    expect(analyzed.status).toBe(200);
    const commit = await request(`/batches/${analyzed.body.batch!.id}/commit`, 'POST', {});
    expect(commit.status, JSON.stringify(commit.body)).toBe(200);
    expect(db.prepare(`SELECT d.template_name, d.field, d.value_num, d.value_text
      FROM training_record_details d JOIN training_sessions s ON s.id=d.session_id
      WHERE s.athlete_id=701 AND s.session_date='2026-11-20' ORDER BY d.template_name`).all()).toEqual([
      { template_name: '赛艇分段', field: '分段时间', value_num: 62.5, value_text: null },
      { template_name: '赛艇技术', field: '备注', value_num: null, value_text: '动作稳定' },
    ]);
    const remainingConfig = { ...config, columns: columns.slice(1) };
    expect((await request(`/training-template/config${scope}`, 'PUT', remainingConfig)).status).toBe(200);
    const updatedDownload = await fetch(`${base}/api/data-import/training-template/download${scope}`, { headers: otherHeaders });
    expect(updatedDownload.status).toBe(200);
    const updatedBook = XLSX.read(await updatedDownload.arrayBuffer());
    const updatedRows = XLSX.utils.sheet_to_json(updatedBook.Sheets['训练记录'], { header: 1 }) as unknown[][];
    expect(updatedRows[0].slice(4)).toEqual(remainingConfig.columns);
  } finally {
    if (permission.changes) db.prepare("DELETE FROM user_team_permissions WHERE user_id=702 AND project='ROWING' AND team='HTTP甲队'").run();
  }
});

it('常用项目支持整课、深蹲三组、赛艇四段和体能成绩回传', async () => {
  const scope = '?project=ROWING&team=HTTP甲队';
  const headers = { authorization: `Bearer ${token}` };
  async function workbook(kind: 'training' | 'test', sheetName: string) {
    const response = await fetch(`${base}/api/data-import/${kind}-template/download${scope}`, { headers });
    expect(response.status).toBe(200);
    const book = XLSX.read(await response.arrayBuffer());
    const sheet = book.Sheets[sheetName];
    const columns = (XLSX.utils.sheet_to_json(sheet, { header: 1 }) as string[][])[0];
    return { book, sheet, columns };
  }
  async function submit(book: XLSX.WorkBook) {
    const form = new FormData();
    form.set('project', 'ROWING');
    form.set('team', 'HTTP甲队');
    form.set('file', new Blob([XLSX.write(book, { type: 'buffer', bookType: 'xlsx' })]), '常用项目.xlsx');
    const parsed = await request('/analyze', 'POST', form);
    expect(parsed.status, JSON.stringify(parsed.body)).toBe(200);
    const committed = await request(`/batches/${parsed.body.batch!.id}/commit`, 'POST', {});
    expect(committed.status, JSON.stringify(committed.body)).toBe(200);
  }

  const config = await request(`/training-template${scope}`);
  expect(config.body).toMatchObject({ commonNames: ['整课训练', '力量训练', '间歇与分段训练'] });
  expect((await request(`/training-template/config${scope}`, 'PUT', { names: ['整课训练'] })).status).toBe(200);
  const simple = await workbook('training', '训练记录');
  expect(simple.columns).toEqual(['运动员编号', '姓名', '日期', '课次', '时长分钟', 'RPE', '整课训练 · 备注']);

  expect((await request(`/training-template/config${scope}`, 'PUT', { names: ['整课训练', '力量训练', '间歇与分段训练'] })).status).toBe(200);
  const training = await workbook('training', '训练记录');
  expect(training.columns).toEqual(expect.arrayContaining(['组序', '段序']));
  expect(training.columns).not.toContain('明细序号');
  const identity = { 运动员编号: '', 姓名: '虚构队员', 日期: '2026-11-21' };
  const rows: Record<string, string | number>[] = [
    ...[60, 65, 70].map((weight, index) => ({
      ...identity, 课次: '深蹲训练', ...(index === 0 ? { 时长分钟: 60, RPE: 6 } : {}),
      动作: '深蹲', 组序: index + 1, 实际重量kg: weight, 实际次数: 3,
    })),
    ...[60, 61.5, 62, 63].map((seconds, index) => ({
      ...identity, 课次: '赛艇分段', 段序: index + 1, '间歇与分段训练 · 分段用时（s）': seconds,
    })),
  ];
  XLSX.utils.sheet_add_aoa(training.sheet, rows.map(row => training.columns.map(column => row[column] ?? null)), { origin: 'A2' });
  await submit(training.book);
  expect(db.prepare(`SELECT s.duration_min, s.srpe, COUNT(r.id) AS sets FROM training_sessions s
    JOIN strength_result_sets r ON r.training_session_id=s.id
    WHERE s.athlete_id=701 AND s.session_date='2026-11-21' AND s.content='深蹲训练' GROUP BY s.id`).get())
    .toEqual({ duration_min: 60, srpe: 360, sets: 3 });
  expect(db.prepare(`SELECT d.detail_order,d.value_num FROM training_record_details d
    JOIN training_sessions s ON s.id=d.session_id
    WHERE s.athlete_id=701 AND s.session_date='2026-11-21' AND s.content='赛艇分段' ORDER BY d.detail_order`).all())
    .toEqual([60, 61.5, 62, 63].map((value_num, index) => ({ detail_order: index + 1, value_num })));

  const testConfig = await request(`/test-template${scope}`);
  expect(testConfig.body).toMatchObject({ groups: expect.arrayContaining([
    expect.objectContaining({ name: '实测最大力量（1RM）', common: true, codes: expect.arrayContaining(['squat_kg']) }),
    expect.objectContaining({ name: '跳跃能力', common: true, codes: expect.arrayContaining(['vertical_jump_cm']) }),
  ]) });
  expect((await request(`/test-template/config${scope}`, 'PUT', { action: 'team', codes: ['squat_kg', 'vertical_jump_cm'] })).status).toBe(200);
  const tests = await workbook('test', '运动员测试成绩');
  XLSX.utils.sheet_add_aoa(tests.sheet, [['701', '虚构队员', 'HTTP甲队', '2026-11-21', 95, 41]], { origin: 'A2' });
  await submit(tests.book);
  expect(db.prepare(`SELECT m.metric_code,m.value_num,t.protocol FROM test_measurements m JOIN test_sessions t ON t.id=m.test_session_id
    WHERE t.athlete_id=701 AND t.test_date='2026-11-21' ORDER BY m.metric_code`).all()).toEqual([
    { metric_code: 'squat_kg', value_num: 95, protocol: '实测1RM' },
    { metric_code: 'vertical_jump_cm', value_num: 41, protocol: 'CMJ' },
  ]);
});

it('提交时自动关联预览后出现的同队唯一同名档案', async () => {
  const name = '预览后补建队员';
  const batch = await upload([
    ['姓名', '日期', '时长分钟'], [name, '2026-11-22', 45],
  ], '训练课次', 'HTTP甲队');
  expect(batch.athleteCandidates[0]).toMatchObject({ status: 'pending', matchedAthleteId: null, confirmed: false });

  const athlete = db.prepare(`INSERT INTO athletes (name,project,team,team_id)
    SELECT ?,project,name,id FROM project_teams WHERE project='ROWING' AND name='HTTP甲队'`).run(name);
  const result = await request(`/batches/${batch.id}/commit`, 'POST', {});
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  expect(result.body).toMatchObject({ createdAthletes: 0, linkedAthletes: 1 });
  expect(db.prepare('SELECT COUNT(*) AS count FROM athletes WHERE name=?').get(name)).toEqual({ count: 1 });
  expect(db.prepare("SELECT athlete_id,duration_min FROM training_sessions WHERE session_date='2026-11-22' AND athlete_id=?")
    .get(athlete.lastInsertRowid)).toEqual({ athlete_id: Number(athlete.lastInsertRowid), duration_min: 45 });
});

it('继续校对旧档案草稿时自动关联同队唯一同名者，并能直接提交', async () => {
  const batch = await upload([profileHeaders, ['', '虚构队员', '', '', '', '旧草稿修复']], profileSheet, 'HTTP甲队');
  const person = batch.athleteCandidates[0];
  db.prepare(`UPDATE data_import_athlete_candidates
    SET status='pending', matched_athlete_id=NULL, confirmed=0, messages_json=? WHERE id=?`)
    .run(JSON.stringify(['请选择所属队伍']), person.id);
  db.prepare('UPDATE data_import_items SET athlete_id=NULL WHERE batch_id=?').run(batch.id);
  const path = `/batches/${batch.id}`;
  const refreshed = await request(`${path}/athletes`, 'PUT', { autoMatch: true, expectedRevision: batch.revision });
  expect(refreshed.status, JSON.stringify(refreshed.body)).toBe(200);
  expect(refreshed.body.batch?.athleteCandidates[0]).toMatchObject({ matchedAthleteId: 701, confirmed: true });
  expect(refreshed.body.batch?.items[0]).toMatchObject({ athleteId: 701 });
  const revision = refreshed.body.batch!.revision;
  const unchanged = await request(`${path}/athletes`, 'PUT', { autoMatch: true, expectedRevision: revision });
  expect(unchanged.body.batch?.revision).toBe(revision);
  expect((await request(`${path}/commit`, 'POST', { expectedRevision: revision })).status).toBe(200);
});

it('修正待建档姓名后可直接关联同队已有档案', async () => {
  const batch = await upload([profileHeaders, ['', '原文件笔误', '', '', '', '修正后合并']], profileSheet, 'HTTP甲队');
  const person = batch.athleteCandidates[0];
  const result = await request(`/batches/${batch.id}/athletes`, 'PUT', {
    corrections: [{ id: person.id, name: '虚构队员', confirmed: false }],
  });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  expect(result.body.batch?.athleteCandidates[0]).toMatchObject({ matchedAthleteId: 701, confirmed: true });
  expect((await request(`/batches/${batch.id}/commit`, 'POST', {})).status).toBe(200);
});

it('停用档案阻止重复建档，授权管理者重新打开草稿后自动关联恢复', async () => {
  const name = '停用草稿队员';
  const athlete = db.prepare(`INSERT INTO athletes (name,project,team,team_id,active)
    SELECT ?,project,name,id,0 FROM project_teams WHERE project='ROWING' AND name='HTTP甲队'`).run(name);
  const athleteId = Number(athlete.lastInsertRowid);
  const batch = await upload([['姓名', '日期', '时长分钟'], [name, '2026-11-24', 40]], '训练课次', 'HTTP甲队');
  const path = `/batches/${batch.id}`;
  await asCoach(701, async () => {
    expect((await request(path + '/commit', 'POST', {})).status).toBe(403);
    expect((await request(path + '/athletes', 'PUT', { autoMatch: true })).status).toBe(403);
    expect(db.prepare('SELECT active FROM athletes WHERE id=?').get(athleteId)).toEqual({ active: 0 });
  });

  db.exec("UPDATE users SET role='TD' WHERE id=701");
  try {
    const refreshed = await request(`${path}/athletes`, 'PUT', { autoMatch: true });
    expect(refreshed.status).toBe(200);
    const [person] = refreshed.body.batch!.athleteCandidates;
    expect(person).toMatchObject({ confirmed: true, matchedAthleteId: athleteId });
    expect(db.prepare('SELECT active FROM athletes WHERE id=?').get(athleteId)).toEqual({ active: 0 });
    const committed = await request(`${path}/commit`, 'POST', {});
    expect(committed.status, JSON.stringify(committed.body)).toBe(200);
    expect(committed.body).toMatchObject({ createdAthletes: 0, linkedAthletes: 1 });
    expect(db.prepare('SELECT active FROM athletes WHERE id=?').get(athleteId)).toEqual({ active: 1 });
  } finally {
    db.exec("UPDATE users SET role='REG' WHERE id=701");
  }
});

it('力量训练组次模板的组次列记录每组次数，并按次数和重量计算训练量', async () => {
  const query = new URLSearchParams({ kind: 'training', project: 'ROWING', team: 'HTTP甲队' });
  const download = await fetch(`${base}/api/data-import/template?${query}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(download.status).toBe(200);
  const book = XLSX.read(await download.arrayBuffer());
  const sheet = book.Sheets['力量训练组次'];
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as string[][];
  const columns = matrix[2].map(header => header.split('\n')[0]);
  expect(columns).toContain('组次（每组实际次数）');
  expect(columns).toContain('组序');
  const rows = [
    { 系统运动员编号: '701', 姓名: '虚构队员', 日期: '2026-11-25', 课次名称: '组次验证', 动作: '深蹲', 组序: 1, '组次（每组实际次数）': 6, 实际重量kg: 60 },
    { 系统运动员编号: '701', 姓名: '虚构队员', 日期: '2026-11-25', 课次名称: '组次验证', 动作: '深蹲', 组序: 2, '组次（每组实际次数）': 4, 实际重量kg: 65 },
  ] as Record<string, string | number>[];
  XLSX.utils.sheet_add_aoa(sheet, rows.map(row => columns.map(column => row[column] ?? null)), { origin: 'A4' });
  const form = new FormData();
  form.set('project', 'ROWING');
  form.set('team', 'HTTP甲队');
  form.set('file', new Blob([XLSX.write(book, { type: 'buffer', bookType: 'xlsx' })]), '力量组次.xlsx');
  const parsed = await request('/analyze', 'POST', form);
  expect(parsed.status, JSON.stringify(parsed.body)).toBe(200);
  const committed = await request(`/batches/${parsed.body.batch!.id}/commit`, 'POST', {});
  expect(committed.status, JSON.stringify(committed.body)).toBe(200);
  expect(db.prepare(`SELECT r.set_index,r.actual_reps,s.smvl FROM strength_result_sets r
    JOIN training_sessions s ON s.id=r.training_session_id
    WHERE s.athlete_id=701 AND s.project_code='ROWING' AND s.session_date='2026-11-25'
    ORDER BY r.set_index`).all()).toEqual([
    { set_index: 1, actual_reps: 6, smvl: 620 },
    { set_index: 2, actual_reps: 4, smvl: 620 },
  ]);
});

it('标准模板支持补充档案、相同力量组填一行与常用体能宽表', async () => {
  async function download(kind: string) {
    const query = new URLSearchParams({ kind, project: 'ROWING', team: 'HTTP甲队' });
    const response = await fetch(`${base}/api/data-import/template?${query}`, { headers: { authorization: `Bearer ${token}` } });
    expect(response.status).toBe(200);
    return XLSX.read(await response.arrayBuffer(), { cellStyles: true });
  }
  function fill(book: XLSX.WorkBook, sheetName: string, row: Record<string, string | number>, heading = 3) {
    const sheet = book.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as string[][];
    const headers = rows[heading - 1].map(value => String(value).split('\n')[0]);
    const numberColumn = headers.indexOf('系统运动员编号');
    const athleteRow = numberColumn < 0 ? rows.findIndex(cells => cells[0] === row.姓名) : rows.findIndex(cells => cells[numberColumn] === 'ATL00701');
    XLSX.utils.sheet_add_aoa(sheet, [headers.map(key => key === '系统运动员编号' ? '701' : row[key] ?? null)],
      { origin: `A${athleteRow >= heading ? athleteRow + 1 : heading + 1}` });
  }
  async function preview(book: XLSX.WorkBook) {
    const form = new FormData();
    form.set('project', 'ROWING');
    form.set('team', 'HTTP甲队');
    form.set('file', new Blob([XLSX.write(book, { type: 'buffer', bookType: 'xlsx' })]), '标准模板.xlsx');
    const result = await request('/analyze', 'POST', form);
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    return result.body.batch!;
  }
  async function submit(book: XLSX.WorkBook) {
    const batch = await preview(book);
    expect(batch.errorCount, JSON.stringify(batch.items.map(item => item.messages))).toBe(0);

    const saved = await request(`/batches/${batch.id}/commit`, 'POST', {});
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  }

  const profile = await download('profile');
  fill(profile, ATHLETE_PROFILE_SHEET, { 运动员编号: 'ATL00701', 姓名: '虚构队员', 技术等级: '二级' }, 1);
  await submit(profile);
  expect(db.prepare('SELECT technical_level,start_sport_date FROM athlete_profiles WHERE athlete_id=701').get())
    .toMatchObject({ technical_level: '二级运动员' });

  const training = await download('training');
  const sheet = training.Sheets['训练课次'];
  const headings = (XLSX.utils.sheet_to_json(sheet, { header: 1 }) as string[][])[2];
  expect(sheet['!cols']?.[headings.findIndex(value => String(value).startsWith('事实项目\n'))]).toMatchObject({ hidden: true, level: 1 });
  const sets = { 姓名: '虚构队员', 日期: '2026-11-26', 动作: '深蹲', 组数: 3, '组次（每组实际次数）': 6, 实际重量kg: 60 };
  fill(training, '力量训练组次', sets);
  await submit(training);
  expect(db.prepare(`SELECT r.set_index,r.actual_reps,s.smvl FROM strength_result_sets r
    JOIN training_sessions s ON s.id=r.training_session_id
    WHERE s.athlete_id=701 AND s.session_date='2026-11-26' ORDER BY r.set_index`).all())
    .toEqual([1, 2, 3].map(set_index => ({ set_index, actual_reps: 6, smvl: 1080 })));
  const invalid = await download('training');
  fill(invalid, '力量训练组次', { ...sets, '组次（每组实际次数）': 6.5 });
  const bad = await preview(invalid);
  expect(bad.items[0].messages.join('')).toContain('实际次数须为非负整数');
  expect((await request(`/batches/${bad.id}/commit`, 'POST', {})).status).toBe(400);

  const tests = await download('test');
  fill(tests, '体能测试', { 姓名: '虚构队员', 测试日期: '2026-11-26', '深蹲1RM（kg）': 95, 'CMJ跳高（cm）': 42 });
  await submit(tests);
  expect(db.prepare(`SELECT m.metric_code,m.value_num,t.protocol FROM test_measurements m JOIN test_sessions t ON t.id=m.test_session_id
    WHERE t.athlete_id=701 AND t.test_date='2026-11-26' ORDER BY m.metric_code`).all()).toEqual([
    { metric_code: 'squat_kg', value_num: 95, protocol: '实测1RM' },
    { metric_code: 'vertical_jump_cm', value_num: 42, protocol: 'CMJ' },
  ]);
});

it('标准 FMS 表先保存单侧原始结果，补录后计算最终分且保留实测零分', async () => {
  const download = async () => {
    const response = await fetch(`${base}/api/data-import/template?kind=test&project=ROWING&team=HTTP甲队`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(200);
    return XLSX.read(await response.arrayBuffer());
  };
  async function submit(values: Record<string, unknown>) {
    const book = await download();
    const sheet = book.Sheets['FMS测试'];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as string[][];
    const columns = rows[2].map(header => header.split('\n')[0]);
    expect(columns).toContain('肩部灵活性（左侧疼痛排查）');
    expect(columns).toContain('跨栏步（右）');
    const numberColumn = columns.indexOf('系统运动员编号');
    const athleteRow = rows.findIndex(cells => cells[numberColumn] === 'ATL00701');
    expect(athleteRow).toBeGreaterThanOrEqual(3);
    const row: Record<string, unknown> = { 系统运动员编号: '701', 姓名: '虚构队员', 测试日期: '2026-11-28', ...values };
    XLSX.utils.sheet_add_aoa(sheet, [columns.map(column => row[column] ?? null)], { origin: `A${athleteRow + 1}` });
    const form = new FormData();
    form.set('project', 'ROWING');
    form.set('team', 'HTTP甲队');
    form.set('file', new Blob([XLSX.write(book, { type: 'buffer', bookType: 'xlsx' })]), '左右FMS.xlsx');
    const parsed = await request('/analyze', 'POST', form);
    expect(parsed.status).toBe(200);
    expect(parsed.body.batch?.errorCount, JSON.stringify(parsed.body.batch?.items.map(item => item.messages))).toBe(0);
    const result = await request(`/batches/${parsed.body.batch!.id}/commit`, 'POST', {});
    expect(result.status, JSON.stringify(result.body)).toBe(200);
  }
  const final = () => db.prepare(`SELECT m.metric_code,m.value_num FROM test_measurements m JOIN test_sessions s ON s.id=m.test_session_id
    WHERE s.athlete_id=701 AND s.test_date='2026-11-28' ORDER BY m.metric_code`).all();
  await submit({ '跨栏步（左）': 0, 躯干稳定俯卧撑: 3 });
  expect(final()).toEqual([]);
  await submit({ '跨栏步（右）': 2, '躯干稳定俯卧撑（疼痛排查）': '阳性' });
  expect(final()).toEqual([
    { metric_code: 'fms_hurdle_step', value_num: 0 },
    { metric_code: 'fms_trunk_stability_pushup', value_num: 0 },
  ]);
});

it('基础档案旧单列最大力量保留实测日期', async () => {
  const batch = await upload([
    ['姓名', '最大力量'], ['虚构队员', '2026-11-23 深蹲 95kg；2026-11-24 卧推 65.5kg'],
  ], profileSheet, 'HTTP甲队');
  expect(batch.items.filter(item => item.itemType === 'test_measurement')).toHaveLength(2);
  expect((await request(`/batches/${batch.id}/commit`, 'POST', {})).status).toBe(200);
  expect(db.prepare(`SELECT t.test_date,t.protocol,m.metric_code,m.value_num FROM test_sessions t
    JOIN test_measurements m ON m.test_session_id=t.id WHERE t.athlete_id=701 AND t.protocol='实测1RM'
    AND t.test_date IN ('2026-11-23','2026-11-24') ORDER BY t.test_date`).all()).toEqual([
    { test_date: '2026-11-23', protocol: '实测1RM', metric_code: 'squat_kg', value_num: 95 },
    { test_date: '2026-11-24', protocol: '实测1RM', metric_code: 'bench_press_kg', value_num: 65.5 },
  ]);
  const invalid = await upload([['姓名', '最大力量'], ['虚构队员', '深蹲 95kg']], profileSheet, 'HTTP甲队');
  expect(invalid.items[0].messages.join('')).toContain('实测日期');
  expect((await request(`/batches/${invalid.id}/commit`, 'POST', {})).status).toBe(400);
});

it('基础档案最大力量分列填报，自动按标准测试默认日期入库', async () => {
  const headers = [...BASIC_PROFILE_HEADERS];
  const body = (action: string, weight: number) => headers.map(header => {
    const key = header.split('\n')[0];
    return key === '最大力量项目' ? action : key === '最大力量' ? weight : key === '姓名' ? '虚构队员' : '';
  });
  const batch = await upload([headers, body('高翻', 70), body('卧拉', 61.5)], profileSheet, 'HTTP甲队');
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
  expect(batch.items.filter(item => item.itemType === 'test_measurement')).toEqual(expect.arrayContaining([
    expect.objectContaining({ metricCode: 'clean_kg', valueNum: 70, eventDate: date }),
    expect.objectContaining({ metricCode: 'bench_pull_kg', valueNum: 61.5, eventDate: date }),
  ]));
  expect((await request(`/batches/${batch.id}/commit`, 'POST', {})).status).toBe(200);
  const invalid = await upload([headers, body('', 65)], profileSheet, 'HTTP甲队');
  expect(invalid.items[0].messages.join('')).toContain('请选择最大力量项目');
});

it('姓名模板回传时跳过未修改的在册队员，新姓名按页面所选项目和队伍建档', async () => {
  const batch = await upload([['姓名'], ['虚构队员'], ['仅填姓名虚构新队员']], profileSheet, 'HTTP甲队');
  expect(batch.items.map(item => item.rawAthleteName)).toEqual(['仅填姓名虚构新队员']);
  const result = await request(`/batches/${batch.id}/commit`, 'POST', {});
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  expect(db.prepare("SELECT project,team FROM athletes WHERE name='仅填姓名虚构新队员'").get())
    .toEqual({ project: 'ROWING', team: 'HTTP甲队' });
});

it('基础档案日期接受常见分隔符，统一保存为 ISO 日期并拒绝不存在的日期', async () => {
  const headers = ['姓名', '身体测量日期', '身高（cm）', '出生日期', '开始运动日期', '成绩日期'];
  const batch = await upload([headers, ['虚构队员', '2024/2/29', 178, '2009.9.6', '2019年7月13日', '2024．10．2']], profileSheet, 'HTTP甲队');
  expect(batch.errorCount).toBe(0);
  expect(batch.items.find(item => item.itemType === 'body_measurement')?.eventDate).toBe('2024-02-29');
  expect(batch.items.find(item => item.itemType === 'athlete_profile')?.payload).toMatchObject({
    birthDate: '2009-09-06', startSportDate: '2019-07-13', bestResultDate: '2024-10-02',
  });
  expect((await request(`/batches/${batch.id}/commit`, 'POST', {})).status).toBe(200);
  const invalid = await upload([headers, ['虚构队员', '2024.2.30', 178]], profileSheet, 'HTTP甲队');
  expect(invalid.items[0].messages.join('')).toContain('身体测量日期无效');
  expect((await request(`/batches/${invalid.id}/commit`, 'POST', {})).status).toBe(400);
});

it('指标与标准按授权跨项目汇总导入指标并区分单位及协议', async () => {
  const teamId = (db.prepare("SELECT id FROM project_teams WHERE name='HTTP乙队'").get() as { id: number }).id;
  const hiddenAthlete = db.prepare("INSERT INTO athletes(name,project,team,team_id) VALUES('汇总边界样例','ROWING','HTTP乙队',?)").run(teamId);
  const crossTeam = db.prepare("INSERT INTO project_teams(project,name) VALUES('VOLLEYBALL','汇总跨项目队')").run();
  const crossAthlete = db.prepare("INSERT INTO athletes(name,project,team,team_id) VALUES('汇总跨项目样例','VOLLEYBALL','汇总跨项目队',?)").run(crossTeam.lastInsertRowid);
  db.exec("INSERT INTO user_project_permissions(user_id,project,granted_by) VALUES(701,'VOLLEYBALL',701); INSERT INTO user_team_permissions(user_id,project,team,granted_by) VALUES(701,'VOLLEYBALL','汇总跨项目队',701)");
  const insertSession = db.prepare(`
    INSERT INTO test_sessions(athlete_id,test_date,test_type,project_code,project_status,protocol)
    VALUES(?,?,'汇总测试样例',?,'confirmed',?)
  `);
  const insertMetric = db.prepare(`
    INSERT INTO test_measurements(test_session_id,metric_code,value_num,unit,source)
    VALUES(?,'squat_kg',75,?,?)
  `);
  const sessionIds: Array<number | bigint> = [];
  try {
    for (const [athleteId, project, protocol, unit, source] of [
      [701, 'ROWING', '标准一', 'kg', 'file_import'],
      [crossAthlete.lastInsertRowid, 'VOLLEYBALL', '标准一', 'kg', 'file_import'],
      [701, 'ROWING', '标准二', 'lb', 'file_import'],
      [701, 'ROWING', '手工样例', 'kg', 'manual'],
      [hiddenAthlete.lastInsertRowid, 'ROWING', '仅乙队', 'kg', 'file_import'],
    ] as const) {
      const sessionId = insertSession.run(athleteId, `2026-11-0${sessionIds.length + 1}`, project, protocol).lastInsertRowid;
      sessionIds.push(sessionId);
      insertMetric.run(sessionId, unit, source);
    }
    const response = await fetch(`${base}/api/data-management/imported-tests`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(200);
    const { items } = await response.json() as { items: Array<{ testType: string }> };
    expect(items.filter((item) => item.testType === '汇总测试样例')).toEqual([
      expect.objectContaining({ metricCode: 'squat_kg', protocol: '标准一', unit: 'kg', measurementCount: 2 }),
      expect.objectContaining({ metricCode: 'squat_kg', protocol: '标准二', unit: 'lb', measurementCount: 1 }),
    ]);
  } finally {
    for (const id of sessionIds) {
      db.prepare('DELETE FROM test_measurements WHERE test_session_id=?').run(id);
      db.prepare('DELETE FROM test_sessions WHERE id=?').run(id);
    }
    db.prepare('DELETE FROM athletes WHERE id IN (?,?)').run(hiddenAthlete.lastInsertRowid, crossAthlete.lastInsertRowid);
    db.prepare('DELETE FROM project_teams WHERE id=?').run(crossTeam.lastInsertRowid);
    db.exec("DELETE FROM user_team_permissions WHERE user_id=701 AND project='VOLLEYBALL'; DELETE FROM user_project_permissions WHERE user_id=701 AND project='VOLLEYBALL'");
  }
});

it('每日训练可下载原模板，经统一导入后在授权项目和队伍中查看明细', async () => {
  const headers = { authorization: `Bearer ${token}` };
  const path = '/api/data-import/template?kind=daily-training&project=ROWING&team=';
  expect((await fetch(`${base}${path}HTTP甲队`)).status).toBe(401);
  expect((await fetch(`${base}${path}HTTP乙队`, { headers })).status).toBe(403);
  const response = await fetch(`${base}${path}HTTP甲队`, { headers });
  expect(response.status).toBe(200);
  const buffer = await response.arrayBuffer();
  expect(Buffer.from(buffer)).toEqual(readFileSync('public/templates/每日训练模板.xlsx'));
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet('每日训练')!;
  sheet.getCell('A4').value = '虚构队员';
  ['2025-11-26', '虚构训练动作', 42.5, 'kg', 8, 4, 15, 7].forEach((value, index) => {
    sheet.getRow(4).getCell(index + 3).value = value;
  });
  sheet.getCell('A5').value = '虚构队员';
  sheet.getCell('C5').value = '2025-11-26';
  sheet.getCell('D5').value = '仅填写训练内容';
  const form = new FormData();
  form.append('file', new Blob([await workbook.xlsx.writeBuffer()]), '每日训练模板.xlsx');
  form.append('project', 'ROWING');
  form.append('team', 'HTTP甲队');
  const preview = await request('/analyze', 'POST', form);
  expect(preview.status, JSON.stringify(preview.body)).toBe(200);
  const batch = preview.body.batch!;
  expect(batch.items).toHaveLength(2);
  const result = await request(`/batches/${batch.id}/commit`, 'POST', {});
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  const teamId = db.prepare('SELECT team_id AS id FROM athletes WHERE id=701').get()?.id;
  const query = new URLSearchParams({ project: 'ROWING', teamId: String(teamId), from: '2025-11-26', to: '2025-11-26' });
  const details = await fetch(`${base}/api/athletes/701/custom-training-details?${query}`, { headers });
  expect(details.status).toBe(200);
  expect(await details.json()).toMatchObject({ rows: expect.arrayContaining([
    { template: '每日训练', session: '虚构训练动作', field: '强度', unit: 'kg', value: 42.5 },
  ].map(row => expect.objectContaining(row))) });
  const rosterResponse = await fetch(`${base}/api/daily-training?${query}`, { headers });
  expect(rosterResponse.status).toBe(200);
  expect(await rosterResponse.json()).toMatchObject({ athletes: expect.arrayContaining([
    expect.objectContaining({ id: 701, recordCount: 2, trainingDays: 1, durationMin: 15 }),
  ]) });
  query.set('athleteId', '701');
  const recordsResponse = await fetch(`${base}/api/daily-training?${query}`, { headers });
  expect(recordsResponse.status).toBe(200);
  expect(await recordsResponse.json()).toMatchObject({ rows: [
    expect.objectContaining({ projectName: '仅填写训练内容', durationMin: null, intensity: null, pre: null }),
    expect.objectContaining({ projectName: '虚构训练动作', date: '2025-11-26',
      intensity: 42.5, intensityUnit: 'kg', repetitions: 8, sets: 4, durationMin: 15, rpe: 7, pre: null }),
  ] });
  const overview = await fetch(`${base}/api/athletes/701/overview?project=ROWING&from=2025-11-26&to=2025-11-26`, { headers });
  expect(overview.status).toBe(200);
  expect(await overview.json()).toMatchObject({ overview: { records: expect.arrayContaining([
    expect.objectContaining({ content: '虚构训练动作', durationMin: 15, rpe: 7, srpe: 105 }),
  ]) } });
  const otherTeam = db.prepare("SELECT id FROM project_teams WHERE name='HTTP乙队'").get()?.id;
  query.set('teamId', String(otherTeam));
  expect((await fetch(`${base}/api/daily-training?${query}`, { headers })).status).toBe(403);
  query.delete('athleteId');
  expect((await fetch(`${base}/api/daily-training?${query}`, { headers })).status).toBe(403);
  expect((await fetch(`${base}/api/athletes/701/custom-training-details?${query}`, { headers })).status).toBe(403);
});

it('每日训练视图纳入历史训练课次和力量组次，并遵守导入队伍归属', async () => {
  const legacy = await upload([
    ['姓名', '日期', '训练内容', '时长分钟', '距离千米', 'RPE'],
    ['虚构队员', '2025-11-22', '历史耐力训练', 36, 8.6, 6],
  ], '训练课次');
  expect((await request(`/batches/${legacy.id}/commit`, 'POST', {})).status).toBe(200);
  const strength = await upload([
    ['姓名', '日期', '课次名称', '动作', '实际次数', '实际重量kg', '组序'],
    ['虚构队员', '2025-11-23', '历史力量课', '深蹲', 8, 0, 1],
  ], '力量训练组次', 'HTTP甲队');
  expect((await request(`/batches/${strength.id}/commit`, 'POST', {})).status).toBe(200);

  const teamId = db.prepare('SELECT team_id AS id FROM athletes WHERE id=701').get()?.id;
  const headers = { authorization: `Bearer ${token}` };
  const query = new URLSearchParams({ project: 'ROWING', teamId: String(teamId), from: '2025-11-22', to: '2025-11-23' });
  const read = async () => {
    const response = await fetch(`${base}/api/daily-training?${query}`, { headers });
    expect(response.status).toBe(200);
    return response.json();
  };
  expect(await read()).toMatchObject({ athletes: expect.arrayContaining([
    expect.objectContaining({ id: 701, recordCount: 2, trainingDays: 2, durationMin: 36 }),
  ]) });
  query.set('athleteId', '701');
  expect(await read()).toMatchObject({ rows: expect.arrayContaining([
    expect.objectContaining({ projectName: '历史耐力训练', durationMin: 36, distanceKm: 8.6, rpe: 6, pre: null }),
    expect.objectContaining({ projectName: '深蹲', intensity: 0, intensityUnit: 'kg', repetitions: 8, sets: 1 }),
  ]) });
  const otherTeam = db.prepare("SELECT id FROM project_teams WHERE name='HTTP乙队'").get()?.id;
  db.prepare("UPDATE data_import_batches SET summary_json=json_set(summary_json,'$.teamId',?) WHERE id=?")
    .run(Number(otherTeam), legacy.id);
  const after = await read() as { rows: Array<{ projectName: string }> };
  expect(after.rows.map(row => row.projectName)).not.toContain('历史耐力训练');
});

it('项目改名保存映射，历史训练和测试按标准名展示并保留同日两条实测', async () => {
  const headers = { authorization: `Bearer ${token}` };
  const training = await upload([
    ['姓名', '日期', '课次序号', '训练内容', '时长分钟'],
    ['虚构队员', '2025-10-13', 1, '目录训练', 12],
    ['虚构队员', '2025-10-13', 2, '目录训练（kg）', 15],
  ], '训练课次', 'HTTP甲队');
  expect((await request(`/batches/${training.id}/commit`, 'POST', {})).status).toBe(200);
  const testHeaders = [...BASIC_DOWNLOAD_SHEETS[1][1]];
  const tests = await upload([
    testHeaders,
    ['虚构队员', '2025-10-13', '目录冲刺', '用时', '站立式', 5.1, 's'],
    ['虚构队员', '2025-10-13', '目录冲刺（秒）', '用时', '站立式', 5.3, 's'],
    ['虚构队员', '2025-10-13', '目录冲刺（秒）', '用时', '行进式', 4.3, 's'],
    ['虚构队员', '2025-10-13', '目录冲刺（分钟）', '用时', '站立式', 0.1, 'min'],
    ['虚构队员', '2025-10-13', '目录冲刺测试', '用时', '站立式', 9, 's'],
  ], BASIC_TEST_SHEET, 'HTTP甲队');
  expect((await request(`/batches/${tests.id}/commit`, 'POST', {})).status).toBe(200);
  const catalogPath = `${base}/api/data-management/project-catalog`;
  const save = (kind: string, source: string, target: string) => fetch(`${catalogPath}/mappings`, {
    method: 'PUT',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ kind, source, target }),
  });
  expect((await save('training', '目录训练（kg）', '目录训练')).status).toBe(403);
  db.exec("UPDATE users SET role='TD' WHERE id=701");
  try {
    expect((await save('training', '目录训练（kg）', '目录训练')).status).toBe(200);
    expect((await save('test', '目录冲刺（秒）', '目录冲刺')).status).toBe(200);
    expect((await save('test', '目录冲刺（分钟）', '目录冲刺')).status).toBe(200);
    expect((await save('training', '目录训练', '目录训练（kg）')).status).toBe(409);
    const catalog = await fetch(catalogPath, { headers });
    expect(catalog.status).toBe(200);
    expect(await catalog.json()).toMatchObject({
      projects: expect.arrayContaining([
        expect.objectContaining({ kind: 'training', name: '目录训练', recordCount: 2 }),
        expect.objectContaining({ kind: 'test', name: '目录冲刺', recordCount: 4 }),
        expect.objectContaining({ kind: 'test', name: '目录冲刺测试', recordCount: 1 }),
        expect.objectContaining({ kind: 'training', name: '力量训练' }),
      ]),
      mappings: expect.arrayContaining([{ kind: 'test', source: '目录冲刺（秒）', target: '目录冲刺' }]),
    });
    const teamId = db.prepare('SELECT team_id AS id FROM athletes WHERE id=701').get()?.id;
    const scope = new URLSearchParams({ project: 'ROWING', teamId: String(teamId), from: '2025-10-13', to: '2025-10-13' });
    const trend = await fetch(`${base}/api/athletes/701/custom-test-trend?${scope}`, { headers });
    const data = await trend.json() as import('../../shared/custom-test-trend.ts').CustomTestTrend;
    expect(data.metrics.filter(item => item.projectName === '目录冲刺')).toHaveLength(3);
    const series = data.metrics.find(item => item.projectName === '目录冲刺' && item.protocol === '站立式' && item.unit === 's')!;
    scope.set('seriesKey', series.seriesKey!);
    const points = await fetch(`${base}/api/athletes/701/custom-test-trend?${scope}`, { headers });
    expect(await points.json()).toMatchObject({ points: [
      { date: '2025-10-13', value: 5.1 }, { date: '2025-10-13', value: 5.3 },
    ] });
    scope.delete('seriesKey');
    scope.set('athleteId', '701');
    const daily = await fetch(`${base}/api/daily-training?${scope}`, { headers });
    expect(await daily.json()).toMatchObject({ rows: [
      expect.objectContaining({ projectName: '目录训练', durationMin: 15 }),
      expect.objectContaining({ projectName: '目录训练', durationMin: 12 }),
    ] });
    expect(db.prepare("SELECT content FROM training_sessions WHERE content='目录训练（kg）'").get()).toBeDefined();

    const later = await upload([
      testHeaders,
      ['虚构队员', '2025-10-14', '目录冲刺（秒）', '用时', '站立式', 5.2, 's'],
    ], BASIC_TEST_SHEET, 'HTTP甲队');
    expect(later.errorCount).toBe(0);
    expect(later.items[0]).toMatchObject({ standardProjectName: '目录冲刺' });
    expect((await request(`/batches/${later.id}/commit`, 'POST', {})).status).toBe(200);
    scope.delete('athleteId');
    scope.set('seriesKey', series.seriesKey!);
    scope.set('to', '2025-10-14');
    const laterSeries = await fetch(`${base}/api/athletes/701/custom-test-trend?${scope}`, { headers });
    expect(await laterSeries.json()).toMatchObject({ points: expect.arrayContaining([{ date: '2025-10-14', value: 5.2 }]) });
    expect((await save('test', '目录冲刺（秒）', '目录冲刺修订')).status).toBe(200);
    scope.delete('seriesKey');
    const changedSeries = await fetch(`${base}/api/athletes/701/custom-test-trend?${scope}`, { headers });
    expect(await changedSeries.json()).toMatchObject({ metrics: expect.arrayContaining([
      expect.objectContaining({ projectName: '目录冲刺修订', protocol: '站立式' }),
      expect.objectContaining({ projectName: '目录冲刺', protocol: '站立式' }),
    ]) });

    expect((await save('training', '目录训练（kg）', '目录训练修订')).status).toBe(200);
    scope.set('athleteId', '701');
    const refreshed = await fetch(`${base}/api/daily-training?${scope}`, { headers });
    expect(await refreshed.json()).toMatchObject({ rows: [
      expect.objectContaining({ projectName: '目录训练修订' }), expect.objectContaining({ projectName: '目录训练' }),
    ] });
  } finally {
    db.exec("UPDATE users SET role='REG' WHERE id=701");
  }
});

it('项目编辑保存指标单位、协议和版本，新导入使用新定义并保留历史实测', async () => {
  const name = '目录编辑专项';
  const testHeaders = [...BASIC_DOWNLOAD_SHEETS[1][1]];
  const before = await upload([
    testHeaders, ['虚构队员', '2025-10-16', name, '用时', '手计时', 4.5, 's'],
  ], BASIC_TEST_SHEET, 'HTTP甲队');
  expect((await request(`/batches/${before.id}/commit`, 'POST', {})).status).toBe(200);
  const path = `${base}/api/data-management/project-catalog`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const settings = {
    kind: 'test', source: name, name: '目录编辑冲刺',
    fields: [{ source: '用时', name: '冲刺用时', unit: 'ms', protocol: '光电门', version: '2' }],
  };
  const edit = () => fetch(`${path}/projects`, { method: 'PUT', headers, body: JSON.stringify(settings) });
  expect((await edit()).status).toBe(403);
  db.exec("UPDATE users SET role='TD' WHERE id=701");
  try {
    const saved = await edit();
    expect(saved.status, await saved.text()).toBe(200);
    const catalog = await fetch(path, { headers });
    expect(await catalog.json()).toMatchObject({ settings: expect.arrayContaining([
      { kind: settings.kind, name: settings.name, fields: settings.fields },
    ]) });
    const after = await upload([
      testHeaders, ['虚构队员', '2025-10-17', name, '用时', '', 4300, ''],
    ], BASIC_TEST_SHEET, 'HTTP甲队');
    expect(after.errorCount, JSON.stringify(after.items.map(item => item.messages))).toBe(0);
    expect((await request(`/batches/${after.id}/commit`, 'POST', {})).status).toBe(200);
    expect(db.prepare(`SELECT m.unit, s.protocol, s.protocol_version AS version, m.value_num AS value
      FROM test_measurements m JOIN test_sessions s ON s.id=m.test_session_id
      WHERE m.data_import_batch_id IN (?,?) ORDER BY s.test_date`).all(before.id, after.id)).toEqual([
      { unit: 's', protocol: '手计时', version: '', value: 4.5 },
      { unit: 'ms', protocol: '光电门', version: '2', value: 4300 },
    ]);
  } finally {
    db.exec("UPDATE users SET role='REG' WHERE id=701");
  }
});

it('每日训练项目设置提供强度单位并保留每次导入使用的协议版本', async () => {
  const name = '目录编辑力量';
  const headers = ['姓名', '录入检查', '训练日期', '训练内容', '强度（数值）', '强度单位', '次数', '组数', '时长（分钟）', 'PRE'];
  const addSession = (date: string, amount: number, unit: string) =>
    upload([headers, [], [], ['虚构队员', null, date, name, amount, unit]], '每日训练', 'HTTP甲队');
  const before = await addSession('2025-10-18', 50, 'kg');
  expect((await request(`/batches/${before.id}/commit`, 'POST', {})).status).toBe(200);
  const field = { source: '强度', name: '实测重量', unit: 'kg', protocol: '杠铃盘标重', version: '3' };
  const auth = { authorization: `Bearer ${token}` };
  db.exec("UPDATE users SET role='TD' WHERE id=701");
  try {
    const save = await fetch(`${base}/api/data-management/project-catalog/projects`, {
      method: 'PUT', headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'training', source: name, name, fields: [field] }),
    });
    expect(save.status, await save.text()).toBe(200);
    const after = await addSession('2025-10-19', 60, '');
    expect(after.errorCount, JSON.stringify(after.items)).toBe(0);
    expect((await request(`/batches/${after.id}/commit`, 'POST', {})).status).toBe(200);
    const teamId = db.prepare('SELECT team_id AS id FROM athletes WHERE id=701').get()?.id;
    const scope = new URLSearchParams({ project: 'ROWING', teamId: String(teamId), athleteId: '701',
      from: '2025-10-18', to: '2025-10-19' });
    const data = await fetch(`${base}/api/daily-training?${scope}`, { headers: auth });
    expect(data.status).toBe(200);
    const { rows } = await data.json() as import('../../shared/daily-training.ts').DailyTrainingData;
    expect(rows).toMatchObject([
      { projectName: name, intensity: 60, intensityUnit: 'kg', fields: [field] },
      { projectName: name, intensity: 50, intensityUnit: 'kg' },
    ]);
    expect(rows[1].fields).toBeUndefined();
  } finally {
    db.exec("UPDATE users SET role='REG' WHERE id=701");
  }
});

it('动作维护限制角色，停用和更名保留原始编码', async () => {
  const update = (name: string, create: boolean, auth: string, active = true) => fetch(base+'/api/data-management/exercises/P0_HTTP_TEST',{
    method:'PUT', headers:{authorization:'Bearer '+auth,'content-type':'application/json'},
    body:JSON.stringify({name,category:'基础力量',bodyPosition:'上肢',parameters:['sets','reps','load'],unit:'kg',active,create}),
  });
  expect((await update('接口测试动作',true,token)).status).toBe(403);
  db.exec("UPDATE users SET role='DMD' WHERE id=702");
  try {
    expect((await update('接口测试动作',true,otherToken)).status).toBe(200);
    expect((await update('更名动作',true,otherToken)).status).toBe(409);
    expect((await update('更名动作',false,otherToken,false)).status).toBe(200);
    expect(db.prepare("SELECT exercise_name,active FROM exercise_definitions WHERE exercise_code='P0_HTTP_TEST'").get())
      .toEqual({exercise_name:'更名动作',active:0});
    expect(db.prepare("SELECT name FROM exercise_name_history WHERE exercise_code='P0_HTTP_TEST'").get()?.name).toBe('接口测试动作');
  } finally { db.exec("UPDATE users SET role='REG' WHERE id=702"); }
});

it('指标字典沿用管理权限，支持新增定义并保护已引用的标准单位', async () => {
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const url = `${base}/api/data-management/metrics/spec_fixture_metric`;
  const body = { create: true, label: '虚构标准测试指标', unit: 'kg', domain: 'fitness',
    direction: 'higher_better', active: true, projects: ['ROWING'], valueKind: 'number', maximum: 100 };
  expect((await fetch(url, { method: 'PUT', headers, body: JSON.stringify(body) })).status).toBe(403);

  db.prepare("INSERT INTO users (id,username,password_hash,display_name,role) VALUES (794,'spec-fixture-794','test','虚构管理者','TD')").run();
  const { jwtSecret } = await import('../core/auth.ts');
  const adminHeaders = { ...headers, Authorization: `Bearer ${jwt.sign({ id: 794, sessionVersion: 1 }, jwtSecret)}` };
  const put = (code: string, input: object) => fetch(`${base}/api/data-management/metrics/${code}`, {
    method: 'PUT', headers: adminHeaders, body: JSON.stringify(input),
  });
  expect((await put('spec_fixture_metric', body)).status).toBe(200);
  expect((await put('spec_fixture_duplicate', body)).status).toBe(409);
  const dictionary = await (await fetch(`${base}/api/data-management/metrics`, { headers })).json();
  expect(dictionary).toMatchObject({ metrics: expect.arrayContaining([expect.objectContaining({ code: 'spec_fixture_metric',
    projects: ['ROWING'], maximum: 100, valueKind: 'number' })]) });

  db.prepare('INSERT INTO test_template_projects(project,codes_json) VALUES (?,?)').run('ATHLETICS', '["spec_fixture_metric"]');
  try {
    expect((await put('spec_fixture_metric', { ...body, create: false, unit: 'lb' })).status).toBe(409);
  } finally {
    db.prepare("DELETE FROM test_template_projects WHERE project='ATHLETICS'").run();
  }
  const saveAlias = await fetch(`${base}/api/data-management/metric-aliases`, {
    method: 'PUT', headers: adminHeaders, body: JSON.stringify({ alias: '虚构外部读数', metricCode: 'spec_fixture_metric', project: 'ROWING' }),
  });
  expect(saveAlias.status).toBe(200);
  const template = await fetch(`${base}/api/data-import/template?kind=test&project=ROWING&team=HTTP甲队`, { headers });
  expect(template.status).toBe(200);
  const file = new ExcelJS.Workbook();
  await file.xlsx.load(await template.arrayBuffer());
  const sheet = file.getWorksheet('其他测试')!;
  // 沿用「其他测试」历史版支持的单位列，模拟外部 Excel 以磅填写。
  sheet.getRow(3).getCell(sheet.getRow(3).cellCount + 1).value = '单位';
  const columns = sheet.getRow(3).values as ExcelJS.CellValue[];
  expect(file.getWorksheet('数据字典')?.getSheetValues().flat().join(' ')).toContain('虚构标准测试指标');
  const addRow = (index: number, date: string, metric: string, value: number) => {
    const values: Record<string, ExcelJS.CellValue> = { 系统运动员编号: formatAthleteNumber(701), 姓名: '虚构队员', 测试日期: date, 指标名称: metric, 数值: value, 单位: 'lb' };
    for (const [column, label] of columns.entries()) if (typeof label === 'string' && templateHeaderKey(label) in values)
      sheet.getRow(index).getCell(column).value = values[templateHeaderKey(label)];
  };
  addRow(4, '2025-02-01', '虚构外部读数', 100);
  addRow(5, '2025-02-02', '虚构外部读数', 300);
  addRow(6, '2025-02-03', '无法匹配的虚构外部读数', 30);
  const form = new FormData();
  form.set('project', 'ROWING');
  form.set('team', 'HTTP甲队');
  form.set('file', new Blob([await file.xlsx.writeBuffer()]), '指标字典定向测试.xlsx');
  const analyzed = await request('/analyze', 'POST', form);
  expect(analyzed.status, JSON.stringify(analyzed.body)).toBe(200);
  const batch = analyzed.body.batch!;
  const valid = batch.items.find(item => item.eventDate === '2025-02-01');
  const warning = batch.items.find(item => item.eventDate === '2025-02-02');
  const unknown = batch.items.find(item => item.eventDate === '2025-02-03')!;
  expect(valid).toMatchObject({ athleteId: 701, metricCode: 'spec_fixture_metric', metricLabel: '虚构标准测试指标', unit: 'kg', valueNum: 45.359237,
    payload: { sourceMetricName: '虚构外部读数', sourceMeasurement: { sourceUnit: 'lb', standardUnit: 'kg' } } });
  expect(warning?.messages.join('')).toContain('超出建议复核范围');
  expect(unknown.messages.join('')).toContain('未识别测试项目');
  const scoped = `${base}/api/data-management/metrics?project=`;
  expect((await fetch(`${scoped}CANOE_SPRINT`, { headers })).status).toBe(403);
  const scopedResult = await (await fetch(`${scoped}ROWING`, { headers })).json();
  expect(scopedResult).toMatchObject({ mappingIssues: expect.arrayContaining([expect.objectContaining({ field: '无法匹配的虚构外部读数' })]) });
  const otherResult = await (await fetch(`${scoped}ROWING`, { headers: { Authorization: `Bearer ${otherToken}` } })).json();
  expect(otherResult).toMatchObject({ mappingIssues: expect.not.arrayContaining([expect.objectContaining({ field: '无法匹配的虚构外部读数' })]) });
  expect((await request(`/batches/${batch.id}/commit`, 'POST', {})).status).toBe(400);
  expect((await request(`/batches/${batch.id}/items`, 'PUT', { corrections: [{ id: unknown.id, resolution: 'skip' }] })).status).toBe(200);
  const committed = await request(`/batches/${batch.id}/commit`, 'POST', {});
  expect(committed.status, JSON.stringify(committed.body)).toBe(200);
  expect(db.prepare(`SELECT value_num AS value, unit FROM test_measurements WHERE metric_code='spec_fixture_metric' ORDER BY value_num LIMIT 1`).get())
    .toMatchObject({ value: 45.359237, unit: 'kg' });
  const references = await (await fetch(`${scoped}ROWING`, { headers })).json();
  expect(references).toMatchObject({ references: { spec_fixture_metric: { measurements: 2 } } });
  const standards = await fetch(`${base}/api/data-management/standards?project=ROWING`, { headers });
  expect(standards.status).toBe(200);
  expect(await standards.json()).toMatchObject({ evaluations: expect.arrayContaining([
    expect.objectContaining({ type: '测功仪能力等级' }),
  ]) });

  expect((await put('spec_fixture_metric', { ...body, create: false, direction: 'lower_better' })).status).toBe(409);
  expect((await put('spec_fixture_metric', { ...body, create: false, active: false })).status).toBe(200);
});


it('评价标准区分估算草案和正式用途，并沿用体能参考值的项目权限与修订保护', async () => {
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const url = `${base}/api/data-management/standards?project=ROWING`;
  const reference = db.prepare(`SELECT id,revision,value_num AS value FROM radar_reference_values
    WHERE project='ROWING' AND radar_kind='physical' AND review_status='draft' AND source_type='estimated' LIMIT 1`)
    .get() as { id: number; revision: number; value: number };
  const find = async () => {
    const response = await fetch(url, { headers });
    expect(response.status).toBe(200);
    const result = await response.json() as { evaluations: import('../../shared/data-management.ts').EvaluationStandard[] };
    return result.evaluations.find(item => item.key === `radar-${reference.id}`);
  };
  expect(await find()).toMatchObject({
    type: '体能参考值', status: '仅供参考', review: '未审核草案',
    editableValue: { id: reference.id, revision: reference.revision, value: reference.value },
  });
  const edit = (project: string) => fetch(`${base}/api/physical-champion/model-values`, {
    method: 'PUT', headers,
    body: JSON.stringify({ project, values: [{ id: reference.id, expectedRevision: reference.revision, value: reference.value + 1 }] }),
  });
  expect((await edit('CANOE_SPRINT')).status).toBe(403);
  expect((await edit('ROWING')).status).toBe(200);
  expect((await edit('ROWING')).status).toBe(409);
  expect(await find()).toMatchObject({
    status: '仅供参考', review: '未审核草案',
    editableValue: { revision: reference.revision + 1, value: reference.value + 1 },
  });
  db.prepare(`UPDATE radar_reference_values SET review_status='reviewed',
    source_type='public_reference',source_nature='official_research' WHERE id=?`).run(reference.id);
  const official = await find();
  expect(official).toMatchObject({ status: '可正式对标', review: '已审核' });
  expect(official?.editableValue).toBeUndefined();

  db.exec(`INSERT INTO users(id,username,password_hash,display_name,role) VALUES
    (797,'reference-spec-admin','test','虚构管理员','DMD');
    INSERT INTO user_area_permissions(user_id,area_level,granted_by) VALUES (797,'national',797);
    INSERT INTO user_project_permissions(user_id,project,granted_by) VALUES (797,'*',797);
    INSERT INTO user_team_permissions(user_id,project,team,granted_by) VALUES (797,'*','*',797);`);
  const { jwtSecret } = await import('../core/auth.ts');
  const globalHeaders = { ...headers, Authorization: `Bearer ${jwt.sign({ id: 797, sessionVersion: 1 }, jwtSecret)}` };
  const managed = await fetch(url, { headers: globalHeaders });
  expect(managed.status).toBe(200);
  const directory = await managed.json() as { canManagePhysical: boolean; evaluations: import('../../shared/data-management.ts').EvaluationStandard[] };
  expect(directory.canManagePhysical).toBe(true);
  const formal = directory.evaluations.find(item => item.key === `radar-${reference.id}`);
  expect(formal?.versionEditor).toMatchObject({ id: reference.id, revision: reference.revision + 1 });
  expect(formal?.disableTarget?.id).toBe(reference.id);

});


it('真实队伍模板支持独立左右侧、单侧缺测、原始试次和最佳值趋势', async () => {
  const { jwtSecret } = await import('../core/auth.ts');
  db.exec(`INSERT INTO users(id,username,password_hash,display_name,role) VALUES
    (796,'measurement-spec-admin','test','虚构管理员','TD')`);
  const adminHeaders = { authorization: `Bearer ${jwt.sign({ id: 796, sessionVersion: 1 }, jwtSecret)}`,
    'content-type': 'application/json' };
  const code = 'spec_grip_v2';
  const definition = { create: true, label: '虚构左右握力', unit: 'kg', projects: ['ROWING'],
    protocol: '专项虚构握力', measurementMode: 'left_right', trialMode: 'best', displayPrecision: 2, direction: 'higher_better' };
  const created = await fetch(`${base}/api/data-management/metrics/${code}`, {
    method: 'PUT', headers: adminHeaders, body: JSON.stringify(definition),
  });
  expect(created.status, await created.text()).toBe(200);
  const scope = 'project=ROWING&team=HTTP甲队';
  const path = `${base}/current/api/data-import/test-template`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const config = await fetch(`${path}/config?${scope}`, {
    method: 'PUT', headers, body: JSON.stringify({ action: 'team', codes: [code] }),
  });
  expect(config.status, await config.text()).toBe(200);
  const downloaded = await fetch(`${path}/download?${scope}`, { headers });
  expect(downloaded.status).toBe(200);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await downloaded.arrayBuffer());
  const sheet = book.getWorksheet('运动员测试成绩')!;
  expect(sheet.getColumn(1).hidden).toBe(true);
  expect(sheet.getRow(1).values).toEqual(expect.arrayContaining(['试次序号', '左侧虚构左右握力（kg）\n体能测试', '右侧虚构左右握力（kg）\n体能测试']));
  const first = sheet.getRows(2, sheet.rowCount - 1)!.find(row => row.getCell(1).value === formatAthleteNumber(701))!;
  first.getCell(4).value = '2026-08-15';
  first.getCell(6).value = 42.123;
  expect(sheet.getColumn(6).numFmt).toBe('0.00');
  sheet.addRow([formatAthleteNumber(701), '虚构队员', 'HTTP甲队', '2026-08-16', 1, 44, 45]);
  sheet.addRow([formatAthleteNumber(701), '虚构队员', 'HTTP甲队', '2026-08-16', 2, 48, 43]);
  const form = new FormData();
  form.set('project', 'ROWING');
  form.set('team', 'HTTP甲队');
  form.set('file', new Blob([await book.xlsx.writeBuffer()]), '左右握力定向测试.xlsx');
  const preview = await request('/analyze', 'POST', form);
  expect(preview.status, JSON.stringify(preview.body)).toBe(200);
  expect(preview.body.batch?.errorCount).toBe(0);
  const committed = await request(`/batches/${preview.body.batch!.id}/commit`, 'POST', {});
  expect(committed.status, JSON.stringify(committed.body)).toBe(200);
  expect(db.prepare(`SELECT s.test_date AS date,s.attempt_order AS attempt,m.side,m.value_num AS value FROM test_measurements m
    JOIN test_sessions s ON s.id=m.test_session_id WHERE m.metric_code=? ORDER BY date,attempt,m.side`).all(code)).toEqual([
    { date: '2026-08-15', attempt: 1, side: 'left', value: 42.123 },
    { date: '2026-08-16', attempt: 1, side: 'left', value: 44 },
    { date: '2026-08-16', attempt: 1, side: 'right', value: 45 },
    { date: '2026-08-16', attempt: 2, side: 'left', value: 48 },
    { date: '2026-08-16', attempt: 2, side: 'right', value: 43 },
  ]);
  const teamId = db.prepare("SELECT id FROM project_teams WHERE name='HTTP甲队'").get()?.id;
  const trendQuery = new URLSearchParams({ project: 'ROWING', teamId: String(teamId), from: '2026-08-15', to: '2026-08-16', metricCode: code });
  const trendPath = `${base}/api/athletes/701/custom-test-trend`;
  const response = await fetch(`${trendPath}?${trendQuery}`, { headers });
  expect(response.status).toBe(200);
  const trend = await response.json() as import('../../shared/custom-test-trend.ts').CustomTestTrend;
  const right = trend.metrics.find(metric => metric.code === code && metric.side === 'right');
  expect(trend.metrics.find(metric => metric.code === code && metric.side === 'left')).toMatchObject({ label: '虚构左右握力 · 左侧', trialMode: 'best' });
  expect(right).toMatchObject({ label: '虚构左右握力 · 右侧', trialMode: 'best' });
  trendQuery.set('seriesKey', right!.seriesKey!);
  const selected = await fetch(`${trendPath}?${trendQuery}`, { headers });
  expect(await selected.json()).toMatchObject({
    points: [{ date: '2026-08-16', value: 45 }],
    rawPoints: [{ date: '2026-08-16', value: 45, attempt: 1 }, { date: '2026-08-16', value: 43, attempt: 2 }],
  });

  const revisedCode = 'spec_grip_bilateral_v2';
  const version = await fetch(`${base}/api/data-management/metrics/${revisedCode}`, {
    method: 'PUT', headers: adminHeaders,
    body: JSON.stringify({ ...definition, previousCode: code, measurementMode: 'bilateral', trialMode: 'average' }),
  });
  expect(version.status, await version.text()).toBe(200);
  const previous = db.prepare('SELECT previous_code AS previous,version,measurement_mode AS mode FROM test_template_metric_details WHERE metric_code=?').get(revisedCode);
  expect(previous).toEqual({ previous: code, version: 2, mode: 'bilateral' });
  const fresh = await fetch(`${path}/download?${scope}`, {
    method: 'POST', headers, body: JSON.stringify({ codes: [revisedCode], saveTeam: false }),
  });
  expect(fresh.status).toBe(200);
  const revisedBook = new ExcelJS.Workbook();
  await revisedBook.xlsx.load(await fresh.arrayBuffer());
  const revisedSheet = revisedBook.getWorksheet('运动员测试成绩')!;
  expect((revisedSheet.getRow(1).values as unknown[]).slice(5)).toEqual(['试次序号', '双侧虚构左右握力（kg）\n体能测试']);
  revisedSheet.addRow([formatAthleteNumber(701), '虚构队员', 'HTTP甲队', '2026-08-16', 1, 6]);
  revisedSheet.addRow([formatAthleteNumber(701), '虚构队员', 'HTTP甲队', '2026-08-16', 2, 10]);
  const revisedForm = new FormData();
  revisedForm.set('project', 'ROWING');
  revisedForm.set('team', 'HTTP甲队');
  revisedForm.set('file', new Blob([await revisedBook.xlsx.writeBuffer()]), '双侧独立测量定向测试.xlsx');
  const revisedPreview = await request('/analyze', 'POST', revisedForm);
  expect(revisedPreview.status, JSON.stringify(revisedPreview.body)).toBe(200);
  const revisedCommit = await request(`/batches/${revisedPreview.body.batch!.id}/commit`, 'POST', {});
  expect(revisedCommit.status, JSON.stringify(revisedCommit.body)).toBe(200);
  trendQuery.delete('seriesKey');
  trendQuery.set('metricCode', revisedCode);
  const average = await fetch(`${trendPath}?${trendQuery}`, { headers });
  expect(await average.json()).toMatchObject({
    metrics: expect.arrayContaining([expect.objectContaining({ code: revisedCode, side: 'bilateral', trialMode: 'average' })]),
    points: [{ date: '2026-08-16', value: 8 }],
    rawPoints: [{ date: '2026-08-16', value: 6, attempt: 1 }, { date: '2026-08-16', value: 10, attempt: 2 }],
  });

});

it('评价标准可在有数据的授权项目继续读取，空项目保持空目录', async () => {
  const headers = { authorization: `Bearer ${token}` };
  const get = (project: string) => fetch(`${base}/api/data-management/standards?project=${project}`, { headers });
  const rowing = await get('ROWING');
  expect(rowing.status).toBe(200);
  expect(await rowing.json()).toMatchObject({ evaluations: expect.arrayContaining([
    expect.objectContaining({ type: '体能参考值' }),
  ]) });
  expect((await get('ATHLETICS')).status).toBe(403);

  db.exec(`
    INSERT INTO project_teams(project,name) VALUES ('ATHLETICS','评价标准测试队');
    INSERT INTO user_project_permissions(user_id,project,granted_by) VALUES (701,'ATHLETICS',701);
    INSERT INTO user_team_permissions(user_id,project,team,granted_by) VALUES (701,'ATHLETICS','评价标准测试队',701);
  `);
  const empty = await get('ATHLETICS');
  expect(empty.status).toBe(200);
  expect(await empty.json()).toMatchObject({ evaluations: [] });
  const originalProject = await get('ROWING');
  expect(await originalProject.json()).toMatchObject({ evaluations: expect.arrayContaining([
    expect.objectContaining({ type: '体能参考值' }),
  ]) });
});

it('管理员在本队一次创建单项、左右侧及多指标测试，模板使用新配置并保留下载历史', async () => {
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const path = `${base}/current/api/data-import/test-template`;
  const call = (suffix: string, team = 'HTTP甲队', method = 'GET', input?: unknown) =>
    fetch(`${path}${suffix}?${new URLSearchParams({ project: 'ROWING', team })}`, {
      method, headers, ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    });
  const field = (label: string, unit: string, measurementMode = 'single') => ({
    definition: { label, unit, direction: 'higher_better', measurementMode, protocol: '', minimum: null, maximum: null },
  });
  const input = (name: string, fields: unknown[], aliases: string[] = []) => ({ name, category: 'fitness', active: true, aliases, fields });
  const create = async (body: ReturnType<typeof input>) => {
    const response = await call('/projects', 'HTTP甲队', 'POST', body);
    expect(response.status, response.ok ? undefined : await response.clone().text()).toBe(201);
    return (await response.json() as { project: import('../../shared/test-template.ts').TestProject }).project;
  };
  expect((await call('/projects', 'HTTP乙队', 'POST', input('无权创建', [field('次数', '次')]))).status).toBe(403);
  expect((await call('/groups', 'HTTP甲队', 'POST', { name: '越权项目级配置', fields: [{ label: '次数', unit: '次' }] })).status).toBe(403);
  expect((await call('/projects', 'HTTP甲队', 'POST', input('   ', [field('次数', '次')]))).status).toBe(400);
  const before = await call('/projects').then(response => response.json());
  expect(await call('/projects', 'HTTP甲队', 'POST', input('虚构失败回滚', [field('虚构回滚', '次'), { code: 'missing_metric' }])).then(response => response.status)).toBe(400);
  expect(await call('/projects').then(response => response.json())).toEqual(before);
  expect(db.prepare('SELECT 1 FROM metric_definitions WHERE label=?').get('虚构回滚')).toBeUndefined();

  const pull = await create(input('虚构引体向上配置', [field('虚构完成次数', '次')]));
  const grip = await create(input('虚构握力配置', [field('虚构握力', 'kg', 'left_right')]));
  const power = await create(input('虚构30秒无氧功率', [
    field('虚构峰值功率', 'W'), field('虚构平均功率', 'W'), field('虚构疲劳指数', '%'),
  ]));
  const standard = await create(input('虚构标准指标复用', [{ code: 'squat_kg' }], ['虚构标准别名']));
  expect(standard.fields[0]).toMatchObject({ code: 'squat_kg', owned: false });
  expect(standard.aliases).toEqual(['虚构标准别名']);
  expect((await call(`/projects/${standard.id}`, 'HTTP甲队', 'PUT', input(standard.name, [{
    code: 'squat_kg', definition: field('尝试修改标准', 'kg').definition,
  }]))).status).toBe(403);

  db.prepare("INSERT OR IGNORE INTO user_team_permissions (user_id,project,team,granted_by) VALUES (701,'ROWING','HTTP乙队',701)").run();
  try {
    const codes = [pull, grip, power].flatMap(project => project.fields.map(metric => metric.code));
    const other = await call('', 'HTTP乙队').then(response => response.json()) as import('../../shared/test-template.ts').TestTemplatePreview;
    expect(other.catalog.some(metric => codes.includes(metric.code))).toBe(false);
    expect(other.groups.some(group => group.name === grip.name)).toBe(false);
    expect((await call(`/projects/${grip.id}`, 'HTTP乙队', 'PUT', input(grip.name, [field('虚构握力', 'kg')]))).status).toBe(404);
    expect((await call('/config', 'HTTP乙队', 'PUT', { action: 'team', codes })).status).toBe(400);
    expect((await call('/download', 'HTTP乙队', 'POST', { codes, saveTeam: false })).status).toBe(400);
    const preview = await call('').then(response => response.json()) as import('../../shared/test-template.ts').TestTemplatePreview;
    expect(preview.groups).toEqual(expect.arrayContaining([pull, grip, power].map(project => ({
      name: project.name, codes: project.fields.map(metric => metric.code), teamScoped: true,
    }))));
    const downloaded = await call('/download', 'HTTP甲队', 'POST', { codes, saveTeam: false });
    expect(downloaded.status, downloaded.ok ? undefined : await downloaded.clone().text()).toBe(200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await downloaded.arrayBuffer());
    const sheet = book.getWorksheet('运动员测试成绩')!;
    expect((sheet.getRow(1).values as unknown[]).slice(5)).toEqual([
      '虚构完成次数（次）\n体能测试', '左侧虚构握力（kg）\n体能测试', '右侧虚构握力（kg）\n体能测试',
      '虚构峰值功率（W）\n体能测试', '虚构平均功率（W）\n体能测试', '虚构疲劳指数（%）\n体能测试',
    ]);

    expect((await call('/config', 'HTTP甲队', 'PUT', { action: 'team', codes: [grip.fields[0].code] })).status).toBe(200);
    const revised = await call(`/projects/${grip.id}`, 'HTTP甲队', 'PUT', input('虚构双侧握力配置', [{
      ...field('虚构握力', 'kg', 'bilateral'), code: grip.fields[0].code,
    }]));
    expect(revised.status, revised.ok ? undefined : await revised.clone().text()).toBe(200);
    const { project: version } = await revised.json() as { project: typeof grip };
    expect(version.fields[0]).toMatchObject({ measurementMode: 'bilateral', protocolVersion: '2' });
    expect(version.fields[0].code).not.toBe(grip.fields[0].code);
    const versionedPreview = await call('').then(response => response.json()) as import('../../shared/test-template.ts').TestTemplatePreview;
    expect(versionedPreview.codes).toEqual([grip.fields[0].code]);
    expect(versionedPreview.groups).toContainEqual({ name: version.name, codes: [version.fields[0].code], teamScoped: true });
    const bilateral = await call('/download', 'HTTP甲队', 'POST', { codes: [version.fields[0].code], saveTeam: false });
    expect(bilateral.status).toBe(200);
    const bilateralBook = new ExcelJS.Workbook();
    await bilateralBook.xlsx.load(await bilateral.arrayBuffer());
    expect((bilateralBook.getWorksheet('运动员测试成绩')!.getRow(1).values as unknown[]).slice(5)).toEqual(['双侧虚构握力（kg）\n体能测试']);

    expect((await call(`/projects/${grip.id}`, 'HTTP甲队', 'PATCH', { active: false })).status).toBe(200);
    const disabled = await call('').then(response => response.json()) as import('../../shared/test-template.ts').TestTemplatePreview;
    expect(disabled.groups.some(group => group.name === version.name)).toBe(false);
    expect(disabled.catalog.some(metric => [grip.fields[0].code, version.fields[0].code].includes(metric.code))).toBe(false);
    expect(disabled.catalog.some(metric => metric.code === 'squat_kg')).toBe(true);

    const row = sheet.getRows(2, sheet.rowCount - 1)!.find(candidate => candidate.getCell(1).value === formatAthleteNumber(701))!;
    row.getCell(4).value = '2026-10-29';
    [12, 41, 43, 780, 445, 36].forEach((value, index) => { row.getCell(index + 5).value = value; });
    const form = new FormData();
    form.set('project', 'ROWING');
    form.set('team', 'HTTP甲队');
    form.set('file', new Blob([await book.xlsx.writeBuffer()]), '虚构自定义测试.xlsx');
    const imported = await request('/analyze', 'POST', form);
    expect(imported.body.batch?.errorCount).toBe(0);
    const committed = await request(`/batches/${imported.body.batch!.id}/commit`, 'POST', {});
    expect(committed.status, JSON.stringify(committed.body)).toBe(200);
    expect(db.prepare('SELECT side,value_num AS value FROM test_measurements WHERE metric_code=? ORDER BY side').all(grip.fields[0].code))
      .toEqual([{ side: 'left', value: 41 }, { side: 'right', value: 43 }]);
    const teamId = String(db.prepare('SELECT team_id FROM athletes WHERE id=701').get()?.team_id);
    const query = new URLSearchParams({ project: 'ROWING', teamId, from: '2026-10-29', to: '2026-10-29' });
    const trend = await fetch(`${base}/api/athletes/701/custom-test-trend?${query}`, { headers });
    expect(trend.status).toBe(200);
    expect(await trend.json()).toMatchObject({ metrics: expect.arrayContaining([
      expect.objectContaining({ code: pull.fields[0].code, projectName: pull.name }),
      expect.objectContaining({ code: grip.fields[0].code, projectName: grip.name, side: 'right' }),
      ...power.fields.map(metric => expect.objectContaining({ code: metric.code, projectName: power.name })),
    ]) });
    expect((await call(`/projects/${grip.id}`, 'HTTP甲队', 'PATCH', { active: true })).status).toBe(200);
    const enabled = await call('').then(response => response.json()) as import('../../shared/test-template.ts').TestTemplatePreview;
    expect(enabled.catalog).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: version.fields[0].code }),
    ]));
  } finally {
    db.prepare("DELETE FROM user_team_permissions WHERE user_id=701 AND team='HTTP乙队'").run();
  }
});

it('命名测试模板走通选列、下载、校对、入库和档案查询，并保留旧下载快照', async () => {
  const project = 'ROWING';
  const team = '命名模板虚构甲队';
  const other = '命名模板虚构乙队';
  for (const name of [team, other]) {
    db.prepare('INSERT INTO project_teams(project,name) VALUES (?,?)').run(project, name);
    db.prepare('INSERT INTO user_team_permissions(user_id,project,team,granted_by) VALUES (701,?,?,701)').run(project, name);
  }
  const teamId = (db.prepare('SELECT id FROM project_teams WHERE name=?').get(team) as { id: number }).id;
  const otherId = (db.prepare('SELECT id FROM project_teams WHERE name=?').get(other) as { id: number }).id;
  const athlete = Number(db.prepare('INSERT INTO athletes(name,project,team,team_id) VALUES (?,?,?,?)')
    .run('同名虚构运动员', project, team, teamId).lastInsertRowid);
  const otherAthlete = Number(db.prepare('INSERT INTO athletes(name,project,team,team_id) VALUES (?,?,?,?)')
    .run('同名虚构运动员', project, other, otherId).lastInsertRowid);
  db.prepare('INSERT INTO athletes(name,project,team,team_id) VALUES (?,?,?,?)').run('仅预填的虚构队员', project, team, teamId);

  const path = `${base}/current/api/data-import/test-template`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const call = (suffix: string, method = 'GET', body?: unknown, scope = team, extra = {}) =>
    fetch(`${path}${suffix}?${new URLSearchParams({ project, team: scope, ...extra })}`, {
      method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const field = (label: string, unit: string, measurementMode = 'single') => ({
    definition: { label, unit, measurementMode, direction: 'higher_better', protocol: '虚构协议', minimum: null, maximum: null },
  });
  const createProject = async (name: string, fields: unknown[]) => {
    const response = await call('/projects', 'POST', { name, category: 'fitness', fields, active: true, aliases: [] });
    expect(response.status, response.ok ? undefined : await response.clone().text()).toBe(201);
    return (await response.json() as { project: import('../../shared/test-template.ts').TestProject }).project;
  };
  const grip = await createProject('闭环握力测试', [field('闭环握力', 'kg', 'left_right')]);
  const power = await createProject('闭环无氧功率测试', [field('闭环峰值功率', 'W'), field('闭环平均功率', 'W'), field('闭环疲劳指数', '%')]);
  const spaced = await createProject('闭环握力空格测试', [field('闭环握 力', 'kg', 'left_right')]);
  const strengthA = await createProject('闭环力量早测', [{ code: 'squat_kg' }]);
  const strengthB = await createProject('闭环力量晚测', [{ code: 'squat_kg' }]);
  const combined = await createProject('闭环计时和双侧测试', [
    { definition: { ...field('闭环往返计时', 's').definition, trialMode: 'best', direction: 'lower_better' } },
    field('闭环双侧拉力', 'kg', 'bilateral'),
  ]);
  const preview = await call('').then(res => res.json()) as import('../../shared/test-template.ts').TestTemplatePreview;
  expect(preview.groups.map(group => group.name)).toEqual(expect.arrayContaining([grip.name, power.name]));
  const [peak, mean, fatigue] = power.fields.map(metric => metric.code);
  const gripCode = grip.fields[0].code;
  const [time, bilateral] = combined.fields.map(metric => metric.code);
  const codes = [gripCode, peak, mean, fatigue, spaced.fields[0].code, time, bilateral, 'fms_deep_squat', 'weight_kg'];
  const projectId = (name: string) => preview.projectGroups.find(group => group.name === name)!.id!;
  const fields = [
    ...codes.map(code => ({ code })),
    { code: 'squat_kg', projectId: projectId(strengthA.name) },
    { code: 'squat_kg', projectId: projectId(strengthB.name) },
  ];
  const { resolveTestTemplateField, testTemplateSelectionKey } = await import('../../shared/test-template.ts');
  const byCode = new Map(preview.catalog.map(metric => [metric.code, metric]));
  const byGroup = new Map(preview.projectGroups.map(group => [group.id!, group]));
  const keyFor = (selected: typeof fields) => testTemplateSelectionKey(selected.map(field => resolveTestTemplateField(field, byCode, byGroup)!));
  const oldDefault = preview.fields;
  expect((await call('/config', 'PUT', { action: 'team', fields: [{ code: 'squat_kg' }], expectedFields: oldDefault })).status).toBe(200);
  expect((await call('/config', 'PUT', { action: 'team', fields: [{ code: gripCode }], expectedFields: oldDefault })).status).toBe(409);
  expect((await call('/download', 'POST', { expected: keyFor(oldDefault) })).status).toBe(409);
  expect((await call('/named', 'POST', { name: '虚构容量超限', fields: Array.from({ length: 101 }, () => ({ code: gripCode })) })).status).toBe(400);
  const bodyProject = await createProject('闭环体重项目', [{ code: 'weight_kg' }]);
  const bodyPreview = await call('').then(res => res.json()) as import('../../shared/test-template.ts').TestTemplatePreview;
  const bodyGroup = bodyPreview.projectGroups.find(group => group.name === bodyProject.name)!;
  const bodyConflict = await call('/named', 'POST', {
    name: '虚构归属重复', fields: [{ code: 'weight_kg' }, { code: 'weight_kg', projectId: bodyGroup.id }],
  });
  expect(bodyConflict.status).toBe(400);
  expect(await bodyConflict.json()).toMatchObject({ message: expect.stringContaining('请仅保留一列') });
  const empty = await call('/named', 'POST', { name: '虚构先保存名称', fields: [] });
  expect(empty.status, empty.ok ? undefined : await empty.clone().text()).toBe(201);
  const { template: draft } = await empty.json() as { template: { id: string; revision: number; codes: string[] } };
  expect(draft.codes).toEqual([]);
  expect((await call('/download', 'GET', undefined, team, { templateId: draft.id })).status).toBe(400);
  expect((await call(`/named/${draft.id}`, 'PUT', { name: '虚构先保存名称', codes: [gripCode], revision: draft.revision })).status).toBe(200);
  const saved = await call('/named', 'POST', { name: '虚构握力与无氧测评', fields });
  expect(saved.status, saved.ok ? undefined : await saved.clone().text()).toBe(201);
  const { template } = await saved.json() as { template: { id: string; name: string; revision: number; codes: string[] } };
  const alsoSaved = await call('/named', 'POST', { name: '虚构握力复测', codes: [gripCode] });
  expect(alsoSaved.status).toBe(201);
  const { template: onlyGrip } = await alsoSaved.json() as { template: typeof template };
  expect(await call('').then(res => res.json())).toMatchObject({ namedTemplates: expect.arrayContaining([template, onlyGrip]) });
  const download = (selected = template, scope = team) =>
    call('/download', 'GET', undefined, scope, { templateId: selected.id, revision: String(selected.revision) });
  expect((await download(template, other)).status).toBe(404);
  expect((await call(`/named/${template.id}`, 'PUT', { name: template.name, codes, revision: template.revision }, other)).status).toBe(404);
  expect((await call('/named', 'POST', { name: template.name, fields })).status).toBe(409);
  const versionQuery = { templateId: template.id, revision: String(template.revision) };
  db.prepare('UPDATE metric_definitions SET label=? WHERE code=?').run('虚构握力改名', gripCode);
  expect((await call('/download', 'POST', { expected: keyFor(fields) }, team, versionQuery)).status).toBe(409);
  db.prepare('UPDATE metric_definitions SET label=? WHERE code=?').run('闭环握力', gripCode);
  const downloaded = await call('/download', 'POST', { expected: keyFor(fields) }, team, versionQuery);
  expect(downloaded.status, downloaded.ok ? undefined : await downloaded.clone().text()).toBe(200);
  expect(decodeURIComponent(downloaded.headers.get('content-disposition') ?? '')).toContain(template.name);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await downloaded.arrayBuffer());
  const sheet = book.getWorksheet('运动员测试成绩')!;
  expect(book.worksheets.filter(sheet => sheet.state === 'visible')).toHaveLength(1);
  expect((sheet.getRow(1).values as unknown[]).slice(1)).toEqual([
    '运动员编号', '姓名', '所属队伍', '测试日期', '试次序号', '左侧闭环握力（kg） [1]\n体能测试', '右侧闭环握力（kg） [2]\n体能测试',
    '闭环峰值功率（W）\n体能测试', '闭环平均功率（W）\n体能测试', '闭环疲劳指数（%）\n体能测试', '左侧闭环握 力（kg） [6]\n体能测试',
    '右侧闭环握 力（kg） [7]\n体能测试', '闭环往返计时（s）\n体能测试', '双侧闭环双侧拉力（kg）\n体能测试',
    'FMS 深蹲\nFMS测试', '体重（kg）\n身体测量', '闭环力量早测 · 深蹲（kg）\n体能测试', '闭环力量晚测 · 深蹲（kg）\n体能测试',
  ]);
  const row = sheet.getRows(2, 2)!.find(candidate => candidate.getCell(1).value === formatAthleteNumber(athlete))!;
  expect(row.getCell(2).text).toBe('同名虚构运动员');
  expect(row.getCell(3).text).toBe(team);

  const updated = await call(`/named/${template.id}`, 'PUT', {
    name: template.name, revision: template.revision, codes: [mean, gripCode, 'weight_kg'],
  });
  expect(updated.status).toBe(200);
  expect((await download()).status).toBe(409);
  const { template: edited } = await updated.json() as { template: typeof template };
  const revisedBook = new ExcelJS.Workbook();
  const revised = await download(edited);
  expect(revised.status).toBe(200);
  await revisedBook.xlsx.load(await revised.arrayBuffer());
  expect((revisedBook.getWorksheet('运动员测试成绩')!.getRow(1).values as unknown[]).slice(5)).toEqual([
    '闭环平均功率（W）\n体能测试', '左侧闭环握力（kg）\n体能测试', '右侧闭环握力（kg）\n体能测试', '体重（kg）\n身体测量',
  ]);

  const retained = await download(onlyGrip);
  expect(retained.status).toBe(200);
  await retained.arrayBuffer();

  const date = '2026-11-29';
  // 空白指标不会覆盖已有的同日测量。
  db.prepare(`INSERT INTO athlete_body_measurements (athlete_id,measurement_date,height_cm,source,quality,is_demo)
    VALUES (?,?,188,'file_import','valid',0)`).run(athlete, date);
  row.getCell(4).value = date;
  row.getCell(6).value = 41;
  row.getCell(7).value = 43;
  row.getCell(8).value = '待校对';
  row.getCell(10).value = 0;
  row.getCell(11).value = 39;
  row.getCell(13).value = '1:20.5';
  row.getCell(14).value = 82;
  row.getCell(15).value = 2;
  row.getCell(16).value = 71.5;
  row.getCell(17).value = 100;
  row.getCell(18).value = 105;
  sheet.getRow(4).values = [formatAthleteNumber(athlete), '同名虚构运动员', team, date, 2];
  sheet.getRow(4).getCell(1).note = row.getCell(1).note;
  sheet.getRow(4).getCell(13).value = '1:18.5';
  // 移动完整的两列，导入依然按快照而非旧列位置匹配。
  for (let index = 1; index <= 4; index++) {
    const left = sheet.getRow(index).getCell(17);
    const right = sheet.getRow(index).getCell(18);
    [left.value, right.value] = [right.value, left.value];
  }
  // 删去整个未测列，保留其余列的快照映射。
  sheet.spliceColumns(9, 1);
  const currentPath = `${base}/current/api/data-import`;
  const uploadTemplate = async () => {
    const form = new FormData();
    form.set('project', project);
    form.set('team', team);
    form.set('file', new Blob([await book.xlsx.writeBuffer()]), '命名模板虚构成绩.xlsx');
    return { form, response: await fetch(`${currentPath}/analyze`, {
      method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form,
    }) };
  };
  sheet.getCell('F1').value = '左手握力别名（lb）';
  const unknown = (await uploadTemplate()).response;
  expect(unknown.status).toBe(400);
  expect(await unknown.json()).toMatchObject({ message: expect.stringContaining('左手握力别名') });
  const { saveMetricAlias } = await import('./metric-alias-store.ts');
  saveMetricAlias(db, { alias: '左手握力别名', metricCode: gripCode, side: 'left', project, source: '运动员测试成绩', protocol: '虚构协议' });
  sheet.getCell('F1').value = '左手握力别名（s）';
  expect((await uploadTemplate()).response.status).toBe(400);
  sheet.getCell('F1').value = '左手握力别名（lb）';
  row.getCell(6).value = 100;
  const { form, response: imported } = await uploadTemplate();
  expect(imported.status, imported.ok ? undefined : await imported.clone().text()).toBe(200);
  const { batch } = await imported.json() as { batch: DataImportPreview };
  expect(batch.summary.unfilledRows).toBe(1);
  expect(batch.items).toHaveLength(12);
  expect(batch.items.every(item => item.athleteId === athlete)).toBe(true);
  expect(batch.items.find(item => item.metricCode === gripCode && item.side === 'left')).toMatchObject({
    valueNum: 45.359237,
    payload: { sourceMeasurement: { sourceValue: '100', sourceUnit: 'lb', standardUnit: 'kg' } },
  });
  const error = batch.items.find(item => item.metricCode === peak)!;
  expect(error.messages.join(' ')).toContain(`H${row.number}`);
  const correction = await fetch(`${currentPath}/batches/${batch.id}/items`, {
    method: 'PUT', headers, body: JSON.stringify({ expectedRevision: batch.revision, corrections: [{ id: error.id, valueNum: 782 }] }),
  });
  expect(correction.status, correction.ok ? undefined : await correction.clone().text()).toBe(200);
  const { batch: corrected } = await correction.json() as { batch: DataImportPreview };
  expect(corrected.errorCount).toBe(0);
  const committed = await fetch(`${currentPath}/batches/${batch.id}/commit`, {
    method: 'POST', headers, body: JSON.stringify({ expectedRevision: corrected.revision, conflictPolicy: 'update' }),
  });
  expect(committed.status, committed.ok ? undefined : await committed.clone().text()).toBe(200);
  expect(db.prepare('SELECT weight_kg AS weight, height_cm AS height FROM athlete_body_measurements WHERE athlete_id=? AND measurement_date=?').get(athlete, date))
    .toEqual({ weight: 71.5, height: 188 });
  expect(db.prepare('SELECT 1 FROM test_sessions WHERE athlete_id=?').get(otherAthlete)).toBeUndefined();

  const query = new URLSearchParams({ project, teamId: String(teamId), from: date, to: date });
  const trendPath = `${base}/api/athletes/${athlete}/custom-test-trend`;
  const result = await fetch(`${trendPath}?${query}`, { headers });
  expect(result.status).toBe(200);
  const trend = await result.json() as import('../../shared/custom-test-trend.ts').CustomTestTrend;
  expect(trend.metrics.map(metric => metric.code)).not.toContain(mean);
  expect(trend.metrics.map(metric => metric.code)).not.toContain('weight_kg');
  for (const [code, side, value, name, unit] of [
    [gripCode, 'left', 45.359237, grip.name, 'kg'], [gripCode, 'right', 43, grip.name, 'kg'],
    [peak, undefined, 782, power.name, 'W'], [fatigue, undefined, 0, power.name, '%'],
    [spaced.fields[0].code, 'left', 39, spaced.name, 'kg'],
    [time, undefined, 78.5, combined.name, 's'], [bilateral, 'bilateral', 82, combined.name, 'kg'],
  ] as const) {
    const metric = trend.metrics.find(metric => metric.code === code && metric.side === side)!;
    expect(metric).toMatchObject({ projectName: name, unit, protocol: '虚构协议' });
    query.set('seriesKey', metric.seriesKey!);
    expect(await fetch(`${trendPath}?${query}`, { headers }).then(response => response.json())).toMatchObject({
      points: [{ date, value }],
    });
  }
  for (const [name, value] of [[strengthA.name, 100], [strengthB.name, 105]] as const) {
    const metric = trend.metrics.find(entry => entry.code === 'squat_kg' && entry.projectName === name)!;
    expect(metric).toMatchObject({ unit: 'kg' });
    query.set('seriesKey', metric.seriesKey!);
    expect(await fetch(`${trendPath}?${query}`, { headers }).then(response => response.json())).toMatchObject({ points: [{ date, value }] });
  }
  expect(db.prepare(`SELECT count(DISTINCT s.context_key) AS count FROM test_sessions s
    JOIN test_measurements m ON m.test_session_id=s.id WHERE s.athlete_id=? AND m.metric_code='squat_kg'`).get(athlete))
    .toEqual({ count: 2 });
  const radarPath = `${base}/api/athletes/${athlete}`;
  const radarQuery = new URLSearchParams({ from: date, to: date, teamId: String(teamId) });
  const profileRadar = await fetch(`${radarPath}/radar-models?from=${date}&to=${date}`, { headers });
  expect(await profileRadar.json()).toMatchObject({ physical: {
    series: expect.arrayContaining([
      expect.objectContaining({ label: '闭环峰值功率', points: [{ date, value: 782 }] }),
    ]),
    dimensions: expect.arrayContaining([
      expect.objectContaining({ key: 'relative_squat', currentValue: null }),
    ]),
  } });

  const abilityPath = `${radarPath}/ability-models?${radarQuery}`;
  const optionResponse = await fetch(abilityPath, { headers });
  const { catalog: options, models } = await optionResponse.json() as AbilityModelsPayload;
  expect(models).toEqual([]);
  expect(options).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: 'squat_kg', templateProjectId: projectId(strengthA.name) }),
    expect.objectContaining({ code: 'squat_kg', templateProjectId: projectId(strengthB.name) }),
    expect.objectContaining({ code: gripCode }),
  ]));
  // 教练手动选择指标后，模型仍能按项目、侧别和试次读取已导入的实测成绩。
  const manual = await createAbilityModel(abilityPath, teamId, {
    kind: 'fitness', name: '手动配置的体能模型', dimensions: [
      { name: '力量', metrics: [strengthA, strengthB].map(item => ({
        code: 'squat_kg', projectId: projectId(item.name), side: 'center', target: null,
      })) },
      { name: '握力', metrics: [{ code: gripCode, side: 'right', target: null }] },
      { name: '疲劳指数', metrics: [{ code: fatigue, side: 'center', target: null }] },
      { name: '计时', metrics: [{ code: time, side: 'center', target: null }] },
    ],
  });
  const configured = await fetch(abilityPath, { headers }).then(response => response.json()) as AbilityModelsPayload;
  expect(configured.selectedId).toBe(manual.id);
  expect(configured.result?.dimensions.flatMap(d => d.metrics).map(m => m.value)).toEqual([100, 105, 43, 0, 78.5]);
  for (const query of ['&kind=fitness', '&kind=fitness&profile=1']) {
    const response = await fetch(abilityPath + query, { headers });
    expect(await response.json()).toMatchObject({ selectedId: manual.id, result: configured.result });
  }
  const ability: AbilityModelInput = {
    name: '虚构能力模型', dimensions: [
      { name: '力量', metrics: [{ code: 'squat_kg', projectId: projectId(strengthA.name), side: 'center', target: 200 }] },
      { name: '握力', metrics: [{ code: gripCode, side: 'left', target: 50 }, { code: gripCode, side: 'right', target: 50 }] },
      { name: '疲劳指数', metrics: [{ code: fatigue, side: 'center', target: 10 }] },
    ],
  };
  const model = await createAbilityModel(abilityPath, teamId, ability);
  const selectedPath = abilityPath + '&modelId=' + model.id;
  expect(await fetch(selectedPath, { headers }).then(res => res.json())).toMatchObject({
    models: expect.arrayContaining([model, manual]),
    result: { dimensions: [
      { score: 50, metrics: [{ value: 100 }] },
      { score: 88.4, metrics: [{ value: 45.359237 }, { value: 43 }] },
      { score: 0, metrics: [{ value: 0 }] },
    ] },
  });
  ability.dimensions[0].metrics[0].projectId = projectId(strengthB.name);
  ability.dimensions.push({ name: '缺测', metrics: [{ code: mean, side: 'center', target: 100 }] });
  const editedModel = await fetch(abilityPath, { method: 'PUT', headers, body: JSON.stringify({
    ...ability, teamId, id: model.id, revision: model.revision,
  }) });
  expect(editedModel.status).toBe(200);
  expect(await fetch(selectedPath, { headers }).then(res => res.json())).toMatchObject({
    result: { dimensions: expect.arrayContaining([
      expect.objectContaining({ name: '力量', score: 52.5, metrics: [expect.objectContaining({ value: 105 })] }),
      expect.objectContaining({ name: '缺测', score: null, metrics: [expect.objectContaining({ value: null })] }),
    ]) },
  });
  const deniedModel = await fetch(abilityPath, { headers: { authorization: `Bearer ${otherToken}` } });
  expect(deniedModel.status).toBe(403);

  const extension = { code: 'inline:50', label: '闭环新握力', unit: 'kg', direction: 'higher_better' };
  const extendResponse = await fetch(abilityPath, { method:'PUT', headers, body: JSON.stringify({
    teamId, ...manual, additions: [extension], dimensions: [
      ...manual.dimensions.map(({ name, metrics }) => ({
        name,
        metrics: metrics.map(({ code, projectId, side, target, basisMode }) => ({
          code, projectId, side, target, basisMode,
        })),
      })),
      {name:extension.label,metrics:[{code:extension.code,side:'center',target:null,basisMode:'system'}]},
    ],
  }) });
  expect(extendResponse.status,await extendResponse.clone().text()).toBe(200);
  const extended = await extendResponse.json() as AbilityModel;
  expect(extended.dimensions.slice(0,-1)).toEqual(manual.dimensions);
  const entryPath = radarPath + '/ability-models/results/' + date + '/1?' + radarQuery +
    '&kind=fitness&profile=1&modelId=' + manual.id;
  const entryResponse = await fetch(entryPath,{headers});
  const entry = await entryResponse.json() as import('../../shared/ability-model.ts').AbilityEntry;
  const addedGrip = entry.fields.find(field => field.label === extension.label)!;
  expect(addedGrip).toMatchObject({unit:'kg',value:null});
  const saveGrip = await fetch(entryPath,{method:'PUT',headers,body:JSON.stringify({
    token:entry.token,changes:[{key:addedGrip.key,value:42}],
  })});
  expect(saveGrip.status).toBe(200);
  const refreshed = await fetch(abilityPath+'&kind=fitness&modelId='+manual.id,{headers})
    .then(res=>res.json()) as AbilityModelsPayload;
  expect(refreshed.result?.dimensions.flatMap(d=>d.metrics.map(m=>m.value))).toEqual(expect.arrayContaining([100,105,43,0,42]));

  const renamed = await call(`/projects/${strengthA.id}`, 'PUT', {
    name: '闭环力量早测改名', category: 'fitness', fields: [{ code: 'squat_kg' }], active: true, aliases: [],
  });
  expect(renamed.status).toBe(200);
  const originalSeries = trend.metrics.find(metric => metric.projectName === strengthA.name)!;
  query.set('seriesKey', originalSeries.seriesKey!);
  expect(await fetch(`${trendPath}?${query}`, { headers }).then(res => res.json())).toMatchObject({
    metrics: expect.arrayContaining([expect.objectContaining({ seriesKey: originalSeries.seriesKey, projectName: '闭环力量早测改名' })]),
    points: [{ date, value: 100 }],
  });

  const repeated = await fetch(`${currentPath}/analyze`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form });
  expect(repeated.status).toBe(200);
  const { batch: retryBatch } = await repeated.json() as { batch: DataImportPreview };
  expect(retryBatch).toMatchObject({ status: 'reviewing', errorCount: 1 });
  expect(retryBatch.id).not.toBe(batch.id);
  const retryPeak = retryBatch.items.find(item => item.metricCode === peak)!;
  const retryRight = retryBatch.items.find(item => item.metricCode === gripCode && item.side === 'right')!;
  const retryCorrected = await fetch(`${currentPath}/batches/${retryBatch.id}/items`, {
    method: 'PUT', headers, body: JSON.stringify({
      expectedRevision: retryBatch.revision,
      corrections: [{ id: retryPeak.id, valueNum: 999, resolution: 'skip' }, { id: retryRight.id, valueNum: 43 }],
    }),
  });
  expect(retryCorrected.status).toBe(200);
  const { batch: retryDraft } = await retryCorrected.json() as { batch: DataImportPreview };
  const retryCommit = await fetch(`${currentPath}/batches/${retryBatch.id}/commit`, {
    method: 'POST', headers, body: JSON.stringify({ expectedRevision: retryDraft.revision, conflictPolicy: 'update' }),
  });
  expect(retryCommit.status, retryCommit.ok ? undefined : await retryCommit.clone().text()).toBe(200);
  expect(await retryCommit.json()).toMatchObject({ receipt: { newCount: 0, updateCount: 0, excludedCount: 1 } });
  expect(db.prepare('SELECT id FROM athlete_ability_models WHERE team_id=? ORDER BY id').all(teamId)
    .map(row => row.id)).toEqual([model.id, manual.id].sort());
  expect(db.prepare(`SELECT m.value_num AS value FROM test_measurements m
    JOIN test_sessions s ON s.id=m.test_session_id WHERE s.athlete_id=? AND m.metric_code=?`).all(athlete, peak))
    .toEqual([{ value: 782 }]);
  expect(db.prepare(`SELECT count(DISTINCT s.context_key) AS count FROM test_sessions s
    JOIN test_measurements m ON m.test_session_id=s.id WHERE s.athlete_id=? AND m.metric_code='squat_kg'`).get(athlete))
    .toEqual({ count: 2 });

  row.getCell(1).value = formatAthleteNumber(otherAthlete);
  const badIdentity = (await uploadTemplate()).response;
  expect(badIdentity.status).toBe(200);
  const { batch: identityDraft } = await badIdentity.json() as { batch: DataImportPreview };
  const unresolved = identityDraft.athleteCandidates.find(person => person.status === 'pending')!;
  expect(unresolved).toMatchObject({ matchedAthleteId: null, messages: [expect.stringContaining('系统运动员编号')] });
  const correctIdentity = (matchedAthleteId: number) => fetch(`${currentPath}/batches/${identityDraft.id}/athletes`, {
    method: 'PUT', headers, body: JSON.stringify({
      expectedRevision: identityDraft.revision,
      corrections: [{ id: unresolved.id, matchedAthleteId, confirmed: true }],
    }),
  });
  expect((await correctIdentity(otherAthlete)).status).toBe(400);
  const localIdentity = await correctIdentity(athlete);
  expect(localIdentity.status).toBe(200);
  expect(await localIdentity.json()).toMatchObject({ batch: { athleteCandidates: expect.arrayContaining([
    expect.objectContaining({ id: unresolved.id, matchedAthleteId: athlete, confirmed: true }),
  ]) } });
});

it.each([
  { project: 'VOLLEYBALL', teamId: 9910, legacyPosition: '副攻', event: '室内六人制', position: '主攻' },
  { project: 'FOOTBALL', teamId: 9920, legacyPosition: '守门员', event: '十一人制', position: '左边后卫' },
  { project: 'ROWING', teamId: 9930, legacyPosition: '舵手', event: '男子八人单桨有舵手', position: '6号位' },
  { project: 'SWIMMING', teamId: 9940, legacyPosition: '＃８', event: '100米自由泳', position: '2号' },
])('$project 档案独立导入、导出和显示小项及位置号位', async ({ project, teamId, legacyPosition, event, position }) => {
  const oldProfileId = teamId + 1;
  const splitProfileId = teamId + 2;
  const legacyImportId = teamId + 3;
  db.exec(`
    INSERT INTO project_teams (id, project, name) VALUES (${teamId}, '${project}', '合成位置审查队');
    INSERT OR IGNORE INTO user_project_permissions (user_id, project, granted_by) VALUES (701, '${project}', 701);
    INSERT INTO user_team_permissions (user_id, project, team, granted_by) VALUES (701, '${project}', '合成位置审查队', 701);
    INSERT INTO athletes (id, name, project, team, team_id) VALUES
      (${oldProfileId}, '合成旧档案', '${project}', '合成位置审查队', ${teamId}),
      (${splitProfileId}, '合成分列样本', '${project}', '合成位置审查队', ${teamId}),
      (${legacyImportId}, '合成旧表样本', '${project}', '合成位置审查队', ${teamId});
  `);
  db.prepare("INSERT INTO athlete_profiles (athlete_id, event_item) VALUES (?, ?), (?, ?)")
    .run(oldProfileId, legacyPosition, splitProfileId, event);
  const scope = new URLSearchParams({ project, team: '合成位置审查队' });
  const auth = { authorization: `Bearer ${token}` };
  const workbook = async (path: string) => {
    const response = await fetch(`${base}/current/api/data-import/${path}`, { headers: auth });
    expect(response.status).toBe(200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await response.arrayBuffer());
    return book;
  };
  const submit = async (book: ExcelJS.Workbook, name: string) => {
    const form = new FormData();
    for (const [key, value] of scope) form.set(key, value);
    form.set('file', new Blob([Buffer.from(await book.xlsx.writeBuffer())]), `${name}.xlsx`);
    const response = await request('/analyze', 'POST', form);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const batch = response.body.batch!;
    const committed = await request(`/batches/${batch.id}/commit`, 'POST', {});
    expect(committed.status, JSON.stringify(committed.body)).toBe(200);
  };
  const selectProfile = (id: number) =>
    db.prepare('SELECT event_item, position FROM athlete_profiles WHERE athlete_id=?').get(id);

  const template = await workbook(`template?kind=profile&${scope}`);
  const sheet = template.getWorksheet(ATHLETE_PROFILE_SHEET)!;
  const headers = (sheet.getRow(1).values as ExcelJS.CellValue[]).map(String);
  expect(headers).toContain('具体小项');
  expect(headers).toContain('位置号位');
  expect(headers).not.toContain('小项／场上位置');
  const resultCell = XLSX.utils.encode_col(headers.indexOf('最好成绩') - 1) + '4';
  const dateCell = XLSX.utils.encode_col(headers.indexOf('成绩日期') - 1) + '4';
  expect(sheet.getCell('B4').formula).toContain(`IF(AND(${resultCell}<>""`);
  expect(sheet.getCell('B4').formula).toContain(`ISNUMBER(${dateCell})`);
  expect(sheet.getCell('J4').numFmt).toBe('@');
  const rowNumber = [4, 5, 6].find(row => sheet.getCell(row, 1).text === '合成分列样本')!;
  sheet.getCell(rowNumber, headers.indexOf('位置号位')).value = position;
  await submit(template, '合成位置更新');
  expect(selectProfile(splitProfileId)).toEqual({ event_item: event, position });

  const output = await workbook(`export?format=basic&${scope}`);
  const exported = output.getWorksheet(ATHLETE_PROFILE_SHEET)!;
  const oldRow = [4, 5, 6].find(row => exported.getCell(row, 1).text === '合成旧档案')!;
  expect(exported.getCell(oldRow, headers.indexOf('具体小项')).text).toBe('');
  expect(exported.getCell(oldRow, headers.indexOf('位置号位')).text).toBe(legacyPosition);

  const legacy = new ExcelJS.Workbook();
  const legacySheet = legacy.addWorksheet(ATHLETE_PROFILE_SHEET);
  legacySheet.addRow(['姓名', '小项／场上位置']);
  legacySheet.addRow(['合成旧表样本', legacyPosition]);
  await submit(legacy, '合成位置旧表');
  expect(selectProfile(legacyImportId)).toEqual({ event_item: '', position: legacyPosition });
  expect(selectProfile(oldProfileId)).toEqual({ event_item: legacyPosition, position: '' });

  const roster = await fetch(`${base}/api/athletes`, { headers: auth });
  expect(roster.status).toBe(200);
  expect(await roster.json()).toMatchObject({ athletes: expect.arrayContaining([
    expect.objectContaining({ id: oldProfileId, eventItem: '', athletePosition: legacyPosition }),
    expect.objectContaining({ id: splitProfileId, eventItem: event, athletePosition: position }),
  ]) });
  db.prepare("UPDATE athlete_profiles SET position='8号' WHERE athlete_id=?").run(oldProfileId);
  const withExplicitPosition = await fetch(`${base}/api/athletes`, { headers: auth });
  expect(await withExplicitPosition.json()).toMatchObject({ athletes: expect.arrayContaining([
    expect.objectContaining({ id: oldProfileId, eventItem: '', athletePosition: '8号' }),
  ]) });
});

it('Excel 测试字典统一共享，重复上传保留编辑并接入测试模板', async () => {
  const book = XLSX.utils.book_new();
  for (const [name, rows] of [
    ['运动项目字典', [['运动编码', '大项', '分项训练组'], ['S001', '赛艇', '赛艇'], ['S002', '皮划艇', '激流回旋']]],
    ['测试项目字典', [['测试编码', '类别', '能力维度', '测试名称', '适用范围', '设备', '协议要求', '参考链接', '核验状态'],
      ['T9001', '体能', '有氧耐力', '字典测试赛艇', '赛艇/赛艇', '测功仪', '统一测试条件', '', '待核验'],
      ['T9002', '专项', '专项表现', '字典测试激流', '皮划艇/激流回旋', '', '', '', '待核验']]],
    ['测试指标字典', [['指标编码', '测试编码', '指标名称', '单位', '评价方向', '角色', '字段标识', '采集计算说明'],
      ['T9001_s', 'T9001', '完成时间', 's', '越小越好', '核心', 's', '实测'],
      ['T9002_score', 'T9002', '成绩', '分', '越大越好', '核心', 'score', '实测']]],
    ['运动测试关联', [['运动编码', '测试编码'], ['S001', 'T9001']]],
  ] as const) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows.map(row => [...row])), name);
  const excel = new Blob([XLSX.write(book, { type: 'buffer', bookType: 'xlsx' })]);
  const scope = '?project=ROWING&team=' + encodeURIComponent('HTTP甲队');
  const libraryScope = '';
  const endpoint = '/test-template/projects';
  const upload = (auth = token, file = excel) => {
    const data = new FormData();
    data.append('file', file, '测试字典.xlsx');
    return request(endpoint + '/import' + libraryScope, 'POST', data, auth);
  };
  expect((await upload()).status).toBe(403);
  const { jwtSecret } = await import('../core/auth.ts');
  db.prepare("UPDATE users SET role='TD' WHERE id=701").run();
  db.prepare("INSERT INTO user_project_permissions (user_id,project,granted_by) VALUES (701,'*',701)").run();
  db.prepare("INSERT INTO user_team_permissions (user_id,project,team,granted_by) VALUES (701,'*','*',701)").run();
  db.prepare("INSERT INTO project_teams (project,name) VALUES ('CANOE_SLALOM','共享字典激流队')").run();
  const admin = jwt.sign({ id: 701, sessionVersion: 1 }, jwtSecret);
  try {
    expect((await upload(admin, new Blob(['无效文件']))).status).toBe(400);
    expect(await upload(admin)).toMatchObject({ status: 201, body: { added: 2, existing: 0 } });
    const first = await request(endpoint + libraryScope);
    expect(first.body).toMatchObject({ projects: expect.arrayContaining([
      expect.objectContaining({ id: 'excel:global:T9001', source: expect.objectContaining({ code: 'T9001' }),
        fields: [expect.objectContaining({ label: '完成时间', unit: 's', direction: 'lower_better' })] }),
    ]) });
    expect(JSON.stringify(first.body)).toContain('字典测试激流');
    const manual = await request(endpoint, 'POST', {
      name: '全库手工测试', category: 'fitness', active: true, aliases: [],
      fields: [{ definition: { label: '实测距离', unit: 'cm', direction: 'higher_better',
        measurementMode: 'single', protocol: '统一条件', minimum: null, maximum: null } }],
    });
    expect(manual).toMatchObject({ status: 201, body: { project: { teamScoped: false } } });
    const [row] = db.prepare("SELECT codes_json AS codes FROM test_template_groups WHERE project='*' AND name_key='excel:global:T9001'").all();
    const [code] = JSON.parse(String(row.codes));
    expect((await request(endpoint + '/excel%3Aglobal%3AT9001' + libraryScope, 'PUT', {
      name: '字典测试赛艇改名', category: 'fitness', active: true, aliases: [], fields: [{ code }],
    }, admin)).status).toBe(200);
    expect(await upload(admin)).toMatchObject({ status: 201, body: { added: 0, existing: 2 } });
    const template = await request('/test-template' + scope);
    expect(JSON.stringify(template.body)).toContain('字典测试赛艇改名');
    expect(JSON.stringify(template.body)).toContain(code);
    const slalomTemplate = await request('/test-template?project=CANOE_SLALOM&team=' + encodeURIComponent('共享字典激流队'));
    expect(slalomTemplate.status).toBe(200);
    expect(JSON.stringify(slalomTemplate.body)).toContain(code);
    expect(JSON.stringify(slalomTemplate.body)).toContain('全库手工测试');
    expect(JSON.stringify(template.body)).toContain('字典测试激流');
    const config = template.body as unknown as import('../../shared/test-template.ts').TestTemplatePreview;
    const group = config.projectGroups.find((entry) => entry.name === '字典测试赛艇改名')!;
    const fields = group.codes.map((metricCode) => ({ code: metricCode, projectId: group.id }));
    const { resolveTestTemplateField, testTemplateSelectionKey } = await import('../../shared/test-template.ts');
    const catalog = new Map(config.catalog.map((metric) => [metric.code, metric]));
    const groups = new Map(config.projectGroups.map((entry) => [entry.id!, entry]));
    const expected = testTemplateSelectionKey(fields.map((field) => resolveTestTemplateField(field, catalog, groups)!));
    const namedCount = db.prepare('SELECT COUNT(*) AS count FROM test_template_named').get()?.count;
    const download = (key: string, query = scope) => fetch(`${base}/api/data-import/test-template/download${query}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${otherToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ fields, expected: key }),
    });
    const downloaded = await download(expected);
    expect(downloaded.status, downloaded.ok ? undefined : await downloaded.clone().text()).toBe(200);
    expect((await download('过期预览')).status).toBe(409);
    expect((await download(expected, '?project=CANOE_SLALOM&team=' + encodeURIComponent('共享字典激流队'))).status).toBe(403);
    expect(db.prepare('SELECT COUNT(*) AS count FROM test_template_named').get()?.count).toBe(namedCount);
    const generated = new ExcelJS.Workbook();
    await generated.xlsx.load(await downloaded.arrayBuffer());
    const sheet = generated.getWorksheet('运动员测试成绩')!;
    expect(sheet.getRow(1).values).toContain('字典测试赛艇改名 · 完成时间（s）\n体能测试');
    const athlete = sheet.getRows(2, sheet.rowCount - 1)!.find(row => row.getCell(1).value === formatAthleteNumber(701))!;
    const date = '2026-12-01';
    athlete.getCell(4).value = date;
    athlete.getCell(5).value = '1:02.5';
    const form = new FormData();
    form.set('project', 'ROWING');
    form.set('team', 'HTTP甲队');
    form.set('file', new Blob([await generated.xlsx.writeBuffer()]), 'Excel字典赛艇成绩.xlsx');
    const preview = await request('/analyze', 'POST', form);
    expect(preview.body.batch?.errorCount).toBe(0);
    expect((await request(`/batches/${preview.body.batch!.id}/commit`, 'POST', {})).status).toBe(200);
    const teamId = db.prepare("SELECT id FROM project_teams WHERE name='HTTP甲队'").get()?.id;
    const query = new URLSearchParams({ project: 'ROWING', teamId: String(teamId), from: date, to: date, metricCode: code });
    const trend = await fetch(`${base}/api/athletes/701/custom-test-trend?${query}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(trend.status).toBe(200);
    expect(await trend.json()).toMatchObject({ points: [{ date, value: 62.5 }],
      metrics: expect.arrayContaining([expect.objectContaining({ code, unit: 's', projectName: '字典测试赛艇改名' })]) });
  } finally {
    db.prepare("DELETE FROM user_team_permissions WHERE user_id=701 AND project='*' AND team='*'").run();
    db.prepare("DELETE FROM user_project_permissions WHERE user_id=701 AND project='*'").run();
    db.prepare("UPDATE users SET role='REG' WHERE id=701").run();
  }
});

it('DIY 测试成绩区分 Excel 百分比格式、原单位纯数字和相对力量', async () => {
  const scope = '?project=ROWING&team=' + encodeURIComponent('HTTP甲队');
  const response = await request('/test-template' + scope);
  const config = response.body as unknown as import('../../shared/test-template.ts').TestTemplatePreview;
  const catalog = new Map(config.catalog.map(metric => [metric.code, metric]));
  const groups = new Map(config.projectGroups.map(group => [group.id!, group]));
  const wingate = config.projectGroups.find(group => group.name === '30秒Wingate')!;
  const hardlift = config.projectGroups.find(group => group.name === '硬拉1RM')!;
  const percent = wingate.codes.find(code => catalog.get(code)?.label === '表现衰减率')!;
  const ratio = hardlift.codes.find(code => catalog.get(code)?.unit === 'kg/kg')!;
  const fields = [{ code: percent, projectId: wingate.id }, { code: ratio, projectId: hardlift.id }];
  const { resolveTestTemplateField, testTemplateSelectionKey } = await import('../../shared/test-template.ts');
  const expected = testTemplateSelectionKey(fields.map(field => resolveTestTemplateField(field, catalog, groups)!));
  const download = await fetch(`${base}/api/data-import/test-template/download${scope}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ fields, expected }),
  });
  expect(download.status, download.ok ? undefined : await download.clone().text()).toBe(200);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await download.arrayBuffer());
  const sheet = book.getWorksheet('运动员测试成绩')!;
  const row = sheet.getRows(2, sheet.rowCount - 1)!.find(entry => entry.getCell(1).value === formatAthleteNumber(701))!;
  const dates = ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'];
  for (const [index, value, format] of [
    [0, 0.5, '0%'],
    [1, 50, '0.00'],
    [2, 50, '0"%"'],
    [3, 0.29, '0.00%'],
    [4, 0, '0%'],
    [5, 0.29, '[>=1]0.00%;0.00"%"'],
    [6, 0.29, '[>=1]0.00;0.00%'],
  ] as const) {
    const entry = index === 0 ? row : sheet.addRow([null, '虚构队员', 'HTTP甲队']);
    entry.getCell(4).value = dates[index];
    entry.getCell(5).value = value;
    entry.getCell(5).numFmt = format;
    if (index === 0) entry.getCell(6).value = 1.5;
  }
  const form = new FormData();
  form.set('project', 'ROWING');
  form.set('team', 'HTTP甲队');
  form.set('file', new Blob([await book.xlsx.writeBuffer()]), 'DIY百分比审查.xlsx');
  const preview = await request('/analyze', 'POST', form);
  expect(preview.status, JSON.stringify(preview.body)).toBe(200);
  const batch = preview.body.batch!;
  expect(batch.errorCount).toBe(0);
  const values = [50, 50, 50, 29, 0, 0.29, 29];
  expect(batch.items.filter(item => item.metricCode === percent).map(item => item.valueNum)).toEqual(values);
  expect(batch.items.find(item => item.metricCode === percent && item.eventDate === dates[0])).toMatchObject({ rawValue: '50%' });
  expect(batch.items.find(item => item.metricCode === ratio)).toMatchObject({ valueNum: 1.5, unit: 'kg/kg' });
  expect((await request(`/batches/${batch.id}/commit`, 'POST', {})).status).toBe(200);
  const facts = db.prepare(`SELECT s.test_date AS date,m.value_num AS value,m.unit FROM test_measurements m
    JOIN test_sessions s ON s.id=m.test_session_id WHERE s.athlete_id=701 AND m.metric_code=? ORDER BY s.test_date`);
  expect(facts.all(percent)).toEqual(dates.map((date, index) => ({ date, value: values[index], unit: '%' })));
  expect(facts.all(ratio)).toEqual([{ date: dates[0], value: 1.5, unit: 'kg/kg' }]);
});

it('共享测试项目按运动项目读取和维护，已有队伍配置继续隔离', async () => {
  const endpoint = '/test-template/projects';
  const libraryScope = '?project=ROWING';
  const teamScope = libraryScope + '&team=' + encodeURIComponent('HTTP甲队');
  const input = { name: '无需选队的共享力量测试', category: 'fitness', active: true, aliases: [], fields: [{ code: 'squat_kg' }] };
  expect((await request(endpoint + libraryScope)).status).toBe(200);
  expect((await request(endpoint + '?project=CANOE_SLALOM')).status).toBe(403);
  expect((await request(endpoint + libraryScope, 'POST', input)).status).toBe(403);
  const legacy = await request(endpoint + teamScope, 'POST', { ...input, name: '已有队伍专用配置' });
  expect(legacy.status).toBe(201);
  expect(JSON.stringify((await request(endpoint + libraryScope)).body)).not.toContain('已有队伍专用配置');
  expect(JSON.stringify((await request('/test-template' + teamScope)).body)).toContain('已有队伍专用配置');

  db.prepare("UPDATE users SET role='TD' WHERE id=701").run();
  db.prepare("INSERT INTO user_team_permissions (user_id,project,team,granted_by) VALUES (701,'ROWING','*',701)").run();
  try {
    const shared = await request(endpoint + libraryScope, 'POST', input);
    expect(shared.status).toBe(201);
    expect((await request(endpoint, 'POST', input)).status).toBe(403);
    expect(shared.body).toMatchObject({ project: { name: input.name, teamScoped: false, editable: true } });
    const { project: { id } } = shared.body as unknown as { project: { id: string } };
    const idPath = endpoint + '/' + encodeURIComponent(id) + libraryScope;
    expect((await request(idPath, 'PATCH', { active: false }, otherToken)).status).toBe(404);
    expect((await request(idPath, 'PATCH', { active: false })).status).toBe(200);
    expect(JSON.stringify((await request('/test-template' + teamScope)).body)).not.toContain(input.name);
    expect((await request(idPath, 'PATCH', { active: true })).status).toBe(200);
    expect(JSON.stringify((await request('/test-template' + teamScope, 'GET', undefined, otherToken)).body)).toContain(input.name);
    const secondTeam = await request('/test-template' + libraryScope + '&team=' + encodeURIComponent('HTTP乙队'));
    expect(secondTeam.status).toBe(200);
    expect(JSON.stringify(secondTeam.body)).toContain(input.name);
    expect(JSON.stringify(secondTeam.body)).not.toContain('已有队伍专用配置');
    expect((await request(endpoint + libraryScope, 'POST', { ...input, name: '已有队伍专用配置' })).status).toBe(409);
  } finally {
    db.prepare("DELETE FROM user_team_permissions WHERE user_id=701 AND team='*'").run();
    db.prepare("UPDATE users SET role='REG' WHERE id=701").run();
  }
});


it('通用 Excel 导入将带空格和不带空格的姓名关联到同一档案', async () => {
  const batch = await upload([
    ['姓名', '日期', '睡眠小时'],
    ['虚构队员', '2026-12-12', 8],
    ['虚　构  队 员', '2026-12-12', 7],
  ], '每日恢复', 'HTTP甲队');
  expect(batch.athleteCandidates).toHaveLength(1);
  expect(batch.athleteCandidates[0]).toMatchObject({ matchedAthleteId: 701 });
  expect(batch.items.map(item => item.athleteId)).toEqual([701, 701]);
});

it('通用导入允许一次确认所有缺档人员，提交时才为他们建档', async () => {
  const names = ['批量待建档甲', '批量待建档乙'];
  const batch = await upload([
    ['姓名', '日期', '睡眠小时'],
    ['虚构队员', '2026-12-15', 8],
    ...names.map(name => [name, '2026-12-15', 7]),
  ], '每日恢复', 'HTTP甲队');
  const pending = batch.athleteCandidates.filter(person => person.status === 'pending' && !person.matchedAthleteId);
  expect(pending.map(person => person.name).sort()).toEqual([...names].sort());
  const path = `/batches/${batch.id}`;
  const confirmed = await request(`${path}/athletes`, 'PUT', {
    corrections: pending.map(person => ({ id: person.id, matchedAthleteId: null, confirmed: true })),
  });
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
  const find = db.prepare('SELECT source, profile_status FROM athletes WHERE name = ?');
  expect(find.get(names[0])).toBeUndefined();
  expect(find.get(names[1])).toBeUndefined();
  const committed = await request(`${path}/commit`, 'POST', {});
  expect(committed.status, JSON.stringify(committed.body)).toBe(200);
  expect(committed.body).toMatchObject({ createdAthletes: 2, linkedAthletes: 1 });
  for (const name of names) {
    expect(find.get(name)).toEqual({ source: 'file_import', profile_status: 'incomplete' });
  }
});

it('识别体能计划模板并通过每日计划接口写入与读取，冲突时整批回滚', async () => {
  const { buildStrengthDayPlanWorkbook } = await import('../strength/strength-day-plan-workbook.ts');
  const teamId = (db.prepare("SELECT id FROM project_teams WHERE name = 'HTTP甲队'").get() as { id: number }).id;
  const authorization = `Bearer ${token}`;
  async function planFile(rows: (string | number)[][]) {
    const workbook = buildStrengthDayPlanWorkbook();
    workbook.getWorksheet('体能训练计划')!.addRows(rows);
    const file = new Blob([new Uint8Array(await workbook.xlsx.writeBuffer())]);
    const form = new FormData();
    form.append('file', file, '计划文件.xlsx');
    return form;
  }
  const date = '2026-12-17';
  const set = ['虚构队员', date, '杠铃深蹲', '最大力量', 8, 60];
  const secondSet = [' 虚　构  队员 ', date, '杠铃深蹲', '最大力量', 6, 65];
  const rows = [set, secondSet, ...Array.from({ length: 38 }, () => set)];
  const preview = await planFile(rows);
  preview.append('project', 'ROWING');
  preview.append('team', 'HTTP甲队');
  const analyzed = await fetch(`${base}/api/data-import/analyze`, { method: 'POST', headers: { authorization }, body: preview });
  expect(analyzed.status).toBe(200);
  expect(await analyzed.json()).toEqual({ strengthDayPlan: { teamId, plans: 1, sets: 40 } });
  const url = `${base}/api/athletes/701/strength-day-plan?project=ROWING&date=${date}`;
  const read = async (path = url) => {
    const response = await fetch(path, { headers: { authorization } });
    expect(response.status).toBe(200);
    return await response.json() as StrengthDayPlan;
  };
  expect((await read()).actions).toEqual([]);
  const importPlan = async (rows: (string | number)[][], confirmedNames?: string[]) => {
    const form = await planFile(rows);
    if (confirmedNames) form.append('confirmedNames', JSON.stringify(confirmedNames));
    return fetch(`${base}/api/strength-day-plan/import?project=ROWING&teamId=${teamId}`, {
      method: 'POST', headers: { authorization }, body: form,
    });
  };
  const imported = await importPlan(rows);
  expect(imported.status).toBe(200);
  expect(await imported.json()).toEqual({ imported: 1, sets: 40 });
  const stored = await read();
  expect(stored.actions).toHaveLength(1);
  expect(stored.actions[0].name).toBe('杠铃深蹲');
  expect(stored.actions[0].sets.map(({ plannedReps, plannedWeightKg }) => [plannedReps, plannedWeightKg]))
    .toEqual(rows.map(row => row.slice(4)));
  const deniedTeamId = (db.prepare("SELECT id FROM project_teams WHERE name = 'HTTP乙队'").get() as { id: number }).id;
  const deniedForm = await planFile([['越权建档测试', date, ...set.slice(2)]]);
  deniedForm.append('confirmedNames', JSON.stringify(['越权建档测试']));
  const denied = await fetch(`${base}/api/strength-day-plan/import?project=ROWING&teamId=${deniedTeamId}`, {
    method: 'POST', headers: { authorization }, body: deniedForm,
  });
  expect(denied.status).toBe(403);
  const newDate = '2026-12-18';
  const conflict = await importPlan([['虚构队员', newDate, '俯卧撑', '', 8, 0], set]);
  expect(conflict.status).toBe(409);
  expect((await read(url.replace(date, newDate))).actions).toEqual([]);
  expect((await read()).actions).toEqual(stored.actions);
  const newSet = ['虚构队员', newDate, '俯卧撑', '', 8, 0];
  const missingName = '虚构新队员';
  const secondMissing = '虚构候补队员';
  const missingRows = [
    newSet,
    [missingName, newDate, '俯卧撑', '', 8, 0],
    ['虚构　新队员', newDate, '俯卧撑', '', 6, 0],
    [secondMissing, newDate, '俯卧撑', '', 5, 0],
  ];
  const people = [{ name: missingName, rows: [3, 4] }, { name: secondMissing, rows: [5] }];
  const previewMissing = await planFile(missingRows);
  previewMissing.append('project', 'ROWING');
  previewMissing.append('team', 'HTTP甲队');
  const checkedMissing = await fetch(`${base}/api/data-import/analyze`, {
    method: 'POST', headers: { authorization }, body: previewMissing,
  });
  expect(await checkedMissing.json()).toEqual({ strengthDayPlan: { teamId, plans: 3, sets: 4, missingAthletes: people } });
  for (const names of [undefined, [missingName]]) {
    const pending = await importPlan(missingRows, names);
    expect(await pending.json()).toEqual({ missingAthletes: people });
    expect((await read(url.replace(date, newDate))).actions).toEqual([]);
  }
  const findNewAthlete = db.prepare('SELECT id, team_id, profile_status, birth_date FROM athletes WHERE name = ?');
  expect(findNewAthlete.get(missingName)).toBeUndefined();
  const stale = await importPlan([...missingRows, set], [missingName, secondMissing]);
  expect(stale.status).toBe(409);
  expect(findNewAthlete.get(missingName)).toBeUndefined();
  expect(findNewAthlete.get(secondMissing)).toBeUndefined();
  db.exec(`CREATE TEMP TRIGGER reject_new_plan_for_test BEFORE INSERT ON strength_day_statuses
    WHEN NEW.athlete_id <> 701 BEGIN SELECT RAISE(IGNORE); END`);
  try {
    const failed = await importPlan(missingRows, [missingName, secondMissing]);
    expect(failed.status).toBe(409);
    expect(findNewAthlete.get(missingName)).toBeUndefined();
    expect(findNewAthlete.get(secondMissing)).toBeUndefined();
    expect((await read(url.replace(date, newDate))).actions).toEqual([]);
  } finally {
    db.exec('DROP TRIGGER reject_new_plan_for_test');
  }
  const created = await importPlan(missingRows, [missingName, secondMissing]);
  expect(created.status).toBe(200);
  expect(await created.json()).toEqual({ imported: 3, sets: 4, createdAthletes: 2 });
  const newAthlete = findNewAthlete.get(missingName) as { id: number };
  expect(newAthlete).toMatchObject({ team_id: teamId, profile_status: 'incomplete', birth_date: null });
  expect((await read(url.replace('/701/', `/${newAthlete.id}/`).replace(date, newDate))).actions)
    .toMatchObject([{ sets: [{ plannedReps: 8 }, { plannedReps: 6 }] }]);
  const anotherDate = '2026-12-23';
  const spacedSet = ['虚构　队 员', anotherDate, ...newSet.slice(2)];
  const sameNameId = db.prepare("INSERT INTO athletes (name, project, team, team_id) VALUES (?, 'ROWING', 'HTTP乙队', ?)")
    .run('虚 构队员', deniedTeamId).lastInsertRowid;
  const direct = await importPlan([spacedSet]);
  expect(direct.status).toBe(200);
  expect((await read(url.replace(date, anotherDate))).actions).toMatchObject([
    { name: '俯卧撑', sets: [{ plannedReps: 8, plannedWeightKg: 0 }] },
  ]);

  db.prepare("UPDATE athletes SET team = 'HTTP甲队', team_id = ? WHERE id = ?").run(teamId, sameNameId);
  const ambiguousDate = '2026-12-19';
  const ambiguous = await importPlan([['虚构队员', ambiguousDate, ...newSet.slice(2)]]);
  expect(ambiguous.status).toBe(400);
  expect(await ambiguous.json()).toMatchObject({ message: expect.stringContaining('无法在当前队伍中唯一匹配') });
  expect((await read(url.replace(date, ambiguousDate))).actions).toEqual([]);
});

it('教练无法使用统一导入模板、分析、批次和草稿接口', async () => {
  db.exec("UPDATE users SET role='SCC' WHERE id=701");
  try {
    for (const [method, path] of [
      ['GET', 'template'], ['POST', 'analyze'], ['GET', 'batches'], ['GET', 'batches/1'],
      ['DELETE', 'batches/1'], ['GET', 'batches/1/errors'], ['PUT', 'batches/1/items'],
      ['PUT', 'batches/1/athletes'], ['POST', 'batches/1/commit'],
      ['GET', 'draft-cleanup'], ['POST', 'draft-cleanup']
    ]) {
      const result = await fetch(base + '/api/data-import/' + path, {
        method, headers: { authorization: 'Bearer ' + token }
      });
      expect(result.status, method + ' ' + path).toBe(403);
    }
  } finally {
    db.exec("UPDATE users SET role='REG' WHERE id=701");
  }
});
