import type { DatabaseSync } from 'node:sqlite';
import { validBirthMonth } from '../../shared/age.ts';
import { readAthleteProfileNotes } from '../../shared/athlete-profile-notes.ts';

export function initializeBirthMonth(db: DatabaseSync, today: string) {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!db.prepare("SELECT 1 FROM pragma_table_info('athletes') WHERE name = 'birth_month'").get()) {
      db.exec('ALTER TABLE athletes ADD COLUMN birth_month TEXT');
      db.exec("UPDATE athletes SET birth_month = substr(birth_date, 1, 7) WHERE length(birth_date) = 10");
      const records = db.prepare(`SELECT a.id, p.notes FROM athletes a
        JOIN athlete_profiles p ON p.athlete_id = a.id
        WHERE a.birth_month IS NULL AND p.notes LIKE '%出生年月：%'`).all() as { id: number; notes: string }[];
      const update = db.prepare('UPDATE athletes SET birth_month = ? WHERE id = ?');
      for (const { id, notes } of records) {
        const month = readAthleteProfileNotes(notes).birthMonth.trim();
        if (validBirthMonth(month, today)) update.run(month, id);
      }
    }
    // 所有完整日期写入路径共用同步规则，包括注册、档案编辑和导入。
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS athletes_birth_month_insert
      AFTER INSERT ON athletes WHEN NULLIF(NEW.birth_date, '') IS NOT NULL
      BEGIN
        UPDATE athletes SET birth_month = substr(NEW.birth_date, 1, 7) WHERE id = NEW.id;
      END;
      CREATE TRIGGER IF NOT EXISTS athletes_birth_month_update
      AFTER UPDATE OF birth_date ON athletes
      WHEN NULLIF(NEW.birth_date, '') IS NOT NULL OR NULLIF(OLD.birth_date, '') IS NOT NULL
      BEGIN
        UPDATE athletes SET birth_month = substr(NULLIF(NEW.birth_date, ''), 1, 7) WHERE id = NEW.id;
      END;
    `);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
