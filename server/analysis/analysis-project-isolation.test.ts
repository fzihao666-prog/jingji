import type { AbilityEntry } from '../../shared/ability-model.ts';
import { abilityMeasurementKey, type AbilityModel, type AbilityModelsPayload, type AbilityResult } from '../../shared/ability-model.ts';
import { DatabaseSync } from 'node:sqlite';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { initializeDatabase } from '../core/db-initialize.ts';
import { PROJECTS } from '../../shared/projects.ts';

const fixture = vi.hoisted(() => ({ db: null as DatabaseSync | null }));
vi.mock('../core/db.ts', () => ({
  get db() {
    return fixture.db;
  },
}));
let db: DatabaseSync, server: Server, baseUrl: string;
const secret = 'synthetic-analysis-project-isolation';
beforeEach(async () => {
  vi.stubEnv('JWT_SECRET', secret);
  db = new DatabaseSync(':memory:');
  fixture.db = db;
  initializeDatabase(db, { databasePath: ':memory:', databaseExistedBeforeStartup: true });
  db.exec(`INSERT INTO users(id,username,password_hash,display_name,role) VALUES(9001,'analysis_isolation','synthetic','合成管理员','DMD');
    INSERT INTO user_project_permissions(user_id,project,granted_by) VALUES(9001,'*',9001);
    INSERT INTO user_area_permissions(user_id,area_level,province,city,county,granted_by) VALUES(9001,'national','','','',9001);
    INSERT INTO user_team_permissions(user_id,project,team,granted_by) VALUES(9001,'*','*',9001);
    INSERT INTO athletes(id,name,project,gender,birth_date) VALUES(9001,'合成转项运动员','ROWING','男','2000-01-01');`);
  const { registerAnalysisRoutes } = await import('./analysis-routes.ts');
  const { registerSpecialTrainingRoutes } = await import('../special/special-training-routes.ts');
  const app = express();
  app.use(express.json());
  registerAnalysisRoutes(app);
  const {registerTestTemplateRoutes} = await import('../data-import/test-template-routes.ts');
  registerTestTemplateRoutes(app);
  registerSpecialTrainingRoutes(app);
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('测试端口不可用');
  baseUrl = `http://127.0.0.1:${address.port}`;
});
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  db?.close();
  vi.unstubAllEnvs();
});
async function read(path: string) {
  const response = await fetch(baseUrl + path, {
    headers: { Authorization: `Bearer ${jwt.sign({ id: 9001, sessionVersion: 1 }, secret)}` },
  });
  expect(response.status).toBe(200);
  return response.json();
}
function train(date: string, project: string | null, status: string, duration: number) {
  db.prepare(
    `INSERT INTO training_sessions(athlete_id,session_date,training_type,structure_type,intensity_zone,duration_min,distance_km,project_code,project_status)
    VALUES(9001,?,'专项训练','连续训练','UT2',?,10,?,?)`
  ).run(date, duration, project, status);
}
function test(date: string, project: string | null, status: string, value: number) {
  const session = db
    .prepare(
      `INSERT INTO test_sessions(athlete_id,test_date,test_type,protocol,project_code,project_status) VALUES(9001,?,'力量素质测试','CMJ双手叉腰',?,?)`
    )
    .run(date, project, status);
  db.prepare(
    "INSERT INTO test_measurements(test_session_id,metric_code,value_num,unit) VALUES(?,'vertical_jump_cm',?,'cm')"
  ).run(Number(session.lastInsertRowid), value);
}
const range = 'from=2026-01-01&to=2026-01-31';
it('专项汇总只评价当前项目已确认事实，其他项目及待核实记录不改变结果', async () => {
  train('2026-01-01', 'ROWING', 'confirmed', 30);
  const baseline = await read(`/api/analysis/summary?project=ROWING&athleteId=9001&${range}`);
  train('2026-01-02', 'CANOE_SPRINT', 'confirmed', 300);
  train('2026-01-03', 'ROWING', 'pending_verification', 400);
  train('2026-01-04', null, 'pending_verification', 500);
  train('2026-01-05', 'ROWING', 'confirmed', 600);
  db.exec(
    "UPDATE training_sessions SET source='synthetic_30d_current_v1' WHERE session_date='2026-01-05'"
  );
  train('2026-01-06', 'ROWING', 'confirmed', 700);
  db.exec(
    "UPDATE training_sessions SET source='simulation_legacy' WHERE session_date='2026-01-06'"
  );
  expect(await read(`/api/analysis/summary?project=ROWING&athleteId=9001&${range}`)).toEqual(
    baseline
  );
});
it.each([
  'from=2026-01-31&to=2026-01-01',
  'from=2026-01-01&to=2026-01-31&extra=1',
  'from=2026-01-01&from=2026-01-02&to=2026-01-31',
])('个人雷达拒绝无法确定查询周期的参数（%s）', async (query) => {
  const response = await fetch(`${baseUrl}/api/athletes/9001/radar-models?${query}`, {
    headers: { Authorization: `Bearer ${jwt.sign({ id: 9001, sessionVersion: 1 }, secret)}` },
  });
  expect(response.status).toBe(400);
});

it('旧雷达只读取当前项目已确认测量，转项前测试和待核实记录不覆盖当前值', async () => {
  test('2026-01-01', 'ROWING', 'confirmed', 40);
  const path = `/api/athletes/9001/radar-models?${range}`;
  const baseline = await read(path);
  expect(baseline).toMatchObject({
    physical: {
      dimensions: expect.arrayContaining([
        expect.objectContaining({ key: 'vertical_jump', currentValue: 40 }),
      ]),
    },
  });
  test('2026-01-02', 'CANOE_SPRINT', 'confirmed', 90);
  test('2026-01-03', 'ROWING', 'pending_verification', 100);
  test('2026-01-04', null, 'pending_verification', 110);
  test('2026-01-05', 'ROWING', 'confirmed', 120);
  db.exec(
    "UPDATE test_sessions SET source='synthetic_30d_current_v1' WHERE test_date='2026-01-05'"
  );
  test('2026-01-06', 'ROWING', 'confirmed', 130);
  db.exec(
    "UPDATE test_measurements SET source='simulation_legacy' WHERE test_session_id IN (SELECT id FROM test_sessions WHERE test_date='2026-01-06')"
  );
  expect(await read(path)).toEqual(baseline);
});
it('公共原始记录保留待核实记录及归属提示，但排除已知其他项目事实', async () => {
  train('2026-01-01', 'ROWING', 'confirmed', 30);
  train('2026-01-02', 'CANOE_SPRINT', 'confirmed', 300);
  train('2026-01-03', 'ROWING', 'pending_verification', 400);
  train('2026-01-04', null, 'pending_verification', 500);
  const payload = await read(`/api/records?project=ROWING&athleteId=9001&${range}`);
  expect(payload).toMatchObject({
    records: [
      { date: '2026-01-01' },
      { date: '2026-01-03' },
      { date: '2026-01-04', projectCode: null, projectStatus: 'pending_verification' },
    ],
  });
});

const profileScope = {
  athleteId: 9001,
  accessibleAthleteIds: [9001],
  from: '2026-01-01',
  to: '2026-01-31',
  project: 'ROWING',
  teamId: null,
  teamAthleteIds: [9001],
};
it('档案RPE趋势排除其他项目、待核实及模拟训练', async () => {
  const { buildWellnessTrends } = await import('./athlete-profile-service.ts');
  train('2026-01-01', 'ROWING', 'confirmed', 30);
  db.exec('UPDATE training_sessions SET rpe=5');
  const baseline = buildWellnessTrends(profileScope);
  for (const [date, project, status, source] of [
    ['2026-01-02', 'CANOE_SPRINT', 'confirmed', 'manual'],
    ['2026-01-03', 'ROWING', 'pending_verification', 'manual'],
    ['2026-01-04', null, 'pending_verification', 'manual'],
    ['2026-01-05', 'ROWING', 'confirmed', 'synthetic_30d_current_v1'],
    ['2026-01-06', 'ROWING', 'confirmed', 'simulation_legacy'],
  ] as const) {
    train(date, project, status, 900);
    db.prepare('UPDATE training_sessions SET rpe=9,source=? WHERE session_date=?').run(
      source,
      date
    );
  }
  expect(buildWellnessTrends(profileScope)).toEqual(baseline);
});
it('档案最新测试及有氧摘要不被其他项目、待核实和模拟测试覆盖', async () => {
  const { buildProfileComparison, buildAerobicEndurance } =
    await import('./athlete-profile-service.ts');
  test('2026-01-01', 'ROWING', 'confirmed', 40);
  db.exec(
    "UPDATE test_measurements SET metric_code='erg_2k_sec',unit='秒' WHERE test_session_id IN (SELECT id FROM test_sessions WHERE athlete_id=9001)"
  );
  const comparison = () =>
    buildProfileComparison(profileScope).comparison.items.find(
      (row) => row.key === 'measurement:erg_2k_sec'
    );
  const baselineComparison = comparison();
  const baselineAerobic = buildAerobicEndurance(profileScope);
  expect(baselineComparison?.personalValue).toBe(40);
  expect(baselineAerobic.metrics[0]?.personalValue).toBe(40);
  for (const [date, project, status, source] of [
    ['2026-01-02', 'CANOE_SPRINT', 'confirmed', 'manual'],
    ['2026-01-03', 'ROWING', 'pending_verification', 'manual'],
    ['2026-01-04', null, 'pending_verification', 'manual'],
    ['2026-01-05', 'ROWING', 'confirmed', 'synthetic_30d_current_v1'],
    ['2026-01-06', 'ROWING', 'confirmed', 'simulation_legacy'],
  ] as const) {
    test(date, project, status, 90);
    db.prepare(
      "UPDATE test_measurements SET metric_code='erg_2k_sec',unit='秒',source=? WHERE test_session_id IN (SELECT id FROM test_sessions WHERE test_date=?)"
    ).run(source, date);
  }
  expect(comparison()).toEqual(baselineComparison);
  expect(buildAerobicEndurance(profileScope)).toEqual(baselineAerobic);
});

it.each([
  ['protocol', '另一协议'],
  ['protocol_version', 'v2'],
  ['context_key', 'outdoor'],
  ['side', 'right'],
  ['protocol_version', ''],
  ['protocol', ''],
])('档案团队比较不跨%s条件，完整相同条件才计算差异', async (field, otherValue) => {
  const { buildProfileComparison, buildAerobicEndurance } =
    await import('./athlete-profile-service.ts');
  db.exec("INSERT INTO athletes(id,name,project,gender) VALUES(9002,'合成队友','ROWING','男')");
  const scope = { ...profileScope, teamAthleteIds: [9001, 9002] };
  test('2026-01-10', 'ROWING', 'confirmed', 40);
  const teammate = db
    .prepare(
      "INSERT INTO test_sessions(athlete_id,test_date,test_type,protocol,project_code,project_status) VALUES(9002,'2026-01-10','测试','CMJ双手叉腰','ROWING','confirmed')"
    )
    .run();
  db.prepare(
    "INSERT INTO test_measurements(test_session_id,metric_code,value_num,unit) VALUES(?,'vertical_jump_cm',60,'cm')"
  ).run(Number(teammate.lastInsertRowid));
  db.exec(
    "UPDATE test_sessions SET protocol_version='v1',context_key='indoor' WHERE athlete_id IN (9001,9002); UPDATE test_measurements SET metric_code='erg_2k_sec',unit='秒',side='left' WHERE test_session_id IN (SELECT id FROM test_sessions WHERE athlete_id IN (9001,9002))"
  );
  const table = field === 'side' ? 'test_measurements' : 'test_sessions';
  const target = field === 'side' ? 'test_session_id' : 'id';
  db.prepare(`UPDATE ${table} SET ${field}=? WHERE ${target}=?`).run(
    otherValue,
    Number(teammate.lastInsertRowid)
  );
  const comparison = () =>
    buildProfileComparison(scope).comparison.items.find(
      (row) => row.key === 'measurement:erg_2k_sec'
    );
  expect(comparison()).toMatchObject({ personalValue: 40, teamMean: null, difference: null });
  expect(buildAerobicEndurance(scope).metrics[0]).toMatchObject({
    personalValue: 40,
    teamMean: null,
    difference: null,
  });
  const matchingValue = {
    protocol: 'CMJ双手叉腰',
    protocol_version: 'v1',
    context_key: 'indoor',
    side: 'left',
  }[field];
  db.prepare(`UPDATE ${table} SET ${field}=? WHERE ${target}=?`).run(
    matchingValue!,
    Number(teammate.lastInsertRowid)
  );
  expect(comparison()).toMatchObject({ teamMean: 50, difference: -10 });
  expect(buildAerobicEndurance(scope).metrics[0]).toMatchObject({ teamMean: 50, difference: -10 });
});
it('有氧趋势只连接相同明确协议版本、条件与侧别，未知版本仅展示原始值', async () => {
  const { buildAerobicEndurance } = await import('./athlete-profile-service.ts');
  for (const date of ['2026-01-01', '2026-01-02', '2026-01-03'])
    test(date, 'ROWING', 'confirmed', 40);
  db.exec(
    "UPDATE test_sessions SET protocol_version='v1',context_key='indoor' WHERE athlete_id=9001; UPDATE test_measurements SET metric_code='erg_2k_sec',unit='秒',side='left' WHERE test_session_id IN (SELECT id FROM test_sessions WHERE athlete_id=9001); UPDATE test_sessions SET context_key='outdoor' WHERE athlete_id=9001 AND test_date='2026-01-02'"
  );
  expect(buildAerobicEndurance(profileScope).trend?.points.map((point) => point.date)).toEqual([
    '2026-01-01',
    '2026-01-03',
  ]);
  db.exec(
    "UPDATE test_sessions SET protocol_version=NULL WHERE athlete_id=9001 AND test_date='2026-01-03'"
  );
  expect(buildAerobicEndurance(profileScope)).toMatchObject({
    metrics: [{ personalValue: 40, teamMean: null, difference: null }],
    trend: null,
  });
});

it.each(PROJECTS.filter((project) => project !== 'ROWING'))(
  '%s个人档案展示本项目实测成绩而不套用赛艇维度',
  async (project) => {
    db.prepare('UPDATE athletes SET project=? WHERE id=9001').run(project);
    test('2026-01-01', project, 'confirmed', 0);
    test('2026-01-02', project, 'confirmed', 45);
    test('2026-01-03', 'ROWING', 'confirmed', 99);
    db.exec(`
      INSERT INTO metric_definitions(code,label,domain,unit,direction,frequency)
      VALUES('profile_special_test','专项合成指标','project','s','lower_better','session');
    `);
    const specialSession = db.prepare(`
      INSERT INTO test_sessions(athlete_id,test_date,test_type,project_code,project_status)
      VALUES(9001,'2026-01-04','专项测试',?,'confirmed')
    `).run(project);
    db.prepare(`
      INSERT INTO test_measurements(test_session_id,metric_code,value_num,unit)
      VALUES(?,'profile_special_test',42,'s')
    `).run(specialSession.lastInsertRowid);
    const result = await read(`/api/athletes/9001/radar-models?${range}`);
    expect(result).toMatchObject({
      special: { dimensions: [], series: [{
        label: '专项合成指标', unit: 's',
        points: [{ date: '2026-01-04', value: 42 }],
      }] },
      physical: { dimensions: [], series: [{
        unit: 'cm', protocol: 'CMJ双手叉腰',
        points: [{ date: '2026-01-02', value: 45 }, { date: '2026-01-01', value: 0 }],
      }] },
    });
  }
);

it('非赛艇体能雷达仅使用已审核且协议匹配的正式参考', async () => {
  db.exec(`
    UPDATE athletes SET project='VOLLEYBALL' WHERE id=9001;
    INSERT INTO radar_reference_sources(id,project,name,url,source_year,protocol,verified_at)
    VALUES(9001,'VOLLEYBALL','合成标准','https://example.com',2025,'CMJ双手叉腰','2025-01-01');
    INSERT INTO radar_reference_values(source_id,project,radar_kind,metric_key,gender,applicability,
      value_num,unit,protocol,direction,source_type,review_status,source_nature,effective_from,
      dimension_version,measurement_codes,measurement_unit)
    VALUES(9001,'VOLLEYBALL','physical','vertical_jump','男','成人组',50,'cm','CMJ双手叉腰',
      'higher_better','public_reference','reviewed','official_research','2025-01-01',
      'v1','["vertical_jump_cm"]','cm');
  `);
  test('2026-01-02', 'VOLLEYBALL', 'confirmed', 40);
  test('2026-01-03', 'VOLLEYBALL', 'confirmed', 90);
  db.exec("UPDATE test_sessions SET protocol_version='' WHERE athlete_id=9001; UPDATE test_sessions SET protocol='助跑跳' WHERE test_date='2026-01-03'");
  const path = `/api/athletes/9001/radar-models?${range}`;
  expect(await read(path)).toMatchObject({
    physical: {
      dimensions: [{ key: 'vertical_jump', currentValue: 40, referenceValue: 50, achievedPercent: 80 }],
      series: expect.arrayContaining([
        expect.objectContaining({ protocol: '助跑跳', points: [{ date: '2026-01-03', value: 90 }] }),
      ]),
    },
  });
  db.exec("UPDATE radar_reference_values SET review_status='draft' WHERE source_id=9001");
  expect(await read(path)).toMatchObject({ physical: { dimensions: [] } });
});

it('训练记录按真实队伍过滤并拒绝非法及跨项目队伍', async () => {
  db.exec(`INSERT INTO project_teams(id,project,name) VALUES(9901,'ROWING','合成甲队'),(9902,'ROWING','合成乙队'),(9903,'CANOE_SPRINT','合成跨项目队');
    UPDATE athletes SET team_id=9901 WHERE id=9001;
    INSERT INTO athletes(id,name,project,gender,birth_date,team_id) VALUES(9002,'合成乙队运动员','ROWING','男','2000-01-01',9902);`);
  train('2026-01-01', 'ROWING', 'confirmed', 30);
  db.exec(`INSERT INTO training_sessions(athlete_id,session_date,training_type,structure_type,intensity_zone,duration_min,distance_km,project_code,project_status)
    VALUES(9002,'2026-01-01','专项训练','连续训练','UT2',90,10,'ROWING','confirmed');`);
  const payload = await read(`/api/records?project=ROWING&teamId=9901&${range}`) as { records: Array<{ athleteId: number }> };
  expect(payload.records.map((row) => row.athleteId)).toEqual([9001]);
  for (const [teamId, status] of [['abc',400],['-1',400],['9903',403],['9999',403]]) {
    const response = await fetch(`${baseUrl}/api/records?project=ROWING&teamId=${teamId}&${range}`, {
      headers: { Authorization: `Bearer ${jwt.sign({ id: 9001, sessionVersion: 1 }, secret)}` },
    });
    expect(response.status).toBe(status);
  }
});


it('测功仪参考要求登录并按观察员队伍所属项目授权', async () => {
  const path = '/api/special-champion-models/ergometer?project=ROWING';
  expect((await fetch(baseUrl + path)).status).toBe(401);
  db.prepare("UPDATE users SET role='OBS' WHERE id=9001").run();
  db.prepare('DELETE FROM user_project_permissions WHERE user_id=9001').run();
  db.prepare('DELETE FROM user_team_permissions WHERE user_id=9001').run();
  db.prepare("INSERT INTO user_project_permissions(user_id,project,granted_by) VALUES(9001,'ROWING',9001)").run();
  db.prepare("INSERT INTO user_team_permissions(user_id,project,team,granted_by) VALUES(9001,'ROWING','甲队',9001)").run();
  const headers = { Authorization: `Bearer ${jwt.sign({ id: 9001, sessionVersion: 1 }, secret)}` };
  expect((await fetch(baseUrl + '/api/analysis/model?project=ROWING', { headers })).status).toBe(200);
  expect((await fetch(baseUrl + '/api/analysis/model?project=CANOE_SPRINT', { headers })).status).toBe(403);
  const allowed = await fetch(baseUrl + path, { headers });
  expect(allowed.status).toBe(200);
  expect(await allowed.json()).toMatchObject({ project: 'ROWING', gender: 'MALE', testType: '2000M' });
  expect((await fetch(baseUrl + '/api/special-champion-models/ergometer?project=CANOE_SPRINT', { headers })).status).toBe(403);
  db.prepare('DELETE FROM user_team_permissions WHERE user_id=9001').run();
  expect((await fetch(baseUrl + path, { headers })).status).toBe(403);
});

it('档案保留部分信息缺失的导入实测值，但不用于正式雷达对比', async () => {
  test('2026-01-02', 'ROWING', 'confirmed', 42);
  db.exec("UPDATE test_sessions SET quality='partial',source='file_import' WHERE athlete_id=9001; UPDATE test_measurements SET quality='partial',source='file_import' WHERE test_session_id IN (SELECT id FROM test_sessions WHERE athlete_id=9001)");
  const result = await read(`/api/athletes/9001/radar-models?${range}`);
  expect(result).toMatchObject({ physical: {
    series: [expect.objectContaining({ points: [{ date: '2026-01-02', value: 42 }] })],
    dimensions: expect.arrayContaining([expect.objectContaining({ key: 'vertical_jump', currentValue: null })]),
  } });
});

it('自定义测试名称按指标领域归类，身体与FMS仍由各自模块展示', async () => {
  db.exec(`
    INSERT INTO metric_definitions(code,label,domain,unit,direction,frequency) VALUES
      ('profile_custom_fitness','自定义跳跃','fitness','cm','neutral','phase'),
      ('profile_custom_special','自定义专项','project','s','neutral','phase');
  `);
  for (const [code, type, value] of [
    ['profile_custom_fitness','弹跳评估',50], ['profile_custom_special','水上计时',60],
    ['vertical_jump_cm','身体测量',999], ['vertical_jump_cm','FMS测试',888],
  ] as const) {
    const session = db.prepare(`INSERT INTO test_sessions(athlete_id,test_date,test_type,project_code,project_status)
      VALUES(9001,'2026-01-02',?,'ROWING','confirmed')`).run(type);
    db.prepare('INSERT INTO test_measurements(test_session_id,metric_code,value_num,unit) VALUES(?,?,?,?)')
      .run(session.lastInsertRowid, code, value, code === 'profile_custom_special' ? 's' : 'cm');
  }
  const result = await read(`/api/athletes/9001/radar-models?${range}`);
  expect(result).toMatchObject({
    physical: { series: [expect.objectContaining({ label: '自定义跳跃', points: [{ date: '2026-01-02', value: 50 }] })] },
    special: { series: [expect.objectContaining({ label: '自定义专项', points: [{ date: '2026-01-02', value: 60 }] })] },
  });
});

it('训练队伍筛选保留授权的空队伍，跨项目及未授权队伍仍被拒绝', async () => {
  db.exec(`
    INSERT INTO project_teams(id,project,name) VALUES
      (9901,'ROWING','授权空队'),(9902,'ROWING','其他队'),(9903,'CANOE_SPRINT','同名队');
    UPDATE user_team_permissions SET project='ROWING',team='授权空队' WHERE user_id=9001;
  `);
  expect(await read('/api/overview/teams?project=ROWING')).toEqual({
    teams: [{ id: 9901, project: 'ROWING', name: '授权空队', athleteCount: 0 }],
  });
  expect(await read(`/api/records?project=ROWING&teamId=9901&${range}`)).toEqual({ records: [] });
  expect(await read(`/api/overview?project=ROWING&teamId=9901&${range}`)).toHaveProperty('overview');
  await read(`/api/physical-champion?project=ROWING&teamId=9901&${range}`);
  await read(`/api/special-training/overview?project=ROWING&teamId=9901&${range}`);
  expect(await read(`/api/special-tests?project=ROWING&teamId=9901&${range}`)).toEqual({ events: [] });
  const headers = { Authorization: `Bearer ${jwt.sign({ id: 9001, sessionVersion: 1 }, secret)}` };
  for (const teamId of [9902, 9903]) {
    const response = await fetch(`${baseUrl}/api/overview?project=ROWING&teamId=${teamId}&${range}`, { headers });
    expect(response.status).toBe(403);
  }
});

it('两类总览接口返回同一计划口径，并裁剪队伍、项目和运动员范围', async () => {
  db.exec(`INSERT INTO project_teams(id,project,name) VALUES(9901,'ROWING','合成计划队'),(9902,'ROWING','未授权计划队');
    UPDATE athletes SET team_id=9901,team='合成计划队' WHERE id=9001;
    UPDATE user_team_permissions SET project='ROWING',team='合成计划队' WHERE user_id=9001;
    INSERT INTO athletes(id,name,project,team_id) VALUES(9002,'合成其他队员','ROWING',9901),(9003,'合成无权队员','ROWING',9902);`);
  const insert = db.prepare(`INSERT INTO strength_day_statuses(project,athlete_id,training_date,status,plan_json,planned_duration_min)
    VALUES(?,?,'2026-01-05','在训',?,?)`);
  const actions = JSON.stringify([{ sets: [{ plannedWeightKg: 10, plannedReps: 10 }] }]);
  insert.run('ROWING', 9001, actions, 30);
  insert.run('ROWING', 9002, actions, 60);
  insert.run('ROWING', 9003, actions, 999);
  insert.run('VOLLEYBALL', 9001, actions, 999);
  const data = { sessions: [{ id: 'a', date: '2026-01-05', category: 'special', period: 'morning', durationMin: 75, intensity: 'RPE 5' }], overrides: [], week: { slots: {} } };
  db.prepare(`INSERT INTO training_plans(athlete_id,plan_date,start_date,end_date,title,plan_data,created_by,updated_by,model,team_id,status,published_at)
    VALUES(9001,'plan-overview-regression','2026-01-05','2026-01-11','合成计划',?,9001,9001,'team',9901,'published','2026-01-04')`)
    .run(JSON.stringify(data));
  expect(await read(`/api/overview?project=ROWING&teamId=9901&${range}`)).toMatchObject({ overview: { plan: {
    summary: { specialDurationMin: 75, physicalDurationMin: 45, totalDurationMin: 120, specialLoadAu: 375, physicalLoadKg: 200 },
  } } });
  expect(await read(`/api/athletes/9001/overview?project=ROWING&${range}`)).toMatchObject({ overview: { plan: {
    summary: { specialDurationMin: 75, physicalDurationMin: 30, totalDurationMin: 105, specialLoadAu: 375, physicalLoadKg: 100 },
  } } });
  const headers = { Authorization: `Bearer ${jwt.sign({ id: 9001, sessionVersion: 1 }, secret)}` };
  expect((await fetch(`${baseUrl}/api/overview?project=ROWING&teamId=9902&${range}`, { headers })).status).toBe(403);
  expect((await fetch(`${baseUrl}/api/athletes/9003/overview?project=ROWING&${range}`, { headers })).status).toBe(403);
  db.exec(`INSERT INTO users(id,username,password_hash,display_name,role,athlete_id)
    VALUES(9010,'synthetic_overview_athlete','synthetic','合成运动员账号','ATL',9001);`);
  const self = await fetch(`${baseUrl}/api/overview?project=ROWING&${range}`, {
    headers: { Authorization: `Bearer ${jwt.sign({ id: 9010, sessionVersion: 1 }, secret)}` },
  });
  expect(self.status).toBe(200);
  expect(await self.json()).toMatchObject({ overview: { plan: { summary: { physicalDurationMin: 30, specialLoadAu: 375 } } } });
});

it.each([
  ['fitness','握力','kg','higher_better',50,40],
  ['special','2000米测功仪','s','lower_better',360,400],
] as const)('雷达新增 %s 指标后可直接录入，标准在档案和冠军模型双向同步', async (kind,label,unit,direction,standard,value) => {
  db.exec(`INSERT INTO project_teams(id,project,name) VALUES(9901,'ROWING','合成队');
    UPDATE athletes SET team_id=9901 WHERE id=9001;`);
  const path='/api/athletes/9001/ability-models';
  const query='?'+range+'&teamId=9901&kind='+kind;
  const profile=query+'&profile=1';
  const request=(url:string,body:unknown,method='PUT')=>fetch(baseUrl+url,{
    method,headers:{Authorization:`Bearer ${jwt.sign({id:9001,sessionVersion:1},secret)}`,'Content-Type':'application/json'},
    body:JSON.stringify(body),
  });
  const code='inline:31';
  const addition={code,label,unit,direction};
  const draft={teamId:9901,kind,name:'队伍测试',additions:[addition],
    dimensions:[{name:label,metrics:[{code,side:'center',target:null,basisMode:'system'}]}]};
  const count=()=>db.prepare('SELECT count(*) AS n FROM metric_definitions').get()!.n;
  const before=count();
  const preview=await request(path+profile,draft,'POST');
  expect(preview.status,await preview.clone().text()).toBe(200);
  expect(count()).toBe(before);
  const saved=await request(path+profile, draft);
  expect(saved.status,await saved.clone().text()).toBe(200);
  const model=await saved.json() as AbilityModel;
  const metric=model.dimensions[0].metrics[0];
  expect(metric.code).not.toBe(code);
  expect(metric.measurement).toMatchObject({unit,direction,testType:kind==='fitness'?'体能测试':'专项测试'});
  if(kind==='special') expect(metric.code).toBe('erg_2k_sec');
  else expect(db.prepare("SELECT category,team_id FROM test_template_groups WHERE name='握力'").get())
    .toMatchObject({category:'fitness',team_id:9901});
  const formPath=path+'/results/2026-01-15/1'+profile+'&modelId='+model.id;
  const entry=await read(formPath) as AbilityEntry;
  expect(entry.fields).toHaveLength(1);
  expect(entry.fields[0]).toMatchObject({label,value:null,unit});
  expect(entry.fields[0].issue).toBeUndefined();
  expect((await request(formPath,{token:entry.token,changes:[{key:entry.fields[0].key,value}]})).status).toBe(200);
  const result=async (q:string)=>(await read(path+q) as AbilityModelsPayload).result!.dimensions[0].metrics[0];
  expect(await result(query)).toMatchObject({value,score:null});
  const existing=count();
  const updated=await request(path+profile,{...draft,id:model.id,revision:1,additions:[{...addition,standard}]});
  expect(updated.status,await updated.clone().text()).toBe(200);
  expect(count()).toBe(existing);
  const graded=await result(query);
  expect(graded).toMatchObject({value,score:kind==='fitness'?80:90,standard:{value:standard}});
  // 握力 60/50 与测功仪 360/300 均为 120%，历史测试仍使用原成绩。
  const better = kind === 'fitness' ? 60 : 300;
  const nextPath = formPath.replace('01-15','01-16');
  const next = await read(nextPath) as AbilityEntry;
  expect((await request(nextPath,{token:next.token,changes:[{key:next.fields[0].key,value:better}]})).status).toBe(200);
  const comparison = await read(path+query+'&comparison=1') as AbilityModelsPayload;
  expect(comparison.comparison).toMatchObject([{average:better,standard,sampleCount:1,percent:120}]);
  db.exec(`INSERT INTO athletes(id,name,project,gender,birth_date,team_id)
    VALUES(9002,'合成队友','ROWING','男','2000-01-01',9901);
    INSERT INTO users(id,username,password_hash,display_name,role,athlete_id)
    VALUES(9010,'test_member','synthetic','合成运动员','ATL',9001);`);
  const teammate = formPath.replace('9001','9002');
  const otherEntry = await read(teammate) as AbilityEntry;
  expect((await request(teammate,{token:otherEntry.token,changes:[{key:otherEntry.fields[0].key,value}]})).status).toBe(200);
  expect((await read(path+query+'&comparison=1') as AbilityModelsPayload).comparison)
    .toMatchObject([{average:(better+value)/2,sampleCount:2}]);
  const headers = {Authorization:'Bearer '+jwt.sign({id:9010,sessionVersion:1},secret),'Content-Type':'application/json'};
  const own = await fetch(baseUrl+path+query+'&comparison=1',{headers});
  expect(await own.json()).toMatchObject({comparison:[{average:better,sampleCount:1}]});
  const defaultPath = path+'/default'+query;
  expect((await fetch(baseUrl+defaultPath,{method:'PUT',headers,body:JSON.stringify({id:model.id})})).status).toBe(403);
  expect((await request(defaultPath.replace('9901','9902'),{id:model.id})).status).toBe(409);
  expect((await request(defaultPath.replace(kind,kind==='fitness'?'special':'fitness'),{id:model.id})).status).toBe(404);
  expect((await request(defaultPath,{id:model.id})).status).toBe(200);
  expect(await read(path+profile)).toMatchObject({teamDefaultId:model.id,selectedId:model.id});
  expect(await read(path.replace('9001','9002')+profile)).toMatchObject({teamDefaultId:model.id,selectedId:model.id});
  expect((await request(defaultPath,{id:null})).status).toBe(200);
  expect(await read(path+profile)).not.toHaveProperty('teamDefaultId');
  for (const q of [profile,query]) {
    const radar = (await read(path+q) as AbilityModelsPayload).result!;
    expect(radar.dimensions[0]).toMatchObject({score:120,metrics:[{value:better,score:120,reference:standard}]});
    expect(radar.beforeDimensions[0]).toMatchObject({score:kind==='fitness'?80:90,metrics:[{value}]});
  }
  const edit=await request(path+'/standard?'+range+'&modelId='+model.id,{teamId:9901,revision:2,
    token:graded.standard!.token,dimension:0,metric:0,value:standard+1,expectedRevision:1});
  expect(edit.status).toBe(200);
  expect(await result(profile)).toMatchObject({value:better,standard:{value:standard+1}});
  expect((await request(defaultPath,{id:model.id})).status).toBe(200);
  db.prepare('DELETE FROM athlete_ability_models WHERE id=?').run(model.id);
  expect(db.prepare('SELECT 1 FROM team_ability_defaults WHERE team_id=9901 AND kind=?').get(kind)).toBeUndefined();
  expect(db.prepare('SELECT 1 FROM test_sessions WHERE athlete_id=9001').get()).toBeDefined();
});

it('默认和旧模型新增指标不替换原口径，失败回滚项目库，未授权不可创建',async()=>{
  db.exec(`INSERT INTO project_teams(id,project,name) VALUES(9901,'ROWING','合成队');
    UPDATE athletes SET team_id=9901 WHERE id=9001;`);
  const path='/api/athletes/9001/ability-models';
  const query='?'+range+'&teamId=9901&kind=fitness&profile=1';
  const initial=(await read(path+query) as AbilityModelsPayload).defaultModel!;
  const dimensions=initial.dimensions.map(d=>({name:d.name,metrics:d.metrics.map(({measurement,...metric})=>({
    ...metric,catalogMeasurementKey:abilityMeasurementKey(measurement!),
  }))}));
  const addition={code:'inline:30',label:'握力',unit:'kg',direction:'higher_better',standard:50};
  const draft={teamId:9901,name:'旧版模型',additions:[addition],dimensions:[...dimensions,
    {name:'握力',metrics:[{code:addition.code,side:'center',target:null,basisMode:'system'}]}]};
  const save=(body:unknown)=>fetch(baseUrl+path+query,{
    method:'PUT',headers:{Authorization:`Bearer ${jwt.sign({id:9001,sessionVersion:1},secret)}`,'Content-Type':'application/json'},
    body:JSON.stringify(body),
  });
  const count=()=>db.prepare("SELECT count(*) AS n FROM test_template_groups WHERE team_id=9901").get()!.n;
  expect((await save({...draft,dimensions:[...draft.dimensions,{name:'无效',metrics:[{code:'bad',side:'center',target:null}]}]})).status).toBe(400);
  expect(count()).toBe(0);
  const res=await save(draft);
  expect(res.status,await res.clone().text()).toBe(200);
  const model=await res.json() as AbilityModel;
  expect(model.kind).toBeUndefined();
  expect(count()).toBe(1);
  const edit={...draft,id:model.id,revision:model.revision,additions:[{...addition,label:'新指标',standard:75}],
    dimensions:[...model.dimensions.map(d=>({name:d.name,metrics:d.metrics.map(({measurement,...metric})=>({
      ...metric,savedMeasurementKey:abilityMeasurementKey(measurement!),
    }))})),{name:'新指标',metrics:draft.dimensions.at(-1)!.metrics}]};
  const saved=await save(edit);
  expect(saved.status,await saved.clone().text()).toBe(200);
  expect((await saved.json() as AbilityModel).dimensions.slice(0,-1)).toEqual(model.dimensions);
  const form=await read(path+'/results/2026-01-10/1'+query+'&modelId='+model.id) as AbilityEntry;
  for (const label of ['握力','新指标']) {
    const field=form.fields.find(f=>f.label===label);
    expect(field).toMatchObject({unit:'kg',value:null});
    expect(field?.issue).toBeUndefined();
  }
  const training=await read(path+query.replace('&profile=1','')) as AbilityModelsPayload;
  expect(training.result?.dimensions.at(-1)?.metrics[0].standard?.value).toBe(75);
  db.exec("UPDATE users SET role='OBS' WHERE id=9001");
  expect((await save(draft)).status).toBe(403);
  expect(count()).toBe(2);
});

it('档案分项保存实测并回显，错误与冲突不覆盖同日记录，体脂保留同日体重', async () => {
  db.exec(`INSERT INTO project_teams(id,project,name) VALUES(9901,'ROWING','合成队');
    UPDATE athletes SET team_id=9901 WHERE id=9001;
    INSERT INTO athlete_body_measurements(athlete_id,measurement_date,weight_kg,source,quality,is_demo)
      VALUES(9001,'2026-01-10',75,'manual','valid',0);`);
  const path = '/api/athletes/9001/ability-models';
  const query = '?' + range + '&kind=fitness&profile=1&teamId=9901';
  const url = path + '/results/2026-01-10/1' + query;
  const entry = await read(url) as AbilityEntry;
  const fat = entry.fields.find(f => f.key.includes('body_fat_pct'))!;
  const squat = entry.fields.find(f => f.key.includes('squat_kg'))!;
  expect(fat).toMatchObject({unit:'%',value:null});
  expect(squat).toMatchObject({unit:'kg',value:null});
  const put = (token:string, changes:unknown, target=url) => fetch(baseUrl+target, {
    method:'PUT',headers:{Authorization:`Bearer ${jwt.sign({id:9001,sessionVersion:1},secret)}`,'Content-Type':'application/json'},
    body:JSON.stringify({token,changes}),
  });
  const strength = {key:squat.key,value:120};
  expect((await put(entry.token,[strength,{key:fat.key,value:101}])).status).toBe(400);
  expect((await put(entry.token,[strength,strength])).status).toBe(400);
  expect((await put(entry.token,[{key:'伪造',value:5}])).status).toBe(400);
  expect((await put(entry.token,[strength],url.replace('9901','9902'))).status).toBe(409);
  expect((await put(entry.token,[strength],url.replace('01-10','02-10'))).status).toBe(400);
  expect(await read(url)).toEqual(entry);
  expect((await put(entry.token,[strength,{key:fat.key,value:12}])).status).toBe(200);
  expect((await put(entry.token,[strength])).status).toBe(409);
  const saved = await read(url) as AbilityEntry;
  expect(saved.fields.find(f=>f.key===squat.key)?.value).toBe(120);
  expect((await put(saved.token,[{key:squat.key,value:125}])).status).toBe(200);
  expect(db.prepare('SELECT weight_kg,body_fat_pct FROM athlete_body_measurements WHERE athlete_id=9001').get())
    .toMatchObject({weight_kg:75,body_fat_pct:12});
  const profile = await read(path+query) as AbilityModelsPayload;
  expect(profile.result!.dimensions.flatMap(d=>d.metrics).filter(m=>m.value!==null).map(m=>m.value)).toEqual([12,125]);
  db.exec("UPDATE users SET role='OBS' WHERE id=9001");
  expect((await put(saved.token,[strength])).status).toBe(403);
});

it('专项实测按试次回显与汇总，其他队伍导入的同日成绩不可改写', async () => {
  db.exec(`INSERT INTO project_teams(id,project,name) VALUES(9901,'ROWING','合成队');
    UPDATE athletes SET team_id=9901 WHERE id=9001;
    INSERT INTO metric_definitions(code,label,domain,unit,direction,frequency)
      VALUES('ability_trials','专项多次计时','special','s','lower_better','phase');
    INSERT INTO test_template_metric_details(metric_code,value_kind,protocol,version,trial_mode)
      VALUES('ability_trials','time','计时协议',1,'average');`);
  const path = '/api/athletes/9001/ability-models';
  const query = '?' + range + '&kind=special&profile=1&teamId=9901';
  const put = (url:string, body:unknown) => fetch(baseUrl+url, {
    method:'PUT',headers:{Authorization:`Bearer ${jwt.sign({id:9001,sessionVersion:1},secret)}`,'Content-Type':'application/json'},
    body:JSON.stringify(body),
  });
  const model = await (await put(path+query,{teamId:9901,kind:'special',name:'专项计时',
    dimensions:[{name:'速度',metrics:[{code:'ability_trials',side:'center',target:50,basisMode:'team'}]}]})).json() as AbilityModel;
  const url = (attempt:number) => path+'/results/2026-01-15/'+attempt+query+'&modelId='+model.id;
  for (const [attempt,value] of [[1,60],[2,80]]) {
    const entry = await read(url(attempt)) as AbilityEntry;
    expect(entry.multipleAttempts).toBe(true);
    const {key} = entry.fields[0];
    expect((await put(url(attempt),{token:entry.token,changes:[{key,value}]})).status).toBe(200);
    expect((await read(url(attempt)) as AbilityEntry).fields[0].value).toBe(value);
  }
  const radar = await read(path+query) as AbilityModelsPayload;
  expect(radar.result!.dimensions[0].metrics[0].value).toBe(70);
  db.exec(`INSERT INTO data_import_batches(id,file_hash,source_filename,project,parser_version,status,summary_json,created_by)
      VALUES('other_team','other_hash','合成录入','ROWING','test','committed','{"teamId":9902}',9001);
    UPDATE test_measurements SET data_import_batch_id='other_team' WHERE metric_code='ability_trials';`);
  const protectedEntry = await read(url(1)) as AbilityEntry;
  expect(protectedEntry.fields[0]).toMatchObject({value:null,issue:expect.any(String)});
  expect((await put(url(1),{token:protectedEntry.token,changes:[{key:protectedEntry.fields[0].key,value:90}]})).status).toBe(400);
});

it('默认模型评分显示最近两次日期及真实零分', async () => {
  db.exec(`INSERT INTO project_teams(id,project,name) VALUES(9901,'ROWING','合成队');
    UPDATE athletes SET team_id=9901 WHERE id=9001;`);
  const path = '/api/athletes/9001/ability-models';
  const initial = await read(`${path}?${range}`) as AbilityModelsPayload;
  for (const [date, score] of [['2026-01-01', 5], ['2026-01-03', 80], ['2026-01-02', 0]] as const) {
    const response = await fetch(`${baseUrl}${path}/scores?${range}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${jwt.sign({ id: 9001, sessionVersion: 1 }, secret)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ teamId: 9901, modelKey: initial.modelKey, date, scores: Array(8).fill(score) }),
    });
    expect(response.status).toBe(200);
  }
  const data = await read(`${path}?${range}`) as AbilityModelsPayload;
  expect(data.result?.scoreDates).toEqual({ current: '2026-01-03', previous: '2026-01-02' });
  expect(data.result?.dimensions.map(({ score }) => score)).toEqual(Array(8).fill(80));
  expect(data.result?.beforeDimensions.map(({ score }) => score)).toEqual(Array(8).fill(0));
  const fitness = await read(`${path}?${range}&profile=1&kind=fitness`) as AbilityModelsPayload;
  expect(fitness.result?.scoreDates).toEqual(data.result?.scoreDates);
  expect(fitness.result?.beforeDimensions.map(({ score }) => score)).toEqual(Array(8).fill(0));
  expect(await read(`${path}?${range}&profile=1&kind=special`)).toMatchObject({
    models: [], selectedId: null, result: null,
  });
});

it('默认八维按授权目录与正式实测预览，可保存队伍评分设置', async () => {
  const path = `/api/athletes/9001/ability-models?${range}`;
  const unassigned = await read(path) as AbilityModelsPayload;
  expect(unassigned.canEdit).toBe(false);
  expect(unassigned.result?.dimensions).toHaveLength(8);

  db.exec(`
    UPDATE athletes SET project='WEIGHTLIFTING' WHERE id=9001;
    INSERT INTO project_teams(id,project,name) VALUES (9901,'WEIGHTLIFTING','合成举重队');
    UPDATE athletes SET team_id=9901 WHERE id=9001;
    INSERT INTO athlete_body_measurements(athlete_id,measurement_date,body_fat_pct,source,is_demo)
      VALUES (9001,'2026-01-02',20,'manual',0), (9001,'2026-01-04',15,'manual',0),
        (9001,'2026-01-06',6,'demo',1), (9001,'2026-02-01',10,'manual',0);
  `);
  const initial = await read(path) as AbilityModelsPayload;
  expect(initial.models).toEqual([]);
  expect(initial.selectedId).toBeNull();
  expect(initial.result?.dimensions.map(({ name }) => name)).toEqual([
    '体脂率', '纵跳摸高', '无氧能力', '速度', '有氧能力', '最大力量', '核心稳定', '力量耐力',
  ]);
  expect(initial.result?.dimensions.find(({ name }) => name === '速度')).toMatchObject({
    metrics: [], score: null,
  });
  expect(initial.result?.dimensions[0]).toMatchObject({
    score: null, metrics: [{ value: 15, status: 'no_reference' }],
  });
  expect(initial.result?.beforeDimensions[0].metrics[0].value).toBe(20);
  expect(db.prepare('SELECT id FROM athlete_ability_models WHERE team_id=9901').all()).toEqual([]);

  const model = initial.defaultModel!;
  const draft = {
    name: '举重队八维能力模型',
    teamId: 9901,
    dimensions: model.dimensions.map(({ name, metrics }) => ({
      name,
      metrics: metrics.map(({ measurement, ...metric }) => ({
        ...metric,
        ...(measurement && { catalogMeasurementKey: abilityMeasurementKey(measurement) }),
        ...(metric.code === 'body_fat_pct' && { basisMode: 'team', target: 12 }),
      })),
    })),
  };
  const write = (method: 'POST' | 'PUT') => fetch(baseUrl + path, {
    method,
    headers: {
      Authorization: `Bearer ${jwt.sign({ id: 9001, sessionVersion: 1 }, secret)}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(draft),
  });
  const preview = await write('POST');
  expect(preview.status).toBe(200);
  expect(await preview.json()).toMatchObject({
    beforeDimensions: [expect.objectContaining({ score: 60 }), ...initial.result!.beforeDimensions.slice(1)],
    dimensions: [expect.objectContaining({ score: 80 }), ...initial.result!.dimensions.slice(1)],
  });
  expect(db.prepare('SELECT id FROM athlete_ability_models WHERE team_id=9901').all()).toEqual([]);
  const save = await write('PUT');
  expect(save.status).toBe(200);
  const saved = await save.json() as AbilityModel;
  const reloaded = await read(path) as AbilityModelsPayload;
  expect(reloaded.selectedId).toBe(saved.id);
  expect(reloaded.defaultModel).toBeUndefined();
  expect(reloaded.result?.dimensions[0]).toMatchObject({ score: 80 });
});

it('删除能力模型校验队伍、权限和修订，保留测试实测并依次回退到剩余模型和默认模型', async () => {
  db.exec(`
    INSERT INTO project_teams(id,project,name) VALUES (9901,'ROWING','合成甲队'),(9902,'ROWING','合成乙队');
    UPDATE athletes SET team_id=9901 WHERE id=9001;
    INSERT INTO users(id,username,password_hash,display_name,role,athlete_id)
      VALUES (9002,'model_reader','synthetic','合成运动员','ATL',9001);
  `);
  test('2026-01-05', 'ROWING', 'confirmed', 45);
  const first = 'b18af737-2ad4-4ea7-80f4-83bd180fdbe1';
  const second = 'b18af737-2ad4-4ea7-80f4-83bd180fdbe2';
  const other = 'b18af737-2ad4-4ea7-80f4-83bd180fdbe3';
  const insert = db.prepare('INSERT INTO athlete_ability_models(id,team_id,name,dimensions_json,revision) VALUES (?,?,?,?,?)');
  const dimensions = JSON.stringify(['爆发力', '速度', '力量'].map((name) => ({
    name, metrics: [{ code: 'vertical_jump_cm', side: 'center', target: 50 }],
  })));
  insert.run(first, 9901, '合成模型甲', dimensions, 2);
  insert.run(second, 9901, '合成模型乙', dimensions, 1);
  insert.run(other, 9902, '合成其他队模型', dimensions, 1);
  const path = `/api/athletes/9001/ability-models?${range}`;
  const remove = (body: object, actor = 9001) => fetch(baseUrl + path, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${jwt.sign({ id: actor, sessionVersion: 1 }, secret)}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const input = { id: first, teamId: 9901, revision: 2 };
  expect((await remove(input, 9002)).status).toBe(403);
  expect((await remove({ ...input, id: 'default' })).status).toBe(400);
  expect((await remove({ ...input, revision: 1 })).status).toBe(409);
  expect((await remove({ ...input, teamId: 9902 })).status).toBe(409);
  expect((await remove({ ...input, id: other, revision: 1 })).status).toBe(404);

  db.exec(`
    CREATE TRIGGER reject_model_delete_audit BEFORE INSERT ON audit_logs
    WHEN NEW.action = 'DELETE_ABILITY_MODEL'
    BEGIN SELECT RAISE(ABORT, '测试审计写入失败'); END;
  `);
  expect((await remove(input)).status).toBe(500);
  expect(await read(`${path}&modelId=${first}`)).toMatchObject({ selectedId: first });
  db.exec('DROP TRIGGER reject_model_delete_audit');

  expect((await remove(input)).status).toBe(200);
  const alreadyRemoved = await remove(input);
  expect(alreadyRemoved.status).toBe(404);
  expect(await alreadyRemoved.json()).toMatchObject({ code: 'ABILITY_MODEL_NOT_FOUND' });
  expect(await read(path)).toMatchObject({ selectedId: second, models: [{ id: second }] });
  expect((await remove({ ...input, id: second, revision: 1 })).status).toBe(200);
  expect(await read(path)).toMatchObject({ selectedId: null, models: [], defaultModel: { name: '默认八维能力模型' } });
  expect(db.prepare('SELECT id FROM athlete_ability_models').all()).toEqual([{ id: other }]);
  expect(db.prepare(`SELECT m.value_num FROM test_measurements m
    JOIN test_sessions s ON m.test_session_id=s.id WHERE s.athlete_id=9001`).all())
    .toEqual([{ value_num: 45 }]);
  expect(db.prepare(`SELECT user_id, detail FROM audit_logs WHERE action='DELETE_ABILITY_MODEL' ORDER BY id`).all())
    .toEqual([
      { user_id: 9001, detail: JSON.stringify({ modelId: first, teamId: 9901, revision: 2 }) },
      { user_id: 9001, detail: JSON.stringify({ modelId: second, teamId: 9901, revision: 1 }) },
    ]);
});

it('队伍能力模型复用测试事实，支持预览、保存、重排和按运动员重算', async () => {
  db.exec(`
    INSERT INTO project_teams(id,project,name) VALUES(9901,'ROWING','合成甲队'),(9902,'ROWING','合成乙队');
    UPDATE athletes SET team_id=9901 WHERE id=9001;
    INSERT INTO athletes(id,name,project,gender,team_id) VALUES(9002,'合成甲队运动员','ROWING','男',9901),
      (9003,'合成乙队运动员','ROWING','男',9902);
    INSERT INTO metric_definitions(code,label,domain,unit,direction,frequency)
      VALUES('ability_test_kg','力量测试','strength','kg','higher_better','phase'),
        ('ability_test_sec','耐力测试','endurance','s','lower_better','phase'),
        ('ability_test_neutral','中性指标','strength','次','neutral','phase');
    INSERT INTO test_template_metric_details(metric_code,value_kind,protocol,version,measurement_mode)
      VALUES('ability_test_kg','number','标准动作',1,'left_right'),
        ('ability_test_sec','time','标准计时',1,'single'),
        ('ability_test_neutral','number','标准动作',1,'single');
    INSERT INTO test_sessions(id,athlete_id,test_date,test_type,protocol,protocol_version,project_code,project_status)
      VALUES(9101,9001,'2026-01-10','专项测试','标准动作','1','ROWING','confirmed'),
        (9102,9001,'2026-01-11','专项测试','标准计时','1','ROWING','confirmed'),
        (9103,9001,'2026-01-15','专项测试','标准动作','2','ROWING','confirmed'),
        (9104,9001,'2026-02-01','专项测试','标准动作','1','ROWING','confirmed'),
        (9105,9002,'2026-01-10','专项测试','标准动作','1','ROWING','confirmed'),
        (9106,9001,'2026-01-05','专项测试','标准动作','1','ROWING','confirmed'),
        (9107,9001,'2026-01-07','专项测试','标准动作','1','ROWING','confirmed');
    INSERT INTO test_measurements(test_session_id,metric_code,unit,side,value_num)
      VALUES(9101,'ability_test_kg','kg','left',80),(9101,'ability_test_kg','kg','right',120),
        (9101,'ability_test_neutral','次','center',5),
        (9102,'ability_test_sec','s','center',10),(9103,'ability_test_kg','kg','left',200),
        (9104,'ability_test_kg','kg','left',200),(9105,'ability_test_kg','kg','left',30),
        (9106,'ability_test_kg','kg','left',0),(9106,'ability_test_kg','kg','right',60),
        (9107,'ability_test_kg','kg','left',70);
  `);
  const path = (id: number) => `/api/athletes/${id}/ability-models?${range}`;
  const headers = { Authorization: `Bearer ${jwt.sign({ id: 9001, sessionVersion: 1 }, secret)}`,
    'Content-Type': 'application/json' };
  const request = (id: number, method: string, body: unknown) => fetch(baseUrl + path(id), {
    method, headers, body: JSON.stringify({ ...body as object, teamId: id === 9003 ? 9902 : 9901 }),
  });
  const left = { code: 'ability_test_kg', side: 'left', target: 100 };
  const right = { ...left, side: 'right' };
  const speed = { code: 'ability_test_sec', side: 'center', target: 5 };
  const noStandard = { code: 'ability_test_neutral', side: 'center', target: null };
  const dimensions = [
    { name: '最大力量', metrics: [left, right] },
    { name: '爆发力', metrics: [right] },
    { name: '力量耐力', metrics: [left, speed] },
  ];
  const draft = { name: '阶段能力', dimensions };
  const typedPreview = await request(9001, 'POST', { ...draft, kind: 'fitness' });
  expect(typedPreview.status).toBe(200);
  expect((await typedPreview.json() as AbilityResult).dimensions[0].metrics[0].value).toBeNull();
  const preview = await request(9001, 'POST', draft);
  expect(preview.status).toBe(200);
  const previewResult = await preview.json() as AbilityResult;
  expect(previewResult).toMatchObject({ beforeDimensions: [
    { score: 65, metrics: [{ date: '2026-01-07', value: 70, score: 70 }, { score: 60 }] },
    { score: 60 },
    { score: null, validCount: 1, metrics: [{ score: 70 }, { date: null, score: null }] },
  ] });
  expect(previewResult.dimensions).toMatchObject([
    { score: 90, metrics: [{ value: 80, score: 80 }, { value: 120, score: 100 }] },
    { score: 100 },
    { score: 65, validCount: 2 },
  ]);
  const create = await request(9001, 'PUT', draft);
  expect(create.status).toBe(200);
  const { id, revision } = await create.json() as AbilityModel;
  const updated = { ...draft, id, revision, dimensions: [
    { name: '力量耐力', metrics: [speed] }, dimensions[0], dimensions[1],
    { name: '核心稳定', metrics: [noStandard] },
  ] };
  expect((await request(9003, 'PUT', updated)).status).toBe(404);
  expect((await request(9001, 'PUT', updated)).status).toBe(200);
  expect((await request(9001, 'PUT', updated)).status).toBe(409);
  expect((await read(path(9001)) as AbilityModelsPayload).result).toMatchObject({
    dimensions: [
      { name: '力量耐力', score: 50 }, { score: 90 }, { score: 100 },
      { score: null, validCount: 0, metrics: [{ value: 5, score: null }] },
    ],
    beforeDimensions: [
      { name: '力量耐力', score: null }, { score: 65 }, { score: 60 }, { score: null },
    ],
  });
  expect((await read(path(9002)) as AbilityModelsPayload).result?.dimensions[1]).toMatchObject({
    score: null, validCount: 1, metrics: [{ value: 30, score: 30 }, { value: null, score: null }],
  });
  expect((await read(path(9003)) as AbilityModelsPayload).models).toEqual([]);
  const another = await request(9001, 'PUT', { ...draft, name: '另一套模型' });
  expect(another.status).toBe(200);
  const second = await another.json() as AbilityModel;
  expect(await read(`${path(9001)}&modelId=${second.id}`)).toMatchObject({
    selectedId: second.id, result: { dimensions: draft.dimensions.map(({ name }) => ({ name })) },
  });
  expect((await fetch(baseUrl + `${path(9003)}&modelId=${id}`, { headers })).status).toBe(404);
  db.exec(`
    UPDATE users SET role='SCC' WHERE id=9001;
    UPDATE user_team_permissions SET team='合成甲队', project='ROWING' WHERE user_id=9001;
  `);
  expect((await request(9001, 'POST', draft)).status).toBe(200);
  const invalidTarget = {
    ...draft,
    dimensions: [{ name: '中性测试', metrics: [{ ...noStandard, target: 10, basisMode: 'team' }] }, ...dimensions.slice(1)],
  };
  expect((await request(9001, 'POST', invalidTarget)).status).toBe(400);
  expect((await request(9003, 'PUT', draft)).status).toBe(403);
  db.exec("UPDATE users SET role='OBS' WHERE id=9001");
  expect((await read(path(9001)) as AbilityModelsPayload)).toMatchObject({ canEdit: false, catalog: [] });
  expect((await request(9001, 'PUT', draft)).status).toBe(403);
  expect((await fetch(baseUrl + path(9003), { headers })).status).toBe(403);
  db.exec("UPDATE users SET role='ATL', athlete_id=9001 WHERE id=9001");
  expect((await request(9001, 'PUT', draft)).status).toBe(403);
  expect((await request(9003, 'PUT', draft)).status).toBe(403);
  expect((await read(path(9001)) as AbilityModelsPayload).canEdit).toBe(false);
});

it('能力模型保存的协议口径可延续，显式换版和旧模型编辑保留数据边界', async () => {
  db.exec(`
    INSERT INTO project_teams(id,project,name) VALUES(9901,'ROWING','合成甲队'),(9902,'ROWING','合成乙队');
    UPDATE athletes SET team_id=9901 WHERE id=9001;
    INSERT INTO metric_definitions(code,label,domain,unit,direction,frequency)
      VALUES('ability_version','版本指标','strength','kg','higher_better','phase'),
        ('ability_inactive','旧指标','strength','kg','higher_better','phase');
    INSERT INTO test_template_metric_details(metric_code,value_kind,protocol,version)
      VALUES('ability_version','number','版本协议',1);
    INSERT INTO test_sessions(id,athlete_id,test_date,test_type,protocol,protocol_version,project_code,project_status)
      VALUES(9101,9001,'2026-01-10','专项测试','版本协议','1','ROWING','confirmed'),
        (9102,9001,'2026-01-12','专项测试','版本协议','2','ROWING','confirmed');
    INSERT INTO test_measurements(test_session_id,metric_code,unit,value_num)
      VALUES(9101,'ability_version','kg',60),(9102,'ability_version','kg',90);
  `);
  const legacyId = 'e4bc820c-e460-4d50-875a-e85de7326300';
  const metric = { code: 'ability_version', side: 'center', target: 100 };
  const legacyMetric = { ...metric, code: 'ability_inactive' };
  const dimensions = (input: unknown) => ['力量', '专项', '训练'].map((name) => ({ name, metrics: [input] }));
  const state = { name: '队伍模型', teamId: 9901, dimensions: dimensions(metric) };
  const legacy = { ...state, id: legacyId, revision: 1, dimensions: dimensions(legacyMetric) };
  db.prepare("INSERT INTO athlete_ability_models(id,team_id,name,dimensions_json) VALUES (?,9901,'旧模型',?)")
    .run(legacyId, JSON.stringify(legacy.dimensions));
  const path = `/api/athletes/9001/ability-models?${range}`;
  const headers = { Authorization: `Bearer ${jwt.sign({ id: 9001, sessionVersion: 1 }, secret)}`, 'Content-Type': 'application/json' };
  const submit = (method: string, body: unknown) => fetch(baseUrl + path, { method, headers, body: JSON.stringify(body) });
  const created = await submit('PUT', state);
  expect(created.status).toBe(200);
  const model = await created.json() as AbilityModel;
  expect(model.dimensions[0].metrics[0].measurement?.protocolVersion).toBe('1');

  db.exec("UPDATE test_template_metric_details SET version=2 WHERE metric_code='ability_version'; UPDATE metric_definitions SET active=0 WHERE code='ability_inactive'");
  const getModel = (id: string) => read(`${path}&modelId=${id}`) as Promise<AbilityModelsPayload>;
  expect((await getModel(legacyId)).result?.dimensions[0].metrics[0].status).toBe('check_configuration');
  expect(db.prepare('SELECT revision FROM athlete_ability_models WHERE id=?').get(legacyId)?.revision).toBe(1);
  const renamedLegacy = await submit('PUT', { ...legacy, name: '保留旧配置', dimensions: [...legacy.dimensions].reverse() });
  expect(renamedLegacy.status).toBe(200);
  expect((await renamedLegacy.json() as AbilityModel).dimensions[0].metrics[0]).toEqual(legacyMetric);
  expect((await submit('PUT', { ...state, id: legacyId, revision: 2 })).status).toBe(200);

  const current = await getModel(model.id);
  expect(current.result?.dimensions[0].metrics[0].value).toBe(60);
  const live = current.catalog.find((option) => option.code === metric.code);
  expect(live?.measurement.protocolVersion).toBe('2');
  if (!live) throw new Error('新版测试目录缺失');
  const edit = { ...state, id: model.id, revision: model.revision };
  expect((await submit('PUT', { ...edit, dimensions: dimensions({ ...metric, savedMeasurementKey: '伪造口径' }) })).status).toBe(400);
  const upgraded = { ...edit, dimensions: dimensions({ ...metric, catalogMeasurementKey: abilityMeasurementKey(live.measurement) }) };
  const preview = await submit('POST', upgraded);
  expect(preview.status).toBe(200);
  expect((await preview.json() as AbilityResult).dimensions[0].metrics[0].value).toBe(90);
  expect((await getModel(model.id)).result?.dimensions[0].metrics[0].value).toBe(60);
  expect((await submit('PUT', upgraded)).status).toBe(200);
  const conflict = await submit('PUT', upgraded);
  expect(conflict.status).toBe(409);
  expect(await conflict.json()).toMatchObject({ code: 'ABILITY_REVISION_CONFLICT' });
  expect((await getModel(model.id)).result?.dimensions[0].metrics[0].value).toBe(90);
  db.exec("UPDATE metric_definitions SET active=0 WHERE code='ability_version'");
  expect((await getModel(model.id)).result?.dimensions[0].metrics[0].value).toBe(90);
  expect((await submit('PUT', { ...edit, revision: 2, name: '只改名' })).status).toBe(200);
  db.exec('UPDATE athletes SET team_id=9902 WHERE id=9001');
  expect((await submit('PUT', { ...edit, revision: 3 })).status).toBe(409);
});

it('能力评价优先使用协议与人群匹配的参考，并排除其他队伍导入的成绩', async () => {
  db.exec(`
    INSERT INTO project_teams(id,project,name) VALUES(9901,'ROWING','合成甲队'),(9902,'ROWING','合成乙队');
    UPDATE athletes SET team_id=9901 WHERE id=9001;
    INSERT INTO athlete_profiles(athlete_id,event_item,current_event) VALUES(9001,'M1x','冬季联赛');
    INSERT INTO metric_definitions(code,label,domain,unit,direction,frequency)
      VALUES('ability_reference_kg','参考力量','strength','kg','higher_better','phase'),
        ('ability_signed','有符号成绩','endurance','cm','higher_better','phase'),
        ('ability_zero','测量结果','endurance','次','higher_better','phase');
    INSERT INTO test_template_metric_details(metric_code,value_kind,protocol,version,trial_mode)
      VALUES('ability_reference_kg','number','模型参考协议',1,'average');
    INSERT INTO radar_reference_sources(id,project,name,url,source_year,protocol,verified_at)
      VALUES(9991,'ROWING','合成适用参考','https://example.com',2025,'模型参考协议','2025-01-01');
    INSERT INTO radar_reference_values(source_id,project,radar_kind,metric_key,gender,applicability,
      value_num,unit,protocol,protocol_version,direction,source_type,review_status,source_nature,effective_from,
      dimension_version,measurement_codes,measurement_unit,event_group)
      VALUES(9991,'ROWING','physical','ability_reference','男','成年组',100,'kg','模型参考协议','1',
        'higher_better','public_reference','reviewed','official_research','2025-01-01','v1','["ability_reference_kg"]','kg','M1x');
    INSERT INTO test_sessions(id,athlete_id,test_date,test_type,protocol,protocol_version,attempt_order,project_code,project_status)
      VALUES(9101,9001,'2026-01-10','专项测试','模型参考协议','1',1,'ROWING','confirmed'),
        (9102,9001,'2026-01-10','专项测试','模型参考协议','1',2,'ROWING','confirmed'),
        (9103,9001,'2026-01-11','专项测试','模型参考协议','1',1,'ROWING','confirmed'),
        (9104,9001,'2026-01-12','专项测试','','',1,'ROWING','confirmed'),
        (9105,9001,'2026-01-12','力量素质测试','实测1RM','',1,'ROWING','confirmed');
    INSERT INTO metric_scoring_rules(project,gender,metric_code,score,threshold_value,rule_version)
      VALUES('ROWING','男','squat_kg',70,80,'合成评分'),
        ('ROWING','男','squat_kg',90,100,'合成评分');
    INSERT INTO data_import_batches(id,file_hash,source_filename,project,parser_version,status,summary_json,created_by)
      VALUES('ability_other_team','ability_hash','合成录入','ROWING','test','committed','{"teamId":9902}',9001);
    INSERT INTO test_measurements(test_session_id,metric_code,unit,value_num,source,data_import_batch_id)
      VALUES(9101,'ability_reference_kg','kg',60,'manual',NULL),(9102,'ability_reference_kg','kg',80,'manual',NULL),
        (9103,'ability_reference_kg','kg',99,'file_import','ability_other_team'),
        (9104,'ability_signed','cm',-2,'manual',NULL),(9104,'ability_zero','次',0,'manual',NULL),
        (9105,'squat_kg','kg',95,'manual',NULL);
  `);
  const payload = {
    name: '参考与目标', teamId: 9901, dimensions: [
      { name: '参考力量', metrics: [{ code: 'ability_reference_kg', side: 'center', target: 50 }] },
      { name: '有符号成绩', metrics: [{ code: 'ability_signed', side: 'center', target: 10 }] },
      { name: '真实零值', metrics: [{ code: 'ability_zero', side: 'center', target: 10 }] },
      { name: '力量阈值', metrics: [{ code: 'squat_kg', side: 'center', target: null }] },
    ],
  };
  const preview = async (dateQuery: string, input: unknown = payload) => {
    const response = await fetch(`${baseUrl}/api/athletes/9001/ability-models?${dateQuery}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt.sign({ id: 9001, sessionVersion: 1 }, secret)}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
    });
    expect(response.status).toBe(200);
    return await response.json() as AbilityResult;
  };
  expect((await preview(range)).dimensions).toMatchObject([
    { score: 70, metrics: [{ date: '2026-01-10', value: 70, reference: 100, basis: '合成适用参考' }] },
    { score: null, metrics: [{ value: -2, score: null, basis: null }] },
    { score: 0, metrics: [{ value: 0, reference: 10, basis: '自定义评价依据' }] },
    { score: 70, metrics: [{ value: 95, reference: 80, method: 'threshold' }] },
  ]);
  db.exec("UPDATE athlete_profiles SET current_event='春季联赛' WHERE athlete_id=9001");
  expect((await preview(range)).dimensions[0].score).toBe(70);
  for (const event of ['M2x', '']) {
    db.prepare('UPDATE athlete_profiles SET event_item=? WHERE athlete_id=9001').run(event);
    expect((await preview(range)).dimensions[0].score).toBe(100);
  }
  db.exec("UPDATE athlete_profiles SET event_item='M1x' WHERE athlete_id=9001");
  const [reference, ...others] = payload.dimensions;
  const withBasis = (basisMode: string, target: number | null) => ({
    ...payload, dimensions: [{ ...reference, metrics: [{ ...reference.metrics[0], basisMode, target }] }, ...others],
  });
  expect((await preview(range, withBasis('team', 50))).dimensions[0]).toMatchObject({
    score: 100, metrics: [{ value: 70, reference: 50, basis: '队伍目标', status: 'scored' }],
  });
  db.exec("UPDATE radar_reference_values SET review_status='draft' WHERE source_id=9991");
  expect((await preview(range)).dimensions[0]).toMatchObject({
    score: 100, metrics: [{ value: 70, reference: 50, basis: '自定义评价依据' }],
  });
  expect((await preview(range, withBasis('system', null))).dimensions[0]).toMatchObject({
    score: null, metrics: [{ value: 70, status: 'no_reference' }],
  });
  expect((await preview('from=2026-01-11&to=2026-01-31')).dimensions[0]).toMatchObject({
    score: null, metrics: [{ value: null, date: null }],
  });
});

it('档案快照只显示截止日已有的有效身高和体重，分别保留测量日期', async () => {
  db.exec(`INSERT INTO athlete_body_measurements(athlete_id, measurement_date, height_cm, weight_kg, quality, is_demo) VALUES
    (9001,'2026-01-03',185,NULL,'valid',0),
    (9001,'2026-01-05',NULL,77,'valid',0),
    (9001,'2026-01-08',190,82,'estimated',0),
    (9001,'2026-01-09',195,85,'valid',1),
    (9001,'2026-02-01',198,88,'valid',0)`);
  expect(await read(`/api/athletes/9001/overview?project=ROWING&${range}`)).toMatchObject({
    overview: { profiles: [{
      recordedAnthropometrics: {
        height: { date: '2026-01-03', value: 185 },
        weight: { date: '2026-01-05', value: 77 },
      },
      bodyCompositionHistory: [
        { measurementDate: '2026-01-05', weightKg: 77 },
        { measurementDate: '2026-01-03', heightCm: 185 },
      ],
    }] },
  });
});

it('无队伍的运动员仍可查看自己的实测恢复记录，不生成队均', async () => {
  db.exec(`INSERT INTO daily_wellness(athlete_id, wellness_date, sleep_hours) VALUES (9001,'2026-01-03',8)`);
  const result = await read(`/api/athletes/9001/wellness-trends?project=ROWING&${range}`);
  expect(result).toMatchObject({ trends: expect.arrayContaining([
    expect.objectContaining({ key: 'sleepHours', points: [
      expect.objectContaining({ date: '2026-01-03', personalValue: 8, teamMean: null }),
    ] }),
  ]) });
});

it('个人档案的伤病摘要跳过截止日之后的记录和模拟记录', async () => {
  db.exec(`INSERT INTO injury_records(athlete_id, record_type, injury_name, body_part, status, onset_date, note, created_by) VALUES
    (9001,'formal','已记录伤病','肩部','rehab','2026-01-10','',9001),
    (9001,'formal','模拟记录','膝部','suspended','2026-01-20','模拟数据',9001),
    (9001,'formal','后续伤病','腕部','restricted','2026-02-03','',9001)`);
  expect(await read(`/api/athletes/9001/overview?project=ROWING&${range}`)).toMatchObject({
    overview: { injuries: [{ injuryName: '已记录伤病', status: 'rehab' }] },
  });
});

it('旧版队伍模型升级可重复执行，保留已有维度和修订号', () => {
  db.exec(`
    ALTER TABLE athlete_ability_models DROP COLUMN model_kind;
    INSERT INTO project_teams(id,project,name) VALUES(9911,'ROWING','旧模型队');
    INSERT INTO athlete_ability_models(id,team_id,name,dimensions_json,revision)
      VALUES('legacy',9911,'旧版模型','[{"name":"历史维度","metrics":[]}]',5);
  `);
  for (let i = 0; i < 2; i++) initializeDatabase(db, { databasePath: ':memory:', databaseExistedBeforeStartup: true });
  expect(db.prepare("SELECT model_kind, dimensions_json, revision FROM athlete_ability_models WHERE id='legacy'").get())
    .toEqual({ model_kind: null, dimensions_json: '[{"name":"历史维度","metrics":[]}]', revision: 5 });
});

it('专项雷达按测试日期匹配体重与等级，未测时也可查看对应船型标杆', async () => {
  db.exec(`
    INSERT INTO project_teams(id,project,name) VALUES(9911,'ROWING','专项队');
    UPDATE athletes SET team_id=9911 WHERE id=9001;
    INSERT OR REPLACE INTO athlete_profiles(athlete_id,event_item) VALUES(9001,'M1x');
    INSERT OR REPLACE INTO special_champion_models(project,event_code,event_name,best_performance)
      VALUES('ROWING','M1X_2000','测试单人艇','6:10');
    INSERT OR REPLACE INTO ergometer_champion_models(project,gender,test_type,body_weight_kg,level_code,standard_value)
      VALUES('ROWING','MALE','5000M',70,'INTERNATIONAL_EXCELLENT','15:00'),
            ('ROWING','MALE','5000M',70,'BASIC','15:50');
  `);
  const path = '/api/athletes/9001/ability-models?' + range;
  const save = async (extra = {}) => {
    const res = await fetch(baseUrl + path, {
      method: 'PUT', headers: { Authorization: `Bearer ${jwt.sign({ id: 9001, sessionVersion: 1 }, secret)}`,
        'Content-Type': 'application/json' },
      body: JSON.stringify({ name:'赛艇专项', teamId:9911, kind:'special', ...extra,
        dimensions:['erg_5000_sec','rowing_on_water_time_sec','erg_30min_20spm_split_sec'].map((code,i) =>
          ({name:'指标'+i,metrics:[{code,side:'center',target:null,basisMode:'system'}]})) }),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    return await res.json() as AbilityModel;
  };
  const model = await save();
  const metrics = async () => (await read(path+'&kind=special') as AbilityModelsPayload).result!.dimensions.map(d => d.metrics[0]);
  const initial = await metrics();
  expect(initial[0].standard?.label).toBe('缺少有效体重');
  expect(initial[1].standard).toMatchObject({label:'赛事标杆',value:370});
  db.exec(`
    INSERT INTO athlete_body_measurements(athlete_id,measurement_date,weight_kg,quality,is_demo)
      VALUES(9001,'2026-01-05',70.3,'valid',0),(9001,'2026-01-20',80,'valid',0);
    INSERT INTO test_sessions(athlete_id,test_date,test_type,protocol,protocol_version,project_code,project_status)
      VALUES(9001,'2026-01-10','专项测试','5000米测功仪','1','ROWING','confirmed');
    INSERT INTO test_measurements(test_session_id,metric_code,value_num,unit)
      VALUES(last_insert_rowid(),'erg_5000_sec',1000,'s');
  `);
  expect((await metrics())[0]).toMatchObject({standard:{value:900},score:90});
  await save({id:model.id,revision:model.revision,ergLevel:'BASIC'});
  expect((await metrics())[0]).toMatchObject({standard:{value:950},score:95});
});

it('无运动员也能按队伍创建专项模型，拒绝越权及修改项目标准',async()=>{
  db.exec(`
    INSERT INTO project_teams(id,project,name) VALUES(9911,'ROWING','空队'),(9912,'ROWING','其他队');
    UPDATE users SET role='SCC' WHERE id=9001;
    UPDATE user_team_permissions SET project='ROWING',team='空队' WHERE user_id=9001;
  `);
  const path='/api/teams/9911/special-models';
  const save=(url:string,body:unknown)=>fetch(baseUrl+url,{method:'PUT',headers:{
    Authorization:'Bearer '+jwt.sign({id:9001,sessionVersion:1},secret),'Content-Type':'application/json'
  },body:JSON.stringify(body)});
  const addition={code:'inline:0',label:'绕标',unit:'秒',direction:'lower_better'};
  const draft={teamId:9911,kind:'special',name:'空队测试',dimensions:[{name:'绕标',metrics:[
    {code:addition.code,side:'center',basisMode:'team',target:40}]}],additions:[addition]};
  expect(await read(path)).toMatchObject({models:[]});
  expect((await save(path.replace('9911','9912'),{...draft,teamId:9912})).status).toBe(403);
  expect((await save(path,{...draft,kind:'fitness'})).status).toBe(400);
  expect((await save(path,{...draft,additions:[{...addition,standard:55}]})).status).toBe(400);
  expect((await save(path,draft)).status).toBe(200);
  expect(await read(path)).toMatchObject({models:[{name:'空队测试',dimensions:[{metrics:[{target:40}]}]}]});
  db.exec("UPDATE users SET role='OBS' WHERE id=9001");
  expect((await save(path,draft)).status).toBe(403);
});

it('小队批量录入按运动员授权，遇到旧版本整批回滚，允许零值',async()=>{
  db.exec(`
    INSERT INTO project_teams(id,project,name) VALUES(9911,'ROWING','一队'),(9912,'ROWING','二队');
    UPDATE athletes SET team_id=9911 WHERE id=9001;
    INSERT INTO athletes(id,name,project,gender,birth_date,team_id) VALUES
      (9002,'合成乙','ROWING','男','2000-01-01',9911),(9003,'合成丙','ROWING','男','2000-01-01',9912);
    UPDATE users SET role='SCC' WHERE id=9001;
    UPDATE user_team_permissions SET project='ROWING',team='一队' WHERE user_id=9001;
  `);
  const request=(url:string,body:unknown,method='PUT')=>fetch(baseUrl+url,{method,headers:{
    Authorization:'Bearer '+jwt.sign({id:9001,sessionVersion:1},secret),'Content-Type':'application/json'
  },body:JSON.stringify(body)});
  const created=await request('/api/teams/9911/special-models',{
    teamId:9911,kind:'special',name:'批量测试',dimensions:[{name:'计数',metrics:[
      {code:'inline:0',side:'center',basisMode:'team',target:40}]}],
    additions:[{code:'inline:0',label:'计数',unit:'次',direction:'higher_better'}]});
  expect(created.status).toBe(200);
  const model=await created.json() as AbilityModel;
  const path='/api/ability-models/batch/2026-01-15/1?'+range+'&kind=special&teamId=9911&modelId='+model.id;
  const load=(athleteIds=[9001,9002])=>request(path,{revision:model.revision,athleteIds},'POST');
  expect((await load([9001,9003])).status).toBe(403);
  const getEntries=async()=>{
    const result=await load();
    expect(result.status).toBe(200);
    return (await result.json() as {entries:(AbilityEntry & {athleteId:number})[]}).entries;
  };
  const entries=await getEntries();
  const rows=entries.map(({athleteId,token,fields},i)=>({athleteId,token,changes:[{key:fields[0].key,value:i*42}]}));
  const invalid=[rows[0],{...rows[1],token:rows[0].token}];
  expect((await request(path,{revision:model.revision,rows:invalid})).status).toBe(409);
  expect((await getEntries()).map(e=>e.fields[0].value)).toEqual([null,null]);
  expect((await request(path,{revision:model.revision,rows})).status).toBe(200);
  expect((await getEntries()).map(e=>e.fields[0].value)).toEqual([0,42]);
  expect((await request(path,{revision:model.revision,rows})).status).toBe(409);
});

it('教练自建专项指标，按本队模型对标并保留历次成绩',async()=>{
  db.exec(`
    INSERT INTO project_teams(id,project,name) VALUES(9911,'ROWING','模型甲队'),(9912,'ROWING','模型乙队');
    UPDATE athletes SET team_id=9911 WHERE id=9001;
    UPDATE users SET role='SCC' WHERE id=9001;
    UPDATE user_team_permissions SET project='ROWING',team='模型甲队' WHERE user_id=9001;
  `);
  const root='/api/athletes/9001/ability-models';
  const path=root+'?'+range+'&kind=special&comparison=1';
  const put=(url:string,body:unknown)=>fetch(baseUrl+url,{method:'PUT',headers:{
    Authorization:'Bearer '+jwt.sign({id:9001,sessionVersion:1},secret),'Content-Type':'application/json'
  },body:JSON.stringify(body)});
  const metric={code:'inline:0',side:'center',basisMode:'team',target:40};
  const draft={teamId:9911,kind:'special',name:'自定义测试',dimensions:[{name:'绕标',metrics:[metric]}],
    additions:[{code:metric.code,label:'绕标',unit:'秒',direction:'lower_better'}]};
  expect((await put(path,{...draft,teamId:9912})).status).toBe(409);
  const created=await put(path,draft);
  const model=await created.json() as AbilityModel;
  expect(created.status,JSON.stringify(model)).toBe(200);
  const query=path+'&modelId='+model.id;
  const payload=await read(query) as AbilityModelsPayload;
  expect(payload).toMatchObject({comparison:[{standard:40,average:null,percent:null}]});
  const code=model.dimensions[0].metrics[0].code;
  const item=payload.catalog.find(m=>m.code===code&&!m.templateProjectId)!;
  const {testTemplateSelectionKey}=await import('../../shared/test-template.ts');
  const template=await fetch(baseUrl+'/api/data-import/test-template/download?'+new URLSearchParams({project:'ROWING',team:'模型甲队'}),{
    method:'POST',headers:{Authorization:'Bearer '+jwt.sign({id:9001,sessionVersion:1},secret),'Content-Type':'application/json'},
    body:JSON.stringify({fields:[{code}],expected:testTemplateSelectionKey([item])})
  });
  if(!template.ok)throw Error(await template.text());
  expect(Buffer.from(await template.arrayBuffer()).subarray(0,2).toString()).toBe('PK');
  const result=root+'/results/2026-01-15/1?'+range+'&kind=special&teamId=9911&modelId='+model.id;
  const entry=await read(result) as AbilityEntry;
  expect(entry.fields).toHaveLength(1);
  const response=await put(result,{token:entry.token,changes:[{key:entry.fields[0].key,value:50}]});
  expect(response.status).toBe(200);
  expect(await read(query)).toMatchObject({comparison:[{standard:40,average:50,percent:80}]});
  const updated={id:model.id,revision:model.revision,kind:'special',teamId:9911,name:'调整目标',
    dimensions:[{name:'绕标',metrics:[{...metric,code:model.dimensions[0].metrics[0].code,target:45}]}]};
  expect((await put(path,updated)).status).toBe(200);
  expect((await put(path,updated)).status).toBe(409);
  expect(await read(query)).toMatchObject({comparison:[{standard:45,average:50,percent:90}]});
  const other=await put(path,{...draft,name:'改用毫秒',additions:[{...draft.additions[0],unit:'毫秒'}]});
  const changed=await other.json() as AbilityModel;
  expect(other.status,JSON.stringify(changed)).toBe(200);
  expect(changed.dimensions[0].metrics[0].code).not.toBe(code);
  expect(await read(path+'&modelId='+changed.id)).toMatchObject({comparison:[{unit:'毫秒',average:null}]});
  expect(await read(query)).toMatchObject({comparison:[{standard:45,average:50,percent:90}]});
  db.exec("UPDATE users SET role='OBS' WHERE id=9001");
  expect((await put(path,draft)).status).toBe(403);
});

it('队伍模型区分体能和专项，档案与管理端共享类型，拒绝混用和跨类型覆盖', async () => {
  db.exec(`
    INSERT INTO project_teams(id,project,name) VALUES(9911,'ROWING','模型甲队'),(9912,'ROWING','模型乙队');
    UPDATE athletes SET team_id=9911 WHERE id=9001;
    INSERT INTO metric_definitions(code,label,domain,unit,direction,frequency)
      VALUES('ability_special_time','专项计时','special','s','lower_better','phase');
  `);
  const admin = '/api/admin/ability-models';
  const profile = `/api/athletes/9001/ability-models?${range}`;
  const put = (path: string, body: unknown) => fetch(baseUrl + path, {
    method: 'PUT', headers: { Authorization: `Bearer ${jwt.sign({ id: 9001, sessionVersion: 1 }, secret)}`,
      'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const draft = (kind: string, code: string) => ({ kind, name: '同名模型',
    dimensions: ['一', '二', '三'].map(name => ({ name, metrics: [{ code, side: 'center', target: null }] })) });
  const fitness = draft('fitness', 'squat_kg');
  const special = draft('special', 'ability_special_time');
  expect((await put(admin + '/9911', { ...fitness, kind: 'special' })).status).toBe(400);
  expect((await put(profile, { ...special, teamId: 9911, kind: 'fitness' })).status).toBe(400);
  const source = await (await put(profile, { ...special, teamId: 9911 })).json() as AbilityModel;
  expect(source.kind).toBe('special');
  const endpoint = '/api/athletes/9001/ability-models';
  const specialResult = async () => (await read(profile + '&kind=special') as AbilityModelsPayload).result!.dimensions[0].metrics[0];
  const missing = await specialResult();
  expect(missing.standard).toMatchObject({value:null,revision:0,unit:'s'});
  const standard = {teamId:9911,revision:1,token:missing.standard!.token,dimension:0,metric:0,value:90,expectedRevision:0};
  const editPath = endpoint + '/standard?' + range + '&modelId=' + source.id;
  expect((await put(editPath,{...standard,teamId:9912})).status).toBe(403);
  expect((await put(editPath,{...standard,value:0})).status).toBe(400);
  expect((await put(editPath,{...standard,token:'0'.repeat(64)})).status).toBe(409);
  expect((await put(editPath,standard)).status).toBe(200);
  expect((await put(editPath,standard)).status).toBe(409);
  expect((await read(profile) as AbilityModelsPayload).result!.dimensions[0].metrics[0]).toMatchObject({
    value:null,score:null,standard:{label:'手填参考',value:90,revision:1},
  });
  db.exec(`INSERT INTO test_sessions(id,athlete_id,test_date,test_type,protocol,project_code,project_status)
    VALUES(9901,9001,'2026-01-10','专项测试','','ROWING','confirmed');
    INSERT INTO test_measurements(test_session_id,metric_code,unit,value_num) VALUES(9901,'ability_special_time','s',100);`);
  expect(await specialResult()).toMatchObject({value:100,score:90});
  expect((await put(editPath,{...standard,expectedRevision:1,value:80})).status).toBe(200);
  expect(await specialResult()).toMatchObject({score:80});
  db.exec("UPDATE athletes SET gender='女' WHERE id=9001");
  expect((await specialResult()).standard?.value).toBeNull();
  db.exec("UPDATE athletes SET gender='男' WHERE id=9001");
  expect((await put(admin + '/9911', fitness)).status).toBe(200);
  const fitnessPath = profile + '&profile=1&kind=fitness';
  const specialPath = profile + '&profile=1&kind=special';
  const physical = await read(fitnessPath) as AbilityModelsPayload;
  expect(physical.models.map(m => m.kind)).toEqual(['fitness']);
  expect(physical.result?.dimensions[0].metrics[0]).toMatchObject({code:'squat_kg',value:null});
  const specific = await read(specialPath) as AbilityModelsPayload;
  expect(specific.models.map(m => m.kind)).toEqual(['special']);
  expect(specific.result?.dimensions[0].metrics[0]).toMatchObject({code:'ability_special_time',value:100,score:80});
  const crossKind = await fetch(baseUrl + fitnessPath + '&modelId=' + source.id, {
    headers: { Authorization: `Bearer ${jwt.sign({ id: 9001, sessionVersion: 1 }, secret)}` },
  });
  expect(crossKind.status).toBe(404);
  const scoresPath = endpoint + '/scores?' + range + '&profile=1&kind=special&modelId=' + source.id;
  expect((await put(scoresPath, {teamId:9911, modelKey:specific.modelKey, date:'2026-01-12', scores:[0,80,90]})).status).toBe(200);
  expect(await read(specialPath)).toMatchObject({historicalScores:[{date:'2026-01-12',scores:[0,80,90]}]});
  expect((await read(specialPath) as AbilityModelsPayload).result?.dimensions.map(d => d.score)).toEqual([80,80,80]);
  expect((await read(fitnessPath) as AbilityModelsPayload).result?.scoreDates).toBeUndefined();
  expect(await specialResult()).toMatchObject({value:100,score:80});
  const target = await (await put(admin + '/9912', fitness)).json() as AbilityModel;
  expect(target.kind).toBe('fitness');
  for (const path of [profile, admin + '/9911']) {
    expect(await read(path)).toMatchObject({ models: expect.arrayContaining([
      expect.objectContaining({ kind: 'fitness' }), expect.objectContaining({ kind: 'special' }),
    ]) });
  }
  const sync = { sourceTeamId: 9911, sourceId: source.id, sourceRevision: source.revision };
  expect((await put(admin + '/sync', { ...sync, targets: [{ teamId: 9912, id: target.id, revision: 1 }] })).status).toBe(409);
  expect((await put(admin + '/sync', { ...sync, targets: [{ teamId: 9912 }] })).status).toBe(200);
  expect((await put(admin + '/9912', { ...special, id: target.id, revision: 1 })).status).toBe(400);
  expect((await put(admin + '/9912', { name: special.name, dimensions: special.dimensions,
    id: target.id, revision: 1 })).status).toBe(400);

  const testPath = profile + '&kind=special';
  const change = { ...special, teamId:9911, id:source.id, name:'专项测试修改', revision:1 };
  expect((await put(testPath, change)).status).toBe(200);
  expect(await read(specialPath)).toMatchObject({
    models:[{id:source.id,name:change.name,revision:2}], historicalScores:[{date:'2026-01-12'}],
  });
  expect((await put(specialPath, change)).status).toBe(409);
  expect((await put(specialPath, {...change,revision:2,name:'档案修改'})).status).toBe(200);
  expect(await read(testPath)).toMatchObject({models:[{id:source.id,name:'档案修改',revision:3}]});
  expect(await specialResult()).toMatchObject({value:100,score:80});
  const resultsPath = endpoint + '/results/2026-01-15/1?' + range + '&kind=special&profile=1&teamId=9911&modelId=' + source.id;
  const form = await read(resultsPath) as AbilityEntry;
  expect(form.fields).toHaveLength(1);
  const resultBody = {token:form.token,changes:[{key:form.fields[0].key,value:0}]};
  expect((await put(resultsPath.replace('kind=special','kind=fitness'),resultBody)).status).toBe(409);
  expect((await put(resultsPath,resultBody)).status).toBe(200);
  expect(await specialResult()).toMatchObject({value:0,score:null});
  const after = await read(specialPath) as AbilityModelsPayload;
  expect(after.result!.beforeDimensions[0].metrics[0].value).toBe(100);
  expect(after.historicalScores?.[0].scores).toEqual([0,80,90]);
  db.exec("UPDATE users SET role='OBS' WHERE id=9001");
  expect(await read(testPath)).toMatchObject({canEdit:false,canEditStandards:false,catalog:[]});
  expect((await put(testPath, {...change,revision:3})).status).toBe(403);
  expect((await put(editPath, {...standard,revision:3,expectedRevision:2})).status).toBe(403);
});

it('参数管理可配置空队伍并原子同步模型，拒绝并发冲突和未授权队伍', async () => {
  db.exec(`
    INSERT INTO project_teams(id,project,name) VALUES
      (9911,'ROWING','同步源队'),(9912,'ROWING','同步目标甲队'),(9913,'ROWING','同步目标乙队'),
      (9914,'CANOE_SPRINT','其他项目队');
  `);
  const path = '/api/admin/ability-models';
  const headers = {
    Authorization: `Bearer ${jwt.sign({ id: 9001, sessionVersion: 1 }, secret)}`,
    'Content-Type': 'application/json',
  };
  const put = (url: string, body: unknown) => fetch(baseUrl + url, {
    method: 'PUT', headers, body: JSON.stringify(body),
  });
  expect(await read(path)).toEqual(expect.arrayContaining([
    { id: 9911, project: 'ROWING', name: '同步源队', models: [] },
    { id: 9912, project: 'ROWING', name: '同步目标甲队', models: [] },
  ]));
  const draft = {
    name: '阶段模型',
    dimensions: ['力量', '爆发力', '力量耐力'].map(name => ({
      name, metrics: [{ code: 'squat_kg', side: 'center', target: 100, basisMode: 'team' }],
    })),
  };
  const created = await put(`${path}/9911`, draft);
  expect(created.status).toBe(200);
  const source = await created.json() as AbilityModel;
  const sync = { sourceTeamId: 9911, sourceId: source.id, sourceRevision: source.revision };
  const bulk = (targets: unknown[]) => put(`${path}/sync`, { ...sync, targets });
  expect((await bulk([{ teamId: 9912 }, { teamId: 9914 }])).status).toBe(400);
  expect(await read(`${path}/9912`)).toMatchObject({ models: [] });
  expect((await bulk([{ teamId: 9912 }, { teamId: 9913 }])).status).toBe(200);
  const { models: [target] } = await read(`${path}/9912`) as { models: AbilityModel[] };
  expect(target).toMatchObject({ name: source.name, dimensions: source.dimensions, revision: 1 });

  expect((await bulk([
    { teamId: 9912, id: target.id, revision: target.revision },
    { teamId: 9913, id: target.id, revision: target.revision },
  ])).status).toBe(409);
  expect(await read(`${path}/9912`)).toMatchObject({ models: [{ revision: 1 }] });
  const renamed = await put(`${path}/9912`, { ...draft, id: target.id, revision: 1, name: '目标队名称' });
  expect(renamed.status).toBe(200);
  const changed = await put(`${path}/9911`, {
    ...draft, id: source.id, revision: 1,
    dimensions: draft.dimensions.map(({ name }) => ({
      name, metrics: [{ code: 'squat_kg', side: 'center', target: 120, basisMode: 'team' }],
    })),
  });
  expect(changed.status).toBe(200);
  expect((await bulk([{ teamId: 9912, id: target.id, revision: 2 }])).status).toBe(409);
  sync.sourceRevision = 2;
  expect((await bulk([{ teamId: 9912, id: target.id, revision: 2 }])).status).toBe(200);
  expect(await read(`${path}/9912`)).toMatchObject({
    models: [{ id: target.id, name: '目标队名称', revision: 3, dimensions: [
      { metrics: [{ target: 120 }] }, { metrics: [{ target: 120 }] }, { metrics: [{ target: 120 }] },
    ] }],
  });
  expect((await bulk([{ teamId: 9913 }])).status).toBe(409);

  db.exec("UPDATE user_team_permissions SET project='ROWING',team='同步源队' WHERE user_id=9001");
  expect(await read(path)).toMatchObject([{ id: 9911 }]);
  expect((await bulk([{ teamId: 9913 }])).status).toBe(403);
  expect((await put(`${path}/9912`, draft)).status).toBe(403);
  db.exec("UPDATE users SET role='SCC' WHERE id=9001");
  expect((await fetch(baseUrl + path, { headers })).status).toBe(403);
});
