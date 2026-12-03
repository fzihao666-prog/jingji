import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { initializeSystemData } from './db-system-data.ts';
import {
  backfillExercises,
  exerciseResolver,
  findStrengthSet,
  saveExercise,
} from './exercise-catalog.ts';

it('更名和停用保留原名；回填幂等，碰撞组保留，备份可恢复', () => {
  const temp = mkdtempSync(join(tmpdir(), 'jingji-actions-'));
  const db = new DatabaseSync(':memory:');
  try {
    initializeSystemData(db);
    const squat = exerciseResolver(db)('深蹲')!;
    saveExercise(db, { ...squat, name: '杠铃深蹲', active: false }, false);
    expect(exerciseResolver(db)('深蹲')).toMatchObject({ code: squat.code, active: false });
    db.exec(`CREATE TABLE strength_result_sets(id INTEGER PRIMARY KEY, training_session_id INTEGER, set_index INTEGER,
      exercise_name TEXT,exercise_code TEXT, actual_reps INTEGER,actual_weight_kg REAL);
      INSERT INTO strength_result_sets VALUES(1,1,1,'深蹲','',4,50),(2,1,1,'杠铃深蹲','',5,40),(3,1,2,'深蹲','',6,30)`);
    const snapshot = () =>
      db
        .prepare('SELECT id,actual_reps,actual_weight_kg FROM strength_result_sets ORDER BY id')
        .all();
    const before = snapshot();
    const backup = join(temp, 'before.db');
    db.prepare('VACUUM INTO ?').run(backup);
    backfillExercises(db);
    backfillExercises(db);
    expect(snapshot()).toEqual(before);
    expect(
      db
        .prepare('SELECT exercise_code FROM strength_result_sets ORDER BY id')
        .all()
        .map((r) => r.exercise_code)
    ).toEqual(['', '', squat.code]);
    expect(findStrengthSet(db, 1, '杠铃深蹲', 2, squat.code)?.id).toBe(3);
    const restored = new DatabaseSync(backup);
    try {
      expect(
        restored
          .prepare('SELECT id,actual_reps,actual_weight_kg FROM strength_result_sets ORDER BY id')
          .all()
      ).toEqual(before);
      expect(
        restored
          .prepare("SELECT COUNT(*) AS n FROM strength_result_sets WHERE exercise_code<>''")
          .get()?.n
      ).toBe(0);
      expect(restored.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok');
    } finally {
      restored.close();
    }
  } finally {
    db.close();
    rmSync(temp, { recursive: true, force: true });
  }
});
