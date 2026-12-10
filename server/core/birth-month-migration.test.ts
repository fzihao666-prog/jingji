import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { initializeBirthMonth } from './birth-month-migration.ts';
import { ageAtBirthMonth } from '../../shared/age.ts';

it('保留历史备注并回填有效年月，补录完整生日后同步年月', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`
      CREATE TABLE athletes (id INTEGER PRIMARY KEY, birth_date TEXT);
      CREATE TABLE athlete_profiles (athlete_id INTEGER PRIMARY KEY, notes TEXT);
      INSERT INTO athletes VALUES (1, NULL), (2, '2002-08-19'), (3, NULL);
      INSERT INTO athlete_profiles VALUES
        (1, '出生年月：2001-09'), (2, '出生年月：2002-10'), (3, '出生年月：2003-13');
    `);
    initializeBirthMonth(db, '2026-12-10');
    expect(db.prepare('SELECT birth_date, birth_month FROM athletes ORDER BY id').all()).toEqual([
      { birth_date: null, birth_month: '2001-09' },
      { birth_date: '2002-08-19', birth_month: '2002-08' },
      { birth_date: null, birth_month: null },
    ]);
    db.exec("UPDATE athletes SET birth_date = '' WHERE id = 1");
    expect(db.prepare('SELECT birth_month FROM athletes WHERE id = 1').get()).toEqual({ birth_month: '2001-09' });
    db.exec("UPDATE athletes SET birth_date = '2001-09-15' WHERE id = 1");
    initializeBirthMonth(db, '2026-12-10');
    expect(db.prepare('SELECT birth_date, birth_month FROM athletes WHERE id = 1').get())
      .toEqual({ birth_date: '2001-09-15', birth_month: '2001-09' });
    expect(db.prepare('SELECT notes FROM athlete_profiles WHERE athlete_id = 1').get())
      .toEqual({ notes: '出生年月：2001-09' });
  } finally {
    db.close();
  }
});

it('在出生月份增加周岁，完整日期与年月使用同一口径', () => {
  expect(ageAtBirthMonth('2001-09-15', '2026-09-01')).toBe(25);
  expect(ageAtBirthMonth('2001-09', '2026-09-01')).toBe(25);
  expect(ageAtBirthMonth('2001-09', '2026-08-31')).toBe(24);
});
