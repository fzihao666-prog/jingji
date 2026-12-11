import type { DatabaseSync } from 'node:sqlite';
import { chmodSync, closeSync, mkdirSync, openSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';

/** 扩展每日训练状态，保留子表外键、计划与实际完成记录。 */
export function migrateStrengthDayStatuses(db: DatabaseSync, backupPath?: string) {
  const schema = db
    .prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'strength_day_statuses'"
    )
    .get() as { sql: string } | undefined;
  if (!schema?.sql.includes("'集训'")) return;
  if (db.isTransaction) throw new Error('每日训练状态迁移必须在独立事务执行');

  const nextSchema = schema.sql.replace(
    /CHECK\s*\(\s*status\s+IN\s*\([^)]*\)\s*\)/iu,
    "CHECK(status IN ('在训', '休息日', '伤病限制', '康复训练', '缺席', '临时调整', '未安排训练', '训练数据未录入'))"
  );
  if (nextSchema === schema.sql) throw new Error('每日训练状态约束与预期不一致，已保留原表');
  const columns = db.prepare('PRAGMA table_info(strength_day_statuses)').all() as {
    name: string;
  }[];
  const fields = columns.map(({ name }) => `"${name.replaceAll('"', '""')}"`);
  const values = columns.map(({ name }, index) =>
    name === 'status'
      ? "CASE status WHEN '集训' THEN '在训' WHEN '休整' THEN '休息日' WHEN '离队' THEN '缺席' ELSE status END"
      : fields[index]
  );
  const objects = db
    .prepare(
      "SELECT sql FROM sqlite_master WHERE tbl_name = 'strength_day_statuses' AND type IN ('index', 'trigger') AND sql IS NOT NULL"
    )
    .all() as { sql: string }[];
  const foreignKeys = (db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number })
    .foreign_keys;
  const legacyAlter = (
    db.prepare('PRAGMA legacy_alter_table').get() as { legacy_alter_table: number }
  ).legacy_alter_table;
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as { name: string }[];
  const dependents = tables.filter(({ name }) => {
    const references = db.prepare(`PRAGMA foreign_key_list("${name.replaceAll('"', '""')}")`).all();
    return references.some((reference) => reference.table === 'strength_day_statuses');
  });

  if (backupPath) {
    mkdirSync(dirname(backupPath), { recursive: true, mode: 0o700 });
    closeSync(openSync(backupPath, 'wx', 0o600));
    try {
      db.prepare('VACUUM INTO ?').run(backupPath);
      chmodSync(backupPath, 0o600);
    } catch (error) {
      rmSync(backupPath);
      throw error;
    }
  }

  // 关闭外键检查并启用旧式改名，避免子表外键随临时表改名。
  db.exec('PRAGMA foreign_keys = OFF; PRAGMA legacy_alter_table = ON;');
  try {
    db.exec('BEGIN IMMEDIATE');
    db.exec('ALTER TABLE strength_day_statuses RENAME TO strength_day_statuses_legacy_status');
    db.exec(nextSchema);
    db.exec(
      `INSERT INTO strength_day_statuses (${fields.join(', ')}) SELECT ${values.join(', ')} FROM strength_day_statuses_legacy_status`
    );
    db.exec('DROP TABLE strength_day_statuses_legacy_status');
    for (const object of objects) db.exec(object.sql);
    for (const { name } of [{ name: 'strength_day_statuses' }, ...dependents]) {
      if (db.prepare(`PRAGMA foreign_key_check("${name.replaceAll('"', '""')}")`).all().length)
        throw new Error('每日训练状态迁移外键校验失败');
    }
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  } finally {
    db.exec(
      `PRAGMA legacy_alter_table = ${legacyAlter ? 'ON' : 'OFF'}; PRAGMA foreign_keys = ${foreignKeys ? 'ON' : 'OFF'};`
    );
  }
}
