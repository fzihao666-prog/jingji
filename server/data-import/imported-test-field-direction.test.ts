import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as XLSX from '@e965/xlsx';

vi.mock('../core/db.ts', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  return { db: new DatabaseSync(':memory:') };
});
import { db } from '../core/db.ts';
import { initializeDatabase } from '../core/db-initialize.ts';
import {
  analyzeDataImport,
  commitDataImport,
  updateDataImportItems,
} from './data-import.ts';
import type { ImportAthlete } from './data-import.ts';

initializeDatabase(db, { databasePath: ':memory:', databaseExistedBeforeStartup: false });

const PROJECT = '赛艇';
const USER_ID = 7;
const athletes: ImportAthlete[] = [
  { id: 1, name: '张某', project: PROJECT, team: 'A队', gender: '男', birthDate: '1990-01-01' },
];

let unique = 0;
function analyze(sheets: Record<string, unknown[][]>) {
  unique += 1;
  const workbook = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries({ ...sheets, 说明: [[`标记__t${unique}__`]] }))
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), name);
  return analyzeDataImport({
    buffer: XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer,
    filename: `方向${unique}.xlsx`,
    mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    project: PROJECT,
    userId: USER_ID,
    team: 'A队',
    athletes,
    allowedTeams: new Set(['A队']),
  });
}

const commit = (batchId: string) => commitDataImport({
  batchId,
  userId: USER_ID,
  creatorRole: 'SCC',
  athletes,
  allowedTeams: new Set(['A队']),
  conflictPolicy: 'skip',
});

const HEADERS = ['姓名', '测试日期', '测试项目', '指标', '测试协议', '实测值', '单位', '备注／未测原因'];
const rows = (name: string) => [
  HEADERS,
  ['张某', '2026-02-13', name, '卧拉1RM', '', 120, 'kg', ''],
  ['张某', '2026-02-14', name, '卧拉1RM', '', 125, 'kg', ''],
];

beforeEach(() => {
  db.exec(`
    PRAGMA foreign_keys = OFF;
    DELETE FROM audit_logs; DELETE FROM test_sessions; DELETE FROM test_measurements;
    DELETE FROM data_import_items; DELETE FROM data_import_athlete_candidates;
    DELETE FROM data_import_batches; DELETE FROM users; DELETE FROM athletes; DELETE FROM project_teams;
    PRAGMA foreign_keys = ON;
  `);
  db.prepare('INSERT INTO users (id, username, password_hash, display_name, role) VALUES (?, ?, ?, ?, ?)').run(USER_ID, 'coach', 'x', '教练', 'SCC');
  db.prepare('INSERT INTO project_teams (project, name) VALUES (?, ?)').run(PROJECT, 'A队');
  for (const athlete of athletes)
    db.prepare('INSERT INTO athletes (id, name, project, team, gender, birth_date) VALUES (?, ?, ?, ?, ?, ?)').run(
      athlete.id, athlete.name, athlete.project, athlete.team, athlete.gender, athlete.birthDate ?? ''
    );
});

describe('导入新建测试指标的成绩方向', () => {
  it('审核时设置方向后，同一新指标的全部记录共用该方向并写入指标字典', () => {
    const batch = analyze({ 体能与专项测试: rows('新力量测试') });
    const pending = batch.items.filter(item => item.payload.newTestField);
    expect(pending).toHaveLength(2);
    expect(pending.map(item => item.payload.newTestFieldDirection)).toEqual([undefined, undefined]);

    const saved = updateDataImportItems({
      batchId: batch.id,
      userId: USER_ID,
      athletes,
      corrections: [{ id: pending[0].id, payload: { newTestFieldDirection: 'higher_better' } }],
    });
    expect(saved.items.map(item => item.payload.newTestFieldDirection)).toEqual(['higher_better', 'higher_better']);

    commit(batch.id);
    const metric = db.prepare('SELECT direction FROM metric_definitions WHERE label = ?').get('新力量测试卧拉1RM') as { direction: string };
    expect(metric.direction).toBe('higher_better');
  });

  it('未设置方向时保持不评价', () => {
    const batch = analyze({ 体能与专项测试: rows('默认方向测试') });
    commit(batch.id);
    const metric = db.prepare('SELECT direction FROM metric_definitions WHERE label = ?').get('默认方向测试卧拉1RM') as { direction: string };
    expect(metric.direction).toBe('neutral');
  });

  it('非法方向与已有指标都不可在导入时设置方向', () => {
    const batch = analyze({ 体能与专项测试: rows('校验测试') });
    const pending = batch.items.find(item => item.payload.newTestField)!;
    expect(() => updateDataImportItems({
      batchId: batch.id,
      userId: USER_ID,
      athletes,
      corrections: [{ id: pending.id, payload: { newTestFieldDirection: '随便' } }],
    })).toThrow('成绩方向');
    const other = analyze({ 体能与专项测试: [['姓名', '测试日期', '测试项目', '指标', '测试协议', '实测值', '单位'], ['张某', '2026-02-13', '已有项目', '', '', 10, 'kg']] });
    const existing = other.items.find(item => item.itemType === 'test_measurement')!;
    if (!existing.payload.newTestField) {
      expect(() => updateDataImportItems({
        batchId: other.id,
        userId: USER_ID,
        athletes,
        corrections: [{ id: existing.id, payload: { newTestFieldDirection: 'higher_better' } }],
      })).toThrow('只有本次导入新建的测试指标');
    }
  });
});
