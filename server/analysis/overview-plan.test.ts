import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it } from 'vitest';
import { readOverviewPlan } from './overview-plan.ts';

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

function fixture() {
  const db = new DatabaseSync(':memory:');
  databases.push(db);
  db.exec(`CREATE TABLE project_teams(id INTEGER PRIMARY KEY,project TEXT,name TEXT);
    INSERT INTO project_teams VALUES(1,'ROWING','合成队伍'),(2,'ROWING','其他队伍'),(3,'VOLLEYBALL','其他项目');
    CREATE TABLE training_plans(id INTEGER PRIMARY KEY,root_id INTEGER,version INTEGER,revision INTEGER,
      status TEXT,team_id INTEGER,model TEXT,title TEXT,start_date TEXT,end_date TEXT,plan_data TEXT,
      published_at TEXT,archived_at TEXT,plan_date TEXT);
    CREATE TABLE strength_day_statuses(project TEXT,athlete_id INTEGER,training_date TEXT,
      planned_duration_min INTEGER,plan_json TEXT);`);
  return db;
}
const scope = {
  project: 'ROWING',
  teamIds: [1],
  athleteIds: [1, 2],
  individualId: null,
  from: '2026-12-07',
  to: '2026-12-13',
};
function plan(
  db: DatabaseSync,
  id: number,
  options: {
    teamId?: number;
    status?: string;
    minutes?: number | null;
    intensity?: string;
    override?: boolean;
    start?: string;
    end?: string;
  } = {}
) {
  const sessions = [
    {
      id: 'a',
      category: 'special',
      date: '2026-12-07',
      period: 'morning',
      durationMin: options.minutes === undefined ? 30 : options.minutes,
      intensity: options.intensity ?? 'RPE 3',
    },
    {
      id: 'b',
      category: 'special',
      date: '2026-12-07',
      period: 'morning',
      durationMin: 45,
      intensity: 'PRE 5',
    },
    {
      id: 'physical',
      category: 'physical',
      date: '2026-12-07',
      durationMin: 999,
      intensity: 'RPE 10',
    },
    {
      id: 'missing',
      category: 'special',
      date: '2026-12-08',
      durationMin: null,
      intensity: 'RPE 5',
    },
  ];
  const data = {
    sessions,
    overrides: options.override
      ? [{ athleteId: 1, sessionId: 'a', changes: { durationMin: 20 } }]
      : [],
    week: { slots: {} },
  };
  db.prepare(
    `INSERT INTO training_plans VALUES(?,?,?,1,?,?,'team','合成计划',?,?,?, ?,NULL,'')`
  ).run(
    id,
    id,
    id,
    options.status ?? 'published',
    options.teamId ?? 1,
    options.start ?? '2026-12-07',
    options.end ?? '2026-12-13',
    JSON.stringify(data),
    `2026-12-0${id}T00:00:00Z`
  );
}
function strength(
  db: DatabaseSync,
  athleteId: number,
  date: string,
  minutes: number | null,
  weight: number,
  reps: number,
  project = 'ROWING'
) {
  db.prepare('INSERT INTO strength_day_statuses VALUES(?,?,?,?,?)').run(
    project,
    athleteId,
    date,
    minutes,
    JSON.stringify([{ sets: [{ plannedWeightKg: weight, plannedReps: reps }] }])
  );
}

it('专项同一时段逐项累加分钟，体能按日取有效时长均值，负荷按各自单位保留', () => {
  const db = fixture();
  plan(db, 1);
  strength(db, 1, '2026-12-07', 60, 10, 20);
  strength(db, 2, '2026-12-07', 90, 20, 5);
  strength(db, 1, '2026-12-08', 0, 0, 10);
  strength(db, 1, '2026-12-09', null, 5, 10);
  const result = readOverviewPlan(db, scope);
  expect(result.summary).toEqual({
    specialDurationMin: 75,
    physicalDurationMin: 75,
    totalDurationMin: 150,
    specialLoadAu: 315,
    physicalLoadKg: 350,
  });
  expect(result.days).toEqual([
    {
      date: '2026-12-07',
      specialDurationMin: 75,
      physicalDurationMin: 75,
      specialLoadAu: 315,
      physicalLoadKg: 300,
    },
    {
      date: '2026-12-08',
      specialDurationMin: null,
      physicalDurationMin: 0,
      specialLoadAu: null,
      physicalLoadKg: 0,
    },
    {
      date: '2026-12-09',
      specialDurationMin: null,
      physicalDurationMin: null,
      specialLoadAu: null,
      physicalLoadKg: 50,
    },
  ]);
});

it('个人使用计划差异与本人时长和负荷，排除其他人、项目和日期', () => {
  const db = fixture();
  plan(db, 1, { override: true });
  plan(db, 2, { teamId: 2, minutes: 900 });
  plan(db, 3, { teamId: 3, minutes: 900 });
  strength(db, 1, '2026-12-07', 60, 10, 20);
  strength(db, 2, '2026-12-07', 90, 20, 5);
  strength(db, 1, '2026-12-07', 900, 900, 9, 'VOLLEYBALL');
  strength(db, 1, '2026-12-14', 900, 900, 9);
  expect(readOverviewPlan(db, { ...scope, athleteIds: [1], individualId: 1 }).summary).toEqual({
    specialDurationMin: 65,
    physicalDurationMin: 60,
    totalDurationMin: 125,
    specialLoadAu: 285,
    physicalLoadKg: 200,
  });
});

it('同队同周只读生效版本，归档版、低优先级草稿和单日计划不重复累计', () => {
  const db = fixture();
  plan(db, 1);
  plan(db, 2, { minutes: 60 });
  plan(db, 3, { minutes: 900, status: 'archived' });
  plan(db, 4, { minutes: 900, status: 'draft' });
  plan(db, 5, { minutes: 900, end: '2026-12-07' });
  expect(readOverviewPlan(db, scope).summary).toMatchObject({
    specialDurationMin: 105,
    specialLoadAu: 405,
  });
});

it('仅有已保存展示周表时沿用现有周计划分析的读取口径', () => {
  const db = fixture();
  plan(db, 1, { status: 'draft' });
  expect(readOverviewPlan(db, scope).summary).toMatchObject({
    specialDurationMin: 75,
    specialLoadAu: 315,
  });
});

it('缺失时长和旧分区强度不推算负荷，真实零保留', () => {
  const db = fixture();
  plan(db, 1, { minutes: 0, intensity: 'UT2' });
  expect(readOverviewPlan(db, { ...scope, to: '2026-12-07' }).summary).toMatchObject({
    specialDurationMin: 45,
    specialLoadAu: 225,
  });
  expect(readOverviewPlan(db, { ...scope, from: '2026-12-08', to: '2026-12-08' }).summary).toEqual({
    specialDurationMin: null,
    physicalDurationMin: null,
    totalDurationMin: null,
    specialLoadAu: null,
    physicalLoadKg: null,
  });
});

it('空授权范围返回空统计', () => {
  const db = fixture();
  plan(db, 1);
  strength(db, 1, '2026-12-07', 60, 10, 10);
  expect(readOverviewPlan(db, { ...scope, teamIds: [], athleteIds: [] })).toEqual({
    durationRows: [],
    sessions: [],
    days: [],
    summary: {
      specialDurationMin: null,
      physicalDurationMin: null,
      totalDurationMin: null,
      specialLoadAu: null,
      physicalLoadKg: null,
    },
  });
});
it('计划时长明细仅累计授权队伍、项目及跨周选中日期，拆分拉伸并保留零值', () => {
  const db = fixture();
  plan(db, 1);
  plan(db, 2, { start: '2026-12-14', end: '2026-12-20' });
  plan(db, 3, { teamId: 2 });
  plan(db, 4, { teamId: 3 });
  const set = db.prepare('UPDATE training_plans SET plan_data = ? WHERE id = ?');
  const session = { category: 'physical', content: '核心', durationMin: 30 };
  set.run(
    JSON.stringify({
      sessions: [
        { ...session, date: '2026-12-12' },
        {
          ...session,
          date: '2026-12-13',
          items: [
            { title: '卷腹', durationMin: 20 },
            { title: '拉伸', durationMin: 10 },
          ],
        },
      ],
    }),
    1
  );
  set.run(
    JSON.stringify({
      sessions: [
        { ...session, date: '2026-12-14' },
        { ...session, date: '2026-12-14', category: 'special', content: '水上', durationMin: 0 },
        { ...session, date: '2026-12-15' },
      ],
    }),
    2
  );
  const range = { ...scope, from: '2026-12-13', to: '2026-12-14' };
  const rows = readOverviewPlan(db, range).durationRows;
  expect(rows).toHaveLength(3);
  expect(rows).toEqual(expect.arrayContaining([
    { kind: '体能', name: '核心', value: 50 },
    { kind: '恢复', name: '拉伸', value: 10 },
    { kind: '专项', name: '水上', value: 0 },
  ]));
  expect(readOverviewPlan(db, { ...scope, teamIds: [3] }).durationRows).toEqual([]);
  expect(readOverviewPlan(db, { ...scope, teamIds: [2] }).durationRows).not.toEqual([]);
});
