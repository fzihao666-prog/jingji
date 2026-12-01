import { DatabaseSync } from 'node:sqlite';
import { it, expect } from 'vitest';
import { conflictingMetricAliasIds, migrateMetricAliases, readMetricAliases, saveMetricAlias } from './metric-alias-store.ts';
import { resolveMetricAlias } from '../../shared/import-metric-choice.ts';

it('旧表迁移可重复执行，映射冲突回滚，来源规则优先于全局', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE metric_definitions(code TEXT PRIMARY KEY,label TEXT,unit TEXT,active INTEGER);
      INSERT INTO metric_definitions VALUES('x','左测','kg',1),('y','右测','kg',1);
      CREATE TABLE metric_aliases(alias TEXT PRIMARY KEY,normalized_alias TEXT,metric_code TEXT,canonical_label TEXT,unit TEXT,side TEXT,updated_at TEXT);
      INSERT INTO metric_aliases VALUES('A','a','x','左测','kg','left','2024-01-01');`);
    migrateMetricAliases(db);
    migrateMetricAliases(db);
    const input = {
      alias: 'Ａ',
      metricCode: 'y',
      side: 'right',
      source: '',
      project: '',
      protocol: '',
    };
    expect(() => saveMetricAlias(db, input)).toThrow('同名');
    saveMetricAlias(db, { ...input, source: '设备二' });
    const rules = readMetricAliases(db);
    const lookup = {
      name: 'a',
      project: 'ROWING',
      source: '设备二',
      unit: 'kg',
      protocol: '',
      side: '',
    };
    const defs = [
      { code: 'x', label: '左测', unit: 'kg' },
      { code: 'y', label: '右测', unit: 'kg' },
    ];
    expect(resolveMetricAlias(lookup, defs, rules)).toMatchObject({
      side: 'right',
      metric: { code: 'y' },
    });
    expect(resolveMetricAlias({ ...lookup, source: '' }, defs, rules)).toMatchObject({
      side: 'left',
      metric: { code: 'x' },
    });
    expect(resolveMetricAlias(lookup, defs.slice(0, 1), rules)?.error).toContain('停用');
    expect(conflictingMetricAliasIds(rules, 'ROWING')).toEqual([]);
    saveMetricAlias(db, { ...input, project: 'ROWING', metricCode: 'x', side: 'left' });
    const projectRules = readMetricAliases(db);
    expect(resolveMetricAlias(lookup, defs, projectRules)?.error).toContain('多个定义');
    expect(conflictingMetricAliasIds(projectRules, 'ROWING')).toHaveLength(2);
    expect(conflictingMetricAliasIds(projectRules, 'CANOE_SPRINT')).toEqual([]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally {
    db.close();
  }
});

it('重建失败时旧表与原记录仍可读取', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE metric_definitions(code TEXT PRIMARY KEY);
      CREATE TABLE metric_aliases(alias TEXT PRIMARY KEY,normalized_alias TEXT,metric_code TEXT,canonical_label TEXT,unit TEXT,side TEXT,updated_at TEXT);
      INSERT INTO metric_aliases VALUES('A','A','x','旧值','kg','left',''),('Ａ','Ａ','y','另一项','kg','right','')`);
    expect(() => migrateMetricAliases(db)).toThrow();
    expect(db.prepare('SELECT COUNT(*) AS n FROM metric_aliases').get()?.n).toBe(2);
    expect(
      db.prepare("SELECT name FROM sqlite_master WHERE name='metric_aliases_scoped'").get()
    ).toBeUndefined();
  } finally {
    db.close();
  }
});
