import ExcelJS from 'exceljs';
import * as XLSX from '@e965/xlsx';
import { MAX_TEAM_PLAN_SESSIONS, type TeamPlanSession } from '../../shared/team-plan.ts';
import { normalizeProject, projectLabel } from '../../shared/projects.ts';
import {
  newWeekSession,
  parsePlanWeekRpe,
  planWeekdays,
  planWeekPeriods,
  planWeekSlotKey,
  planWeekTextLimits,
  weekDate,
  type PlanWeekPeriod,
} from '../../shared/team-plan-week.ts';
import { isValidIsoDate } from '../core/date-utils.ts';
import { teamPlanInput } from './team-plan-service.ts';
import { readPlanWorkbook, planWorkbookDate } from './team-plan-workbook.ts';

const metadata = [
  '周计划名称',
  '周一日期',
  '项目',
  '队伍',
  '训练阶段',
  '阶段周次',
  '地点',
  '教练',
  '本周重点',
] as const;
const metadataTextFields = [
  { row: 1, limit: planWeekTextLimits.title, hint: '必填。' },
  { row: 5, limit: planWeekTextLimits.phase, hint: '可留空，例如冬训准备期。' },
  { row: 6, limit: planWeekTextLimits.phaseWeek, hint: '可留空，直接填写文本，例如「第一周」或「调整周」。' },
  { row: 7, limit: planWeekTextLimits.location, hint: '可留空。' },
  { row: 8, limit: planWeekTextLimits.coach, hint: '可留空。' },
  { row: 9, limit: planWeekTextLimits.focus, hint: '可留空，可在同一单元格内换行。' },
] as const;
const periodLabels = planWeekPeriods.map(({ label }) => label);
const header = ['星期', ...periodLabels];
const legacyHeader = ['时段', ...planWeekdays];
const exampleLabelColumn = 7;
const exampleContentColumn = 8;
type PlanTeam = { project: string; name: string };

export function buildWeekPlanWorkbook(week: string, team: PlanTeam, coach = '') {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('专项周训练计划', {
    views: [{ state: 'frozen', ySplit: 10, xSplit: 1 }],
  });
  sheet.columns = header.map((_, index) => ({
    width: index === 0 ? 18 : 35,
    style: { numFmt: '@', alignment: { wrapText: true, vertical: 'top' } },
  }));
  sheet.addRows(
    metadata.map((label, index) => [
      label,
      ['', week, projectLabel(team.project), team.name, '', '', '', coach][index] ?? '',
    ])
  );
  for (const row of [1, 9]) sheet.mergeCells(row, 2, row, header.length);
  for (const { row, limit, hint } of metadataTextFields) {
    const cell = sheet.getCell(row, 2);
    const title = metadata[row - 1];
    cell.note = `${hint}最多填写 ${limit} 字。`;
    cell.dataValidation = {
      type: 'textLength',
      operator: row === 1 ? 'between' : 'lessThanOrEqual',
      formulae: row === 1 ? [1, limit] : [limit],
      allowBlank: row !== 1,
      showInputMessage: true,
      promptTitle: title,
      prompt: cell.note,
      showErrorMessage: true,
      errorStyle: 'stop',
      errorTitle: '请核对填写内容',
      error: `${title}${row === 1 ? '必填，' : ''}最多填写 ${limit} 字。`,
    };
  }
  sheet.getCell('B2').note = '必填，请按 YYYY-MM-DD 填写该周周一的日期。';
  sheet.getCell('B3').note = '已预填，请与上传页面所选项目保持一致。';
  sheet.getCell('B4').note = '已预填，请与上传页面所选队伍保持一致。';
  sheet.getRow(9).height = 34;
  const headings = sheet.addRow(header);
  headings.font = { bold: true };
  for (let column = 2; column <= header.length; column++) {
    headings.getCell(column).note =
      '每行填一项训练内容。时长和 RPE 各自选填，在该训练下另起行写时长：30 或 RPE：5，时长单位为分钟。右侧有示例。';
  }
  for (const weekday of planWeekdays) sheet.addRow([weekday]).height = 52;
  sheet.getColumn(header.length + 1).width = 4;
  sheet.getColumn(exampleLabelColumn).width = 18;
  sheet.getColumn(exampleContentColumn).width = 36;
  for (const [row, title] of [[1, '填写规则'], [10, '填写示例（不导入）']] as const) {
    sheet.mergeCells(row, exampleLabelColumn, row, exampleContentColumn);
    const heading = sheet.getCell(row, exampleLabelColumn);
    heading.value = title;
    heading.font = { bold: true };
    heading.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F1F3' } };
  }
  const guide = [
    ['名称与日期', 'B1 必填。B2 按 YYYY-MM-DD 填写该周周一。'],
    ['项目与队伍', 'B3、B4 与上传页面所选项目和队伍保持一致。'],
    ['阶段周次', `B6 可填「第一周」或「调整周」，最多 ${planWeekTextLimits.phaseWeek} 字，也可留空。`],
    ['训练内容', `在 B11:E17 的每个单元格内，一行写一项训练，每项最多 ${planWeekTextLimits.content} 字。`],
    ['时长与 RPE', '选填，在对应训练下另起一行写「时长：30」或「RPE：5」。时长用分钟，RPE 为 1–10 分。'],
    ['休息与留空', '整格填「休息」表示休息，留空表示未安排。'],
    ['训练子项','先写专项：测功仪或体能：力量，换行填子项：名称|分钟|公里|组数|单组米数|指标=值=单位。空值保留分隔符。'],
  ];
  for (const [index, [label, rule]] of guide.entries()) {
    const row = sheet.getRow(index + 2);
    row.height = index === 4 ? 47 : 34;
    row.getCell(exampleLabelColumn).value = label;
    const cell = row.getCell(exampleContentColumn);
    cell.value = rule;
    cell.alignment = { wrapText: true, vertical: 'top' };
  }
  sheet.mergeCells(12, exampleContentColumn, 13, exampleContentColumn);
  const examples = [
    {row:13,label:'含子项',content:'专项：测功仪\n子项：间歇|30||8|500|桨频=24=次/分'},
    { row: 11, label: '一项训练', content: '专项技术练习\n时长：30\nRPE：5' },
    { row: 12, label: '两项训练', content: '技术练习\n时长：30\n基础力量\nRPE：6' },
    { row: 14, label: '休息', content: '休息' },
    { row: 15, label: '未安排', content: '把对应训练格留空' },
    { row: 16, label: '只填训练内容', content: '起动技术练习\n放松拉伸' },
  ];
  for (const { row, label, content } of examples) {
    sheet.getCell(row, exampleLabelColumn).value = label;
    const cell = sheet.getCell(row, exampleContentColumn);
    cell.value = content;
    cell.alignment = { wrapText: true, vertical: 'top' };
  }
  sheet.getColumn(1).font = { bold: true };
  return book;
}

const text = (value: unknown) => String(value ?? '').trim();

function readTrainingLines(raw: string, date: string, period: PlanWeekPeriod, remaining: number) {
  if (remaining === 0) throw new Error(`整周训练项目不能超过 ${MAX_TEAM_PLAN_SESSIONS} 项。`);
  const sessions: TeamPlanSession[] = [];
  const key = planWeekSlotKey(date, period);
  let leadingText = '';
  for (const [source] of raw.matchAll(/[^\r\n]+/gu)) {
    const line = source.trim();
    if (!line) continue;
    const attribute =
      /^((?:计划)?时长(?:[（(]分钟[）)])?|(?:计划\s*)?(?:RPE|PRE)|强度)[：:]\s*(.*)$/iu.exec(line);
    const session = sessions.at(-1);
    if(session && /^子项[：:]/.test(line)){
      const [title,minutes,km,groups,metres,...params]=line.slice(3).split('|').map(s=>s.trim())
      const number=(v:string|undefined)=>v?Number(v):null
      const items=session.items??=[]
      const fields=params.filter(Boolean).map(p=>{
        const [name,value,unit='']=p.split('=').map(s=>s.trim())
        if(!name||!value)throw Error('请按 指标=数值=单位 填写子项参数')
        return {name,value,unit,target:true,actual:name!=='组间歇'}
      })
      items.push({id:key+'-'+sessions.length+'-'+items.length,title,description:'',durationMin:number(minutes),distanceKm:number(km),groups:number(groups),metres:number(metres),fields})
      continue
    }
    if (!attribute) {
      if (sessions.length === remaining)
        throw new Error(`整周训练项目不能超过 ${MAX_TEAM_PLAN_SESSIONS} 项。`);
      sessions.push({
        ...newWeekSession(sessions.length ? `${key}:${sessions.length + 1}` : key, date, period),
        category:/^体能[：:]/.test(line)?'physical':/^(恢复|拉伸)[：:]/.test(line)?'recovery':'special',
        content: leadingText ? `${leadingText}\n${line}` : line.replace(/^(体能|专项|恢复)[：:]\s*/,''),
      });
      leadingText = '';
      continue;
    }
    if (!session) {
      leadingText = leadingText ? `${leadingText}\n${line}` : line;
      if (leadingText.length > planWeekTextLimits.content)
        throw new Error(`单项训练内容不能超过 ${planWeekTextLimits.content} 字。`);
      continue;
    }
    const [, field, value] = attribute;
    if (field.includes('时长')) {
      const minutes = /^(\d+(?:\.\d+)?)\s*(?:分钟)?$/u.exec(value);
      if (session.durationMin === null && minutes && Number(minutes[1]) <= 100000) {
        session.durationMin = Number(minutes[1]);
        continue;
      }
    } else if (!session.intensity) {
      const intensity =
        field === '强度' && !/^(?:RPE|PRE)\b/iu.test(value)
          ? value.length <= 200
            ? value
            : ''
          : parsePlanWeekRpe(value);
      if (intensity) {
        session.intensity = intensity;
        continue;
      }
    }
    session.content += `\n${line}`;
  }
  if (!sessions.length) sessions.push({ ...newWeekSession(key, date, period), content: raw });
  if (sessions.some(session => session.content.length > planWeekTextLimits.content))
    throw new Error(`单项训练内容不能超过 ${planWeekTextLimits.content} 字。`);
  return sessions;
}

export function readWeekPlanWorkbook(buffer: Buffer, team: PlanTeam) {
  const book = readPlanWorkbook(buffer);
  if (book.SheetNames.length !== 1) throw new Error('请使用专项周训练计划的单工作表模板。');
  const sheet = book.Sheets[book.SheetNames[0]];
  const [
    name,
    firstDay,
    project,
    teamName,
    phase,
    phaseWeek,
    location,
    coach,
    focus,
    headings,
    ...matrix
  ] = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: true,
    blankrows: true,
    range: 'A1:H17',
  });
  // 通过表头判断布局，兼容已下载的「时段纵向」模板。
  const daysInRows = text(headings[0]) === header[0];
  const columns = daysInRows ? header : legacyHeader;
  const rows = daysInRows ? planWeekdays : periodLabels;
  const metadataRows = [name, firstDay, project, teamName, phase, phaseWeek, location, coach, focus];
  const metadataIndex = metadata.findIndex((label, index) => text(metadataRows[index]?.[0]) !== label);
  if (metadataIndex !== -1) throw new Error(`A${metadataIndex + 1} 应为「${metadata[metadataIndex]}」，请保留模板字段名。`);
  const headingIndex = columns.findIndex((label, index) => text(headings[index]) !== label);
  if (headingIndex !== -1) {
    const address = XLSX.utils.encode_cell({ r: metadata.length, c: headingIndex });
    throw new Error(`${address} 应为「${columns[headingIndex]}」，请保留课表表头。`);
  }
  const rowIndex = rows.findIndex((label, index) => text(matrix[index]?.[0]) !== label);
  if (rowIndex !== -1) throw new Error(`A${rowIndex + metadata.length + 2} 应为「${rows[rowIndex]}」，请保留课表标签。`);
  const range = XLSX.utils.decode_range(sheet['!fullref'] ?? sheet['!ref'] ?? 'A1');
  // 星期纵向模板的 F 列是间隔，G、H 列是示例区。
  const maxColumns = daysInRows ? exampleContentColumn : columns.length;
  const maxRows = metadata.length + 1 + rows.length;
  if (range.e.r >= maxRows || range.e.c >= maxColumns) {
    const allowed = XLSX.utils.encode_cell({ r: maxRows - 1, c: maxColumns - 1 });
    throw new Error(`模板区域 A1:${allowed} 外有额外单元格，请清除表格外的内容。`);
  }
  if (daysInRows) {
    const separatorIndex = [...metadataRows, headings, ...matrix].findIndex(row => text(row[header.length]));
    if (separatorIndex !== -1) throw new Error(`F${separatorIndex + 1} 是分隔列，请保持留空。`);
  }
  if (project[1] && (!normalizeProject(project[1]) || normalizeProject(project[1]) !== normalizeProject(team.project)))
    throw new Error(`B3「项目」与当前选择不一致，请填写「${projectLabel(team.project)}」。`);
  if (teamName[1] && text(teamName[1]) !== team.name)
    throw new Error(`B4「队伍」与当前选择不一致，请填写「${team.name}」。`);
  for (const { row, limit, hint } of metadataTextFields) {
    const value = text(metadataRows[row - 1]?.[1]);
    const field = `B${row}「${metadata[row - 1]}」`;
    if (row === 1 && !value) throw new Error(`${field}必填，请填写计划名称。`);
    if (value.length > limit) throw new Error(`${field}最多填写 ${limit} 字。${hint}`);
  }
  const originalDate = planWorkbookDate(firstDay[1], book.Workbook?.WBProps?.date1904 === true);
  const startDate = originalDate.replace(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/u,
    (_match, year: string, month: string, day: string) =>
      [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-')
  );
  if (!isValidIsoDate(startDate) || new Date(startDate).getUTCDay() !== 1)
    throw new Error('B2「周一日期」请按 YYYY-MM-DD 填写实际的周一日期。');
  const sessions = [];
  const slots: Record<string, 'rest'> = {};
  for (const [period, { code }] of planWeekPeriods.entries()) {
    for (const day of planWeekdays.keys()) {
      const raw = text(daysInRows ? matrix[day][period + 1] : matrix[period][day + 1]);
      if (!raw || raw === '未填写' || raw === '未安排') continue;
      const date = weekDate(startDate, day);
      const key = planWeekSlotKey(date, code);
      if (raw === '休息') {
        slots[key] = 'rest';
        continue;
      }
      try {
        sessions.push(...readTrainingLines(raw, date, code, MAX_TEAM_PLAN_SESSIONS - sessions.length));
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        const offset = metadata.length + 1;
        const address = XLSX.utils.encode_cell(daysInRows
          ? { r: offset + day, c: period + 1 }
          : { r: offset + period, c: day + 1 });
        throw new Error(`${address}「${planWeekdays[day]}${periodLabels[period]}」${error.message}`);
      }
    }
  }
  const parsed = teamPlanInput.safeParse({
    title: text(name[1]),
    startDate,
    endDate: weekDate(startDate, 6),
    data: {
      focus: text(focus[1]),
      sessions,
      overrides: [],
      week: {
        phase: text(phase[1]),
        phaseWeek: text(phaseWeek[1]) || null,
        location: text(location[1]),
        coach: text(coach[1]),
        slots,
      },
    },
  });
  if (!parsed.success) throw new Error('无法校验周计划，请按模板右侧的填写规则核对。');
  return parsed.data;
}
