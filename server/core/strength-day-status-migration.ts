import type { DatabaseSync } from 'node:sqlite';
import { chmodSync, closeSync, mkdirSync, openSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';

/** 扩展每日训练状态，保留子表外键、计划与实际完成记录。 */
export function migrateStrengthDayStatuses(db: DatabaseSync, backupPath?: string) {
  repairLegacyStatusReferences(db);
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

  // 不改名原表：先创建新表，再替换原表。这样子表外键始终指向
  // strength_day_statuses，不会把临时表名写进 sqlite_schema。
  db.exec('PRAGMA foreign_keys = OFF; PRAGMA legacy_alter_table = ON;');
  try {
    db.exec('BEGIN IMMEDIATE');
    const temporaryTable = 'strength_day_statuses_next_status';
    db.exec(`DROP TABLE IF EXISTS ${temporaryTable}`);
    const nextSchemaForTemporaryTable = nextSchema.replace(
      /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["']?strength_day_statuses["']?/iu,
      `CREATE TABLE ${temporaryTable}`
    );
    db.exec(nextSchemaForTemporaryTable);
    db.exec(
      `INSERT INTO ${temporaryTable} (${fields.join(', ')}) SELECT ${values.join(', ')} FROM strength_day_statuses`
    );
    db.exec('DROP TABLE strength_day_statuses');
    db.exec(`ALTER TABLE ${temporaryTable} RENAME TO strength_day_statuses`);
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

/**
 * 修复旧版本迁移留下的子表外键：旧版本先把主表改名为
 * strength_day_statuses_legacy_status，导致子表 sqlite_schema 保存了这个临时表名。
 */
function repairLegacyStatusReferences(db: DatabaseSync) {
  const legacyName = 'strength_day_statuses_legacy_status';
  const dependents = db
    .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql LIKE ?")
    .all(`%${legacyName}%`) as { name: string; sql: string }[];
  if (!dependents.length) return;

  const foreignKeys = (db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number })
    .foreign_keys;
  const legacyAlter = (
    db.prepare('PRAGMA legacy_alter_table').get() as { legacy_alter_table: number }
  ).legacy_alter_table;
  db.exec('PRAGMA foreign_keys = OFF; PRAGMA legacy_alter_table = ON;');
  try {
    db.exec('BEGIN IMMEDIATE');
    for (const dependent of dependents) {
      const temporaryTable = `${dependent.name}_legacy_repair`;
      const columns = db
        .prepare(`PRAGMA table_info("${dependent.name.replaceAll('"', '""')}")`)
        .all() as { name: string }[];
      const fields = columns.map(({ name }) => `"${name.replaceAll('"', '""')}"`);
      const repairedSchema = dependent.sql
        .replace(
          new RegExp(
            `CREATE\\s+TABLE\\s+(IF\\s+NOT\\s+EXISTS\\s+)?["']?${dependent.name}["']?`,
            'iu'
          ),
          `CREATE TABLE ${temporaryTable}`
        )
        .replaceAll(legacyName, 'strength_day_statuses');
      db.exec(repairedSchema);
      db.exec(
        `INSERT INTO ${temporaryTable} (${fields.join(', ')}) SELECT ${fields.join(', ')} FROM "${dependent.name.replaceAll('"', '""')}"`
      );
      db.exec(`DROP TABLE "${dependent.name.replaceAll('"', '""')}"`);
      db.exec(`ALTER TABLE ${temporaryTable} RENAME TO "${dependent.name.replaceAll('"', '""')}"`);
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
