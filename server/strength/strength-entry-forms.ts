import type { DatabaseSync } from 'node:sqlite';
import type { StrengthEntryForm } from '../../shared/strength-model.ts';

type FormRow = {
  id: number;
  project: string;
  name: string;
  metricCodes: string;
  showTargets: number;
  updatedAt: string;
};

function toForm(row: FormRow): StrengthEntryForm {
  let metricCodes: string[] = [];
  try {
    const parsed = JSON.parse(row.metricCodes);
    if (Array.isArray(parsed)) metricCodes = parsed.filter((code): code is string => typeof code === 'string');
  } catch {
    // 损坏的表单按空表单处理，保存时会覆盖修复。
  }
  return {
    id: row.id,
    project: row.project,
    name: row.name,
    metricCodes,
    showTargets: row.showTargets === 1,
    updatedAt: row.updatedAt,
  };
}

const SELECT = `
  SELECT id, project, name, metric_codes AS metricCodes, show_targets AS showTargets,
         updated_at AS updatedAt
  FROM strength_entry_forms
`;

export function listEntryForms(db: DatabaseSync, project: string): StrengthEntryForm[] {
  const rows = db
    .prepare(`${SELECT} WHERE project = ? ORDER BY name`)
    .all(project) as unknown as FormRow[];
  return rows.map(toForm);
}

export function entryFormById(db: DatabaseSync, id: number): StrengthEntryForm | null {
  const row = db.prepare(`${SELECT} WHERE id = ?`).get(id) as unknown as FormRow | undefined;
  return row ? toForm(row) : null;
}

export function teamEntryFormDefaults(db: DatabaseSync, project: string) {
  return db
    .prepare(
      `SELECT team_id AS teamId, form_id AS formId FROM strength_entry_form_defaults WHERE project = ?`
    )
    .all(project) as Array<{ teamId: number; formId: number }>;
}

export function saveEntryForm(
  db: DatabaseSync,
  input: {
    id?: number;
    project: string;
    name: string;
    metricCodes: string[];
    showTargets: boolean;
    userId: number;
  }
) {
  const payload = JSON.stringify(input.metricCodes);
  if (input.id) {
    const result = db
      .prepare(
        `UPDATE strength_entry_forms
         SET name = ?, metric_codes = ?, show_targets = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND project = ?`
      )
      .run(input.name, payload, input.showTargets ? 1 : 0, input.id, input.project);
    return result.changes ? entryFormById(db, input.id) : null;
  }
  const result = db
    .prepare(
      `INSERT INTO strength_entry_forms (project, name, metric_codes, show_targets, created_by)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(project, name) DO UPDATE SET
         metric_codes = excluded.metric_codes,
         show_targets = excluded.show_targets,
         updated_at = CURRENT_TIMESTAMP`
    )
    .run(input.project, input.name, payload, input.showTargets ? 1 : 0, input.userId);
  const id = Number(result.lastInsertRowid);
  return entryFormById(db, id) ?? listEntryForms(db, input.project).find((form) => form.name === input.name) ?? null;
}

export function deleteEntryForm(db: DatabaseSync, id: number, project: string) {
  const result = db
    .prepare('DELETE FROM strength_entry_forms WHERE id = ? AND project = ?')
    .run(id, project);
  return result.changes > 0;
}

export function setTeamEntryFormDefault(
  db: DatabaseSync,
  input: { project: string; teamId: number; formId: number | null; userId: number }
) {
  if (input.formId === null) {
    db.prepare('DELETE FROM strength_entry_form_defaults WHERE project = ? AND team_id = ?').run(
      input.project,
      input.teamId
    );
    return;
  }
  db.prepare(
    `INSERT INTO strength_entry_form_defaults (project, team_id, form_id, updated_by, updated_at)
     VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(project, team_id) DO UPDATE SET
       form_id = excluded.form_id,
       updated_by = excluded.updated_by,
       updated_at = CURRENT_TIMESTAMP`
  ).run(input.project, input.teamId, input.formId, input.userId);
}
