import { DatabaseSync } from 'node:sqlite';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import * as XLSX from '@e965/xlsx';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { initializeDatabase } from '../core/db-initialize.ts';
import { readTeamTrainingWorkbook } from './team-training-workbook.ts';
import type {
  TrainingPreview,
  TeamTrainingImportResult,
  TeamTrainingBoard,
  TeamTrainingStatistics,
} from '../../shared/team-training-stats.ts';

const fixture = vi.hoisted(() => ({ db: null as DatabaseSync | null }));
vi.mock('../core/db.ts', () => ({
  get db() {
    return fixture.db;
  },
}));

const secret = 'synthetic-team-statistics-test';
let db: DatabaseSync;
let server: Server;
let base: string;
const date = '2025-12-29'; // 属于 2026 年 ISO 第 1 周。
const rowingSheet = '全队训练负荷';
beforeAll(async () => {
  vi.stubEnv('JWT_SECRET', secret);
  db = new DatabaseSync(':memory:');
  fixture.db = db;
  initializeDatabase(db, { databasePath: ':memory:', databaseExistedBeforeStartup: true });
  db.exec(`
    INSERT INTO users(id,username,password_hash,display_name,role) VALUES
      (9701,'synthetic_team_stats','synthetic','合成教练','SCC'),
      (9702,'synthetic_team_athlete','synthetic','合成队员','ATL');
    INSERT INTO user_area_permissions(user_id,area_level,province,city,county,granted_by)
      VALUES(9701,'national','','','',9701);
    INSERT INTO user_project_permissions VALUES
      (9701,'ROWING',9701,CURRENT_TIMESTAMP),(9701,'CYCLING_ROAD',9701,CURRENT_TIMESTAMP);
    INSERT INTO user_team_permissions(user_id,project,team,granted_by) VALUES
      (9701,'ROWING','合成一队',9701),(9701,'CYCLING_ROAD','合成公路队',9701),
      (9701,'CYCLING_ROAD','合成周期队',9701);
    INSERT INTO project_teams(id,project,name) VALUES
      (9701,'ROWING','合成一队'),(9702,'ROWING','合成二队'),
      (9703,'CYCLING_ROAD','合成公路队'),(9704,'CYCLING_ROAD','合成周期队');
  `);
  const { registerTeamTrainingStatisticsRoutes } = await import('./team-training-routes.ts');
  const app = express();
  registerTeamTrainingStatisticsRoutes(app);
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('未取得测试端口');
  base = `http://127.0.0.1:${address.port}/api/team-training-stats`;
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
  vi.unstubAllEnvs();
});

const auth = (id = 9701) => ({
  Authorization: `Bearer ${jwt.sign({ id, sessionVersion: 1 }, secret)}`,
});
function workbook(
  sheetName: string,
  rows: unknown[][],
  configure?: (sheet: XLSX.WorkSheet) => void
) {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  configure?.(sheet);
  XLSX.utils.book_append_sheet(book, sheet, sheetName);
  // 工作簿的其他工作表即使包含数值，也不属于队级导入来源。
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([
      ['日期', '错误来源'],
      [date, 1000],
    ]),
    '全年统计'
  );
  return new Uint8Array(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }));
}
function rowing(rows: unknown[][]) {
  return workbook(
    rowingSheet,
    [
      ['日期', '3级有氧', null, '大力量', '恢复\n再生', '水上时间', '测功仪'],
      [null, 'HR＜75%', null, 'SM', 'RG'],
      [null, 'km', 'min', 'min', 'min', 'min', 'min'],
      ...rows,
    ],
    (sheet) => {
      sheet['!merges'] = ['A1:A3', 'B1:C1', 'B2:C2'].map(XLSX.utils.decode_range);
      sheet.G4 = { t: 'n', v: 99, f: 'RANDBETWEEN(1,100)' };
    }
  );
}
function upload(
  bytes: Uint8Array<ArrayBuffer>,
  target = { project: 'ROWING', teamId: 9701 },
  mappings = {},
  id = 9701
) {
  const body = new FormData();
  body.append('project', target.project);
  body.append('teamId', String(target.teamId));
  body.append('file', new Blob([bytes]), '合成训练.xlsx');
  body.append('mappings', JSON.stringify(mappings));
  return fetch(`${base}/import`, { method: 'POST', headers: auth(id), body });
}
const counts = () => db.prepare('SELECT COUNT(*) AS count FROM team_training_day_values').get();

it.each(['激流', '激流回旋'])('队伍训练统计可读取带「%s」项目列的工作簿', (projectName) => {
  const bytes = workbook(rowingSheet, [
    ['日期', '运动项目', `${projectName}训练`, '3级有氧'],
    [null, null, null, 'HR<75%'],
    [null, null, 'min', 'min'],
    [date, projectName, 999, 45],
  ]);

  const { entries } = readTeamTrainingWorkbook(Buffer.from(bytes));
  expect(entries.map(({ column, value }) => [column.category, value])).toEqual([['3级有氧', 45]]);
});

it('拒绝匿名、运动员角色、非授权队伍和队伍项目不符', async () => {
  const bytes = rowing([[date, 2, 45, 20, 60, 999]]);
  expect((await fetch(`${base}?project=ROWING&teamId=9701`)).status).toBe(401);
  expect((await upload(bytes, undefined, {}, 9702)).status).toBe(403);
  expect((await upload(bytes, { project: 'ROWING', teamId: 9702 })).status).toBe(403);
  expect((await upload(bytes, { project: 'CYCLING_ROAD', teamId: 9701 })).status).toBe(403);
  expect((await fetch(`${base}?project=ROWING&teamId=9702`, { headers: auth() })).status).toBe(403);
  expect((await upload(bytes, { project: 'CYCLING_ROAD', teamId: 9703 })).status).toBe(400);
  expect(counts()).toEqual({ count: 0 });
});

it('保存带日期的原始分项，忽略无日期和公式，重传更新非空值并保留真实0', async () => {
  const before = db.prepare('SELECT COUNT(*) AS count FROM training_sessions').get();
  const original = rowing([
    [date, 2, 45, 20, 60, 999],
    [null, null, null, null, 60],
  ]);
  const first = await upload(original);
  expect(first.status).toBe(200);
  expect(await first.json()).toEqual({
    status: 'imported',
    created: 4,
    updated: 0,
    unchanged: 0,
    undatedRows: 1,
    latestDate: date,
  });
  expect(await (await upload(original)).json()).toMatchObject({
    created: 0,
    updated: 0,
    unchanged: 4,
  });
  const change = await upload(rowing([[date, null, 0, 20]]));
  expect(await change.json()).toMatchObject({ created: 0, updated: 1, unchanged: 1 });
  const response = await fetch(`${base}?project=ROWING&teamId=9701&date=2026-01-01`, {
    headers: auth(),
  });
  expect(response.status).toBe(200);
  const stats = (await response.json()) as TeamTrainingStatistics;
  expect(stats).toMatchObject({
    start: date,
    end: '2026-01-04',
    anchorDate: '2026-01-01',
    buckets: [
      { start: date, minutes: 80, distance: 2 },
      ...Array.from({ length: 6 }, () => ({ minutes: null, distance: null })),
    ],
  });
  expect(stats.categories).toContainEqual({
    category: '3级有氧',
    unit: 'min',
    value: 0,
    waterGroup: 'water',
    lessonGroup: 'main',
  });
  expect(stats.categories.map((item) => item.category)).not.toContain('测功仪');
  expect(stats.buckets[0]).toMatchObject({ start: date, water: 0, maxStrength: 20, minutes: 80 });
  const boardResponse = await fetch(
    `${base}?project=ROWING&teamId=9701&date=2026-01-01&view=board`,
    { headers: auth() }
  );
  expect(boardResponse.status).toBe(200);
  const board = (await boardResponse.json()) as TeamTrainingBoard;
  expect(board.timeAnalysis).toMatchObject([
    { total: 0, points: [{ name: '3级有氧', value: 0, percentage: null }] },
    {
      total: 80,
      points: [
        { name: '恢复再生', value: 60, percentage: 75 },
        { name: '大力量', value: 20, percentage: 25 },
      ],
    },
  ]);
  expect(board.details.filter(({ category }) => category === '3级有氧')).toMatchObject([
    { unit: 'km', waterGroup: 'water' },
    { unit: 'min', waterGroup: 'water' },
  ]);
  expect(db.prepare('SELECT COUNT(*) AS count FROM training_sessions').get()).toEqual(before);
});

it('新列须先映射，映射随同数据事务保存，其他队伍不共用', async () => {
  const bytes = workbook('队伍训练统计', [
    ['日期', '公路骑行（km）', '轮组重量（kg）'],
    [date, 20, 1.2],
    ['2025-12-30', null, 1.4],
  ]);
  const target = { project: 'CYCLING_ROAD', teamId: 9703 };
  const before = counts();
  const preview = (await (await upload(bytes, target)).json()) as TeamTrainingImportResult;
  expect(preview.status).toBe('mapping_required');
  if (preview.status !== 'mapping_required') throw Error('预期收到待映射列');
  expect(counts()).toEqual(before);
  expect(preview.columns.map((column) => column.unit)).toEqual(['km', 'kg']);
  const mappings = Object.fromEntries(
    preview.columns.map((column, index) => [
      column.key,
      { category: index === 0 ? '公路骑行' : '轮组重量', unit: column.unit },
    ])
  );
  const wrongUnit = {
    ...mappings,
    [preview.columns[0].key]: { category: '公路骑行', unit: 'min' },
  };
  expect((await upload(bytes, target, wrongUnit)).status).toBe(400);
  expect(counts()).toEqual(before);
  expect(await (await upload(bytes, target, mappings)).json()).toMatchObject({
    status: 'imported',
    created: 3,
  });
  expect(await (await upload(bytes, target)).json()).toMatchObject({
    status: 'imported',
    unchanged: 3,
  });
  const stats = (await (
    await fetch(`${base}?project=CYCLING_ROAD&teamId=9703`, { headers: auth() })
  ).json()) as TeamTrainingStatistics;
  expect(stats.buckets[0]).toMatchObject({ distance: 20, minutes: null });
  expect(stats.otherMeasures).toContainEqual({
    date,
    category: '轮组重量',
    unit: 'kg',
    value: 1.2,
    waterGroup: null,
    lessonGroup: null,
  });
  expect(stats.otherMeasures.map((item) => item.value)).toEqual([1.2, 1.4]);
  expect(await (await upload(bytes)).json()).toMatchObject({ status: 'mapping_required' });
});

it('无效日期和重复来源冲突都不写入，数据库写入失败时回滚映射和分项', async () => {
  const before = counts();
  expect((await upload(rowing([['2026-02-30', 2, 45]]))).status).toBe(400);
  expect(
    (
      await upload(
        rowing([
          [date, 2, 45],
          [date, 3, 45],
        ])
      )
    ).status
  ).toBe(400);
  const bytes = workbook('队伍训练统计', [
    ['日期', '新测试（min）'],
    [date, 12],
  ]);
  const preview = (await (await upload(bytes)).json()) as Extract<
    TeamTrainingImportResult,
    { status: 'mapping_required' }
  >;
  db.exec(`CREATE TRIGGER synthetic_stats_failure BEFORE INSERT ON audit_logs
    WHEN NEW.action='IMPORT_TEAM_TRAINING_STATS' BEGIN SELECT RAISE(ABORT,'合成写入失败'); END;`);
  try {
    expect(
      (
        await upload(bytes, undefined, {
          [preview.columns[0].key]: { category: '新测试', unit: 'min' },
        })
      ).status
    ).toBe(500);
  } finally {
    db.exec('DROP TRIGGER synthetic_stats_failure');
  }
  expect(counts()).toEqual(before);
  expect(await (await upload(bytes)).json()).toMatchObject({ status: 'mapping_required' });
});

it('按自然周、月和年取数，年视图按月汇总并保留非加总指标的原值', async () => {
  const target = { project: 'CYCLING_ROAD', teamId: 9704 };
  const bytes = workbook('队伍训练统计', [
    ['日期', '公路骑行（km）', '轮组重量（kg）'],
    ['2023-12-31', 100, 1.1],
    ['2024-01-01', 10, 1.2],
    ['2024-02-28', 0, 1.3],
    ['2024-02-29', 8, 1.4],
    ['2024-03-01', 2, 1.5],
    ['2024-12-31', 5, 1.6],
    ['2025-01-01', 200, 1.7],
  ]);
  const preview = (await (await upload(bytes, target)).json()) as TeamTrainingImportResult;
  if (preview.status !== 'mapping_required') throw Error('预期收到待映射列');
  const mappings = Object.fromEntries(
    preview.columns.map((column) => [
      column.key,
      { category: column.unit === 'km' ? '公路骑行' : '轮组重量', unit: column.unit },
    ])
  );
  expect(await (await upload(bytes, target, mappings)).json()).toMatchObject({
    status: 'imported',
    latestDate: '2025-01-01',
  });
  const get = (query: string) =>
    fetch(`${base}?project=${target.project}&teamId=${target.teamId}${query}`, { headers: auth() });
  const monthly = (await (
    await get('&period=month&date=2024-02-29')
  ).json()) as TeamTrainingStatistics;
  expect(monthly).toMatchObject({ start: '2024-02-01', end: '2024-02-29' });
  expect(monthly.buckets).toHaveLength(29);
  expect(monthly.buckets.slice(-3)).toMatchObject([
    { start: '2024-02-27', distance: null },
    { start: '2024-02-28', distance: 0 },
    { start: '2024-02-29', distance: 8 },
  ]);
  expect(monthly.categories).toMatchObject([{ category: '公路骑行', unit: 'km', value: 8 }]);
  expect(monthly.otherMeasures.map(({ value }) => value)).toEqual([1.3, 1.4]);

  const annual = (await (
    await get('&period=year&date=2024-12-31')
  ).json()) as TeamTrainingStatistics;
  expect(annual).toMatchObject({ start: '2024-01-01', end: '2024-12-31' });
  expect(annual.buckets).toHaveLength(12);
  expect(annual.buckets.map(({ distance }) => distance)).toEqual([
    10,
    8,
    2,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    5,
  ]);
  expect(annual.categories).toMatchObject([{ value: 25 }]);
  expect(annual.otherMeasures.map(({ value }) => value)).toEqual([1.2, 1.3, 1.4, 1.5, 1.6]);

  const latest = (await (await get('')).json()) as TeamTrainingStatistics;
  expect(latest).toMatchObject({
    start: '2024-12-30',
    end: '2025-01-05',
    anchorDate: '2025-01-01',
  });
  expect((await get('&period=quarter')).status).toBe(400);
  expect((await get('&period=month&date=2025-02-29')).status).toBe(400);
});

it('看板复用同一原始事实，补齐分类，保存手选分组并按周期提供可对账明细', async () => {
  const target = { project: 'CYCLING_ROAD', teamId: 9704 };
  const bytes = workbook('队伍训练统计', [
    [
      '日期',
      '公路骑行（min）',
      '恢复训练（min）',
      '队内自定义（min）',
      '未知（min）',
      '看板负重（kg）',
    ],
    ['2020-02-01', 30, 10, 10, 10, 2],
    ['2020-02-29', 0, null, null, null, 3],
  ]);
  const preview = (await (await upload(bytes, target)).json()) as TeamTrainingImportResult;
  if (preview.status !== 'mapping_required') throw Error('预期需要映射');
  const mappings = Object.fromEntries(
    preview.columns.map(({ key, category, unit }) => [
      key,
      { category, unit, ...(category === '队内自定义' ? { lessonGroup: 'auxiliary' } : {}) },
    ])
  );
  expect((await upload(bytes, target, mappings)).status).toBe(200);
  expect(await (await upload(bytes, target)).json()).toMatchObject({
    status: 'imported',
    unchanged: 7,
  });
  const get = async (period: string, date: string) => {
    const response = await fetch(
      `${base}?project=CYCLING_ROAD&teamId=9704&view=board&period=${period}&date=${date}`,
      { headers: auth() }
    );
    expect(response.status).toBe(200);
    return (await response.json()) as TeamTrainingBoard;
  };
  const month = await get('month', '2020-02-29');
  expect(month.buckets).toHaveLength(29);
  expect(month.totals).toEqual({ minutes: 60, distance: null });
  expect(month.lessonRatio).toMatchObject([
    { name: '主课', value: 30, percentage: 50 },
    { name: '辅课', value: 20 },
    { name: '未分类', value: 10 },
  ]);
  expect(month.waterRatio).toEqual([]);
  expect(month.details.find(({ category }) => category === '公路骑行')?.values).toEqual({
    '2020-02-01': 30,
    '2020-02-29': 0,
  });
  const year = await get('year', '2020-02-29');
  expect(year.buckets).toHaveLength(12);
  expect(year.details.find(({ category }) => category === '公路骑行')?.values).toEqual({
    '2020-02-01': 30,
  });
  expect(year.details.find(({ category }) => category === '看板负重')).toMatchObject({
    total: null,
    values: { '2020-02-01': 2, '2020-02-29': 3 },
  });
  const week = await get('week', '2020-02-29');
  expect(week.lessonRatio).toEqual([{ name: '主课', value: 0, percentage: null }]);
  expect(
    (await fetch(`${base}?project=ROWING&teamId=9702&view=board`, { headers: auth() })).status
  ).toBe(403);
});

it('旧映射表可以原地升级，重复启动保留既有映射', async () => {
  const { initializeTeamTrainingStatistics } = await import('./team-training-stats.ts');
  const legacy = new DatabaseSync(':memory:');
  try {
    legacy.exec(`CREATE TABLE team_training_column_mappings (
      team_id INTEGER, project_code TEXT, source_key TEXT, category TEXT, unit TEXT,
      PRIMARY KEY(team_id,project_code,source_key));
      INSERT INTO team_training_column_mappings VALUES (1,'ROWING','source','原分项','min');`);
    initializeTeamTrainingStatistics(legacy);
    initializeTeamTrainingStatistics(legacy);
    expect(
      legacy
        .prepare('SELECT category,water_group,lesson_group FROM team_training_column_mappings')
        .get()
    ).toEqual({
      category: '原分项',
      water_group: null,
      lesson_group: null,
    });
  } finally {
    legacy.close();
  }
});

it('特邀观察员复用队伍训练统计读取，范围外及导入均被拒绝', async () => {
  db.prepare("UPDATE users SET role='OBS' WHERE id=9701").run();
  try {
    const allowed = await fetch(`${base}?project=ROWING&teamId=9701&date=${date}`, {
      headers: auth(),
    });
    expect(allowed.status).toBe(200);
    const denied = await fetch(`${base}?project=ROWING&teamId=9702&date=${date}`, {
      headers: auth(),
    });
    expect(denied.status).toBe(403);
    const write = await fetch(`${base}/import`, { method: 'POST', headers: auth() });
    expect(write.status).toBe(403);
  } finally {
    db.prepare("UPDATE users SET role='SCC' WHERE id=9701").run();
  }
});

it('跨周同步保留真实统计，拒绝错误拆分及过期版本，重复导入不新增版本', async () => {
  const day = '2021-03-01';
  const bytes = rowing([
    [day, 10, 60],
    ['2099-01-05', null, 40],
  ]);
  async function submit(confirmation?: unknown) {
    const form = new FormData();
    form.append('project', 'ROWING');
    form.append('teamId', '9701');
    form.append('file', new Blob([bytes]), '周统计.xlsx');
    if (confirmation) form.append('confirmation', JSON.stringify(confirmation));
    return fetch(base + (confirmation ? '/confirm' : '/preview'), {
      method: 'POST',
      headers: auth(),
      body: form,
    });
  }
  expect((await submit({ mode: 'plans', snapshot: '' })).status).toBe(403);
  db.exec(
    "INSERT INTO athletes(name,project,team,team_id) VALUES ('合成运动员','ROWING','合成一队',9701)"
  );
  const preview = (await (await submit()).json()) as TrainingPreview;
  expect(
    db.prepare('SELECT COUNT(*) n FROM team_training_day_values WHERE training_date=?').get(day)
  ).toEqual({ n: 0 });
  expect(preview).toMatchObject({
    status: 'preview',
    future: true,
    rows: [{ date: day, distanceKm: 10, durationMin: 60 }, { durationMin: 40 }],
  });
  const count = () => db.prepare('SELECT COUNT(*) n FROM training_plans WHERE team_id=9701').get();
  expect(count()).toEqual({ n: 0 });
  const first = { period: 'morning', distanceKm: 4, durationMin: 20 };
  const second = { period: 'afternoon', distanceKm: 6, durationMin: 40 };
  const future = { period: 'evening', distanceKm: null, durationMin: 40 };
  const request = {
    mode: 'both',
    snapshot: preview.snapshot,
    allocations: [[first, second], [future]],
  };
  expect((await submit({ ...request, allocations: [[first], [future]] })).status).toBe(400);
  db.exec(
    "CREATE TRIGGER fail_second BEFORE INSERT ON training_plans WHEN NEW.start_date='2099-01-05' BEGIN SELECT RAISE(ABORT,'模拟失败'); END"
  );
  expect((await submit(request)).status).toBe(500);
  expect(count()).toEqual({ n: 0 });
  db.exec('DROP TRIGGER fail_second');
  expect(await (await submit(request)).json()).toMatchObject({
    status: 'imported',
    changedWeeks: 2,
    latestDate: day,
  });
  expect((await submit(request)).status).toBe(409);
  request.snapshot = ((await (await submit()).json()) as TrainingPreview).snapshot;
  expect(await (await submit(request)).json()).toMatchObject({ changedWeeks: 0 });
  expect(count()).toEqual({ n: 2 });
  expect(
    db
      .prepare("SELECT COUNT(*) n FROM team_training_day_values WHERE training_date='2099-01-05'")
      .get()
  ).toEqual({ n: 0 });
  first.period = '早操';
  const published = db.prepare(
    "SELECT plan_data FROM training_plans WHERE team_id=9701 AND start_date=? AND status='published'"
  );
  const previous = JSON.parse((published.get(day) as { plan_data: string }).plan_data);
  const session = previous.sessions[0];
  session.intensity = 'RPE 5';
  session.notes = '保留备注';
  previous.overrides.push({
    sessionId: session.id,
    athleteId: (db.prepare('SELECT id FROM athletes WHERE team_id=9701').get() as { id: number })
      .id,
    changes: { durationMin: 15 },
    reason: '个人调整',
  });
  delete previous.sessions[1].statsSource;
  previous.sessions[1].durationMin = 30;
  db.prepare(
    'UPDATE training_plans SET plan_data=?, revision=revision+1 WHERE team_id=9701 AND start_date=?'
  ).run(JSON.stringify(previous), day);
  request.snapshot = ((await (await submit()).json()) as TrainingPreview).snapshot;
  expect(await (await submit(request)).json()).toMatchObject({
    status: 'review',
    changes: [{ overrides: 1 }, { overrides: 0 }],
  });
  expect(count()).toEqual({ n: 2 });
  expect(await (await submit({ ...request, reviewed: true, mode: 'plans' })).json()).toMatchObject({
    changedWeeks: 1,
    latestDate: null,
  });
  expect(count()).toEqual({ n: 3 });
  const updated = JSON.parse((published.get(day) as { plan_data: string }).plan_data);
  expect(updated.sessions).toMatchObject([
    { id: session.id, period: '早操', intensity: 'RPE 5', notes: '保留备注' },
    { durationMin: 40 },
  ]);
  expect(updated.overrides).toMatchObject([
    { sessionId: session.id, changes: { durationMin: 15 } },
  ]);
});
