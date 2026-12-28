import * as XLSX from '@e965/xlsx';
import { isValidIsoDate } from '../core/date-utils.ts';

export type ErgSplit = {
  order: number;
  seconds: number | null;
  strokeRate: number | null;
  heartRate: number | null;
  unlabelled: number | null;
};
export type ErgRecord = {
  sheet: string;
  row: number;
  name: string;
  date: string;
  metres: number;
  groups: number;
  restSeconds: number | null;
  splits: ErgSplit[];
};

function day(value: unknown, offset: boolean) {
  if (typeof value === 'number') {
    const d = XLSX.SSF.parse_date_code(value + (offset ? 1462 : 0));
    if (!d) return '';
    return [d.y, String(d.m).padStart(2, '0'), String(d.d).padStart(2, '0')].join('-');
  }
  const match = String(value)
    .trim()
    .match(/^(\d{4})[./年-](\d{1,2})[./月-](\d{1,2})[.日]?$/);
  return match ? [match[1], match[2].padStart(2, '0'), match[3].padStart(2, '0')].join('-') : '';
}
function elapsed(cell?: XLSX.CellObject) {
  const value = cell?.v;
  if (value == null || String(value).trim() === '') return null;
  if (typeof value === 'number') {
    // mmss.0 是 Excel 时间格式，原值以天为单位。
    if (XLSX.SSF.is_date(String(cell?.z ?? ''))) return Math.round(value * 86400000) / 1000;
    return value >= 1 ? value : NaN;
  }
  const m = String(value)
    .trim()
    .match(/^(\d+):([0-5]?\d(?:\.\d+)?)$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
}

export function readErgometerWorkbook(buffer: Buffer) {
  const book = XLSX.read(buffer, { type: 'buffer', cellNF: true, cellText: false });
  const records: ErgRecord[] = [];
  const issues: { sheet: string; cell: string; message: string }[] = [];
  for (const sheet of book.SheetNames) {
    const ws = book.Sheets[sheet];
    const title = String(ws.A1?.v ?? '').replace(/\s/g, '');
    const header = title.match(/测功仪(\d+)(?:米|m)(?:[x×*](\d+))?/i);
    const rest = title.match(/间歇(?:(\d+)分(?:钟)?)?(?:(\d+)秒)?/);
    const restSeconds =
      rest?.[1] || rest?.[2] ? Number(rest[1] ?? 0) * 60 + Number(rest[2] ?? 0) : null;
    const address = (c: number, r: number) => XLSX.utils.encode_col(c) + r;
    const fail = (cell: string, message: string) => issues.push({ sheet, cell, message });
    if (!header || !Number(header[1]) || ws.A2?.v !== '姓名' || ws.B2?.v !== '日期') {
      fail('A1', '无法识别测功仪表头');
      continue;
    }
    const first = [3, 5].find((c) => Number(ws[address(c, 2)]?.v) === 1);
    if (first === undefined) {
      fail('D2', '未找到第 1 组');
      continue;
    }
    let groups = 0;
    while (Number(ws[address(first + groups * 2, 2)]?.v) === groups + 1) groups++;
    if (header[2] && Number(header[2]) !== groups) {
      fail('A1', '标题组数与组号不符');
      continue;
    }
    const rows = [
      ...new Set(
        Object.keys(ws)
          .filter((k) => /^[A-Z]+\d+$/.test(k))
          .map((k) => Number(k.match(/\d+$/)![0]))
          .filter((r) => r >= 4)
      ),
    ].sort((a, b) => a - b);
    for (const row of rows) {
      const splits: ErgSplit[] = [];
      const before = issues.length;
      for (let i = 0; i < groups; i++) {
        const col = first + i * 2;
        const a = address(col, row),
          b = address(col + 1, row);
        const seconds = elapsed(ws[a]);
        const raw = ws[b]?.v;
        const metric = String(ws[address(col + 1, 3)]?.v ?? '').trim();
        const rate =
          raw == null || String(raw).trim() === ''
            ? null
            : typeof raw === 'number' ||
                (typeof raw === 'string' && /^\d+(\.\d+)?$/.test(raw.trim()))
              ? Number(raw)
              : NaN;
        if (seconds !== null && (!Number.isFinite(seconds) || seconds <= 0))
          fail(a, '成绩格式无效');
        if (
          rate !== null &&
          (!Number.isFinite(rate) ||
            rate < 0 ||
            (metric === '桨频' && rate > 100) ||
            (metric === '心率' && rate > 250))
        )
          fail(b, '逐组指标无效');
        if (seconds !== null || rate !== null)
          splits.push({
            order: i + 1,
            seconds,
            strokeRate: metric === '桨频' ? rate : null,
            heartRate: metric === '心率' ? rate : null,
            unlabelled: metric === '桨频' || metric === '心率' ? null : rate,
          });
      }
      if (!splits.length) continue;
      const name = String(ws['A' + row]?.v ?? '').trim();
      const date = day(ws['B' + row]?.v, !!book.Workbook?.WBProps?.date1904);
      if (!name) fail('A' + row, '缺少姓名');
      if (!isValidIsoDate(date)) fail('B' + row, '日期无效');
      if (before === issues.length)
        records.push({
          sheet,
          row,
          name,
          date,
          metres: Number(header[1]),
          groups,
          restSeconds,
          splits,
        });
    }
  }
  return { records, issues };
}
