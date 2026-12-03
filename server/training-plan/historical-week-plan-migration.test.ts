import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { emptyPlanWeek } from '../../shared/team-plan-week.ts';
import { migrateTeamPlans } from '../core/team-plan-migration.ts';
import { migrateHistoricalWeekPlans } from './historical-week-plan-migration.ts';
import { readTeamPlans } from './team-plan-service.ts';

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE app_metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE users(id INTEGER PRIMARY KEY);
    CREATE TABLE athletes(id INTEGER PRIMARY KEY);
    CREATE TABLE project_teams(id INTEGER PRIMARY KEY, project TEXT, name TEXT);
    CREATE TABLE training_plans(id INTEGER PRIMARY KEY, athlete_id INTEGER NOT NULL REFERENCES athletes(id),
      plan_date TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL, title TEXT NOT NULL,
      plan_data TEXT NOT NULL, created_by INTEGER REFERENCES users(id), updated_by INTEGER REFERENCES users(id),
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(athlete_id,plan_date));
    CREATE TABLE audit_logs(user_id INTEGER REFERENCES users(id), action TEXT, entity_type TEXT, entity_id INTEGER, detail TEXT);
    CREATE TABLE execution_links(plan_id INTEGER REFERENCES training_plans(id), session_id TEXT);
    INSERT INTO users VALUES(1);
    INSERT INTO athletes VALUES(1);
    INSERT INTO project_teams VALUES(1,'ROWING','一队'),(2,'CANOE','二队');
  `);
  migrateTeamPlans(db);
  return db;
}

function seed(db: DatabaseSync, id: number, {
  team = 1, start = '2026-11-23', end = '2026-11-27', status = 'draft', fromExcel = true,
  content = '技术练习\n时长：30\nRPE：5', week = false, sessionsOn, root = id, version = 1,
}: {
  team?: number; start?: string; end?: string; status?: string; fromExcel?: boolean;
  content?: string; week?: boolean; sessionsOn?: string[]; root?: number; version?: number;
} = {}) {
  const data = {
    focus: '2026-11-27 上午：休息', ...(week ? { week: emptyPlanWeek() } : {}),
    sessions: (sessionsOn ?? [start]).map(date => ({ id: `${date}-2`, date, category: 'special', period: 'morning', content })),
    overrides: [],
  };
  db.prepare(`INSERT INTO training_plans(id,athlete_id,plan_date,start_date,end_date,title,plan_data,created_by,updated_by,
    model,team_id,root_id,version,status,published_at) VALUES(?,1,?,?,?,?,?,1,1,'team',?,?,?,?,?)`)
    .run(id, `source-${id}`, start, end, '冬训', JSON.stringify(data), team, root, version, status,
      status === 'published' ? `2026-11-${10 + id}T00:00:00.000Z` : null);
  if (fromExcel) db.prepare("INSERT INTO audit_logs VALUES(1,'TEAM_PLAN_IMPORT','training_plan',?,NULL)").run(id);
}

it('按明确队伍和周归并旧 Excel，保留源计划、执行关联和不同草稿', () => {
  using db = database();
  seed(db, 1, { status: 'archived' });
  seed(db, 2, { root: 1, version: 2, fromExcel: false, status: 'published', end: '2026-11-30', sessionsOn: ['2026-11-23', '2026-11-30'] });
  seed(db, 3, {});
  seed(db, 4, { content: '有氧训练\n继续力量训练\n时长：20' });
  seed(db, 5, { team: 2, status: 'published' });
  seed(db, 6, { team: 2, status: 'published', week: true, end: '2026-11-29', fromExcel: false, content: '当前正式课表' });
  seed(db, 7, { fromExcel: false, start: '2026-12-01', end: '2026-12-01' });
  db.exec("INSERT INTO execution_links VALUES(2,'2026-11-23-2')");

  expect(migrateHistoricalWeekPlans(db)).toEqual({ weeks: 3, published: 2, drafts: 1, invalid: 0 });
  expect(migrateHistoricalWeekPlans(db)).toBeUndefined();
  const firstWeek = readTeamPlans(db, 1).filter(plan => plan.data.week && plan.startDate === '2026-11-23');
  expect(firstWeek).toHaveLength(2);
  const official = firstWeek.find(plan => plan.status === 'published')!;
  const draft = firstWeek.find(plan => plan.status === 'draft')!;
  expect(official).toMatchObject({ startDate: '2026-11-23', endDate: '2026-11-29', publishedAt: '2026-11-12T00:00:00.000Z' });
  expect(official.data.sessions).toMatchObject([{ date: '2026-11-23', content: '技术练习', durationMin: 30, intensity: 'RPE 5' }]);
  expect(official.data.week?.slots).toEqual({ '2026-11-27:morning': 'rest' });
  expect(official.data.week?.countsTowardExecution).toBeUndefined();
  expect(draft.rootId).toBe(official.rootId);
  expect(draft.data.sessions[0]).toMatchObject({ content: '有氧训练\n继续力量训练\n时长：20', durationMin: null });
  expect(readTeamPlans(db, 1).filter(plan => plan.data.week && plan.startDate === '2026-11-30')).toHaveLength(1);
  expect(readTeamPlans(db, 2).filter(plan => plan.data.week).map(plan => plan.id)).toEqual([6]);
  expect(db.prepare('SELECT plan_id,session_id FROM execution_links').get()).toEqual({ plan_id: 2, session_id: '2026-11-23-2' });
  expect(readTeamPlans(db, 1).find(plan => plan.id === 2)?.data.sessions[0].content).toContain('RPE：5');
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('失败时回滚迁入和完成标记，备份可读取且修复后可重试', () => {
  using db = database();
  seed(db, 1, {});
  const directory = mkdtempSync(join(tmpdir(), 'jingji-historical-plan-'));
  try {
    const path = join(directory, 'backup.db');
    db.exec(`CREATE TRIGGER fail_migration BEFORE INSERT ON audit_logs
      WHEN NEW.action='TEAM_PLAN_WEEK_MIGRATE' BEGIN SELECT RAISE(ABORT,'模拟迁移失败'); END`);
    expect(() => migrateHistoricalWeekPlans(db, path)).toThrow('模拟迁移失败');
    expect(db.prepare('SELECT id FROM training_plans').all()).toEqual([{ id: 1 }]);
    expect(db.prepare('SELECT * FROM app_metadata').all()).toEqual([]);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    using snapshot = new DatabaseSync(path, { readOnly: true });
    expect(snapshot.prepare('SELECT id FROM training_plans').all()).toEqual([{ id: 1 }]);
    db.exec('DROP TRIGGER fail_migration');
    expect(migrateHistoricalWeekPlans(db)).toMatchObject({ weeks: 1, drafts: 1 });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('旧 Excel 草稿与已有正式整周执行计划同周时，周表仍优先正式计划', () => {
  using db = database();
  seed(db, 1, { content: '旧 Excel 草稿' });
  seed(db, 2, { status: 'published', end: '2026-11-29', fromExcel: false, content: '整周正式计划' });
  expect(migrateHistoricalWeekPlans(db)).toMatchObject({ published: 1, drafts: 1 });
  const schedules = readTeamPlans(db, 1).filter(plan => plan.data.week);
  expect(schedules.find(plan => plan.status === 'published')?.data.sessions[0].content).toBe('整周正式计划');
  expect(schedules.find(plan => plan.status === 'draft')?.data.sessions[0].content).toBe('旧 Excel 草稿');
  expect(readTeamPlans(db, 1).find(plan => plan.id === 2)).toMatchObject({ status: 'published', data: { sessions: [{ content: '整周正式计划' }] } });
});
