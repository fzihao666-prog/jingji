import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { initializeStartupDatabase } from './db-startup.ts';
import { testProjectDirectory } from '../data-import/test-project-store.ts';
import { testTemplateCatalog, testTemplateGroups } from '../data-import/test-template-store.ts';

describe('启动前身份证保护与重建备份', () => {
  it('旧身份证库在备份和初始化之前阻断', () => {
    const directory = mkdtempSync(join(tmpdir(), 'jingji-startup-'));
    const databasePath = join(directory, 'fixture.sqlite');
    const db = new DatabaseSync(databasePath);
    try {
      db.exec('CREATE TABLE athlete_profiles(athlete_id INTEGER PRIMARY KEY,identity_number TEXT)');
      expect(() =>
        initializeStartupDatabase(db, { databasePath, databaseExistedBeforeStartup: true })
      ).toThrow('身份证');
      expect(db.prepare('PRAGMA busy_timeout').get()).toEqual({ timeout: 15000 });
      expect(existsSync(`${databasePath}.before-reconstruction-v1`)).toBe(false);
      expect(
        db.prepare("SELECT name FROM sqlite_schema WHERE name='athletes'").get()
      ).toBeUndefined();
    } finally {
      db.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it('无身份证旧库保留一致性重建备份并限制权限', () => {
    const directory = mkdtempSync(join(tmpdir(), 'jingji-startup-'));
    const databasePath = join(directory, 'fixture.sqlite');
    const db = new DatabaseSync(databasePath);
    try {
      db.exec(
        "PRAGMA journal_mode=WAL; CREATE TABLE retained(id INTEGER PRIMARY KEY,value TEXT); INSERT INTO retained VALUES(1,'业务数据');"
      );
      initializeStartupDatabase(db, { databasePath, databaseExistedBeforeStartup: true });
      const path = `${databasePath}.before-reconstruction-v1`;
      expect(statSync(path).mode & 0o777).toBe(0o600);
      const backup = new DatabaseSync(path, { readOnly: true });
      try {
        expect(backup.prepare('SELECT * FROM retained').get()).toEqual({
          id: 1,
          value: '业务数据',
        });
      } finally {
        backup.close();
      }
    } finally {
      db.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

it('启动时让教练直接看到内置测试指标，重复初始化保留编辑和旧配置', () => {
  const db = new DatabaseSync(':memory:');
  const options = { databasePath: ':memory:', databaseExistedBeforeStartup: false };
  try {
    initializeStartupDatabase(db, options);
    const directory = () => testProjectDirectory(db, { project: '*', teamId: null, canManageProject: false });
    const builtIn = directory().projects.filter((project) => project.source);
    expect(builtIn).toHaveLength(401);
    expect(new Set(builtIn.flatMap((project) => project.fields.map((metric) => metric.code))).size).toBe(509);
    expect(
      testTemplateGroups(db, 'ROWING', testTemplateCatalog(db, 'ROWING'), undefined, true)
        .filter((group) => group.shared)
    ).toHaveLength(401);
    db.prepare("UPDATE test_template_groups SET name=?, active=0 WHERE project='*' AND name_key='excel:global:T0001'")
      .run('教练调整的测试名称');
    db.prepare("INSERT INTO test_template_groups (project,name_key,name,codes_json) VALUES ('ROWING','legacy:test','历史项目','[]')").run();
    db.prepare("DELETE FROM app_metadata WHERE key='olympic_test_project_library_v1'").run();
    initializeStartupDatabase(db, options);
    expect(directory().projects.find((project) => project.id === 'excel:global:T0001'))
      .toMatchObject({ name: '教练调整的测试名称', active: false });
    expect(db.prepare("SELECT name FROM test_template_groups WHERE project='ROWING' AND name_key='legacy:test'").get())
      .toEqual({ name: '历史项目' });
  } finally {
    db.close();
  }
});
