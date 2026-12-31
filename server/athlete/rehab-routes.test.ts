import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import ExcelJS from 'exceljs';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { initializeDatabase } from '../core/db-initialize.ts';
import type {
  RehabImportPreview,
  RehabRecord,
  RehabRecordInput,
} from '../../shared/rehab-records.ts';

const fixture = vi.hoisted(() => ({
  db: null as DatabaseSync | null,
  createOrigin: null as ReturnType<typeof initializeDatabase>['upsertAthleteOrigin'] | null,
}));
vi.mock('../core/db.ts', () => ({
  get db() {
    return fixture.db;
  },
  upsertAthleteOrigin: (...args: Parameters<NonNullable<typeof fixture.createOrigin>>) =>
    fixture.createOrigin!(...args),
}));

const secret = 'synthetic-rehab-route-fixture';
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  vi.stubEnv('JWT_SECRET', secret);
  const db = new DatabaseSync(':memory:');
  fixture.db = db;
  fixture.createOrigin = initializeDatabase(db, {
    databasePath: ':memory:',
    databaseExistedBeforeStartup: true,
  }).upsertAthleteOrigin;
  db.exec(`
    INSERT INTO users (id, username, display_name, role, password_hash) VALUES
      (8801, 'rehab_test_a', '甲队治疗师', 'SCC', 'synthetic'),
      (8802, 'rehab_test_b', '乙队治疗师', 'SCC', 'synthetic'),
      (8803, 'rehab_test_coach', '甲队教练', 'SCC', 'synthetic');
    INSERT INTO coach_profiles (user_id, category) VALUES
      (8801, '康复治疗师'), (8802, '康复治疗师'), (8803, '专项教练');
    INSERT INTO project_teams (id, project, name) VALUES
      (8801, 'ROWING', '康复甲队'), (8802, 'ROWING', '康复乙队');
    INSERT INTO user_project_permissions (user_id, project, granted_by) VALUES
      (8801, 'ROWING', 8801), (8802, 'ROWING', 8802), (8803, 'ROWING', 8803);
    INSERT INTO user_team_permissions (user_id, project, team, granted_by) VALUES
      (8801, 'ROWING', '康复甲队', 8801), (8802, 'ROWING', '康复乙队', 8802), (8803, 'ROWING', '康复甲队', 8803);
    INSERT INTO athletes (id, name, team, team_id, project) VALUES
      (8802, '乙队队员', '康复乙队', 8802, 'ROWING');
    INSERT INTO injury_records (id, athlete_id, record_type, injury_name, body_part, status, onset_date, created_by)
      VALUES (8802, 8802, 'formal', '膝伤', '膝', 'rehab', '2025-01-01', 8802);
  `);
  const { registerAthleteRoutes } = await import('./athlete-routes.ts');
  const { registerRehabRoutes } = await import('./rehab-routes.ts');
  const app = express();
  app.use(express.json());
  registerAthleteRoutes(app);
  registerRehabRoutes(app);
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('测试端口不可用');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  fixture.db?.close();
  vi.unstubAllEnvs();
});

function call(user: number, path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${jwt.sign({ id: user, sessionVersion: 1 }, secret)}`);
  return fetch(baseUrl + path, { ...init, headers });
}

function createAthlete(user: number, team: string, requestId: string) {
  return call(user, '/api/admin/athletes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '康复测试队员',
      team,
      project: 'ROWING',
      rehabRequestId: requestId,
    }),
  });
}

function submit(user: number, athleteId: number, record: RehabRecordInput, file?: File) {
  const body = new FormData();
  body.set('record', JSON.stringify(record));
  if (file) body.set('files', file);
  return call(user, `/api/rehab/athletes/${athleteId}/records`, { method: 'POST', body });
}

it('空队建档、写入附件和回看均使用同一主档，并拦截越权或重复写入', async () => {
  const query = '/api/rehab/records?project=ROWING&teamId=8801';
  expect(await (await call(8801, query)).json()).toMatchObject({ total: 0, people: 0 });
  expect((await createAthlete(8801, '康复乙队', randomUUID())).status).toBe(400);
  expect((await createAthlete(8803, '康复甲队', randomUUID())).status).toBe(403);

  const key = randomUUID();
  const created = await createAthlete(8801, '康复甲队', key);
  expect(created.status).toBe(201);
  const { id: athleteId } = (await created.json()) as { id: number };
  expect(await (await createAthlete(8801, '康复甲队', key)).json()).toMatchObject({
    id: athleteId,
  });
  expect(
    fixture
      .db!.prepare('SELECT profile_status, birth_date FROM athletes WHERE id = ?')
      .get(athleteId)
  ).toMatchObject({ profile_status: 'incomplete', birth_date: null });
  expect(
    fixture.db!.prepare('SELECT 1 FROM users WHERE athlete_id = ?').get(athleteId)
  ).toBeUndefined();

  const record: RehabRecordInput = {
    requestId: randomUUID(),
    serviceDate: '2025-01-07',
    injuryId: null,
    treatment: '',
    assessment: '',
    minutes: null,
    painBefore: null,
    painAfter: 0,
    condition: '',
    reviewDate: null,
  };
  const file = new File(['%PDF-1.4\n合成测试资料\n%%EOF\n'], '康复资料.pdf', {
    type: 'application/pdf',
  });
  expect((await submit(8802, athleteId, record, file)).status).toBe(403);
  expect((await submit(8801, athleteId, { ...record, injuryId: 8802 }, file)).status).toBe(400);
  expect((await submit(8801, athleteId, record, new File(['text'], 'fake.png'))).status).toBe(400);

  const saved = await submit(8801, athleteId, record, file);
  expect(saved.status).toBe(201);
  const { id } = (await saved.json()) as { id: number };
  expect(await (await submit(8801, athleteId, record, file)).json()).toEqual({ id });
  const result = (await (await call(8801, query + '&from=2025-01-07&to=2025-01-07')).json()) as {
    records: RehabRecord[];
  };
  expect(result).toMatchObject({
    total: 1,
    people: 1,
    records: [
      {
        id,
        athleteId,
        painBefore: null,
        painAfter: 0,
        attachments: [{ name: '康复资料.pdf' }],
      },
    ],
  });
  const [attachment] = result.records[0].attachments;
  const filePath = `/api/rehab/athletes/${athleteId}/attachments/${attachment.id}`;
  expect((await call(8802, filePath)).status).toBe(403);
  expect((await call(8803, filePath)).status).toBe(403);
  expect((await call(8803, query)).status).toBe(403);
  expect((await call(8802, query)).status).toBe(403);
  expect(
    fixture.db!.prepare('SELECT 1 FROM injury_records WHERE athlete_id = ?').get(athleteId)
  ).toBeUndefined();
  const download = await call(8801, filePath);
  expect(download.status).toBe(200);
  expect(download.headers.get('cache-control')).toBe('no-store');
  expect(download.headers.get('content-type')).toBe('application/octet-stream');
  expect(await download.text()).toMatch(/^%PDF-/);

  const update = {
    ...record,
    requestId: randomUUID(),
    recordId: id,
    revision: 1,
    treatment: '已补记',
  };
  expect((await submit(8801, athleteId, update)).status).toBe(200);
  expect((await submit(8801, athleteId, update)).status).toBe(200);
  expect((await submit(8801, athleteId, { ...update, requestId: randomUUID() })).status).toBe(409);
  expect(await (await call(8801, query)).json()).toMatchObject({
    total: 1,
    records: [{ revision: 2, treatment: '已补记', attachments: [{ id: attachment.id }] }],
  });
});

it('复用人员匹配校对康复表，提交选中行，局部重试不重复导入', async () => {
  const db = fixture.db!;
  db.exec(`
    INSERT INTO athletes (id, name, team, team_id, project) VALUES
      (8811, '甲队同名', '康复甲队', 8801, 'ROWING'),
      (8812, '甲队同名', '康复甲队', 8801, 'ROWING'),
      (8813, '甲队独名', '康复甲队', 8801, 'ROWING');
    INSERT INTO injury_records (id, athlete_id, record_type, injury_name, body_part, side, status, onset_date, created_by)
      VALUES (8812, 8812, 'formal', '左膝记录', '膝', 'left', 'rehab', '2025-03-01', 8801);
  `);
  const scope = 'project=ROWING&teamId=8801';
  const download = await call(8801, `/api/rehab/import/template?${scope}`);
  expect(download.status).toBe(200);
  expect(download.headers.get('content-type')).toContain('spreadsheetml');
  expect((await call(8802, `/api/rehab/import/template?${scope}`)).status).toBe(403);

  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await download.arrayBuffer());
  const sheet = book.getWorksheet('康复记录')!;
  const prefilled = sheet.getRows(2, sheet.rowCount - 1)!.map((row) => row.getCell(1).value);
  expect(prefilled).toEqual(expect.arrayContaining(['ATL08811', 'ATL08812', 'ATL08813']));
  expect(prefilled).not.toContain('ATL08802');
  const firstRow = sheet.rowCount + 1;
  sheet.addRow([
    'ATL08811',
    '甲队同名',
    new Date('2025-03-02T00:00:00Z'),
    null,
    '手法',
    null,
    0,
    2,
    0,
  ]);
  sheet.addRow(['ATL08811', '甲队同名', '2025-03-02', null, '手法', null, 0, 2, 0]);
  sheet.addRow([null, '甲队同名', '2025-03-03', '坏编号', '康复训练']);
  sheet.addRow(['ATL08802', '乙队队员', '2025-03-03', null, '跨队记录']);
  sheet.addRow(['ATL08813', '错误姓名', '2025-03-03', null, '身份冲突']);
  sheet.addRow([null, '甲队独名', '2025-02-30', null, '治疗', null, null, null, 11]);
  sheet.addRow([null, '甲队独名', '2025-03-03', null, { formula: '"公式"', result: '公式' }]);
  const bytes = new Uint8Array(await book.xlsx.writeBuffer());
  const file = new File([bytes], 'rehab.xlsx');
  const send = (stage: 'preview' | 'commit', review: object, user = 8801) => {
    const body = new FormData();
    body.set('file', file);
    body.set('review', JSON.stringify(review));
    return call(user, `/api/rehab/import/${stage}?${scope}`, { method: 'POST', body });
  };
  expect((await send('preview', {}, 8803)).status).toBe(403);
  expect((await send('preview', {}, 8802)).status).toBe(403);

  const previewResponse = await send('preview', {});
  const previewBody = await previewResponse.text();
  expect(previewResponse.status, previewBody).toBe(200);
  const preview = JSON.parse(previewBody) as RehabImportPreview;
  expect(preview.rows.map((row) => row.status)).toEqual([
    'ready',
    'ready',
    'error',
    'error',
    'error',
    'error',
    'error',
  ]);
  expect(preview.rows[0]).toMatchObject({
    row: firstRow,
    athleteId: 8811,
    serviceDate: '2025-03-02',
  });
  expect(preview.rows[2]).toMatchObject({ athleteId: null, invalidInjury: true });
  expect(preview.rows[3].athleteId).toBeNull();
  expect(preview.rows[4].athleteId).toBeNull();
  expect(preview.rows[5].errors).toEqual(
    expect.arrayContaining([
      expect.stringContaining('服务日期'),
      expect.stringContaining('治疗后疼痛'),
    ])
  );
  expect(preview.rows[6].errors).toEqual(expect.arrayContaining([expect.stringContaining('公式')]));
  expect(
    db.prepare('SELECT 1 FROM rehab_records WHERE athlete_id BETWEEN 8811 AND 8813').get()
  ).toBeUndefined();

  const edits = [
    { row: firstRow + 2, athleteId: 8812, injuryId: 8812 },
    { row: firstRow + 5, values: { serviceDate: '2025-03-03', painAfter: '0' } },
  ];
  const reviewed = (await (await send('preview', { edits })).json()) as RehabImportPreview;
  expect(reviewed.rows[2]).toMatchObject({ status: 'ready', athleteId: 8812, injuryId: 8812 });
  expect(reviewed.rows[5]).toMatchObject({ status: 'ready', athleteId: 8813 });

  const selected = reviewed.rows.flatMap((row) =>
    row.status === 'ready' && row.athleteId && row.row !== firstRow + 5
      ? [{ row: row.row, athleteId: row.athleteId, injuryId: row.injuryId }]
      : []
  );
  const receipt = await send('commit', { edits, selected });
  expect(receipt.status).toBe(200);
  expect(await receipt.json()).toMatchObject({ created: 3, duplicates: 0, unwritten: 4 });
  expect(
    db
      .prepare(
        'SELECT COUNT(*) AS total FROM rehab_records WHERE athlete_id = 8811 AND pain_after = 0 AND minutes = 0'
      )
      .get()
  ).toMatchObject({ total: 2 });

  const repeated = await send('commit', { edits, selected });
  expect(await repeated.json()).toMatchObject({ created: 0, duplicates: 3, unwritten: 4 });
  const verified = (await (await send('preview', {})).json()) as RehabImportPreview;
  expect(verified.rows[2]).toMatchObject({ status: 'duplicate', athleteId: 8812, injuryId: 8812 });

  db.prepare("UPDATE athletes SET team = '康复乙队', team_id = 8802 WHERE id = 8813").run();
  const stale = await send('commit', {
    edits,
    selected: [{ row: firstRow + 5, athleteId: 8813, injuryId: null }],
  });
  expect(await stale.json()).toMatchObject({ created: 0, duplicates: 3, unwritten: 4 });
  expect(db.prepare('SELECT 1 FROM rehab_records WHERE athlete_id = 8813').get()).toBeUndefined();
});
