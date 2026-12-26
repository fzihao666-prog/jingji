import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { AbilityModel, AbilityModelsPayload, AbilityResult } from '../../shared/ability-model.ts';
import { initializeDatabase } from '../core/db-initialize.ts';

const fixture = vi.hoisted(() => ({ db: null as DatabaseSync | null }));
vi.mock('../core/db.ts', () => ({
  get db() {
    return fixture.db;
  },
}));
const db = new DatabaseSync(':memory:');
const secret = randomUUID();
let server: Server, base: string;

beforeAll(async () => {
  vi.stubEnv('JWT_SECRET', secret);
  fixture.db = db;
  initializeDatabase(db, { databasePath: ':memory:', databaseExistedBeforeStartup: true });
  db.exec(`
    INSERT INTO users(id,username,password_hash,display_name,role) VALUES(9001,'scope_test','test','测试教练','SCC');
    INSERT INTO user_project_permissions(user_id,project,granted_by) VALUES(9001,'ROWING',9001);
    INSERT INTO user_area_permissions(user_id,area_level,province,city,county,granted_by) VALUES(9001,'national','','','',9001);
    INSERT INTO user_team_permissions(user_id,project,team,granted_by) VALUES(9001,'ROWING','*',9001);
    INSERT INTO project_teams(id,project,name) VALUES(9901,'ROWING','甲队'),(9902,'ROWING','乙队');
    INSERT INTO athletes(id,name,project,gender,birth_date,team_id) VALUES
      (9001,'同组甲','ROWING','男','2000-01-01',9901),(9002,'同组乙','ROWING','男','2000-01-01',9901),
      (9003,'女子组','ROWING','女','2000-01-01',9901),(9004,'其他小项','ROWING','男','2000-01-01',9901),
      (9005,'其他队伍','ROWING','男','2000-01-01',9902);
    INSERT INTO athlete_profiles(athlete_id,event_item) VALUES(9001,'M1x'),(9002,'M1x'),(9003,'W1x'),(9004,'M2x'),(9005,'M1x');
    INSERT INTO metric_definitions(code,label,domain,unit,direction,frequency) VALUES
      ('test_race_time','计时','special','s','lower_better','phase'),
      ('test_race_power','功率','special','W','higher_better','phase');
    INSERT INTO test_sessions(id,athlete_id,test_date,test_type,protocol,project_code,project_status)
      VALUES(9901,9001,'2026-01-09','专项测试','','ROWING','confirmed'),
        (9902,9002,'2026-01-14','专项测试','','ROWING','confirmed');
    INSERT INTO test_measurements(test_session_id,metric_code,unit,value_num)
      VALUES(9901,'test_race_time','s',100),(9902,'test_race_time','s',120);
  `);
  const app = express();
  app.use(express.json());
  const { registerAbilityModelRoutes } = await import('./ability-model-routes.ts');
  registerAbilityModelRoutes(app);
  server = await new Promise<Server>((resolve, reject) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
    s.on('error', reject);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('测试端口不可用');
  base = 'http://127.0.0.1:' + address.port;
}, 20000);

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
  vi.unstubAllEnvs();
});

function request(
  id: number,
  query: string,
  body?: unknown,
  suffix = '',
  method = body ? 'PUT' : 'GET'
) {
  return fetch(
    base +
      '/api/athletes/' +
      id +
      '/ability-models' +
      suffix +
      '?from=2026-01-01&to=2026-01-31' +
      query,
    {
      method,
      headers: {
        Authorization: 'Bearer ' + jwt.sign({ id: 9001, sessionVersion: 1 }, secret),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  );
}
async function payload(id: number, query = '') {
  const res = await request(id, '&kind=special&comparison=1' + query);
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as AbilityModelsPayload;
}
function draft(teamId: number, value?: number) {
  return {
    teamId,
    kind: 'special',
    name: '专项测试',
    dimensions: ['test_race_time', 'test_race_power'].map((code, index) => ({
      name: code,
      metrics: [
        {
          code,
          side: 'center',
          target: null,
          basisMode: 'system',
          standard: index === 0 ? value : undefined,
        },
      ],
    })),
  };
}
async function checkedModel(res: Response) {
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as AbilityModel;
}
function changes(data: AbilityModelsPayload) {
  return data.result!.dimensions.map((axis, dimension) => ({
    dimension,
    metric: 0,
    value: dimension === 0 ? 95 : 230,
    token: axis.metrics[0].standard!.token,
    expectedRevision: axis.metrics[0].standard!.revision,
  }));
}

it('队伍手填值按模型和分组隔离，复制保留标准但后续独立，队员只比本人', async () => {
  const facts = () => db.prepare('SELECT id,value_num FROM test_measurements ORDER BY id').all();
  const initialFacts = facts();
  expect(await payload(9001)).toMatchObject({
    canEditStandards: true,
    gender: '男',
    event: 'M1x',
    models: [],
  });
  const preview = await request(9001, '', draft(9901, 90), '', 'POST');
  expect(preview.status, await preview.clone().text()).toBe(200);
  expect(db.prepare('SELECT COUNT(*) n FROM ability_test_references').get()?.n).toBe(0);
  const model = await checkedModel(await request(9001, '', draft(9901, 90)));
  expect(model.dimensions[0].metrics[0]).not.toHaveProperty('standard');
  const key = '&modelId=' + model.id;
  const data = await payload(9001, key);
  expect(data.comparison?.[0]).toMatchObject({
    standard: 90,
    average: 110,
    sampleCount: 2,
    direction: 'lower_better',
  });
  expect((await payload(9002, key + '&personal=1')).comparison?.[0]).toMatchObject({
    average: 120,
    percent: 75,
    date: '2026-01-14',
    sampleCount: 1,
  });
  expect((await payload(9004, key)).comparison?.[0].standard).toBeNull();
  expect((await payload(9003, key)).comparison?.[0].standard).toBeNull();
  await checkedModel(await request(9005, '', draft(9902)));
  expect((await payload(9005)).comparison?.[0].standard).toBeNull();
  const copy = await checkedModel(
    await request(
      9001,
      key,
      { teamId: 9901, revision: 1, name: '副本', gender: '男', event: 'M1x' },
      '/copy',
      'POST'
    )
  );
  const copyKey = '&modelId=' + copy.id;
  const copied = await payload(9001, copyKey);
  expect(copied.comparison?.[0].standard).toBe(90);
  expect(
    (await request(9001, '&kind=special&teamId=9901', { id: copy.id }, '/default')).status
  ).toBe(200);
  expect((await payload(9002, '&personal=1')).selectedId).toBe(copy.id);
  expect((await payload(9004)).selectedId).toBe(model.id);
  expect((await request(9004, copyKey)).status).toBe(404);
  expect((await request(9003, copyKey)).status).toBe(404);
  expect((await request(9001, '', { ...draft(9901), gender: '女' })).status).toBe(400);
  const put = (values: unknown) =>
    request(9001, copyKey, { teamId: 9901, revision: 1, values }, '/standards');
  expect((await put(changes(data))).status).toBe(409);
  const edits = changes(copied);
  const before = db.prepare('SELECT COUNT(*) n FROM audit_logs').get()?.n;
  expect((await put([edits[0], { ...edits[1], expectedRevision: 5 }])).status).toBe(409);
  expect(db.prepare('SELECT COUNT(*) n FROM audit_logs').get()?.n).toBe(before);
  expect((await payload(9001, copyKey)).comparison?.[0].standard).toBe(90);
  expect((await put(edits)).status).toBe(200);
  expect((await put(edits)).status).toBe(409);
  expect((await payload(9001, copyKey)).comparison?.map((m) => m.standard)).toEqual([95, 230]);
  expect((await payload(9001, key)).comparison?.map((m) => m.standard)).toEqual([90, null]);
  const stale = { ...draft(9901, 92), id: model.id, revision: 1 };
  expect((await request(9001, '', stale)).status).toBe(409);
  expect((await payload(9001, key)).models.find((m) => m.id === model.id)?.revision).toBe(1);
  expect(facts()).toEqual(initialFacts);
});

it('体能标准不写入全项目参考，不同模型可设置不同标准', async () => {
  const references = () =>
    db
      .prepare(
        "SELECT id,value_num,revision FROM radar_reference_values WHERE radar_kind='physical' ORDER BY id"
      )
      .all();
  const prior = references();
  const input = {
    teamId: 9901,
    kind: 'fitness',
    name: '体能一组',
    dimensions: [
      {
        name: '跳跃',
        metrics: [
          {
            code: 'vertical_jump_cm',
            side: 'center',
            target: null,
            basisMode: 'system',
            standard: 47,
          },
        ],
      },
    ],
  };
  const model = await checkedModel(await request(9001, '', input));
  const read = async (id: string) => {
    const res = await request(9001, '&kind=fitness&comparison=1&modelId=' + id);
    expect(res.status).toBe(200);
    return ((await res.json()) as AbilityModelsPayload).comparison![0];
  };
  const second = await checkedModel(
    await request(9001, '', {
      ...input,
      name: '体能二组',
      dimensions: [
        { name: '跳跃', metrics: [{ ...input.dimensions[0].metrics[0], standard: 51 }] },
      ],
    })
  );
  expect(await read(model.id)).toMatchObject({ standard: 47, direction: 'higher_better' });
  expect((await read(second.id)).standard).toBe(51);
  expect(references()).toEqual(prior);
  db.exec("UPDATE users SET role='OBS' WHERE id=9001");
  expect((await request(9001, '', input)).status).toBe(403);
  expect(
    (
      await request(
        9001,
        '&modelId=' + model.id,
        { teamId: 9901, revision: 1, name: '不可复制' },
        '/copy',
        'POST'
      )
    ).status
  ).toBe(403);
  db.exec("UPDATE users SET role='SCC' WHERE id=9001");
});

it('倍体重参考须用同次体重换算，标准失配时不得把本队手填值解释为公斤', async () => {
  const model = await checkedModel(
    await request(9001, '', {
      teamId: 9901,
      kind: 'fitness',
      name: '相对力量',
      dimensions: [
        {
          name: '深蹲',
          metrics: [{ code: 'squat_kg', side: 'center', target: null, basisMode: 'system' }],
        },
      ],
    })
  );
  const m = model.dimensions[0].metrics[0].measurement!;
  const reference = db
    .prepare(
      `UPDATE radar_reference_values SET protocol=?,protocol_version=?,
    test_context=?,review_status='reviewed',source_type='public_reference',source_nature='team',
    effective_from='2020-01-01',value_num=2.5 WHERE project='ROWING' AND metric_key='relative_squat'
    AND gender='男' RETURNING id`
    )
    .get(m.protocol, m.protocolVersion, m.testContext);
  expect(reference?.id).toBeTruthy();
  for (const id of [9001, 9002]) {
    const session = db
      .prepare(
        `INSERT INTO test_sessions(athlete_id,test_date,test_type,protocol,
      protocol_version,context_key,project_code,project_status)
      VALUES(?,'2026-01-10',?,?,?,?,'ROWING','confirmed')`
      )
      .run(id, m.testType, m.protocol, m.protocolVersion, m.testContext);
    const input = db.prepare(
      'INSERT INTO test_measurements(test_session_id,metric_code,unit,value_num) VALUES(?,?,?,?)'
    );
    input.run(session.lastInsertRowid, 'squat_kg', 'kg', 150);
    if (id === 9001) input.run(session.lastInsertRowid, 'weight_kg', 'kg', 75);
  }
  const key = '&modelId=' + model.id;
  const get = async () =>
    (await (
      await request(9001, '&kind=fitness&comparison=1' + key)
    ).json()) as AbilityModelsPayload;
  const data = await get();
  expect(data.comparison?.[0]).toMatchObject({
    unit: '倍体重',
    standard: 2.5,
    average: 2,
    sampleCount: 1,
    percent: 80,
  });
  const ref = data.result!.dimensions[0].metrics[0].standard!;
  expect(ref.physicalId).toBeUndefined();
  expect(
    (
      await request(
        9001,
        key,
        {
          teamId: 9901,
          revision: 1,
          dimension: 0,
          metric: 0,
          token: ref.token,
          expectedRevision: 0,
          value: 2,
        },
        '/standard'
      )
    ).status
  ).toBe(200);
  expect((await get()).comparison?.[0]).toMatchObject({
    unit: '倍体重',
    standard: 2,
    average: 2,
    percent: 100,
  });
  expect(
    db.prepare('SELECT value_num FROM radar_reference_values WHERE id=?').get(reference!.id)
      ?.value_num
  ).toBe(2.5);
  db.prepare("UPDATE radar_reference_values SET review_status='disabled' WHERE id=?").run(
    reference!.id
  );
  expect((await get()).comparison?.[0]).toMatchObject({
    unit: 'kg',
    standard: null,
    average: 150,
    sampleCount: 2,
  });
});

it('未授权队伍禁止查看、复制或写入，目录已换版时保留旧快照并禁用快捷维护', async () => {
  const model = await checkedModel(await request(9001, '', draft(9901, 89)));
  const key = '&modelId=' + model.id;
  const original = await payload(9001, key);
  const values = changes(original);
  db.exec("UPDATE user_team_permissions SET team='甲队' WHERE user_id=9001");
  expect((await request(9005, '&kind=special')).status).toBe(403);
  expect(
    (await request(9005, key, { teamId: 9902, revision: 1, name: '不可复制' }, '/copy', 'POST'))
      .status
  ).toBe(403);
  expect(
    (await request(9005, key, { teamId: 9902, revision: 1, values }, '/standards')).status
  ).toBe(403);
  db.exec("UPDATE user_team_permissions SET team='*' WHERE user_id=9001");
  db.exec("UPDATE metric_definitions SET active=0 WHERE code='test_race_power'");
  try {
    const data = await payload(9001, key);
    expect(data.comparison?.[1].canSetStandard).toBe(false);
    expect(data.result?.dimensions[1].metrics[0].standard?.unsupported).toContain('保留原有数据');
    expect(
      (await request(9001, key, { teamId: 9901, revision: 1, values }, '/standards')).status
    ).toBe(409);
    expect((await payload(9001, key)).comparison?.[0].standard).toBe(89);
  } finally {
    db.exec("UPDATE metric_definitions SET active=1 WHERE code='test_race_power'");
  }
});

it('旧项目手填值只作回退，配置预览不能持久化，无指定模型不能更新标准', async () => {
  const model = await checkedModel(await request(9001, '', draft(9901)));
  const m = model.dimensions[0].metrics[0].measurement!;
  const identity = JSON.stringify([
    'special',
    '男',
    'M1x',
    'test_race_time',
    '',
    'center',
    m.unit,
    m.protocol,
    m.protocolVersion,
    m.testContext,
    m.direction,
    m.trialMode,
  ]);
  db.prepare(
    "INSERT INTO ability_test_references(project,identity_key,value_num,revision) VALUES('ROWING',?,86,3)"
  ).run(identity);
  const key = '&modelId=' + model.id;
  const original = await payload(9001, key);
  const ref = original.result!.dimensions[0].metrics[0].standard!;
  expect(ref).toMatchObject({ label: '手填参考', value: 86, revision: 0 });
  expect(ref.source).not.toBe('本队模型');
  const body = { teamId: 9901, revision: 1, values: changes(original) };
  expect((await request(9001, '', body, '/standards')).status).toBe(409);
  const edited = { ...draft(9901, 84), id: model.id, revision: model.revision };
  Object.assign(edited.dimensions[0].metrics[0], { standardToken: ref.token, expectedRevision: 0 });
  const preview = await request(9001, '', edited, '', 'POST');
  expect(preview.status).toBe(200);
  expect(((await preview.json()) as AbilityResult).dimensions[0].metrics[0].standard).toMatchObject({
    value: 84,
    source: '本队模型',
  });
  expect((await payload(9001, key)).comparison?.[0].standard).toBe(86);
  expect((await request(9001, '', edited)).status).toBe(200);
  expect((await payload(9001, key)).comparison?.[0].standard).toBe(84);
  expect(
    db
      .prepare('SELECT value_num,revision FROM ability_test_references WHERE identity_key=?')
      .get(identity)
  ).toMatchObject({ value_num: 86, revision: 3 });
  db.prepare('DELETE FROM ability_test_references WHERE identity_key=?').run(identity);
});

it('未分类体能旧模型支持编辑和维护本队标准，保留原分类及评分依据', async () => {
  const draft = {
    teamId: 9901,
    name: '旧能力模型',
    dimensions: ['弹跳', '耐力', '力量'].map((name, index) => ({
      name,
      metrics: index === 0 ? [{ code: 'vertical_jump_cm', side: 'center', target: null }] : [],
    })),
  };
  const model = await checkedModel(await request(9001, '', draft));
  const query = '&kind=fitness&comparison=1&modelId=' + model.id;
  const read = async () => (await (await request(9001, query)).json()) as AbilityModelsPayload;
  const data = await read();
  expect(data.comparison?.[0].canSetStandard).toBe(true);
  const ref = data.result!.dimensions[0].metrics[0].standard!;
  const updated = await checkedModel(
    await request(9001, '&kind=fitness', {
      ...draft,
      name: '旧能力模型修订',
      id: model.id,
      revision: 1,
      dimensions: draft.dimensions.map((d) => ({
        ...d,
        metrics: d.metrics.map((m) => ({
          ...m,
          standard: 48,
          expectedRevision: ref.revision,
          standardToken: ref.token,
        })),
      })),
    })
  );
  expect(updated.kind).toBeUndefined();
  expect(updated.dimensions).toEqual(model.dimensions);
  expect((await read()).comparison?.[0].standard).toBe(48);
});

it('个人和档案只读匹配含零值实测的模型，保留手选及同组默认模型', async () => {
  db.exec(`
    INSERT INTO project_teams(id,project,name) VALUES(9903,'ROWING','丙队');
    INSERT INTO athletes(id,name,project,gender,birth_date,team_id)
      VALUES(9006,'个人匹配','ROWING','男','2000-01-01',9903);
    INSERT INTO athlete_profiles(athlete_id,event_item) VALUES(9006,'M1x');
    INSERT INTO test_sessions(athlete_id,test_date,test_type,protocol,project_code,project_status)
      VALUES(9006,'2026-01-12','专项测试','','ROWING','confirmed');
    INSERT INTO test_measurements(test_session_id,metric_code,unit,value_num)
      VALUES(last_insert_rowid(),'test_race_power','W',0);
  `);
  const input = draft(9903);
  const teamModel = await checkedModel(
    await request(9006, '', { ...input, name: '计时模型', dimensions: [input.dimensions[0]] })
  );
  const measured = await checkedModel(
    await request(9006, '', { ...input, name: '功率模型', dimensions: [input.dimensions[1]] })
  );
  expect(
    (await request(9006, '&kind=special&teamId=9903', { id: teamModel.id }, '/default')).status
  ).toBe(200);

  const totalChanges = () => db.prepare('SELECT total_changes() AS n').get()!.n;
  const before = totalChanges();
  expect(await payload(9006, '&personal=1')).toMatchObject({
    selectedId: measured.id,
    teamDefaultId: teamModel.id,
    comparison: [{ average: 0, sampleCount: 1, date: '2026-01-12' }],
  });
  const profile = await request(9006, '&kind=special&profile=1');
  expect(profile.status).toBe(200);
  expect(await profile.json()).toMatchObject({
    selectedId: measured.id,
    result: { dimensions: [{ metrics: [{ value: 0, date: '2026-01-12' }] }] },
  });
  expect(await payload(9006, '&personal=1&modelId=' + teamModel.id)).toMatchObject({
    selectedId: teamModel.id,
    comparison: [{ average: null, sampleCount: 0 }],
  });
  expect(await payload(9006)).toMatchObject({
    selectedId: teamModel.id,
    teamDefaultId: teamModel.id,
  });
  expect(totalChanges()).toBe(before);
});
