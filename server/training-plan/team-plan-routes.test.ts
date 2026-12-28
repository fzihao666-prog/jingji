import { initializeSystemData } from '../core/db-system-data.ts';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import type { Server } from 'node:http';
import type { TeamPlan, TeamPlanInput } from '../../shared/team-plan.ts';
import ExcelJS from 'exceljs';
import { buildWeekPlanWorkbook, readWeekPlanWorkbook } from './team-plan-week-workbook.ts';
const fixture = vi.hoisted(() => ({ db: null as DatabaseSync | null, ids: [1, 2], role: 'SCC' }));
vi.mock('../core/db.ts', () => ({
  get db() {
    return fixture.db;
  },
}));
vi.mock('../core/permissions.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../core/permissions.ts')>(),
  accessibleAthleteIds: () => fixture.ids,
}));
vi.mock('../core/auth.ts', () => ({
  requireAuth: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    Object.assign(req, { authUser: { id: 1, role: fixture.role, athleteId: 1 } });
    next();
  },
  requireRole:
    (...roles: string[]) =>
    (_req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (!roles.includes(fixture.role)) return res.status(403).json({ message: '无权维护计划' });
      next();
    },
}));
let server: Server;
let base: string;
beforeAll(async () => {
  const db = new DatabaseSync(':memory:');
  fixture.db = db;
  db.exec('CREATE TABLE user_area_permissions(user_id INTEGER,area_level TEXT,province TEXT,city TEXT,county TEXT)');
  db.exec(
    `CREATE TABLE audit_logs(user_id INTEGER,action TEXT,entity_type TEXT,entity_id INTEGER,detail TEXT);CREATE TABLE users(id INTEGER PRIMARY KEY,display_name TEXT,role TEXT,active INTEGER);INSERT INTO users VALUES(1,'教练甲','SCC',1);CREATE TABLE user_team_permissions(user_id INTEGER,project TEXT,team TEXT);INSERT INTO user_team_permissions VALUES(1,'赛艇','队伍');CREATE TABLE user_project_permissions(user_id INTEGER,project TEXT);INSERT INTO user_project_permissions VALUES(1,'赛艇');CREATE TABLE project_teams(id INTEGER PRIMARY KEY,project TEXT,name TEXT,active INTEGER);INSERT INTO project_teams VALUES(1,'赛艇','队伍',1);CREATE TABLE athletes(id INTEGER PRIMARY KEY,name TEXT,team_id INTEGER,project TEXT,active INTEGER);INSERT INTO athletes VALUES(1,'甲',1,'赛艇',1),(2,'乙',1,'赛艇',1);CREATE TABLE training_plans(id INTEGER PRIMARY KEY,athlete_id INTEGER NOT NULL,plan_date TEXT,start_date TEXT,end_date TEXT,title TEXT,plan_data TEXT,created_by INTEGER,updated_by INTEGER,updated_at TEXT,UNIQUE(athlete_id,plan_date));`
  );
  const { migrateTeamPlans } = await import('../core/team-plan-migration.ts');
  migrateTeamPlans(db);
  initializeSystemData(db);
  const { registerTeamPlanRoutes } = await import('./team-plan-routes.ts');
  const app = express();
  app.use(express.json());
  registerTeamPlanRoutes(app);
  server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('port');
  base = `http://127.0.0.1:${address.port}`;
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fixture.db?.close();
});
async function call(path: string, body?: unknown, method = 'POST') {
  const response = await fetch(base + '/api/team-plans' + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: response.status,
    ...((await response.json()) as { plan: TeamPlan; plans: TeamPlan[]; message?: string }),
  };
}
const data = {
  goal: '',
  focus: '',
  sessions: [
    {
      id: 's',
      date: '2026-10-17',
      category: 'special',
      content: '训练',
      durationMin: 90,
      distanceKm: 16,
    },
  ],
  overrides: [
    { athleteId: 1, sessionId: 's', changes: { durationMin: 60 }, reason: '减量' },
    { athleteId: 2, sessionId: 's', changes: { durationMin: 70 }, reason: '调整' },
  ],
};

it('小队表单按整队权限、项目和版本隔离', async()=>{
 const body={teamId:1,project:'赛艇',revision:0,forms:[{name:'核心',isDefault:true,session:{...data.sessions[0],category:'physical',items:[{id:'a',title:'平板支撑',fields:[{name:'时长',value:'60',unit:'秒',target:true,actual:true}]}]}}]}
 const save=(v=body)=>call('/forms',v,'PUT')
 expect((await save({...body,project:'排球'})).status).toBe(403)
 expect((await save({...body,forms:body.forms.concat(body.forms)})).status).toBe(400)
 expect((await save()).status).toBe(200)
 expect((await save()).status).toBe(409)
 expect(await call('?teamId=1&project=赛艇&week=2026-10-12',undefined,'GET')).toMatchObject({library:{revision:1,forms:[{name:'核心'}]}})
 expect((await save({...body,revision:1,forms:[]})).status).toBe(200)
})
it('下载模板并导入多个队伍计划草稿，按整队和项目授权校验，重传不重复写入', async () => {
  fixture.ids = [1, 2];
  fixture.role = 'SCC';
  const template = await fetch(base + '/api/team-plans/template');
  expect(template.status).toBe(200);
  expect(template.headers.get('content-type')).toContain('spreadsheetml.sheet');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(await template.arrayBuffer()) as unknown as Parameters<typeof book.xlsx.load>[0]);
  const first = book.getWorksheet(1)!;
  first.name = '第48周';
  first.getRow(2).values = ['2026-11-16', '星期一', '', '专项：水上划 30 分钟', '体能：力量训练'];
  first.getRow(3).values = ['2026-11-22', '星期日', '', '休息'];
  const second = book.addWorksheet('第49周');
  second.addRows([first.getRow(1).values as unknown[], ['2026-11-23', '星期一', '', '水上250米X6'], ['2026-11-29', '星期日', '', '休息']]);
  const upload = async (project = '赛艇') => {
    const payload = new FormData();
    const bytes = new Uint8Array(await book.xlsx.writeBuffer());
    payload.append('file', new Blob([bytes]), '队伍计划.xlsx');
    const response = await fetch(base + '/api/team-plans/import?' + new URLSearchParams({ project, teamId: '1' }), { method: 'POST', body: payload });
    const result = await response.json() as { drafts?: { sessions: number }[]; skipped?: number };
    return { status: response.status, ...result };
  };
  fixture.role = 'ATL';
  expect((await upload()).status).toBe(403);
  fixture.role = 'SCC';
  fixture.ids = [1];
  expect((await upload()).status).toBe(403);
  fixture.ids = [1, 2];
  expect((await upload('激流')).status).toBe(403);
  second.getCell('A2').value = '错误日期';
  expect((await upload()).status).toBe(400);
  expect((await call('', undefined, 'GET')).plans).toHaveLength(0);
  second.getCell('A2').value = '2026-11-23';
  expect(await upload()).toMatchObject({ status: 200, drafts: [{ sessions: 2 }, { sessions: 1 }], skipped: 0 });
  const drafts = (await call('', undefined, 'GET')).plans;
  expect(drafts).toHaveLength(2);
  expect(drafts.every((plan) => plan.status === 'draft')).toBe(true);
  expect(drafts[1].data.focus).toContain('2026-11-22 上午：休息');
  expect(drafts[1].data.sessions.map((session) => session.category)).toEqual(['special', 'physical']);
  expect(await upload()).toMatchObject({ status: 200, drafts: [], skipped: 2 });
  first.getCell('D2').value = '不同的计划内容';
  expect((await upload()).status).toBe(409);
  expect((await call('', undefined, 'GET')).plans).toHaveLength(2);
  // 同文件既有测试共用内存库，恢复本用例新增的计划。
  fixture.db?.exec('DELETE FROM training_plans; DELETE FROM audit_logs');
});
it('整队授权、草稿隔离、CAS、确认发布和修订版本保留', async () => {
  fixture.ids = [1];
  expect(
    (
      await call('', {
        teamId: 1,
        title: '队伍',
        startDate: '2026-10-17',
        endDate: '2026-10-17',
        data,
      })
    ).status
  ).toBe(403);
  fixture.ids = [1, 2];
  const created = await call('', {
    teamId: 1,
    title: '队伍',
    startDate: '2026-10-17',
    endDate: '2026-10-17',
    data,
  });
  expect(created.status).toBe(200);
  const id = created.plan.id;
  fixture.role = 'ATL';
  fixture.ids = [1];
  expect((await call('', undefined, 'GET')).plans).toHaveLength(0);
  expect((await call(`/${id}/transition`, { revision: 1, action: 'submit' })).status).toBe(403);
  fixture.role = 'SCC';
  fixture.ids = [1, 2];
  expect((await call(`/${id}/transition`, { revision: 99, action: 'submit' })).status).toBe(409);
  expect((await call(`/${id}/transition`, { revision: 1, action: 'submit' })).plan.status).toBe(
    'pending'
  );
  expect((await call(`/${id}/transition`, { revision: 2, action: 'publish' })).status).toBe(409);
  expect(
    (await call(`/${id}/transition`, { revision: 2, action: 'publish', confirmed: true })).plan
      .status
  ).toBe('published');
  fixture.role = 'ATL';
  fixture.ids = [1];
  expect((await call('', undefined, 'GET')).plans[0].data.overrides).toHaveLength(1);
  fixture.role = 'SCC';
  fixture.ids = [1, 2];
  const revised = await call(`/${id}/transition`, { revision: 3, action: 'revise' });
  expect(revised.plan.version).toBe(2);
  await call(`/${revised.plan.id}/transition`, { revision: 1, action: 'submit' });
  await call(`/${revised.plan.id}/transition`, { revision: 2, action: 'publish', confirmed: true });
  const plans = (await call('', undefined, 'GET')).plans;
  expect(plans.find((p: { id: number }) => p.id === id)?.status).toBe('archived');
  expect(plans).toHaveLength(2);
  expect(plans.find((plan) => plan.id === id)?.archivedAt).toBeTruthy();
  expect(fixture.db?.prepare('SELECT count(*) AS n FROM audit_logs').get()).toEqual({ n: 6 });
  expect((await call(`/${id}/transition`, { revision: -1, action: 'submit' })).status).toBe(400);
  expect((await call('/bad/transition', { revision: 1, action: 'submit' })).status).toBe(400);
});

it('计划接口按队伍项目拒绝不适用活动，合法上下文保留且拒绝时无审计写入', async () => {
  fixture.role = 'SCC';
  fixture.ids = [1, 2, 3, 4];
  const db = fixture.db!;
  db.exec(
    "INSERT INTO project_teams VALUES(2,'VOLLEYBALL','排球队',1);INSERT INTO athletes VALUES(3,'丙',2,'VOLLEYBALL',1),(4,'丁',2,'VOLLEYBALL',1)"
  );
  try {
    const before = db.prepare('SELECT COUNT(*) AS n FROM audit_logs').get();
    const body = {
      teamId: 2,
      title: '排球计划',
      startDate: '2026-10-17',
      endDate: '2026-10-17',
      data: {
        ...data,
        overrides: [],
        sessions: [{ ...data.sessions[0], activityCode: 'on_water', intensity: '' }],
      },
    };
    expect((await call('', body)).status).toBe(400);
    expect(db.prepare('SELECT COUNT(*) AS n FROM audit_logs').get()).toEqual(before);
    const valid = await call('', {
      ...body,
      data: {
        ...body.data,
        sessions: [
          { ...body.data.sessions[0], activityCode: 'volleyball_technique', intensitySystem: '' },
        ],
      },
    });
    expect(valid.status).toBe(200);
    expect(valid.plan.data.sessions[0].activityCode).toBe('volleyball_technique');
  } finally {
    fixture.ids = [1, 2];
    fixture.role = 'SCC';
  }
});

it('周模板导入测功仪及力量子项并计算公里',async()=>{
 const team={project:'ROWING',name:'示例队'}
 const book=buildWeekPlanWorkbook('2026-12-07',team)
 const sheet=book.getWorksheet(1)!
 sheet.getCell('B1').value='周计划'
 sheet.getCell('C11').value='专项：测功仪\n子项：间歇|30||8|500|桨频=24=次/分\n体能：力量\n子项：深蹲|20||4||重量=50=kg'
 const result=readWeekPlanWorkbook(Buffer.from(await book.xlsx.writeBuffer()),team)
 expect(result.data.sessions).toMatchObject([{category:'special',distanceKm:4,durationMin:30,items:[{fields:[{name:'桨频',value:'24'}]}]},{category:'physical',durationMin:20}])
})
it.each(['激流', '激流回旋'])('整周计划将「%s」识别为激流项目', async (projectName) => {
  const team = { project: 'CANOE_SLALOM', name: '合成激流队' };
  const book = buildWeekPlanWorkbook('2026-12-07', team);
  const sheet = book.getWorksheet(1)!;
  sheet.getCell('B1').value = '冬训计划';
  sheet.getCell('B3').value = projectName;
  sheet.getCell('C11').value = '专项技术练习';

  const bytes = Buffer.from(await book.xlsx.writeBuffer());
  expect(readWeekPlanWorkbook(bytes, team).data.sessions).toHaveLength(1);
  expect(() => readWeekPlanWorkbook(bytes, { ...team, project: 'CANOE_SPRINT' })).toThrow('B3「项目」与当前选择不一致');
});

it.each([
  ['B1', '', 'B1「周计划名称」必填'],
  ['B2', '2026-12-08', 'B2「周一日期」'],
  ['B4', '其他队伍', 'B4「队伍」与当前选择不一致'],
  ['B6', '周'.repeat(101), 'B6「阶段周次」最多填写 100 字'],
  ['C11', '练'.repeat(4001), 'C11「周一上午」单项训练内容不能超过 4000 字'],
  ['F12', '误填到空隔列', 'F12 是分隔列'],
] as const)('周模板导入错误指出 %s 和原因', async (address, value, expected) => {
  const team = { project: 'CANOE_SLALOM', name: '合成激流队' };
  const book = buildWeekPlanWorkbook('2026-12-07', team);
  const sheet = book.getWorksheet(1)!;
  sheet.getCell('B1').value = '冬训计划';
  sheet.getCell(address).value = value;
  const bytes = Buffer.from(await book.xlsx.writeBuffer());
  expect(() => readWeekPlanWorkbook(bytes, team)).toThrow(expected);
});

it('周模板只预览，周计划按整队授权并拒绝重复或过期保存，发布保留旧版本', async () => {
  fixture.role = 'SCC';
  fixture.ids = [1, 2];
  const target = 'week=2026-12-07&teamId=1&project=赛艇';
  const template = await fetch(base + '/api/team-plans/template?' + target);
  expect(template.status).toBe(200);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(await template.arrayBuffer()) as unknown as Parameters<typeof book.xlsx.load>[0]);
  expect(book.worksheets).toHaveLength(1);
  expect(book.getWorksheet(1)?.getCell('B8').value).toBe('教练甲');
  const sheet = book.getWorksheet(1)!;
  expect(['A10', 'B10', 'C10', 'D10', 'E10'].map(cell => sheet.getCell(cell).value))
    .toEqual(['星期', '早操', '上午', '下午', '晚上']);
  expect(JSON.stringify(sheet.getCell('C10').note)).toContain('时长：30');
  expect(sheet.getCell('G1').value).toBe('填写规则');
  expect(JSON.stringify(sheet.getCell('B6').note)).toContain('第一周');
  expect(sheet.getCell('B6').dataValidation).toMatchObject({
    type: 'textLength', operator: 'lessThanOrEqual', formulae: [100], showErrorMessage: true,
  });
  expect(sheet.getCell('G10').value).toBe('填写示例（不导入）');
  expect(sheet.getCell('H11').value).toBe('专项技术练习\n时长：30\nRPE：5');
  expect(sheet.getCell('H16').value).toBe('起动技术练习\n放松拉伸');
  expect([11, 12, 13, 14, 15, 16, 17].map(row => sheet.getCell(row, 1).value))
    .toEqual(['周一', '周二', '周三', '周四', '周五', '周六', '周日']);
  sheet.getCell('B1').value = '冬训计划';
  sheet.getCell('B6').value = '第一周';
  sheet.getCell('B9').value = '训练重点\n恢复';
  sheet.getCell('B11').value = '休息';
  sheet.getCell('C11').value = '技术\n时长：20\nPRE：3\n节奏练习\n时长（分钟）：30\nRPE：5';
  sheet.getCell('D17').value = '未填写';
  sheet.getCell('E17').value = '训练复盘\nRPE：11';
  sheet.getCell('E14').value = '起动技术练习\n放松拉伸';
  sheet.getCell('D12').value = '基础力量\n时长:30.5 分钟\n强度：中等';
  const upload = async (workbook = book) => {
    const body = new FormData();
    body.append('file', new Blob([new Uint8Array(await workbook.xlsx.writeBuffer())]), '周计划.xlsx');
    const response = await fetch(base + '/api/team-plans/import?' + target, { method: 'POST', body });
    return { status: response.status, ...(await response.json() as { input: TeamPlanInput; conflicts: Array<{ id: number; revision: number }> }) };
  };
  fixture.ids = [1];
  expect((await upload()).status).toBe(403);
  expect((await fetch(base + '/api/team-plans/template?' + target)).status).toBe(403);
  fixture.ids = [1, 2];
  const before = await call('?' + target, undefined, 'GET');
  expect(before.plans).toEqual([]);
  const preview = await upload();
  expect(preview).toMatchObject({
    status: 200,
    input: { title: '冬训计划', startDate: '2026-12-07', endDate: '2026-12-13', data: {
      focus: '训练重点\n恢复', sessions: [
        { date: '2026-12-07', period: 'morning', content: '技术', durationMin: 20, intensity: 'RPE 3', distanceKm: null, sets: null },
        { date: '2026-12-07', period: 'morning', content: '节奏练习', durationMin: 30, intensity: 'RPE 5', distanceKm: null, sets: null },
        { date: '2026-12-08', period: 'afternoon', content: '基础力量', durationMin: 30.5, intensity: '中等' },
        { date: '2026-12-10', period: 'evening', content: '起动技术练习', durationMin: null, intensity: '' },
        { date: '2026-12-10', period: 'evening', content: '放松拉伸', durationMin: null, intensity: '' },
        { date: '2026-12-13', period: 'evening', content: '训练复盘\nRPE：11', intensity: '' },
      ],
      week: { phaseWeek: '第一周', slots: { '2026-12-07:早操': 'rest' } },
    } },
  });
  expect((await call('?' + target, undefined, 'GET')).plans).toEqual([]);
  const legacy = new ExcelJS.Workbook();
  const legacySheet = legacy.addWorksheet('专项周训练计划');
  for (let row = 1; row <= 9; row++) legacySheet.getRow(row).values = sheet.getRow(row).values;
  legacySheet.addRows([
    ['时段', '周一', '周二', '周三', '周四', '周五', '周六', '周日'],
    ['早操', '休息'],
    ['上午', sheet.getCell('C11').value, '未安排'],
    ['下午', '', sheet.getCell('D12').value],
    ['晚上', '', '', '', sheet.getCell('E14').value, '', '', sheet.getCell('E17').value],
  ]);
  expect(await upload(legacy)).toEqual(preview);
  sheet.getCell('A17').value = '周六';
  expect((await upload()).status).toBe(400);
  sheet.getCell('A17').value = '周日';
  sheet.getCell('F12').value = '误填到空隔列';
  expect((await upload()).status).toBe(400);
  sheet.getCell('F12').value = null;
  const input = { ...preview.input, teamId: 1 };
  const saves = await Promise.all([call('', input), call('', input)]);
  expect(saves.map(result => result.status).sort()).toEqual([200, 409]);
  const saved = saves.find(result => result.status === 200)!;
  expect(saved.plan).toMatchObject({ status: 'published', data: preview.input.data });
  fixture.role = 'ATL';
  expect((await call('?' + target, undefined, 'GET')).plans.map(plan => plan.id)).toEqual([saved.plan.id]);
  expect((await call('', input)).status).toBe(403);
  fixture.role = 'SCC';
  expect((await upload()).conflicts).toEqual([{ id: saved.plan.id, revision: saved.plan.revision }]);
  expect((await call('/' + saved.plan.id, { ...input, revision: 999 }, 'PUT')).status).toBe(409);
  const update = { ...input, revision: saved.plan.revision };
  expect((await call('/' + saved.plan.id, { ...update, title: ' ' }, 'PUT')).status).toBe(400);
  expect((await call('?' + target, undefined, 'GET')).plans.map(plan => plan.id)).toEqual([saved.plan.id]);
  const revised = await call('/' + saved.plan.id, {
    ...update, title: '冬训调整',
    data: { ...input.data, week: {
      ...input.data.week,
      slots: { ...input.data.week?.slots, '2026-12-07:morning': 'unscheduled' },
    } },
  }, 'PUT');
  expect(revised.plan).toMatchObject({ status: 'published', rootId: saved.plan.rootId, version: 2, title: '冬训调整' });
  expect(revised.plan.data.week?.slots).toEqual({ '2026-12-07:早操': 'rest' });
  expect((await call('?' + target, undefined, 'GET')).plans.map(plan => plan.id)).toEqual([revised.plan.id]);
  expect((await call('', undefined, 'GET')).plans.find(plan => plan.id === saved.plan.id)?.status).toBe('archived');
});

it('旧待发布的周计划可直接保存生效，空周和单日计划可以共存', async () => {
  fixture.role = 'SCC';
  fixture.ids = [1, 2];
  const startDate = '2026-12-14';
  const single = await call('', {
    teamId: 1, title: '单日执行计划', startDate, endDate: startDate,
    data: { sessions: [{ id: 'single', date: startDate, category: 'physical', content: '基础力量' }], overrides: [] },
  });
  const submitted = await call('/' + single.plan.id + '/transition', { revision: single.plan.revision, action: 'submit' });
  const published = await call('/' + single.plan.id + '/transition', { revision: submitted.plan.revision, action: 'publish', confirmed: true });
  expect(published.plan.status).toBe('published');

  const input = {
    teamId: 1, title: '周计划', startDate, endDate: '2026-12-20',
    data: { sessions: [], overrides: [], week: { phase: '', phaseWeek: null, coach: '', location: '', slots: {} } },
  };
  const target = '?week=2026-12-14&teamId=1&project=赛艇';
  const saved = await call('', { ...input, publishConfirmed: false });
  expect(saved.plan.status).toBe('published');
  fixture.db!.prepare("UPDATE training_plans SET status='pending',published_at=NULL WHERE id=?").run(saved.plan.id);
  const weekly = await call('/' + saved.plan.id, {
    ...input, revision: saved.plan.revision, title: '调整后的周计划',
  }, 'PUT');
  expect(weekly.plan.status).toBe('published');
  expect((await call(target, undefined, 'GET')).plans.map(plan => plan.id)).toEqual([weekly.plan.id]);
  expect((await call('', undefined, 'GET')).plans.find(plan => plan.id === single.plan.id)?.status).toBe('published');
});

it('通过周表修订旧整周执行计划时，保留执行统计资格', async () => {
  fixture.role = 'SCC';
  fixture.ids = [1, 2];
  const input = {
    teamId: 1, title: '整周执行计划', startDate: '2026-12-21', endDate: '2026-12-27',
    data: { sessions: [{ id: 'execution', date: '2026-12-21', period: 'morning', category: 'physical', content: '基础力量' }], overrides: [] },
  };
  const original = await call('', input);
  const submitted = await call('/' + original.plan.id + '/transition', { revision: original.plan.revision, action: 'submit' });
  const published = await call('/' + original.plan.id + '/transition', { revision: submitted.plan.revision, action: 'publish', confirmed: true });
  expect(published.plan.status).toBe('published');

  const week = { phase: '', phaseWeek: null, location: '', coach: '', slots: {} };
  const revised = await call('/' + published.plan.id, {
    ...input, title: '修订后的执行计划', revision: published.plan.revision, publishConfirmed: true,
    data: { ...input.data, week },
  }, 'PUT');
  expect(revised.plan).toMatchObject({ rootId: original.plan.id, status: 'published', data: { week: { countsTowardExecution: true } } });

  const refreshed = await call('/' + revised.plan.id, {
    ...input, revision: revised.plan.revision, publishConfirmed: true, data: { ...input.data, week },
  }, 'PUT');
  expect(refreshed.plan.data.week?.countsTowardExecution).toBe(true);
  const database = fixture.db!;
  database.exec(`
    ALTER TABLE athletes ADD COLUMN team TEXT;
    CREATE TABLE training_sessions (
      id INTEGER, athlete_id INTEGER, session_date TEXT, session_order INTEGER,
      duration_min REAL, distance_km REAL, duration_reported INTEGER, distance_reported INTEGER,
      rpe REAL, training_type TEXT, structure_type TEXT, content TEXT, srpe REAL,
      source TEXT, quality TEXT, is_demo INTEGER
    );
    CREATE TABLE training_plan_execution_links (
      training_session_id INTEGER, plan_id INTEGER, session_id TEXT, target_json TEXT
    );
    INSERT INTO training_sessions VALUES
      (1, 1, '2026-12-21', 1, 45, 0, 1, 0, 4, '体能训练', '', '基础力量', 180, 'manual', 'valid', 0);
  `);
  database.prepare('UPDATE training_plans SET published_at=? WHERE id=?')
    .run('2026-12-20T08:00:00.000Z', refreshed.plan.id);
  database.prepare('INSERT INTO training_plan_execution_links VALUES (?,?,?,?)')
    .run(1, refreshed.plan.id, 'execution', JSON.stringify(refreshed.plan.data.sessions[0]));
  const { readPlanExecution } = await import('../core/plan-execution.ts');
  const execution = readPlanExecution(database, {
    athleteIds: [1], project: '赛艇', now: new Date('2026-12-22T02:00:00.000Z'),
  });
  expect(execution.athletes[0]).toMatchObject({ plannedSessions: 1, completionRate: 1 });
  expect(execution.athletes[0].lessonExecution.map(lesson => lesson.planId)).toEqual([refreshed.plan.id]);
});

it('计划分析按所选队伍和日期查询最新发布版本，省略周外数据与草稿', async () => {
  fixture.role = 'SCC';
  fixture.ids = [1, 2];
  const range = '?project=赛艇&teamId=1&from=2027-01-05&to=2027-01-13';
  const week = { phase: '', phaseWeek: null, location: '', coach: '', slots: {} };
  const session = (id: string, date: string) => ({
    id, date, category: 'special', period: 'morning', content: '专项练习', intensity: 'RPE 5', durationMin: 30,
  });
  const firstWeek = {
    teamId: 1, title: '第一周', startDate: '2027-01-04', endDate: '2027-01-10', publishConfirmed: true,
    data: { week, sessions: [session('first-outside', '2027-01-04'), session('first-inside', '2027-01-07')], overrides: [] },
  };
  const original = await call('', {
    ...firstWeek,
    data: { ...firstWeek.data, sessions: [{ ...session('old', '2027-01-07'), durationMin: 50 }] },
  });
  const revised = await call('/' + original.plan.id, { ...firstWeek, revision: original.plan.revision }, 'PUT');
  expect(revised.plan.status).toBe('published');
  await call('', {
    teamId: 1, title: '第二周', startDate: '2027-01-11', endDate: '2027-01-17', publishConfirmed: true,
    data: { week, sessions: [session('second-inside', '2027-01-12'), session('second-outside', '2027-01-14')], overrides: [] },
  });
  await call('', {
    teamId: 1, title: '第三周草稿', startDate: '2027-01-18', endDate: '2027-01-24',
    data: { sessions: [session('draft', '2027-01-18')], overrides: [] },
  });
  const query = async (search = range) => {
    const response = await fetch(base + '/api/team-plans' + search);
    return { status: response.status, body: await response.json() };
  };
  const expected = [
    { date: '2027-01-07', period: 'morning', durationMin: 30, intensity: 'RPE 5' },
    { date: '2027-01-12', period: 'morning', durationMin: 30, intensity: 'RPE 5' },
  ];
  expect(await query()).toEqual({ status: 200, body: { sessions: expected } });
  expect(await query(range.replace('01-13', '01-18'))).toEqual({
    status: 200, body: { sessions: [
      ...expected, { date: '2027-01-14', period: 'morning', durationMin: 30, intensity: 'RPE 5' },
    ] },
  });
  expect((await query(range.replace('teamId=1', 'teamId=2'))).status).toBe(403);
  expect((await query(range.replace('01-13', '01-04'))).status).toBe(400);
});

it('管理员可以读取授权空队伍的计划分析，仍须有队员才能创建计划', async () => {
  fixture.role = 'DMD';
  fixture.db!.exec(`
    INSERT INTO project_teams VALUES (30,'赛艇','空队伍',1),(31,'赛艇','未授权队伍',1);
    INSERT INTO user_team_permissions VALUES (1,'赛艇','空队伍');
  `);
  const period = '&from=2027-01-04&to=2027-01-10';
  try {
    const response = await fetch(`${base}/api/team-plans?project=赛艇&teamId=30${period}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sessions: [] });
    expect((await call(`?project=赛艇&teamId=31${period}`, undefined, 'GET')).status).toBe(403);
    expect((await call(`?project=激流&teamId=30${period}`, undefined, 'GET')).status).toBe(403);
    expect((await call('', {
      teamId: 30, title: '空队伍计划', startDate: '2027-01-04', endDate: '2027-01-10',
      data: { sessions: [], overrides: [], week: { phase: '', phaseWeek: null, location: '', coach: '', slots: {} } },
    })).status).toBe(403);
  } finally {
    fixture.role = 'SCC';
  }
});

it('已存的历史周课表可直接使用，时段备注不会混入周重点', async () => {
  const db = fixture.db!;
  const oldPlan = db.prepare(`INSERT INTO training_plans (athlete_id,plan_date,start_date,end_date,title,plan_data,
    created_by,updated_by,updated_at,model,team_id,status,published_at,version,root_id)
    VALUES (1,?,'2027-02-08','2027-02-14','旧 Excel',?,1,1,CURRENT_TIMESTAMP,'team',1,?,?,?,?)`);
  let rootId: number | null = null;
  for (const [status, duration] of [['published', 30], ['draft', 50]] as const) {
    const result: { lastInsertRowid: number | bigint } = oldPlan.run(status === 'published' ? 'week-import:100:2027-02-08' : 'fixture-revision', JSON.stringify({
      focus: '改进技术动作\n2027-02-08 下午：休息\n2027-02-09 上午：调整\n2027-02-10 下午：加强技术训练',
      week: { phase: '', phaseWeek: null, coach: '', location: '', slots: { '2027-02-08:afternoon': 'rest' } },
      sessions: [{ id: 'am', date: '2027-02-08', period: 'morning', category: 'special', content: '专项技术', durationMin: duration, intensity: 'RPE 5' }],
      overrides: [],
    }), status, status === 'published' ? '2027-02-07T09:00:00.000Z' : null, rootId ? 2 : 1, rootId);
    if (rootId === null) {
      rootId = Number(result.lastInsertRowid);
      db.prepare('UPDATE training_plans SET root_id=id WHERE id=?').run(rootId);
    }
  }
  const week = '?project=赛艇&teamId=1&week=2027-02-08';
  const weekly = await call(week, undefined, 'GET');
  expect(weekly.plans).toHaveLength(2);
  const official = weekly.plans.find(plan => plan.status === 'published')!;
  const draft = weekly.plans.find(plan => plan.status === 'draft')!;
  expect(official.data.sessions[0].durationMin).toBe(30);
  expect(draft.data.sessions[0].durationMin).toBe(50);
  expect(official.rootId).toBe(draft.rootId);
  expect(official.data.focus).toBe('改进技术动作\n2027-02-10 下午：加强技术训练');
  expect(draft.data.focus).toBe(official.data.focus);
  expect(official.data.week?.slots).toEqual({ '2027-02-08:afternoon': 'rest' });
  fixture.role = 'ATL';
  try {
    expect((await call(week, undefined, 'GET')).plans.map(plan => plan.id)).toEqual([official.id]);
  } finally {
    fixture.role = 'SCC';
  }
  const range = '?project=赛艇&teamId=1&from=2027-02-08&to=2027-02-14';
  expect(await call(range, undefined, 'GET')).toMatchObject({
    status: 200, sessions: [{ date: '2027-02-08', durationMin: 30, intensity: 'RPE 5' }],
  });
  db.prepare("UPDATE training_plans SET status='archived' WHERE id=?").run(official.id);
  expect((await call(week, undefined, 'GET')).plans.map(plan => plan.id)).toEqual([draft.id]);
  expect(await call(range, undefined, 'GET')).toMatchObject({
    status: 200, sessions: [{ date: '2027-02-08', durationMin: 50, intensity: 'RPE 5' }],
  });
  expect(await call('/' + draft.id, draft, 'PUT')).toMatchObject({
    status: 200, plan: { status: 'published', publishedAt: expect.any(String) },
  });
});
