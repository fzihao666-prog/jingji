import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { migrateStrengthDayStatuses } from './strength-day-status-migration.ts';

function legacyDatabase() {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE athletes(id INTEGER PRIMARY KEY); INSERT INTO athletes VALUES(1);
    CREATE TABLE strength_day_statuses (
      project TEXT, athlete_id INTEGER REFERENCES athletes(id), training_date TEXT,
      status TEXT CHECK(status IN ('在训','集训','休整','离队')),
      plan_json TEXT, planned_duration_min INTEGER, actual_duration_min INTEGER, plan_version INTEGER,
      PRIMARY KEY(project,athlete_id,training_date));
    CREATE TABLE strength_day_actual_inputs (
      project TEXT, athlete_id INTEGER, training_date TEXT, plan_set_id TEXT, partial_reps REAL,
      FOREIGN KEY(project,athlete_id,training_date)
        REFERENCES strength_day_statuses(project,athlete_id,training_date) ON DELETE CASCADE);
    INSERT INTO strength_day_statuses VALUES
      ('ROWING',1,'2026-12-07','集训','[]',60,50,3),
      ('ROWING',1,'2026-12-08','休整',NULL,NULL,NULL,0),
      ('ROWING',1,'2026-12-09','离队',NULL,NULL,NULL,0);
    INSERT INTO strength_day_actual_inputs VALUES('ROWING',1,'2026-12-07','组1',10);
    CREATE INDEX idx_status_fixture ON strength_day_statuses(training_date);
    CREATE TABLE status_updates(training_date TEXT);
    CREATE TRIGGER track_status_fixture AFTER UPDATE ON strength_day_statuses
      BEGIN INSERT INTO status_updates VALUES(NEW.training_date); END;
    CREATE VIEW status_view_fixture AS SELECT training_date FROM strength_day_statuses;`);
  return db;
}

it('升级保留实际完成关联、索引、触发器及视图，转换状态并备份，重复运行不重建', () => {
  const db = legacyDatabase();
  const folder = mkdtempSync(join(tmpdir(), 'jingji-strength-status-'));
  try {
    const backupPath = join(folder, 'before.db');
    migrateStrengthDayStatuses(db, backupPath);
    const backup = new DatabaseSync(backupPath, { readOnly: true });
    try {
      expect(
        backup
          .prepare("SELECT status FROM strength_day_statuses WHERE training_date='2026-12-07'")
          .get()
      ).toEqual({ status: '集训' });
    } finally {
      backup.close();
    }
    expect(
      db.prepare('SELECT status FROM strength_day_statuses ORDER BY training_date').all()
    ).toEqual([{ status: '在训' }, { status: '休息日' }, { status: '缺席' }]);
    expect(
      db
        .prepare(
          "SELECT plan_json,planned_duration_min,actual_duration_min,plan_version FROM strength_day_statuses WHERE training_date='2026-12-07'"
        )
        .get()
    ).toEqual({
      plan_json: '[]',
      planned_duration_min: 60,
      actual_duration_min: 50,
      plan_version: 3,
    });
    expect(db.prepare('SELECT * FROM strength_day_actual_inputs').all()).toEqual([
      {
        project: 'ROWING',
        athlete_id: 1,
        training_date: '2026-12-07',
        plan_set_id: '组1',
        partial_reps: 10,
      },
    ]);
    expect(db.prepare('PRAGMA foreign_key_list(strength_day_actual_inputs)').all()).toEqual(
      expect.arrayContaining([expect.objectContaining({ table: 'strength_day_statuses' })])
    );
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) AS count FROM status_view_fixture').get()).toEqual({
      count: 3,
    });
    expect(
      db.prepare("SELECT name FROM sqlite_master WHERE name='idx_status_fixture'").get()
    ).toBeDefined();
    db.exec(
      "UPDATE strength_day_statuses SET actual_duration_min=55 WHERE training_date='2026-12-07'"
    );
    expect(db.prepare('SELECT * FROM status_updates').all()).toEqual([
      { training_date: '2026-12-07' },
    ]);
    const version = db.prepare('PRAGMA schema_version').get();
    migrateStrengthDayStatuses(db, backupPath);
    expect(db.prepare('PRAGMA schema_version').get()).toEqual(version);
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    expect(db.prepare('PRAGMA legacy_alter_table').get()).toEqual({ legacy_alter_table: 0 });
    expect(() =>
      db.exec("INSERT INTO strength_day_actual_inputs VALUES('ROWING',1,'2026-12-31','无效组',1)")
    ).toThrow(/FOREIGN KEY/);
  } finally {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

it('子表已有孤立记录时回滚全部升级并恢复连接设置', () => {
  const db = legacyDatabase();
  try {
    db.exec(
      "PRAGMA foreign_keys=OFF; INSERT INTO strength_day_actual_inputs VALUES('ROWING',1,'2026-12-31','孤立组',1); PRAGMA foreign_keys=ON;"
    );
    const before = db.prepare('SELECT * FROM strength_day_statuses ORDER BY training_date').all();
    expect(() => migrateStrengthDayStatuses(db)).toThrow('外键校验失败');
    expect(db.prepare('SELECT * FROM strength_day_statuses ORDER BY training_date').all()).toEqual(
      before
    );
    expect(db.prepare('SELECT COUNT(*) AS count FROM strength_day_actual_inputs').get()).toEqual({
      count: 2,
    });
    expect(
      db
        .prepare("SELECT name FROM sqlite_master WHERE name='strength_day_statuses_legacy_status'")
        .get()
    ).toBeUndefined();
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    expect(db.prepare('PRAGMA legacy_alter_table').get()).toEqual({ legacy_alter_table: 0 });
  } finally {
    db.close();
  }
});
