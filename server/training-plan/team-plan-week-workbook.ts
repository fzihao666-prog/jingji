import ExcelJS from 'exceljs';
import * as XLSX from '@e965/xlsx';
import { normalizeProject, projectLabel } from '../../shared/projects.ts';
import {
  newWeekSession,
  planWeekdays,
  planWeekPeriods,
  planWeekSlotKey,
  weekDate,
} from '../../shared/team-plan-week.ts';
import type { PlanWeekSlot } from '../../shared/team-plan-week.ts';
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
const header = ['时段', ...planWeekdays];
type PlanTeam = { project: string; name: string };

export function buildWeekPlanWorkbook(week: string, team: PlanTeam, coach = '') {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('专项周训练计划', {
    views: [{ state: 'frozen', ySplit: 10, xSplit: 1 }],
  });
  sheet.columns = header.map((_, index) => ({
    width: index === 0 ? 18 : 24,
    style: { numFmt: '@', alignment: { wrapText: true, vertical: 'top' } },
  }));
  sheet.addRows(
    metadata.map((label, index) => [
      label,
      ['', week, projectLabel(team.project), team.name, '', '', '', coach][index] ?? '',
    ])
  );
  for (const row of [1, 9]) sheet.mergeCells(row, 2, row, 8);
  sheet.getRow(9).height = 34;
  sheet.addRow(header).font = { bold: true };
  for (const { label } of planWeekPeriods) sheet.addRow([label]).height = 52;
  sheet.getColumn(1).font = { bold: true };
  return book;
}

const metrics = [
  { label: '时长（分钟）', field: 'durationMin' },
  { label: '距离（公里）', field: 'distanceKm' },
  { label: '组数', field: 'sets' },
  { label: '次数', field: 'reps' },
] as const;
const text = (value: unknown) => String(value ?? '').trim();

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
    range: 'A1:H14',
  });
  if (
    metadata.some(
      (label, index) =>
        text(
          [name, firstDay, project, teamName, phase, phaseWeek, location, coach, focus][index]?.[0]
        ) !== label
    ) ||
    header.some((label, index) => text(headings[index]) !== label) ||
    planWeekPeriods.some(({ label }, index) => text(matrix[index]?.[0]) !== label)
  )
    throw new Error('模板字段或课表表头有修改，请使用最新模板。');
  const range = XLSX.utils.decode_range(sheet['!fullref'] ?? sheet['!ref'] ?? 'A1');
  if (range.e.r > 13 || range.e.c > 7) throw new Error('模板区域外有额外单元格，请核对填写位置。');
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
  const slots: Record<string, PlanWeekSlot> = {};
  for (const [row, { code }] of planWeekPeriods.entries()) {
    for (let day = 0; day < 7; day++) {
      const raw = text(matrix[row][day + 1]);
      if (!raw || raw === '未填写') continue;
      const date = weekDate(startDate, day);
      const key = planWeekSlotKey(date, code);
      if (raw === '休息' || raw === '未安排') {
        slots[key] = raw === '休息' ? 'rest' : 'unscheduled';
        continue;
      }
      const session = newWeekSession(key, date, code);
      const prefix = /^(专项|体能|恢复)[：:]\s*(?=\S)/u.exec(raw);
      if (prefix)
        session.category =
          prefix[1] === '体能' ? 'physical' : prefix[1] === '恢复' ? 'recovery' : 'special';
      const lines = (prefix ? raw.slice(prefix[0].length) : raw).split(/\r?\n/u);
      const description = lines.filter((line) => {
        const explicit = /^(.+?)[：:]\s*(\d+(?:\.\d+)?)\s*$/u.exec(line.trim());
        const metric = metrics.find((item) => item.label === explicit?.[1]);
        if (!metric || !explicit || Number(explicit[2]) > 100000 || session[metric.field] !== null)
          return true;
        session[metric.field] = Number(explicit[2]);
        return false;
      });
      session.content = description.join('\n').trim() || lines.join('\n');
      sessions.push(session);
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
