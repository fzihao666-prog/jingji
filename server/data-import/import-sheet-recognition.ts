import { UNIFIED_IMPORT_HEADERS, IMPORT_SHEET_ALIASES } from '../../shared/data-import-template.ts';
import { COMPACT_ATHLETE_SHEET, COMPACT_ATHLETE_COLUMNS, compactAthleteHeader } from '../../shared/compact-athlete-template.ts';
import { DAILY_TRAINING_SHEET } from '../../shared/daily-training.ts';
import { importTemplateFields, templateHeaderKey } from '../../shared/import-template-fields.ts';
import {
  BASIC_DOWNLOAD_SHEETS, BASIC_PROFILE_SHEET, BASIC_PROFILE_HEADERS,
  ATHLETE_PROFILE_SHEET, ATHLETE_PROFILE_HEADERS, LEGACY_ATHLETE_PROFILE_HEADERS, BASIC_TEST_SHEET, BASIC_TEST_HEADERS,
  BASIC_SCREENING_SHEET, BASIC_SCREENING_HEADERS,
} from './basic-profile-workbook.ts';
import { recognizeWorkbookHeaders, workbookHeaderColumns, workbookHeaderKey, type WorkbookHeaderTemplate } from './workbook-headers.ts';

export const DAILY_TRAINING_HEADERS = ['姓名', '录入检查', '训练日期', '训练内容', '强度（数值）', '强度单位', '次数', '组数', '时长（分钟）', 'RPE'];
export const LEGACY_DAILY_TRAINING_HEADERS = DAILY_TRAINING_HEADERS.map(header => header === 'RPE' ? 'PRE' : header);

const templateDefinitions: WorkbookHeaderTemplate[] = [
  { name: DAILY_TRAINING_SHEET, headers: DAILY_TRAINING_HEADERS },
  { name: DAILY_TRAINING_SHEET, headers: LEGACY_DAILY_TRAINING_HEADERS },
  { name: BASIC_PROFILE_SHEET, headers: BASIC_PROFILE_HEADERS },
  { name: ATHLETE_PROFILE_SHEET, headers: ATHLETE_PROFILE_HEADERS },
  { name: ATHLETE_PROFILE_SHEET, headers: ATHLETE_PROFILE_HEADERS.filter(header => header !== '运动员编号' && header !== '身体测量日期') },
  { name: ATHLETE_PROFILE_SHEET, headers: ATHLETE_PROFILE_HEADERS.filter(header => header !== '运动员编号' && header !== '身体测量日期')
    .map(header => header === '出生年月' ? '出生日期' : header) },
  { name: ATHLETE_PROFILE_SHEET, headers: LEGACY_ATHLETE_PROFILE_HEADERS },
  { name: ATHLETE_PROFILE_SHEET, headers: LEGACY_ATHLETE_PROFILE_HEADERS.filter(header => header !== '运动员编号' && header !== '身体测量日期') },
  { name: BASIC_TEST_SHEET, headers: BASIC_TEST_HEADERS },
  { name: BASIC_SCREENING_SHEET, headers: BASIC_SCREENING_HEADERS },
  { name: COMPACT_ATHLETE_SHEET, headers: COMPACT_ATHLETE_COLUMNS.map(compactAthleteHeader) },
  ...BASIC_DOWNLOAD_SHEETS.map(([name, headers]) => ({ name, headers })),
  ...UNIFIED_IMPORT_HEADERS.flatMap(([name, headers]) => [
    { name, headers },
    { name, headers: importTemplateFields(name).map(field => field.key) },
    { name, headers: importTemplateFields(name, { coachView: true }).map(field => field.key) },
  ]),
];

const templates = templateDefinitions.flatMap(template => {
  const withoutNumber = template.headers.filter(header => !['系统运动员编号', '运动员编号'].includes(header));
  const variants = [template, { name: template.name, headers: withoutNumber }];
  if (template.name === '运动员基本资料') {
    for (const headers of [template.headers, withoutNumber]) {
      variants.push({ name: template.name, headers: headers.filter(header => !['运动项目', '所属队伍'].includes(header)) });
      const legacyHeaders = [...headers.map(header => header === '初始训练时间' ? '开始运动日期' : header), '训练年限'];
      variants.push(
        { name: template.name, headers: legacyHeaders },
        { name: template.name, headers: legacyHeaders.filter(header => !['运动项目', '所属队伍'].includes(header)) },
      );
    }
  }
  // 早期下载和导出版本没有事实归属列，继续按该已知版本识别。
  return variants.flatMap(variant => [variant, {
    name: variant.name, headers: variant.headers.filter(header => !['事实项目', '项目归属状态'].includes(header)),
  }]);
});

const key = (value: unknown) => workbookHeaderKey(templateHeaderKey(String(value ?? '')));

export function recognizeImportSheet(matrix: readonly (readonly unknown[])[], sheetName: string) {
  // 旧别名与对应模板视为同一类型，表头仍必须完整匹配。
  const named = templates.find(template => IMPORT_SHEET_ALIASES[template.name] === sheetName)?.name ?? sheetName;
  const recognized = recognizeWorkbookHeaders(matrix, named, templates, key);
  if (recognized) return recognized.name;
  // 固定原表名的历史精简表仍交给原解析器；新增自动识别只接受完整版本。
  if (templates.some(template => template.name === named)) return undefined;
  // 仅诊断接近完整模板的缺列/额外列，不据此猜测业务类型或放宽匹配。
  for (const row of matrix.slice(0, 12)) {
    const labels = new Set(row.map(key).filter(Boolean));
    const close = templates.map(template => {
      const expected = new Set(template.headers.map(key));
      const shared = [...expected].filter(label => labels.has(label)).length;
      return { template, ratio: shared / (expected.size + labels.size - shared) };
    }).filter(candidate => candidate.ratio >= 0.9).sort((a, b) => b.ratio - a.ratio);
    const candidate = close.find(candidate => candidate.template.name === named) ?? close[0];
    if (candidate) workbookHeaderColumns(row, candidate.template.headers, sheetName, key);
  }
}
