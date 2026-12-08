import type { DatabaseSync } from 'node:sqlite';

export function initializeAthleteBiochemistry(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS athlete_biochemistry_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      athlete_id INTEGER NOT NULL REFERENCES athletes(id) ON DELETE CASCADE,
      test_date TEXT NOT NULL,
      testosterone REAL,
      cortisol REAL,
      urea REAL,
      hemoglobin REAL,
      ck REAL,
      note TEXT NOT NULL DEFAULT '',
      CHECK (COALESCE(testosterone, cortisol, urea, hemoglobin, ck) IS NOT NULL)
    );
    CREATE INDEX IF NOT EXISTS athlete_biochemistry_records_history
      ON athlete_biochemistry_records (athlete_id, test_date DESC, id DESC);
    CREATE TABLE IF NOT EXISTS athlete_biochemistry_references (
      athlete_id INTEGER NOT NULL REFERENCES athletes(id) ON DELETE CASCADE,
      metric TEXT NOT NULL CHECK (metric IN ('urea', 'ck')),
      lower_value REAL,
      upper_value REAL,
      unit TEXT NOT NULL,
      institution TEXT NOT NULL,
      population TEXT NOT NULL,
      PRIMARY KEY (athlete_id, metric),
      CHECK (COALESCE(lower_value, upper_value) IS NOT NULL),
      CHECK (lower_value <= upper_value)
    );
  `);
}
