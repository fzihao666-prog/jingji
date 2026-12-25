import type { TeamPlan } from '../../shared/team-plan';
import {
  planPhaseWeekText,
  planWeekdays,
  planWeekPeriod,
  planWeekPeriods,
  planWeekSlotKey,
  planWeekSlotLabel,
  weekDate,
} from '../../shared/team-plan-week';
import { safeFileName } from './exportPdf';

import { sessionText } from '../pages/plan-session-text';
export { sessionText } from '../pages/plan-session-text';

export function weekTable(plan: TeamPlan, week: string) {
  const dates = planWeekdays.map((_, i) => weekDate(week, i));
  const { sessions, focus, week: info } = plan.data;
  const rows = planWeekPeriods.map(({ code, label }) => ({
    label: String(label),
    cells: dates.map(
      (date) =>
        sessions
          .filter((s) => date === s.date && planWeekPeriod(s.period) === code)
          .map(sessionText)
          .join('\n\n') || planWeekSlotLabel(info?.slots[planWeekSlotKey(date, code)])
    ),
  }));
  if (sessions.some((s) => !planWeekPeriod(s.period))) {
    rows.push({
      label: '其他',
      cells: dates.map((date) =>
        sessions
          .filter((s) => date === s.date && !planWeekPeriod(s.period))
          .map((s) => [s.period, sessionText(s)].filter(Boolean).join('\n'))
          .join('\n\n')
      ),
    });
  }

  const meta = [
    plan.title,
    info?.phase,
    info && planPhaseWeekText(info.phaseWeek),
    info?.location && '地点：' + info.location,
    info?.coach && '教练：' + info.coach,
  ]
    .filter(Boolean)
    .join('   ·   ');
  return { dates, rows, notes: [meta, focus && '本周重点：' + focus].filter(Boolean).join('\n') };
}

export async function exportWeekPlan(
  plan: TeamPlan,
  team: string,
  week: string,
  format: 'pdf' | 'xlsx' | 'docx' | 'md' = 'pdf'
) {
  const { dates, rows, notes } = weekTable(plan, week);
  const filename = safeFileName(week + '_' + team + '_周训练计划');
  if (format !== 'pdf') {
    const { downloadWeekTable } = await import('./weekTableFiles');
    return downloadWeekTable(format, filename, {
      title: team + ' · 周训练计划',
      subtitle: week + ' 至 ' + dates[6] + (notes ? '\n' + notes : ''),
      table: [
        ['时段', ...dates.map((date, i) => planWeekdays[i] + ' ' + date.slice(5))],
        ...rows.map((row) => [row.label, ...row.cells]),
      ],
    });
  }
  return printPlanTable(filename,team+' · 周训练计划',week,dates[6],notes,'时段',planWeekdays.map((day,i)=>day+'   '+dates[i].slice(5).replace('-','/')),rows)
}

export async function printPlanTable(filename:string,title:string,from:string,to:string,notes:string,axis:string,columns:string[],rows:{label:string;cells:string[]}[]){
  const { default: Pdf } = await import('jspdf');
  await document.fonts.ready;
  const pdf = new Pdf({ orientation: 'landscape', format: 'a4', unit: 'mm' });
  const canvas = document.createElement('canvas');
  canvas.width = 2970;
  canvas.height = 2100;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器无法生成周计划 PDF。');
  ctx.scale(2, 2);
  ctx.textBaseline = 'middle';
  const font = '17px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.font = font;

  function wrap(value: string, width: number) {
    const lines: string[] = [];
    for (const paragraph of value.split(/\r?\n/)) {
      let line = '';
      for (const token of paragraph.match(
        /\d+(?:\.\d+)?\s*(?:[a-zA-Z]+|分钟|秒|组|次|米|公斤)?|./gu
      ) ?? []) {
        if (line && ctx!.measureText(line + token).width > width) {
          lines.push(line);
          line = '';
        }
        for (const char of token) {
          if (ctx!.measureText(line + char).width > width) {
            lines.push(line);
            line = '';
          }
          line += char;
        }
      }
      lines.push(line);
    }
    return lines;
  }

  let page = 0;
  let y = 0;
  const bottom = 998;
  const lineHeight = 25;
  const left = 39;
  const labelWidth = columns.length===1?150:98;
  const col = (1407-labelWidth)/columns.length;
  function flush() {
    if (page > 1) pdf.addPage();
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.96), 'JPEG', 0, 0, 297, 210);
  }
  function startPage() {
    if (page) flush();
    page++;
    ctx!.fillStyle = '#ffffff';
    ctx!.fillRect(0, 0, 1485, 1050);
    ctx!.fillStyle = '#123653';
    ctx!.font = 'bold 26px "Microsoft YaHei", sans-serif';
    ctx!.fillText(title, left, 47, 950);
    ctx!.font = font;
    ctx!.fillText(from + ' 至 ' + to + '     第 ' + page + ' 页', 1110, 47);
    y = 82;
  }
  function header() {
    ctx!.fillStyle = '#153f60';
    ctx!.fillRect(left, y, labelWidth + col * columns.length, 46);
    ctx!.fillStyle = '#ffffff';
    ctx!.fillText(axis, left + 28, y + 23);
    columns.forEach((day, i) => {
      ctx!.fillText(
        day,
        left + labelWidth + i * col + 40,
        y + 23
      );
    });
    y += 46;
  }
  startPage();
  for (const line of wrap(notes, 1390)) {
    if (y + lineHeight > bottom) startPage();
    ctx.fillText(line, left, y + 12);
    y += lineHeight;
  }
  y += 12;
  if (y + 160 > bottom) startPage();
  header();
  for (const row of rows) {
    const cells = row.cells.map((text) => wrap(text, col - 20));
    const count = Math.max(...cells.map((lines) => lines.length));
    // 普通时段整行换页，超高时段按完整文字行续排。
    for (let offset = 0; offset < count;) {
      const fullHeight = Math.max(110, count * lineHeight + 24);
      const required = fullHeight > bottom - 128 ? 110 : fullHeight;
      if (offset || y + required > bottom) {
        startPage();
        header();
      }
      const take = Math.min(count - offset, Math.floor((bottom - y - 24) / lineHeight));
      const height = Math.max(110, take * lineHeight + 24);
      ctx.fillStyle = '#edf4f9';
      ctx.fillRect(left, y, labelWidth, height);
      ctx.strokeStyle = '#b7c9d7';
      ctx.strokeRect(left, y, labelWidth, height);
      ctx.fillStyle = '#153f60';
      ctx.fillText(row.label + (offset ? '（续）' : ''), left + 10, y + height / 2, labelWidth-16);
      cells.forEach((lines, i) => {
        const x = left + labelWidth + i * col;
        ctx.strokeRect(x, y, col, height);
        lines.slice(offset, offset + take).forEach((line, j) => {
          ctx.fillStyle = line.startsWith('体能：')
            ? '#006a51'
            : line.startsWith('专项：')
              ? '#165aa3'
              : '#24384a';
          ctx.fillText(line, x + 10, y + 23 + j * lineHeight);
        });
      });
      y += height;
      offset += take;
    }
  }
  flush();
  pdf.save(filename + '.pdf');
}
