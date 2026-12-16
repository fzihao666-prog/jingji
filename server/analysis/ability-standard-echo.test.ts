import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { abilityStandard } from './ability-standards.ts';
import { readPhysicalReferences } from './physical-champion-service.ts';
import {
  addPhysicalChampionDimension,
  initializePhysicalChampionReferences,
  updatePhysicalChampionValues,
} from '../core/physical-champion-references.ts';
import type { AbilityAthlete } from './ability-model-service.ts';
import type { AbilityMeasurement, AbilityMetricInput, AbilityModelInput } from '../../shared/ability-model.ts';

const databases: DatabaseSync[] = [];
afterEach(() => {
  databases.splice(0).forEach((db) => db.close());
});

const actor = { id: 1, role: 'DMD', permissions: { projects: ['*'], areas: [], teams: [] } };
const athlete: AbilityAthlete = {
  project: 'ROWING',
  gender: '女',
  birthDate: '2002-03-18',
  teamId: 3,
  teamName: '女子双桨组',
  event: '',
  position: '',
  level: '',
};
const date = '2026-12-16';
const protocol = '固定测试条件、负荷、距离、动作标准及重复次数；具体方案由教练确认';
const groupId = JSON.stringify(['女', 'open', 'open', 'adult', 'open', 'open']);

function setup() {
  const db = new DatabaseSync(':memory:');
  databases.push(db);
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE radar_reference_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, name TEXT NOT NULL, url TEXT NOT NULL,
      source_year INTEGER NOT NULL, protocol TEXT NOT NULL, verified_at TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(project,name,url,source_year,protocol)
    );
    CREATE TABLE radar_reference_values (
      id INTEGER PRIMARY KEY AUTOINCREMENT, source_id INTEGER NOT NULL, project TEXT NOT NULL,
      radar_kind TEXT NOT NULL, metric_key TEXT NOT NULL, gender TEXT NOT NULL, boat_class TEXT NOT NULL DEFAULT '',
      applicability TEXT NOT NULL, value_num REAL NOT NULL, unit TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(source_id,radar_kind,metric_key,gender,boat_class,applicability),
      FOREIGN KEY(source_id) REFERENCES radar_reference_sources(id) ON DELETE RESTRICT
    );
    CREATE TABLE audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, action TEXT, entity_type TEXT, entity_id TEXT, detail TEXT
    );
    CREATE TABLE metric_definitions (
      code TEXT PRIMARY KEY, label TEXT NOT NULL, domain TEXT NOT NULL, unit TEXT NOT NULL DEFAULT '',
      direction TEXT NOT NULL, frequency TEXT NOT NULL, projects_json TEXT NOT NULL DEFAULT '[]',
      minimum REAL, maximum REAL, active INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE test_template_metric_details (
      metric_code TEXT PRIMARY KEY, value_kind TEXT NOT NULL, protocol TEXT NOT NULL, version INTEGER NOT NULL,
      previous_code TEXT, measurement_mode TEXT NOT NULL DEFAULT 'single', trial_mode TEXT NOT NULL DEFAULT 'single',
      display_precision INTEGER, group_key TEXT
    );
    CREATE TABLE test_template_groups (
      project TEXT NOT NULL, name_key TEXT NOT NULL, name TEXT NOT NULL, codes_json TEXT NOT NULL,
      team_id INTEGER, category TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
      aliases_json TEXT NOT NULL DEFAULT '[]', sort_order INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (project, name_key)
    );
    INSERT INTO metric_definitions (code,label,domain,unit,direction,frequency,projects_json)
      VALUES ('excel_global_demo','相对摄氧量','fitness','mL/kg/min','higher_better','phase','[]');
    INSERT INTO test_template_metric_details (metric_code,value_kind,protocol,version,group_key)
      VALUES ('excel_global_demo','number','${protocol}',1,'excel:global:DEMO');
    INSERT INTO test_template_groups (project,name_key,name,codes_json,category)
      VALUES ('ROWING','excel:global:DEMO','最大摄氧量递增测试','["excel_global_demo"]','体能测试');
  `);
  initializePhysicalChampionReferences(db);
  return db;
}

const model: AbilityModelInput = { name: '体能模型', kind: 'fitness', dimensions: [] };
const input: AbilityMetricInput = { code: 'excel_global_demo', side: 'center', target: null, basisMode: 'system' };
const metric: AbilityMeasurement = {
  label: '最大摄氧量递增测试 · 相对摄氧量',
  unit: 'mL/kg/min',
  protocol,
  protocolVersion: '1',
  testType: '体能测试',
  testContext: '',
  trialMode: 'single',
  direction: 'higher_better',
  allowsTarget: true,
};

describe('能力模型冠军标准的保存与回显', () => {
  it('未配置时给出可写入的冠军模型入口', () => {
    const db = setup();
    const { display } = abilityStandard(db, 1, athlete, model, input, metric, date, readPhysicalReferences(db, 'ROWING'));
    expect(display).toMatchObject({ label: '未配置', value: null, physicalGroup: groupId, physicalCode: 'excel_global_demo' });
  });

  it('写入冠军模型后再次读取必须回显同一数值，并可继续更新', () => {
    const db = setup();
    const saved = addPhysicalChampionDimension(db, actor, {
      project: 'ROWING',
      groupId,
      metricCode: 'excel_global_demo',
      value: 55,
      effectiveFrom: '2026-01-01',
    });
    const afterWrite = abilityStandard(db, 1, athlete, model, input, metric, date, readPhysicalReferences(db, 'ROWING'));
    expect(afterWrite.display).toMatchObject({ value: 55, unit: 'mL/kg/min', physicalId: saved.id });

    updatePhysicalChampionValues(db, actor, {
      project: 'ROWING',
      values: [{ id: saved.id, expectedRevision: afterWrite.display.revision ?? 0, value: 58 }],
    });
    const afterUpdate = abilityStandard(db, 1, athlete, model, input, metric, date, readPhysicalReferences(db, 'ROWING'));
    expect(afterUpdate.display.value).toBe(58);
    expect(afterUpdate.display.revision).toBe((afterWrite.display.revision ?? 0) + 1);
  });

  it('未配置好坏方向的指标明确标注无法设置冠军标准', () => {
    const db = setup();
    const neutral: AbilityMeasurement = { ...metric, direction: 'neutral', allowsTarget: false, protocol: '' };
    const { display } = abilityStandard(db, 1, athlete, model, input, neutral, date, readPhysicalReferences(db, 'ROWING'));
    expect(display.value).toBeNull();
    expect(display.unsupported).toContain('无法设置冠军标准');
    expect(display.unsupportedCode).toBe('direction');
    expect(display.physicalGroup).toBeUndefined();
    expect(display.token).toBeUndefined();
  });
});
