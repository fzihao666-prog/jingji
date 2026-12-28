import { expect, it } from 'vitest';
import * as XLSX from '@e965/xlsx';
import { readErgometerWorkbook } from './ergometer-workbook.ts';

function parse(rows: unknown[][]) {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(book, sheet, '测试');
  return readErgometerWorkbook(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }));
}
const title = ['测功仪500米X2组间歇1分30秒'];
const heading = ['姓名', '日期', '', 1, '', 2];
it('按组号保留空组，区分心率和桨频，读取 Excel 时间', () => {
  const { records, issues } = parse([
    title,
    heading,
    ['', '', '', '平均成绩', '心率', '平均成绩', '心率'],
    ['甲', '2026.1.2.', null, null, null, { t: 'n', v: 100.1 / 86400, z: 'mmss.0' }, 168],
  ]);
  expect(issues).toEqual([]);
  expect(records[0]).toMatchObject({
    date: '2026-01-02',
    metres: 500,
    restSeconds: 90,
    groups: 2,
    splits: [{ order: 2, seconds: 100.1, heartRate: 168, strokeRate: null }],
  });
});
it('跳过汇总列，保留未标注指标和真实零', () => {
  const { records } = parse([
    title,
    ['姓名', '日期', '', '平均成绩', '平均桨频', 1, '', 2],
    ['', '', '', '', '', '成绩', '桨频'],
    ['甲', '2026-02-01', null, 99, 88, '1:40.3', 0, '1:41', 25],
  ]);
  expect(records[0].splits).toMatchObject([
    { seconds: 100.3, strokeRate: 0 },
    { seconds: 101, unlabelled: 25 },
  ]);
});
it('无效日期、错误成绩和无效桨频定位到单元格', () => {
  const { records, issues } = parse([
    title,
    heading,
    ['', '', '', '', '桨频'],
    ['甲', '2026.2.30.', null, '1:78', 110],
  ]);
  expect(records).toEqual([]);
  expect(issues.map((i) => i.cell)).toEqual(['D4', 'E4', 'B4']);
});
it('组数冲突时报告表头错误', () => {
  expect(parse([title, heading.slice(0, 5)]).issues[0].cell).toBe('A1');
});
