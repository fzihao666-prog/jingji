import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import * as XLSX from '@e965/xlsx';
import { z } from 'zod';
import { normalizeMetricName } from '../../shared/import-metric-choice.ts';
import type { TestProjectLibraryImport, TestProjectSource } from '../../shared/test-template.ts';
import { ImportRequestError } from './import-request-error.ts';
import { saveMetricDefinition } from './data-management-store.ts';
import { assertImportWorkbookSize } from './import-workbook-limits.ts';
import { groupNameKey } from './test-template-store.ts';

const sourceKey = (project: string) => `test_project_excel_source:${project}`;
const builtInLibraryKey = 'olympic_test_project_library_v1';
const title = z.string().min(1).max(80);
const optionalText = z.string().max(160);
const testCode = z.string().regex(/^[A-Za-z0-9_-]{1,24}$/);
const metricCode = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const directions = {
  越大越好: 'higher_better',
  越小越好: 'lower_better',
  视任务而定: 'neutral',
  仅观察: 'neutral',
} as const;
const sportSchema = z.tuple([testCode, title, title]);
const testSchema = z.tuple([
  testCode,
  z.enum(['体能', '专项']),
  title,
  title,
  optionalText,
  optionalText,
  optionalText,
  z.string().max(500),
  optionalText,
]);
const fieldSchema = z.tuple([
  metricCode,
  testCode,
  title,
  z
    .string()
    .min(1)
    .max(24)
    .regex(/^[\p{L}\p{N}\p{M}%‰°℃℉·./^*()+⁻− -]+$/u),
  z.enum(['越大越好', '越小越好', '视任务而定', '仅观察']),
  optionalText,
  optionalText,
  optionalText,
]);
const relationSchema = z.tuple([testCode, testCode]);

function readRows<T>(
  workbook: XLSX.WorkBook,
  sheetName: string,
  headers: readonly string[],
  schema: z.ZodType<T>
) {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet?.['!ref']) throw new ImportRequestError(`Excel 缺少「${sheetName}」工作表。`, 400);
  const range = XLSX.utils.decode_range(sheet['!ref']);
  if (range.e.r >= 10_001 || range.e.c >= 60)
    throw new ImportRequestError(`「${sheetName}」超出工作表大小限制。`, 400);
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' });
  const headings = matrix[0]?.map((value) => String(value).trim()) ?? [];
  const indices = headers.map((header) => {
    const index = headings.indexOf(header);
    if (index === -1 || index !== headings.lastIndexOf(header))
      throw new ImportRequestError(`「${sheetName}」缺少或重复「${header}」列。`, 400);
    return index;
  });
  return matrix.slice(1).flatMap((row, index) => {
    const values = indices.map((column) => String(row[column] ?? '').trim());
    if (values.every((value) => !value)) return [];
    const parsed = schema.safeParse(values);
    if (!parsed.success)
      throw new ImportRequestError(
        `「${sheetName}」第 ${range.s.r + index + 2} 行字段无效，请核对编码和必填内容。`,
        400
      );
    return [parsed.data];
  });
}

function uniqueCodes<T extends readonly [string, ...unknown[]]>(rows: T[], description: string) {
  const byCode = new Map(rows.map((row) => [row[0], row]));
  if (byCode.size !== rows.length)
    throw new ImportRequestError(`${description}存在重复编码。`, 400);
  return byCode;
}

export function readTestProjectLibrary(buffer: Buffer) {
  let workbook: XLSX.WorkBook;
  try {
    if (buffer.readUInt32LE(0) !== 0x04034b50) throw new Error('无效的 XLSX 文件');
    assertImportWorkbookSize(buffer);
    workbook = XLSX.read(buffer, { type: 'buffer', cellFormula: false, cellHTML: false });
  } catch {
    throw new ImportRequestError('无法读取 Excel 指标库，请上传有效的 .xlsx 文件。', 400);
  }
  const sports = uniqueCodes(
    workbook.Sheets['运动项目字典']
      ? readRows(workbook, '运动项目字典', ['运动编码', '大项', '分项训练组'], sportSchema)
      : [],
    '运动项目字典'
  );
  const tests = uniqueCodes(
    readRows(
      workbook,
      '测试项目字典',
      [
        '测试编码',
        '类别',
        '能力维度',
        '测试名称',
        '适用范围',
        '设备',
        '协议要求',
        '参考链接',
        '核验状态',
      ],
      testSchema
    ),
    '测试项目字典'
  );
  const fields = uniqueCodes(
    readRows(
      workbook,
      '测试指标字典',
      ['指标编码', '测试编码', '指标名称', '单位', '评价方向', '角色', '字段标识', '采集计算说明'],
      fieldSchema
    ),
    '测试指标字典'
  );
  const relations = workbook.Sheets['运动测试关联']
    ? readRows(workbook, '运动测试关联', ['运动编码', '测试编码'], relationSchema)
    : [];
  const fieldsByTest = new Map<string, z.infer<typeof fieldSchema>[]>();
  for (const field of fields.values()) {
    const [, test, name] = field;
    if (!tests.has(test))
      throw new ImportRequestError(`指标 ${field[0]} 引用了不存在的测试 ${test}。`, 400);
    const entries = fieldsByTest.get(test) ?? [];
    if (entries.some((entry) => normalizeMetricName(entry[2]) === normalizeMetricName(name)))
      throw new ImportRequestError(`测试 ${test} 存在重名指标。`, 400);
    entries.push(field);
    fieldsByTest.set(test, entries);
  }
  const sportsByTest = new Map<string, Set<string>>();
  for (const [sport, test] of relations) {
    if (!sports.has(sport) || !tests.has(test))
      throw new ImportRequestError(`运动测试关联中存在未知编码 ${sport} / ${test}。`, 400);
    const entries = sportsByTest.get(test) ?? new Set<string>();
    entries.add(sport);
    sportsByTest.set(test, entries);
  }
  if (!tests.size) throw new ImportRequestError('Excel 中没有测试项目。', 400);
  return [...tests.values()].map(
    ([
      code,
      category,
      ability,
      name,
      applicability,
      equipment,
      protocol,
      reference,
      verification,
    ]) => {
      const metrics = fieldsByTest.get(code);
      if (!metrics?.length || metrics.length > 100)
        throw new ImportRequestError(`测试 ${code} 需要有效的指标。`, 400);
      const groups = [...(sportsByTest.get(code) ?? [])].map((sportCode) => {
        const [, sport, group] = sports.get(sportCode)!;
        return { sport, group };
      });
      return {
        code,
        category,
        ability,
        name,
        applicability,
        equipment,
        protocol,
        reference,
        verification,
        groups,
        metrics: metrics.map(([fieldCode, , label, unit, direction, role, identifier, notes]) => ({
          code: fieldCode,
          label,
          unit,
          direction: directions[direction],
          sourceDirection: direction,
          role,
          identifier,
          notes,
        })),
      };
    }
  );
}

export function readTestProjectSources(
  db: DatabaseSync,
  project: string
): Record<string, TestProjectSource> {
  const row = db.prepare('SELECT value FROM app_metadata WHERE key=?').get(sourceKey(project));
  return row ? JSON.parse(String(row.value)) : {};
}

function uniqueProjectName(name: string, code: string, names: Set<string>) {
  if (!names.has(groupNameKey(name))) return name;
  const prefix = `${name.slice(0, 47)}（${code}）`;
  if (!names.has(groupNameKey(prefix))) return prefix;
  let sequence = 2;
  while (names.has(groupNameKey(`${prefix}-${sequence}`))) sequence++;
  return `${prefix}-${sequence}`;
}

export function initializeBuiltInTestProjectLibrary(db: DatabaseSync) {
  if (db.prepare('SELECT 1 FROM app_metadata WHERE key=?').get(builtInLibraryKey)) return;
  const workbook = new URL('./catalog/olympic-test-library.xlsx', import.meta.url);
  importTestProjectLibrary(db, readFileSync(workbook));
  // 导入按源编码补齐。并发启动或中断后重试时不会覆盖已保存的配置。
  db.prepare("INSERT OR IGNORE INTO app_metadata (key,value) VALUES (?,'complete')").run(builtInLibraryKey);
}

export function importTestProjectLibrary(
  db: DatabaseSync,
  buffer: Buffer
): TestProjectLibraryImport {
  const tests = readTestProjectLibrary(buffer);
  const result = {
    added: 0,
    existing: 0,
    tests: tests.length,
    metrics: tests.reduce((count, test) => count + test.metrics.length, 0),
  };
  const insert =
    db.prepare(`INSERT INTO test_template_groups (project,name_key,name,codes_json,category)
    VALUES ('*',?,?,?,?)`);
  db.exec('BEGIN IMMEDIATE');
  try {
    const groups = db
      .prepare("SELECT name_key AS id,name FROM test_template_groups WHERE project='*'")
      .all();
    const ids = new Set(groups.map((row) => String(row.id)));
    const names = new Set(
      [
        ...groups.map((row) => String(row.name)),
        '实测最大力量（1RM）',
        '跳跃能力',
        '速度与计时',
        'FMS',
      ].map(groupNameKey)
    );
    const sources = readTestProjectSources(db, '*');
    for (const test of tests) {
      const id = `excel:global:${test.code}`;
      if (ids.has(id)) {
        result.existing++;
        continue;
      }
      const name = uniqueProjectName(test.name, test.code, names);
      names.add(groupNameKey(name));
      const domain = test.category === '体能' ? 'fitness' : 'special';
      const codes = test.metrics.map((metric) => {
        const fingerprint = createHash('sha256').update(metric.code).digest('hex').slice(0, 32);
        const code = `excel_global_${fingerprint}`;
        saveMetricDefinition(
          db,
          code,
          {
            create: true,
            label: metric.label,
            unit: metric.unit,
            direction: metric.direction,
            valueKind: metric.unit === 's' ? 'time' : 'number',
            protocol: test.protocol,
            projects: [],
            domain,
          },
          id
        );
        return code;
      });
      insert.run(id, name, JSON.stringify(codes), domain);
      sources[id] = {
        code: test.code,
        name: test.name,
        ability: test.ability,
        applicability: test.applicability,
        groups: test.groups.map(({ sport, group }) => `${sport}/${group}`),
        equipment: test.equipment,
        protocol: test.protocol,
        reference: test.reference,
        verification: test.verification,
        metrics: test.metrics.map(({ code, label, role, identifier, notes, sourceDirection }) => ({
          code,
          label,
          role,
          identifier,
          notes,
          direction: sourceDirection,
        })),
      };
      result.added++;
    }
    if (result.added)
      db.prepare(
        `INSERT INTO app_metadata (key,value) VALUES (?,?)
        ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP`
      ).run(sourceKey('*'), JSON.stringify(sources));
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
