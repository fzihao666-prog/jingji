import type { DatabaseSync } from 'node:sqlite';
import { normalizeMetricName, type MetricAliasRule } from '../../shared/import-metric-choice.ts';
import { normalizeProject } from '../../shared/projects.ts';

export function migrateMetricAliases(db: DatabaseSync) {
  if (
    db
      .prepare('PRAGMA table_info(metric_aliases)')
      .all()
      .some((column) => column.name === 'source')
  )
    return;
  db.exec('SAVEPOINT scoped_metric_aliases');
  try {
    db.exec(`CREATE TABLE metric_aliases_scoped (
      id INTEGER PRIMARY KEY, alias TEXT NOT NULL, normalized_alias TEXT NOT NULL,
      metric_code TEXT NOT NULL REFERENCES metric_definitions(code), canonical_label TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT '', side TEXT NOT NULL DEFAULT 'center' CHECK(side IN ('left','right','bilateral','center')),
      source TEXT NOT NULL DEFAULT '', project TEXT NOT NULL DEFAULT '', protocol TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(normalized_alias, source, project, protocol)
    )`);
    const insert = db.prepare(
      'INSERT INTO metric_aliases_scoped (id,alias,normalized_alias,metric_code,canonical_label,unit,side,updated_at) VALUES (?,?,?,?,?,?,?,?)'
    );
    for (const row of db.prepare('SELECT rowid AS id,* FROM metric_aliases ORDER BY rowid').all())
      insert.run(
        row.id,
        row.alias,
        normalizeMetricName(String(row.alias)),
        row.metric_code,
        row.canonical_label,
        row.unit,
        row.side,
        row.updated_at
      );
    db.exec(
      'DROP TABLE metric_aliases; ALTER TABLE metric_aliases_scoped RENAME TO metric_aliases; RELEASE scoped_metric_aliases'
    );
  } catch (error) {
    db.exec('ROLLBACK TO scoped_metric_aliases; RELEASE scoped_metric_aliases');
    throw error;
  }
}

export function readMetricAliases(db: DatabaseSync, name?: string) {
  return db
    .prepare(
      `SELECT a.id,a.alias,a.normalized_alias AS normalizedAlias,a.metric_code AS metricCode,
    m.label AS canonicalLabel,m.unit,a.side,a.source,a.project,a.protocol FROM metric_aliases a
    JOIN metric_definitions m ON m.code=a.metric_code ${name === undefined ? '' : 'WHERE a.normalized_alias=?'} ORDER BY a.metric_code,a.alias,a.id`
    )
    .all(...(name === undefined ? [] : [normalizeMetricName(name)])) as Array<
    MetricAliasRule & {
      id: number;
      alias: string;
      canonicalLabel: string;
      unit: string;
    }
  >;
}

export class MetricAliasError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export function saveMetricAlias(
  db: DatabaseSync,
  input: {
    id?: number;
    alias: string;
    metricCode: string;
    side: string;
    project: string;
    source: string;
    protocol: string;
  }
) {
  const { id, metricCode, side } = input;
  const alias = input.alias.trim();
  const normalized = normalizeMetricName(alias);
  const source = normalizeMetricName(input.source);
  const project = normalizeProject(input.project) || '';
  const protocol = input.protocol.trim();
  if (
    !normalized ||
    alias.length > 80 ||
    source.length > 80 ||
    protocol.length > 160 ||
    (input.project && !project) ||
    !['center', 'left', 'right', 'bilateral'].includes(side)
  )
    throw new MetricAliasError(400, '别名、来源、项目、协议或侧别无效。');
  const metric = db
    .prepare('SELECT label,unit FROM metric_definitions WHERE code=? AND active=1')
    .get(metricCode);
  if (!metric) throw new MetricAliasError(400, '指标不存在或已停用。');
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db
      .prepare(
        'SELECT id,metric_code,side FROM metric_aliases WHERE normalized_alias=? AND source=? AND project=? AND protocol=?'
      )
      .get(normalized, source, project, protocol);
    if (
      existing &&
      existing.id !== id &&
      (id !== undefined || existing.metric_code !== metricCode || existing.side !== side)
    )
      throw new MetricAliasError(
        409,
        '该范围内已有同名别名。请编辑原映射，或指定不同的来源、项目或协议。'
      );
    if (id !== undefined) {
      const result = db
        .prepare(
          `UPDATE metric_aliases SET alias=?,normalized_alias=?,metric_code=?,canonical_label=?,unit=?,side=?,source=?,project=?,protocol=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`
        )
        .run(
          alias,
          normalized,
          metricCode,
          metric.label,
          metric.unit,
          side,
          source,
          project,
          protocol,
          id
        );
      if (!result.changes) throw new MetricAliasError(404, '待编辑的别名不存在。');
    } else if (!existing) {
      db.prepare(
        'INSERT INTO metric_aliases (alias,normalized_alias,metric_code,canonical_label,unit,side,source,project,protocol) VALUES (?,?,?,?,?,?,?,?,?)'
      ).run(
        alias,
        normalized,
        metricCode,
        metric.label,
        metric.unit,
        side,
        source,
        project,
        protocol
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** 检查同等优先级且适用范围重叠的别名。 */
export function conflictingMetricAliasIds(
  rules: ReturnType<typeof readMetricAliases>,
  project: string
) {
  const byName = new Map<string, typeof rules>();
  const conflicts = new Set<number>();
  for (const rule of rules) {
    if (rule.project && rule.project !== project) continue;
    const group = byName.get(rule.normalizedAlias) ?? [];
    group.push(rule);
    byName.set(rule.normalizedAlias, group);
  }
  for (const group of byName.values()) {
    for (const [index, rule] of group.entries()) {
      for (const other of group.slice(index + 1)) {
        if (rule.metricCode === other.metricCode && rule.side === other.side) continue;
        if (rule.source && other.source && rule.source !== other.source ||
          rule.protocol && other.protocol && rule.protocol !== other.protocol) continue;
        const source = rule.source || other.source;
        const protocol = rule.protocol || other.protocol;
        const compatible = group.filter(entry => (!entry.source || entry.source === source) &&
          (!entry.protocol || entry.protocol === protocol));
        const priority = (entry: (typeof group)[number]) => Number(Boolean(entry.project)) +
          Number(Boolean(entry.source)) + Number(Boolean(entry.protocol));
        const highest = Math.max(...compatible.map(priority));
        if (priority(rule) === highest && priority(other) === highest) {
          conflicts.add(rule.id);
          conflicts.add(other.id);
        }
      }
    }
  }
  return [...conflicts];
}
