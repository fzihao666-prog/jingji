import ExcelJS from 'exceljs';
import * as XLSX from '@e965/xlsx';
import { z } from 'zod';
import { STRENGTH_CONTENT_ANALYSIS_CATEGORIES } from '../../shared/strength-training.ts';
import { isValidIsoDate } from '../core/date-utils.ts';
import { assertImportWorkbookSize } from '../data-import/import-workbook-limits.ts';
import { workbookHeaderColumns } from '../data-import/workbook-headers.ts';
import { planWorkbookDate } from '../training-plan/team-plan-workbook.ts';

const sheetName = '体能训练计划';
const columns = ['运动员姓名', '训练日期', '动作名称', '训练分类（可选）', '计划次数', '计划重量（kg）'];
const categoryColumn = columns.indexOf('训练分类（可选）') + 1;
export const STRENGTH_DAY_PLAN_MAX_BYTES = 2 * 1024 * 1024;
const maxRows = 2000;
// 内联列表限 255 字符；当前分类字典远低于上限，下载时按最新常量生成下拉。
const categoryFormula = `"${STRENGTH_CONTENT_ANALYSIS_CATEGORIES.join(',')}"`;
const categoryValidation = {
  type: 'list' as const,
  allowBlank: true,
  formulae: [categoryFormula],
  showErrorMessage: true,
  errorStyle: 'stop' as const,
  errorTitle: '请检查填写值',
  error: `训练分类请选择：${STRENGTH_CONTENT_ANALYSIS_CATEGORIES.join('、')}；也可留空。`,
};
// exceljs 的 d.ts 未声明按范围注册的 dataValidations，但运行时支持；仅在此处收窄类型。
type RangeValidationSheet = ExcelJS.Worksheet & {
  dataValidations: { add(sqref: string, validation: typeof categoryValidation): void };
};
const optionalCategory = z.enum(STRENGTH_CONTENT_ANALYSIS_CATEGORIES).optional();
const rowSchema = z.tuple([
  z.string().trim().min(1).max(120),
  z.string().refine(isValidIsoDate),
  z.string().trim().min(1).max(120),
  optionalCategory,
  z.number().int().positive(),
  z.number().nonnegative(),
]);

export function buildStrengthDayPlanWorkbook() {
  const book = new ExcelJS.Workbook();
  for (const name of [sheetName, '填写示例']) {
    const sheet = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    const widths = [19, 17, 25, 23, 14, 20];
    sheet.columns = columns.map((header, index) => ({ header, width: widths[index] }));
    sheet.getColumn(2).numFmt = 'yyyy-mm-dd';
    if (name === sheetName) {
      // 用整段范围注册，避免逐格写入把工作表引用撑到第 2001 行，触发导入行数上限。
      (sheet as RangeValidationSheet).dataValidations.add(
        `${sheet.getColumn(categoryColumn).letter}2:${sheet.getColumn(categoryColumn).letter}${maxRows + 1}`,
        categoryValidation
      );
    }
    if (name === '填写示例') {
      sheet.addRows([
        ['示例运动员甲', '2026-12-07', '杠铃深蹲', '最大力量', 8, 60],
        ['示例运动员甲', '2026-12-07', '杠铃深蹲', '最大力量', 6, 65],
        ['示例运动员甲', '2026-12-07', '俯卧撑', '', 12, 0],
        ['示例运动员乙', '2026-12-08', '药球前抛', '爆发力', 6, 3],
      ]);
    }
  }
  const guide = book.addWorksheet('填写说明');
  guide.columns = [{ header: '字段', width: 21 }, { header: '填写方法', width: 92 }];
  guide.addRows([
    ['填写位置', '在「体能训练计划」页填写。示例页只供参考。'],
    ['运动员姓名', '填写当前队伍中运动员的档案姓名。'],
    ['训练日期', '按 YYYY-MM-DD 填写，可以在同一文件里填写多个日期。'],
    ['动作和组次', '每行一组。同一运动员、日期、动作和分类的多行会合并成同一动作，组次按行顺序排列。'],
    ['训练分类', `可留空。可选值：${STRENGTH_CONTENT_ANALYSIS_CATEGORIES.join('、')}。`],
    ['次数和重量', '次数填正整数，重量使用 kg，可填小数。徒手动作填写 0。'],
    ['导入规则', '未登记训练状态的日期将设为在训。已有计划或已登记为其他训练状态的日期会提示冲突。'],
  ]);
  guide.getColumn(2).alignment = { wrapText: true, vertical: 'middle' };
  guide.eachRow(row => { row.height = 30; });
  for (const sheet of book.worksheets) {
    const header = sheet.getRow(1);
    header.height = 25;
    header.eachCell(cell => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF244D5A' } };
      cell.alignment = { vertical: 'middle' };
    });
  }
  return book;
}

export function readStrengthDayPlanWorkbookIfPresent(buffer: Buffer) {
  if (buffer.length > STRENGTH_DAY_PLAN_MAX_BYTES || buffer.length < 4 || buffer.readUInt32LE(0) !== 0x04034b50) return;
  assertImportWorkbookSize(buffer);
  const book = XLSX.read(buffer, { type: 'buffer', sheetRows: maxRows + 2, sheets: [sheetName] });
  if (!book.SheetNames.includes(sheetName)) return;
  return readStrengthDayPlanRows(book);
}

export function readStrengthDayPlanWorkbook(buffer: Buffer) {
  let book: XLSX.WorkBook;
  try {
    if (buffer.subarray(0, 4).toString('hex') !== '504b0304') throw new Error();
    assertImportWorkbookSize(buffer);
    book = XLSX.read(buffer, { type: 'buffer', sheetRows: maxRows + 2, sheets: [sheetName] });
  } catch {
    throw new Error('无法读取 Excel 文件，请使用体能训练计划模板。');
  }
  return readStrengthDayPlanRows(book);
}

function readStrengthDayPlanRows(book: XLSX.WorkBook) {
  const sheet = Object.hasOwn(book.Sheets, sheetName) ? book.Sheets[sheetName] : undefined;
  if (!sheet?.['!ref']) throw new Error(`请在模板的「${sheetName}」工作表填写计划。`);
  const range = XLSX.utils.decode_range(sheet['!fullref'] ?? sheet['!ref']);
  if (range.e.r > maxRows) throw new Error(`一次最多导入 ${maxRows} 组，请拆分文件。`);
  if (range.e.c >= columns.length) throw new Error('请将数据填写在模板的六列内。');
  const cells = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1, raw: true, blankrows: true, range: { s: { r: 0, c: 0 }, e: range.e },
  });
  const [header, ...rows] = cells;
  const positions = workbookHeaderColumns(header ?? [], columns, sheetName);
  const result = rows.flatMap((source, index) => {
    const row = index + 2;
    const invalid = (message: string) => new Error(`第 ${row} 行${message}`);
    if (positions.some(column => sheet[XLSX.utils.encode_cell({ r: row - 1, c: column })]?.f))
      throw invalid('包含公式，请粘贴为数值或文本。');
    if (!source.some(value => value != null && String(value).trim() !== '')) return [];
    const values = positions.map(column => source[column]);
    const number = (value: unknown) =>
      typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : value;
    const parsed = rowSchema.safeParse([
      values[0], planWorkbookDate(values[1], book.Workbook?.WBProps?.date1904 === true),
      values[2], typeof values[3] === 'string' ? values[3].trim() || undefined : values[3],
      number(values[4]), number(values[5]),
    ]);
    if (!parsed.success) {
      const column = Number(parsed.error.issues[0].path[0]);
      throw invalid(`的「${columns[column]}」无效，请参照模板示例填写。`);
    }
    const [athleteName, date, name, category, plannedReps, plannedWeightKg] = parsed.data;
    if (!Number.isFinite(plannedReps * plannedWeightKg)) throw invalid('的计划负荷超出有效范围。');
    return [{ row, athleteName, date, name, category, plannedReps, plannedWeightKg }];
  });
  if (!result.length) throw new Error(`请先填写「${sheetName}」工作表。`);
  return result;
}
