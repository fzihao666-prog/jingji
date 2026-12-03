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
];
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
  sheet.mergeCells(10, exampleLabelColumn, 10, exampleContentColumn);
  const exampleHeading = sheet.getCell(10, exampleLabelColumn);
  exampleHeading.value = '填写示例（不导入）';
  exampleHeading.font = { bold: true };
  exampleHeading.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F1F3' } };
  sheet.mergeCells(12, exampleContentColumn, 13, exampleContentColumn);
  const examples = [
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
    if (!attribute) {
      if (sessions.length === remaining)
        throw new Error(`整周训练项目不能超过 ${MAX_TEAM_PLAN_SESSIONS} 项。`);
      sessions.push({
        ...newWeekSession(sessions.length ? `${key}:${sessions.length + 1}` : key, date, period),
        content: leadingText ? `${leadingText}\n${line}` : line,
      });
      leadingText = '';
      continue;
    }
    if (!session) {
      leadingText = leadingText ? `${leadingText}\n${line}` : line;
      if (leadingText.length > 4000) throw new Error('单项训练内容不能超过 4000 字。');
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
  if (
    metadata.some(
      (label, index) =>
        text(
          [name, firstDay, project, teamName, phase, phaseWeek, location, coach, focus][index]?.[0]
        ) !== label
    ) ||
    columns.some((label, index) => text(headings[index]) !== label) ||
    rows.some((label, index) => text(matrix[index]?.[0]) !== label)
  )
    throw new Error('模板字段或课表表头有修改，请使用最新模板。');
  const range = XLSX.utils.decode_range(sheet['!fullref'] ?? sheet['!ref'] ?? 'A1');
  // 星期纵向模板的 F 列是间隔，G、H 列是示例区。
  const maxColumns = daysInRows ? exampleContentColumn : columns.length;
  const hasSeparatorContent =
    daysInRows &&
    [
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
      ...matrix,
    ].some((row) => text(row[header.length]));
  if (
    range.e.r >= metadata.length + 1 + rows.length ||
    range.e.c >= maxColumns ||
    hasSeparatorContent
  )
    throw new Error('模板区域外有额外单元格，请核对填写位置。');
  if (
    (project[1] &&
      (!normalizeProject(project[1]) ||
        normalizeProject(project[1]) !== normalizeProject(team.project))) ||
    (teamName[1] && text(teamName[1]) !== team.name)
  )
    throw new Error('文件中的项目或队伍与当前选择不一致。');
  const originalDate = planWorkbookDate(firstDay[1], book.Workbook?.WBProps?.date1904 === true);
  const startDate = originalDate.replace(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/u,
    (_match, year: string, month: string, day: string) =>
      [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-')
  );
  if (!isValidIsoDate(startDate) || new Date(startDate).getUTCDay() !== 1)
    throw new Error('请填写有效的周一日期。');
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
      sessions.push(
        ...readTrainingLines(raw, date, code, MAX_TEAM_PLAN_SESSIONS - sessions.length)
      );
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
        phaseWeek: text(phaseWeek[1]) ? Number(phaseWeek[1]) : null,
        location: text(location[1]),
        coach: text(coach[1]),
        slots,
      },
    },
  });
  if (!parsed.success)
    throw new Error(
      text(name[1]) ? '计划字段超出允许范围，请核对字段长度和阶段周次。' : '请填写周计划名称。'
    );
  return parsed.data;
}
