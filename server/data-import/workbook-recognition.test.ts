import { expect, it } from 'vitest';
import * as XLSX from '@e965/xlsx';
import { readTeamPlanWorkbook } from '../training-plan/team-plan-workbook.ts';
import { readTeamTrainingWorkbook } from '../team-training/team-training-workbook.ts';
import { recognizeImportSheet } from './import-sheet-recognition.ts';
import { recognizeWorkbookHeaders } from './workbook-headers.ts';
import { UNIFIED_IMPORT_HEADERS } from '../../shared/data-import-template.ts';
import { ATHLETE_PROFILE_HEADERS, ATHLETE_PROFILE_SHEET, BASIC_DOWNLOAD_SHEETS, LEGACY_ATHLETE_PROFILE_HEADERS, buildBasicProfileWorkbook } from './basic-profile-workbook.ts';
import { importTemplateFields, templateFieldHeader } from '../../shared/import-template-fields.ts';
import { buildImportWorkbook } from './template-workbook.ts';
import { buildCompactAthleteWorkbook } from './compact-athlete-workbook.ts';

function buffer(sheets: Record<string, unknown[][]>) {
  const book = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
  return Buffer.from(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }));
}

it('基础数据模板用文本格式填写初始训练年月，并说明年份默认一月', () => {
  const profile = buildBasicProfileWorkbook([]).getWorksheet(ATHLETE_PROFILE_SHEET)!;
  const headers = BASIC_DOWNLOAD_SHEETS[0][1];
  const column = headers.indexOf('初始训练时间') + 1;
  expect(profile.getColumn(column).numFmt).toBe('@');
  expect(profile.getCell(2, column).text).toContain('四位年份按一月');
  expect(profile.getCell(3, column).text).toBe('示例：2018-09');
});

it('队伍计划改名和重排列后仍按对应时段解析', () => {
  const plans = readTeamPlanWorkbook(buffer({ 改名周计划: [
    ['下午', '日期', '晚上', '星期', '上午', '早操'],
    ['体能：力量训练', '2026-11-27', '', '周五', '专项：水上划', '休息'],
  ] }));
  expect(plans[0].data.sessions).toMatchObject([
    { date: '2026-11-27', period: 'morning', content: '水上划', category: 'special' },
    { date: '2026-11-27', period: 'afternoon', content: '力量训练', category: 'physical' },
  ]);
  expect(plans[0].data.focus).toContain('2026-11-27 早操：休息');
});

it('队伍统计按表头发现改名工作表并保留原单元格', () => {
  const result = readTeamTrainingWorkbook(buffer({ '四川队11月': [
    ['大力量(min)', '日期', '3级有氧(km)'], [20, '2026-11-27', 10],
  ], 说明: [['填写说明']] }));
  expect(result.sheetName).toBe('四川队11月');
  expect(result.entries).toMatchObject([
    { date: '2026-11-27', value: 20, address: 'A2', column: { category: '大力量', unit: 'min' } },
    { date: '2026-11-27', value: 10, address: 'C2', column: { category: '3级有氧', unit: 'km' } },
  ]);
});

it('队伍统计有多张候选表时用表名辅助，否则拒绝歧义', () => {
  const rows = [['日期', '大力量(min)'], ['2026-11-27', 20]];
  expect(() => readTeamTrainingWorkbook(buffer({ 表一: rows, 表二: rows }))).toThrow(/多个|多张|歧义/);
  expect(readTeamTrainingWorkbook(buffer({ 表一: rows, 全队训练负荷: rows })).sheetName).toBe('全队训练负荷');
});

it('队伍计划重复表头不能覆盖其他时段', () => {
  expect(() => readTeamPlanWorkbook(buffer({ 计划: [
    ['日期', '星期', '早操', '上午', '下午', '下午'], ['2026-11-27', '', '', '水上划'],
  ] }))).toThrow(/重复|缺少|表头/);
});

it.each(UNIFIED_IMPORT_HEADERS)('统一%s完整模板改名重排列后仍识别业务类型', (name, headers) => {
  expect(recognizeImportSheet([[...headers].reverse()], '十一月记录')).toBe(name);
});

it.each(BASIC_DOWNLOAD_SHEETS)('基础%s模板允许改名和重排列', (name, headers) => {
  expect(recognizeImportSheet([[...headers].reverse()], '任意名字')).toBe(name);
});

it.each([
  ['含小项位置合并列', LEGACY_ATHLETE_PROFILE_HEADERS],
  ['小项位置独立列', ATHLETE_PROFILE_HEADERS],
  ['出生日期列', ATHLETE_PROFILE_HEADERS.map(header => header === '出生年月' ? '出生日期' : header)],
] as const)('旧版%s的基础档案下载表改名后仍可识别', (_variant, originalHeaders) => {
  const headers = originalHeaders.filter(header => header !== '运动员编号' && header !== '身体测量日期');
  expect(recognizeImportSheet([[...headers].reverse()], '赛季档案')).toBe(ATHLETE_PROFILE_SHEET);
});

it.each(UNIFIED_IMPORT_HEADERS.map(([name]) => name))('教练版%s的说明表头支持识别', name => {
  const headers = importTemplateFields(name, { coachView: true }).map(templateFieldHeader).reverse();
  expect(recognizeImportSheet([['填写说明'], [], headers], '改名的导出表')).toBe(name);
});

it('相同表头对应多个业务类型时只用匹配的表名消歧', () => {
  const templates = [{ name: '类型甲', headers: ['姓名', '日期', '数值'] }, { name: '类型乙', headers: ['姓名', '日期', '数值'] }];
  expect(() => recognizeWorkbookHeaders([['数值', '姓名', '日期']], '任意名字', templates)).toThrow(/多个模板/);
  expect(recognizeWorkbookHeaders([['数值', '姓名', '日期']], '类型乙', templates)?.name).toBe('类型乙');
});

it('完整模板中重复的列明确报错', () => {
  const headers = ['姓名', '录入检查', '训练日期', '训练内容', '强度（数值）', '强度单位', '次数', '组数', '时长（分钟）', 'PRE', 'PRE'];
  expect(() => recognizeImportSheet([headers], '改名训练')).toThrow(/重复/);
});

it.each([
  { coachView: false }, { coachView: true }, { mode: 'export' as const }, { omitProfileTeam: true },
])('实际下载或导出模板改名后可识别（%j）', options => {
  const book = buildImportWorkbook(undefined, options);
  for (const [name] of UNIFIED_IMPORT_HEADERS) {
    const headers = (book.getWorksheet(name)!.getRow(3).values as unknown[]).slice(1);
    expect(recognizeImportSheet([[], [], headers.reverse()], '自定义名称'), name).toBe(name);
  }
});

it('实际简洁单表模板改名后可识别', () => {
  const book = buildCompactAthleteWorkbook();
  const headers = (book.getWorksheet(1)!.getRow(1).values as unknown[]).slice(1);
  expect(recognizeImportSheet([headers.reverse()], '自定义名称')).toBe('运动员基础体能测试');
});

it('队伍统计自定义三行表头改名后仍按原列映射识别', () => {
  const result = readTeamTrainingWorkbook(buffer({ 自定义训练统计: [
    ['日期', '自定义项目'], ['', '训练时间'], ['', 'min'], ['2026-11-27', 30],
  ] }));
  expect(result.entries).toMatchObject([{ address: 'B4', value: 30, column: { category: '自定义项目', qualifier: '训练时间', unit: 'min' } }]);
});

it('队伍计划说明表改名不影响识别，业务表名可与说明表原名相同', () => {
  const plans = readTeamPlanWorkbook(buffer({ 填写说明: [
    ['日期', '星期', '早操', '上午', '下午', '晚上'], ['2026-11-27', '周五', '', '水上划'],
  ], 模板使用方法: [
    ['日期', '按 YYYY-MM-DD 填写。每张工作表对应一个计划周期，单日一行。'],
    ['安排', '每个时段填写实际拟安排的内容。'], ['类别', '可填写专项、体能或恢复。'], ['多周', '复制工作表。'],
  ] }));
  expect(plans).toHaveLength(1);
  expect(plans[0].data.sessions[0].content).toBe('水上划');
});

it('改名模板缺列时提示具体缺失项', () => {
  expect(() => recognizeImportSheet([[
    '姓名', '录入检查', '训练日期', '训练内容', '强度（数值）', '强度单位', '次数', '组数', '时长（分钟）',
  ]], '周五训练')).toThrow(/缺少.*RPE/);
});
