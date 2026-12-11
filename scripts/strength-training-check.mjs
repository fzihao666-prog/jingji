import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import ExcelJS from 'exceljs';

const root = process.cwd();
const fixtureRoot = mkdtempSync(resolve(tmpdir(), 'jingji-strength-check-'));
const databasePath = resolve(fixtureRoot, 'strength-training-check.db');
const port = 8792;
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
  cwd: root,
  env: {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(port),
    NODE_ENV: 'test',
    DATABASE_PATH: databasePath,
    ATHLETE_PHOTO_ROOT: resolve(fixtureRoot, 'photos'),
    JWT_SECRET: randomBytes(48).toString('hex'),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverError = '';
server.stderr.on('data', (chunk) => {
  serverError += chunk.toString();
});

async function waitForServer() {
  for (let attempt = 0; attempt < 100 && server.exitCode === null; attempt += 1) {
    try {
      const response = await fetch(`${base}/health`);
      if (response.ok) return;
    } catch {}
    await new Promise((resolveWait) => setTimeout(resolveWait, 150));
  }
  throw new Error(`测试服务器未启动：${serverError}`);
}

async function jsonRequest(path, options = {}, token = '') {
  const headers = new Headers(options.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData))
    headers.set('content-type', 'application/json');
  const response = await fetch(`${base}${path}`, { ...options, headers });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(`${path} ${response.status}: ${payload.message || JSON.stringify(payload)}`);
  return payload;
}

async function previewWorkbook(token, athlete) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('体能训练结果');
  sheet.addRow([
    '训练日期',
    '运动员',
    '队伍',
    '训练场次',
    '训练类型',
    '身体位置',
    '训练环境',
    '动作',
    '组次',
    '计划次数',
    '实际次数',
    '计划重量kg',
    '实际重量kg',
    '强度%',
    '强度区间',
    '训练时间min',
    '训练距离km',
    'RPE',
    '是否完成',
    '备注',
  ]);
  sheet.addRow([
    '2026-08-24',
    athlete.name,
    athlete.team,
    '自动化验证场次',
    '基础力量',
    '上肢',
    '场馆',
    '卧推',
    1,
    8,
    8,
    57.5,
    60,
    82,
    'AN',
    12,
    0,
    7.5,
    '是',
    '验证导入',
  ]);
  sheet.addRow([
    '2026-08-24',
    athlete.name,
    athlete.team,
    '自动化验证场次',
    '基础力量',
    '上肢',
    '场馆',
    '卧推',
    2,
    8,
    7,
    57.5,
    60,
    82,
    'AN',
    0,
    0,
    8,
    '是',
    '验证导入',
  ]);
  const buffer = await workbook.xlsx.writeBuffer();
  const body = new FormData();
  body.append(
    'file',
    new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    '体能训练结果验证.xlsx'
  );
  return jsonRequest('/api/strength-training/import/preview', { method: 'POST', body }, token);
}

async function checkAttendanceBaseline(token, project) {
  const database = new DatabaseSync(databasePath);
  try {
    database.exec('PRAGMA busy_timeout = 5000');
    const teamName = '体能参训基准验证队';
    const teamId = Number(database.prepare('INSERT INTO project_teams (project, name) VALUES (?, ?)').run(project, teamName).lastInsertRowid);
    const addAthlete = database.prepare('INSERT INTO athletes (name, project, team, team_id) VALUES (?, ?, ?, ?)');
    const original = addAthlete.run('基准成员甲', project, teamName, teamId).lastInsertRowid;
    const other = addAthlete.run('基准成员乙', project, teamName, teamId).lastInsertRowid;
    const setup = { project, teamId, from: '2026-08-24', to: '2026-08-24' };
    const load = (range, auth = token) => jsonRequest(
      `/api/strength-day-summary?${new URLSearchParams(range)}`, {}, auth
    ).then(({ attendance }) => attendance);
    const save = (range, auth = token) => jsonRequest('/api/strength-attendance-baseline', {
      method: 'POST',
      body: JSON.stringify(range),
    }, auth).then(({ attendance }) => attendance);
    const snapshot = (planned) => ({ baseline: { expected: 2, planned }, canSetBaseline: false });

    assert.deepEqual(await load(setup), { baseline: null, canSetBaseline: true });
    const differentProject = project === 'ROWING' ? 'VOLLEYBALL' : 'ROWING';
    assert.equal(await load({ ...setup, project: differentProject }), null);
    await assert.rejects(save({ ...setup, project: differentProject }), /403/);
    await assert.rejects(save({ ...setup, expected: 99 }), /400/);
    await assert.rejects(save(setup, ''), /401/);
    const coach = await jsonRequest('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'coach01', password: 'demo123' }),
    });
    await checkPlanWorkbook(token, coach.token, project, teamId, Number(original), differentProject);
    assert.equal(await load(setup, coach.token), null);
    await assert.rejects(save(setup, coach.token), /403/);
    assert.deepEqual(await Promise.all([save(setup), save(setup)]), [snapshot(0), snapshot(0)]);

    const addPlan = database.prepare(`INSERT INTO strength_day_statuses
      (project, athlete_id, training_date, status, plan_json) VALUES (?, ?, ?, '在训', ?)`);
    const plan = JSON.stringify([{ id: 'action', name: '训练', sets: [{ id: 'set', plannedReps: 1, plannedWeightKg: 1 }] }]);
    addPlan.run(project, original, '2026-08-24', plan);
    addPlan.run(project, original, '2026-08-25', plan);
    addPlan.run(project, other, '2026-08-22', plan);
    database.prepare('UPDATE athletes SET active = 0 WHERE id = ?').run(original);
    assert.deepEqual(await load(setup), snapshot(1));
    const newcomer = addAthlete.run('新增成员', project, teamName, teamId).lastInsertRowid;
    addAthlete.run('新增成员乙', project, teamName, teamId);
    addPlan.run(project, newcomer, '2026-08-24', plan);
    assert.deepEqual(await load(setup), snapshot(1));
    assert.deepEqual(await load({ ...setup, to: '2026-08-30' }), snapshot(1));
    assert.deepEqual(await load({ ...setup, from: '2026-08-01', to: '2026-08-31' }), snapshot(2));
    assert.deepEqual(await save(setup), snapshot(1));
    assert.equal(await load({ ...setup, athleteId: Number(other) }), null);

    const todayAtBeijing = Date.now() + 8 * 3_600_000;
    const on = (offset) => new Date(todayAtBeijing + offset * 86_400_000).toISOString().slice(0, 10);
    const personal = (from, to = from, auth = token, scope = setup) => jsonRequest(
      `/api/strength-day-summary?${new URLSearchParams({ ...scope, from, to, athleteId: Number(newcomer) })}`,
      {}, auth
    ).then(({ personalAttendance }) => personalAttendance);
    const insertPersonalPlan = database.prepare(`INSERT OR REPLACE INTO strength_day_statuses
      (project, athlete_id, training_date, status, plan_json) VALUES (?, ?, ?, ?, ?)`);
    for (const offset of [-6, -5, -4, -3, -2, -1, 0, 1]) {
      insertPersonalPlan.run(project, newcomer, on(offset), offset === -1 ? '休息日' : '在训', plan);
    }
    const record = database.prepare(`INSERT INTO training_sessions
      (athlete_id, session_date, session_order, training_type, structure_type, intensity_zone,
        project_code, project_status, training_category, quality, is_demo, source)
      VALUES (?, ?, ?, '力量训练', '体能训练', '', ?, 'confirmed', ?, ?, ?, ?)`);
    record.run(newcomer, on(-6), 1, project, 'physical', 'valid', 0, 'manual');
    record.run(newcomer, on(-6), 2, project, 'physical', 'partial', 0, 'manual');
    record.run(newcomer, on(-5), 1, project, 'physical', 'estimated', 0, 'manual');
    record.run(newcomer, on(-4), 1, project, 'special', 'valid', 0, 'manual');
    record.run(newcomer, on(-3), 1, differentProject, 'physical', 'valid', 0, 'manual');
    record.run(newcomer, on(-2), 1, project, 'physical', 'valid', 1, 'manual');
    record.run(newcomer, on(-2), 2, project, 'physical', 'valid', 0, 'synthetic_attendance_check');
    record.run(newcomer, on(-7), 1, project, 'physical', 'valid', 0, 'manual');
    assert.deepEqual(await personal(on(-6)), { dayStatus: '已参训', isRestDay: false, period: { planned: 0, completed: 1, incomplete: 0, noTraining: 0 } });
    assert.deepEqual(await personal(on(-7)), { dayStatus: '已参训', isRestDay: false, period: { planned: 0, completed: 1, incomplete: 0, noTraining: 0 } });
    assert.equal((await personal(on(-5))).dayStatus, '未参训');
    assert.deepEqual(await personal(on(-1)), { dayStatus: '未参训', isRestDay: true, period: { planned: 0, completed: 0, incomplete: 0, noTraining: 1 } });
    assert.equal((await personal(on(0))).dayStatus, '待完成');
    assert.equal((await personal(on(1))).dayStatus, '待完成');
    assert.deepEqual(await personal(on(-6), on(1)), { dayStatus: '已参训', isRestDay: false, period: { planned: 2, completed: 1, incomplete: 4, noTraining: 1 } });
    record.run(newcomer, on(0), 1, project, 'physical', 'valid', 0, 'manual');
    assert.deepEqual(await personal(on(-6), on(1)), { dayStatus: '已参训', isRestDay: false, period: { planned: 1, completed: 2, incomplete: 4, noTraining: 1 } });
    assert.equal(await personal(on(-6), on(1), coach.token), null);
    assert.equal(await personal(on(-6), on(1), token, { ...setup, project: differentProject }), null);

    const from = '2026-08-01';
    const to = '2026-08-03';
    const addResult = database.prepare(`INSERT INTO strength_result_sets
      (training_session_id, exercise_name, actual_reps, actual_weight_kg, source)
      VALUES (?, '深蹲', ?, ?, ?)`);
    const imported = record.run(newcomer, from, 1, project, 'physical', 'valid', 0, 'file_import');
    addResult.run(imported.lastInsertRowid, 5, 60, 'file_import');
    const unweighted = record.run(newcomer, to, 1, project, 'physical', 'valid', 0, 'file_import');
    addResult.run(unweighted.lastInsertRowid, 5, 0, 'file_import');

    const linked = record.run(newcomer, to, 2, project, 'physical', 'valid', 0, 'manual');
    const linkedResult = addResult.run(linked.lastInsertRowid, 5, 40, 'manual');
    addPlan.run(project, newcomer, to, plan);
    database.prepare(`INSERT INTO strength_day_actual_inputs
      (project, athlete_id, training_date, plan_set_id, result_set_id) VALUES (?, ?, ?, 'set', ?)`)
      .run(project, newcomer, to, linkedResult.lastInsertRowid);

    const unrelated = record.run(other, to, 1, differentProject, 'physical', 'valid', 0, 'file_import');
    addResult.run(unrelated.lastInsertRowid, 10, 100, 'file_import');
    const demo = record.run(other, to, 2, project, 'physical', 'valid', 1, 'file_import');
    addResult.run(demo.lastInsertRowid, 10, 100, 'file_import');
    const otherMember = record.run(other, '2026-08-02', 1, project, 'physical', 'partial', 0, 'file_import');
    addResult.run(otherMember.lastInsertRowid, 5, 0, 'file_import');
    const outsideTeamName = '体能负荷验证其他队';
    const outsideTeam = database.prepare('INSERT INTO project_teams (project, name) VALUES (?, ?)').run(project, outsideTeamName);
    const outside = addAthlete.run('其他队成员', project, outsideTeamName, outsideTeam.lastInsertRowid).lastInsertRowid;
    const outsideSession = record.run(outside, to, 1, project, 'physical', 'valid', 0, 'file_import');
    addResult.run(outsideSession.lastInsertRowid, 10, 100, 'file_import');

    const summary = (params, auth = token) => jsonRequest(
      `/api/strength-day-summary?${new URLSearchParams({ project, teamId, from, to, ...params })}`, {}, auth
    );
    const teamResult = await summary({});
    assert.deepEqual(teamResult.actualLoads, [{ date: from, load: 300 }, { date: '2026-08-02', load: 0 }, { date: to, load: 200 }]);
    assert.deepEqual(teamResult.days, [{ date: to, plannedLoad: 1, actualLoad: 200 }]);
    assert.deepEqual((await summary({ athleteId: Number(newcomer) })).actualLoads, [{ date: from, load: 300 }, { date: to, load: 200 }]);
    assert.deepEqual((await summary({}, coach.token)).actualLoads, []);
    const actor = database.prepare("SELECT id FROM users WHERE username = 'admin01'").get().id;
    const injury = database.prepare(`INSERT INTO injury_records
      (athlete_id, record_type, injury_name, body_part, status, onset_date, note, created_by)
      VALUES (?, 'formal', '验证伤病', '膝', ?, ?, ?, ?)`);
    injury.run(newcomer, 'rehab', on(0), '', actor);
    injury.run(newcomer, 'suspended', on(1), '', actor);
    injury.run(newcomer, 'restricted', on(0), '模拟数据', actor);
    record.run(other, on(0), 1, project, 'physical', 'valid', 1, 'manual');
    const workbench = (range = {}, auth = token) => jsonRequest(
      `/api/strength-day-summary?${new URLSearchParams({ ...setup, from: on(0), to: on(0), ...range })}`,
      {}, auth,
    ).then(result => result.workbench);
    const members = await workbench();
    assert.equal(members.length, 3);
    assert.deepEqual(members.find(member => member.id === Number(newcomer)), {
      id: Number(newcomer), name: '新增成员', injuryStatus: 'rehab', hasPhysicalSession: true,
    });
    assert.equal(members.find(member => member.id === Number(other)).hasPhysicalSession, false);
    assert.equal(members.some(member => member.id === Number(original)), false);
    assert.deepEqual(await workbench({ project: differentProject }), []);
    assert.deepEqual(await workbench({}, coach.token), []);
    assert.equal(await workbench({ from: on(-1) }), undefined);
    assert.equal(await workbench({ athleteId: Number(newcomer) }), undefined);
    await assert.rejects(workbench({}, ''), /401/);

    const uri = `/api/athletes/${other}/strength-day-plan`;
    const payload = { project, date: on(0), version: 0, plannedDurationMin: null, actions: [{
      id: randomUUID(), name: '深蹲',
      sets: [{ id: randomUUID(), plannedReps: 6, plannedWeightKg: 60 }],
    }] };
    const savePlan = (body, auth = token) => jsonRequest(uri, { method: 'PUT', body: JSON.stringify(body) }, auth);
    const readStatus = () => database.prepare(`SELECT status, plan_version AS version
      FROM strength_day_statuses WHERE project = ? AND athlete_id = ? AND training_date = ?`).get(project, other, on(0));
    assert.equal(readStatus(), undefined);
    await assert.rejects(savePlan({ ...payload, version: 5 }), /409/);
    await assert.rejects(savePlan(payload, coach.token), /403/);
    assert.equal(readStatus(), undefined);
    const [firstSave, retrySave] = await Promise.all([savePlan(payload), savePlan(payload)]);
    assert.equal(firstSave.version, 1);
    assert.deepEqual(retrySave, firstSave);
    assert.deepEqual({ ...readStatus() }, { status: '在训', version: 1 });
    await jsonRequest(`/api/athletes/${other}/strength-day-statuses`, {
      method: 'PUT', body: JSON.stringify({ project, date: on(0), status: '休息日' }),
    }, token);
    await assert.rejects(savePlan({ ...payload, version: 1 }), /409/);
    assert.deepEqual({ ...readStatus() }, { status: '休息日', version: 1 });
  } finally {
    database.close();
  }
}

async function checkPlanWorkbook(token, coachToken, project, teamId, athleteId, differentProject) {
  const response = await fetch(`${base}/api/strength-day-plan/template`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 200);
  const template = await response.arrayBuffer();
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(template);
  assert.ok(book.getWorksheet('填写示例').rowCount > 1);
  const sheet = book.getWorksheet('体能训练计划');
  const submit = async (buffer, auth = token, scope = { project, teamId }) => {
    const body = new FormData();
    body.append('file', new Blob([buffer]), '体能训练计划.xlsx');
    return jsonRequest(`/api/strength-day-plan/import?${new URLSearchParams(scope)}`, { method: 'POST', body }, auth);
  };
  const read = (date) => jsonRequest(
    `/api/athletes/${athleteId}/strength-day-plan?${new URLSearchParams({ project, date })}`, {}, token
  );
  await assert.rejects(submit(template), /400.*填写/);
  sheet.getRow(2).values = ['基准成员甲', new Date('2090-01-03T00:00:00Z'), '深蹲', '', 8, 40];
  sheet.getRow(3).values = ['基准成员甲', '2090-01-03', '深蹲', '', 6, 45];
  sheet.getRow(4).values = ['基准成员甲', '2090-01-04', '俯卧撑', '', 12, 0];
  sheet.getRow(5).values = ['基准成员乙', '2090-01-05', '深蹲', '', 8, 40];
  const filled = await book.xlsx.writeBuffer();
  await assert.rejects(submit(filled, ''), /401/);
  await assert.rejects(submit(filled, coachToken), /403/);
  await assert.rejects(submit(filled, token, { project: differentProject, teamId }), /403/);
  assert.deepEqual(await submit(filled), { imported: 3, sets: 4 });
  const plan = await read('2090-01-03');
  assert.equal(plan.version, 1);
  assert.deepEqual(plan.actions.map(({ name, sets }) => [
    name, sets.map(({ plannedReps, plannedWeightKg }) => [plannedReps, plannedWeightKg]),
  ]), [['深蹲', [[8, 40], [6, 45]]]]);
  assert.equal((await read('2090-01-04')).actions[0].sets[0].plannedWeightKg, 0);

  sheet.getCell('B2').value = '2090-01-06';
  await assert.rejects(submit(await book.xlsx.writeBuffer()), /409.*第 3 行/);
  assert.deepEqual(await read('2090-01-06'), {
    plannedDurationMin: null, actualDurationMin: null,
    version: 0, actions: [], actual: [],
  });
  assert.deepEqual(await read('2090-01-03'), plan);
  sheet.getCell('E3').value = 1.5;
  await assert.rejects(submit(await book.xlsx.writeBuffer()), /400.*第 3 行/);

  sheet.getCell('E3').value = { formula: '3+3', result: 6 };
  await assert.rejects(submit(await book.xlsx.writeBuffer()), /400.*第 3 行.*公式/);
  await assert.rejects(submit(new Uint8Array([1, 2, 3])), /400.*无法读取/);

  const restDate = '2090-01-07';
  const statusPath = `/api/athletes/${athleteId}/strength-day-statuses`;
  await jsonRequest(statusPath, {
    method: 'PUT', body: JSON.stringify({ project, date: restDate, status: '休息日' }),
  }, token);
  sheet.getCell('B3').value = restDate;
  sheet.getCell('E3').value = 6;
  await assert.rejects(submit(await book.xlsx.writeBuffer()), /409.*第 3 行.*非在训/);
  assert.deepEqual(await read('2090-01-06'), {
    plannedDurationMin: null, actualDurationMin: null,
    version: 0, actions: [], actual: [],
  });
  const { days } = await jsonRequest(`${statusPath}?${new URLSearchParams({ project, from: restDate, to: restDate })}`, {}, token);
  assert.equal(days[0].status, '休息日');
}

try {
  await waitForServer();
  const login = await jsonRequest('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'admin01', password: 'demo123' }),
  });
  const token = login.token;
  const athleteResponse = await jsonRequest('/api/athletes', {}, token);
  const athlete = athleteResponse.athletes[0];
  if (!athlete) throw new Error('测试库没有运动员。');
  await checkAttendanceBaseline(token, athlete.project);

  const firstPreview = await previewWorkbook(token, athlete);
  if (firstPreview.total !== 2 || firstPreview.valid !== 2 || firstPreview.invalid !== 0)
    throw new Error(`首次预览错误：${JSON.stringify(firstPreview)}`);
  const submit = () => jsonRequest(
    '/api/strength-training/import/commit',
    {
      method: 'POST',
      body: JSON.stringify({
        token: firstPreview.token,
        rows: firstPreview.rows,
        conflictPolicy: 'skip',
      }),
    },
    token
  );
  const [firstCommit, concurrent] = await Promise.all([submit(),submit()]);
  if (JSON.stringify(firstCommit) !== JSON.stringify(concurrent))
    throw new Error('并发提交应只写入一次，并返回同一回执');
  if (firstCommit.imported !== 2 || firstCommit.sessions !== 1)
    throw new Error(`首次提交错误：${JSON.stringify(firstCommit)}`);

  const retries = await Promise.all([1, 2].map(() => jsonRequest('/api/strength-training/import/commit', {
    method: 'POST', body: JSON.stringify({token:firstPreview.token}),
  }, token)));
  if (!retries.every(receipt => JSON.stringify(receipt) === JSON.stringify(firstCommit)))
    throw new Error('同批次重试应返回首次回执');
  const secondPreview = await previewWorkbook(token, athlete);
  if (secondPreview.duplicate !== 2)
    throw new Error(`重复检测错误：${JSON.stringify(secondPreview)}`);
  const secondCommit = await jsonRequest(
    '/api/strength-training/import/commit',
    {
      method: 'POST',
      body: JSON.stringify({
        token: secondPreview.token,
        rows: secondPreview.rows,
        conflictPolicy: 'new',
      }),
    },
    token
  );
  if (secondCommit.imported !== 2 || secondCommit.sessions !== 1)
    throw new Error(`另存场次错误：${JSON.stringify(secondCommit)}`);

  const results = await jsonRequest(
    `/api/strength-training/results?athleteId=${athlete.id}`,
    {},
    token
  );
  const importedSessions = results.sessions.filter(
    (session) => session.trainingDate === '2026-08-24' && session.sessionLabel === '自动化验证场次'
  );
  if (
    importedSessions.length !== 2 ||
    importedSessions.some((session) => session.sets.length !== 2)
  )
    throw new Error(`结果持久化错误：${JSON.stringify(importedSessions)}`);
  if (new Set(importedSessions.map((session) => session.sessionOrder)).size !== 2)
    throw new Error('同日多场训练的场次序号发生覆盖。');
  if (
    importedSessions.some(
      (session) =>
        session.durationMin !== 12 ||
        session.srpe <= 0 ||
        session.sets.some(
          (set) =>
            set.trainingCategory !== '基础力量' ||
            set.bodyPosition !== '上肢' ||
            set.trainingEnvironment !== '场馆' ||
            set.plannedWeightKg !== 57.5 ||
            set.intensityPercent !== 82 ||
            set.intensityZone !== 'AN'
        )
    )
  ) {
    throw new Error(`扩展体能字段持久化错误：${JSON.stringify(importedSessions)}`);
  }

  console.log(
    JSON.stringify(
      {
        preview: 'passed',
        persistence: 'passed',
        duplicateDetection: 'passed',
        sameDayMultipleSessions: 'passed',
        attendanceBaseline: 'passed',
        personalAttendance: 'passed',
        sessions: importedSessions.length,
        rows: importedSessions.reduce((sum, session) => sum + session.sets.length, 0),
      },
      null,
      2
    )
  );
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit');
    server.kill('SIGTERM');
    await exited;
  }
  rmSync(fixtureRoot, { recursive: true, force: true });
}
