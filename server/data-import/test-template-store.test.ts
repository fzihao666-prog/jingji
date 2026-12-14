import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { resolveTestTemplateField, testTemplateCombinationIssue, testTemplateHeaders, testWorkbookHeaderKey, type TestTemplateMetric } from '../../shared/test-template.ts';
import { initializeTestTemplates, namedTestTemplates, readTestTemplateDownload, testTemplateCodes } from './test-template-store.ts';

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
      INSERT INTO project_teams(id) VALUES (7);
      CREATE TABLE test_template_teams (team_id INTEGER PRIMARY KEY, codes_json TEXT NOT NULL);
      INSERT INTO test_template_teams VALUES (7,'["legacy_metric"]');
      CREATE TABLE test_template_named (id TEXT PRIMARY KEY,team_id INTEGER NOT NULL,name TEXT NOT NULL,
        name_key TEXT NOT NULL,codes_json TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,UNIQUE(team_id,name_key));
      INSERT INTO test_template_named VALUES ('legacy',7,'旧命名模板','旧命名模板','["legacy_metric"]',2);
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
    expect(testTemplateCodes(db, 'ROWING', 7, []).fields).toEqual([{ code: 'legacy_metric' }]);
    expect(namedTestTemplates(db, 7)).toEqual([{ id: 'legacy', name: '旧命名模板', revision: 2, codes: ['legacy_metric'] }]);
    expect(db.prepare('SELECT team_id, category, active, aliases_json, codes_json FROM test_template_groups').get())
      .toEqual({ team_id: null, category: '', active: 1, aliases_json: '[]', codes_json: '["legacy_metric"]' });
    expect(db.prepare('SELECT group_key, protocol, version FROM test_template_metric_details').get())
      .toEqual({ group_key: null, protocol: '旧协议', version: 3 });
  } finally {
    db.close();
  }
});

it('混合模板按所选项目区分同一计时指标，保留原表头识别及力量测试口径', () => {
  const metric: TestTemplateMetric = {
    code: 'fixture_time', label: '用时', direction: 'lower_better', unit: 's', domain: 'fitness',
    protocol: '', protocolVersion: '', valueKind: 'time', testType: '体能测试', editable: false,
  };
  const catalog = new Map([[metric.code, metric]]);
  const groups = new Map([
    ['a', { name: '短跑', category: 'fitness', codes: [metric.code] }],
    ['b', { name: '划艇', category: 'special', codes: [metric.code] }],
  ]);
  const fields = ['a', 'b'].map(projectId => resolveTestTemplateField({ code: metric.code, projectId }, catalog, groups)!);
  const headers = testTemplateHeaders([...fields, { ...metric, domain: 'strength', testType: '力量素质测试',
    code: 'squat_kg', label: '深蹲', unit: 'kg', valueKind: 'number' }]).slice(-3);
  expect(headers).toEqual(['短跑 · 用时（s）\n体能测试', '划艇 · 用时（s）\n专项测试', '深蹲（kg）\n体能测试']);
  expect(testWorkbookHeaderKey(headers[1])).toBe(testWorkbookHeaderKey('划艇 · 用时（s）'));
});

it('按实际展开的侧别与队伍人数核对工作表容量', () => {
  const fields = Array.from({ length: 100 }, (_, index): TestTemplateMetric => ({
    code: `fixture_${index}`, label: `虚构测试${index}`, direction: 'neutral', unit: 'kg',
    protocol: '', protocolVersion: '', valueKind: 'number', testType: '专项测试', measurementMode: 'left_right', editable: false,
  }));
  expect(testTemplateCombinationIssue(fields, 1959)).toBeUndefined();
  expect(testTemplateCombinationIssue(fields, 1960)).toContain('单表导入容量');
});
