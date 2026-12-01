import type { DatabaseSync } from 'node:sqlite';
import type { ExerciseDefinition } from '../../shared/exercise-catalog.ts';
import { projectNameResolver, readProjectNameMappings } from './project-name-mappings.ts';

export function exerciseDefinitions(db: DatabaseSync): ExerciseDefinition[] {
  const rows = db
    .prepare(
      `SELECT exercise_code AS code, exercise_name AS name, category, default_unit AS unit,
    body_position AS bodyPosition,parameters_json AS parameters,active,
    (SELECT json_group_array(h.name ORDER BY h.name) FROM exercise_name_history h
      WHERE h.exercise_code=exercise_definitions.exercise_code AND h.name<>exercise_definitions.exercise_name) AS aliases
    FROM exercise_definitions ORDER BY exercise_name,exercise_code`
    )
    .all();
  return rows.map(
    (row) =>
      ({
        ...row,
        parameters: JSON.parse(String(row.parameters)),
        aliases: JSON.parse(String(row.aliases)),
        active: Boolean(row.active),
      }) as ExerciseDefinition
  );
}

export function exerciseResolver(db: DatabaseSync) {
  const defs = exerciseDefinitions(db);
  const byCode = new Map(defs.map((def) => [def.code, def]));
  const names = new Map<string, Set<string>>();
  function add(name: string, code: string) {
    const codes = names.get(name) || new Set<string>();
    codes.add(code);
    names.set(name, codes);
  }
  for (const def of defs) add(def.name, def.code);
  for (const row of db.prepare('SELECT name,exercise_code FROM exercise_name_history').all())
    add(String(row.name), String(row.exercise_code));
  const hasMetadata = db.prepare("SELECT 1 FROM sqlite_master WHERE name='app_metadata'").get();
  const mapped = projectNameResolver(hasMetadata ? readProjectNameMappings(db) : []);
  return (name: string, code = '') => {
    if (code) return byCode.get(code);
    const codes = names.get(mapped('training', name));
    return codes?.size === 1 ? byCode.get([...codes][0]!) : undefined;
  };
}

export function findStrengthSet(
  db: DatabaseSync,
  sessionId: number,
  name: string,
  index: number | null,
  code: string
) {
  const matches = db
    .prepare(
      `SELECT * FROM strength_result_sets WHERE training_session_id=? AND set_index=?
    AND (exercise_name=? OR (?<>'' AND exercise_code=?)) LIMIT 2`
    )
    .all(sessionId, index, name, code, code);
  if (matches.length > 1) throw new Error('同课次的动作编码对应多条组记录，请核对原始组序。');
  return matches[0];
}

export function backfillExercises(db: DatabaseSync) {
  db.exec('SAVEPOINT backfill_exercises');
  try {
    const resolve = exerciseResolver(db);
    const has = (name: string) =>
      db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
    if (has('strength_result_sets')) {
      const rows = db
        .prepare(
          'SELECT id,training_session_id,exercise_code,exercise_name,set_index FROM strength_result_sets'
        )
        .all();
      const groups = new Map<string, { id: number; code: string; assigned: boolean }[]>();
      for (const row of rows) {
        const code = String(row.exercise_code || resolve(String(row.exercise_name))?.code || '');
        if (!code) continue;
        const key = JSON.stringify([row.training_session_id, code, row.set_index]);
        const group = groups.get(key) || [];
        group.push({ id: Number(row.id), code, assigned: Boolean(row.exercise_code) });
        groups.set(key, group);
      }
      const update = db.prepare('UPDATE strength_result_sets SET exercise_code=? WHERE id=?');
      for (const group of groups.values()) {
        if (group.length === 1 && !group[0]!.assigned) update.run(group[0]!.code, group[0]!.id);
      }
    }
    if (has('enode_records')) {
      const update = db.prepare(
        "UPDATE enode_records SET exercise_code=? WHERE exercise_name=? AND exercise_code=''"
      );
      for (const row of db
        .prepare("SELECT DISTINCT exercise_name FROM enode_records WHERE exercise_code=''")
        .all()) {
        const code = resolve(String(row.exercise_name))?.code;
        if (code) update.run(code, row.exercise_name);
      }
    }
    if (has('training_plans')) {
      const update = db.prepare('UPDATE training_plans SET plan_data=? WHERE id=?');
      for (const row of db
        .prepare('SELECT id,plan_data FROM training_plans WHERE json_valid(plan_data)')
        .all()) {
        const data = JSON.parse(String(row.plan_data));
        let changed = false;
        const link = (item: { name?: string; title?: string; exerciseCode?: string }) => {
          if (!item || typeof item !== 'object' || item.exerciseCode) return;
          const name = item.name ?? item.title;
          const def = typeof name === 'string' ? resolve(name) : undefined;
          if (def) {
            item.exerciseCode = def.code;
            changed = true;
          }
        };
        if (Array.isArray(data?.exercises)) data.exercises.forEach(link);
        for (const session of Array.isArray(data?.sessions) ? data.sessions : [])
          if (Array.isArray(session?.items)) session.items.forEach(link);
        for (const override of Array.isArray(data?.overrides) ? data.overrides : [])
          if (Array.isArray(override?.changes?.items)) override.changes.items.forEach(link);
        if (changed) update.run(JSON.stringify(data), row.id);
      }
    }
    db.exec('RELEASE backfill_exercises');
  } catch (error) {
    db.exec('ROLLBACK TO backfill_exercises; RELEASE backfill_exercises');
    throw error;
  }
}

export function saveExercise(db: DatabaseSync, entry: ExerciseDefinition, create: boolean, aliases?: string[]) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db
      .prepare('SELECT exercise_name FROM exercise_definitions WHERE exercise_code=?')
      .get(entry.code);
    if (create && existing) throw new Error('动作编码已存在');
    if (!create && !existing) throw new Error('动作不存在');
    const names = new Set([entry.name, ...aliases ?? []]);
    const findCollision = db.prepare(
      `SELECT exercise_code FROM exercise_definitions WHERE exercise_name=? AND exercise_code<>?
      UNION ALL SELECT exercise_code FROM exercise_name_history WHERE name=? AND exercise_code<>? LIMIT 1`
    );
    for (const name of names)
      if (findCollision.get(name, entry.code, name, entry.code)) throw new Error('该名称已关联其他动作');
    if (existing && existing.exercise_name !== entry.name)
      db.prepare('INSERT OR IGNORE INTO exercise_name_history(exercise_code,name) VALUES(?,?)').run(
        entry.code,
        existing.exercise_name
      );
    db.prepare(
      `INSERT INTO exercise_definitions(exercise_code,exercise_name,category,body_position,default_unit,parameters_json,active)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(exercise_code) DO UPDATE SET exercise_name=excluded.exercise_name,category=excluded.category,
      body_position=excluded.body_position,default_unit=excluded.default_unit,parameters_json=excluded.parameters_json,
      active=excluded.active,updated_at=CURRENT_TIMESTAMP`
    ).run(
      entry.code,
      entry.name,
      entry.category,
      entry.bodyPosition,
      entry.unit,
      JSON.stringify(entry.parameters),
      Number(entry.active)
    );
    if (aliases) {
      const insert = db.prepare('INSERT OR IGNORE INTO exercise_name_history(exercise_code,name) VALUES(?,?)');
      for (const name of names) if (name !== entry.name) insert.run(entry.code, name);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
