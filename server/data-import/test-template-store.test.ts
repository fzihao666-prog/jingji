import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { initializeTestTemplates, readTestTemplateDownload } from './test-template-store.ts';

it('升级旧版测试模板快照表，保留原记录并允许保存新快照', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`
      CREATE TABLE test_template_downloads (
        id TEXT PRIMARY KEY, project TEXT NOT NULL, team_id INTEGER NOT NULL,
        columns_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO test_template_downloads (id,project,team_id,columns_json) VALUES ('old','ROWING',12,'[]');
    `);

    initializeTestTemplates(db);
    initializeTestTemplates(db);

    expect(readTestTemplateDownload(db, 'old')).toEqual({
      id: 'old', project: 'ROWING', teamId: 12, teamName: '', columns: [],
    });
    db.prepare('INSERT INTO test_template_downloads (id,project,team_id,team_name,columns_json) VALUES (?,?,?,?,?)')
      .run('new', 'ROWING', 12, '测试队伍', '[]');
    expect(readTestTemplateDownload(db, 'new')?.teamName).toBe('测试队伍');
  } finally {
    db.close();
  }
});

it('旧运动项目组合升级后仍为启用的项目级组合，原编码及指标口径不变', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`
      CREATE TABLE project_teams (id INTEGER PRIMARY KEY);
      CREATE TABLE metric_definitions (code TEXT PRIMARY KEY);
      INSERT INTO metric_definitions(code) VALUES ('legacy_metric');
      CREATE TABLE test_template_groups (
        project TEXT NOT NULL, name_key TEXT NOT NULL, name TEXT NOT NULL, codes_json TEXT NOT NULL,
        PRIMARY KEY(project,name_key)
      );
      INSERT INTO test_template_groups VALUES ('ROWING','旧测试','旧测试','["legacy_metric"]');
      CREATE TABLE test_template_metric_details (
        metric_code TEXT PRIMARY KEY REFERENCES metric_definitions(code),
        value_kind TEXT NOT NULL, protocol TEXT NOT NULL, version INTEGER NOT NULL, previous_code TEXT
      );
      INSERT INTO test_template_metric_details VALUES ('legacy_metric','number','旧协议',3,NULL);
    `);
    initializeTestTemplates(db);
    initializeTestTemplates(db);
    expect(db.prepare('SELECT team_id, category, active, aliases_json, codes_json FROM test_template_groups').get())
      .toEqual({ team_id: null, category: '', active: 1, aliases_json: '[]', codes_json: '["legacy_metric"]' });
    expect(db.prepare('SELECT group_key, protocol, version FROM test_template_metric_details').get())
      .toEqual({ group_key: null, protocol: '旧协议', version: 3 });
  } finally {
    db.close();
  }
});
