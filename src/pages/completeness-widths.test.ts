import { describe, expect, it } from 'vitest';
import type { Line } from './completenessReport';
import { columnWeights, columnWidths } from './completeness-widths';

const head = ['项目', '队伍', '运动员', '测试日期', '深蹲', '总分', '完整度', '缺失项', '备注'];
const rows: Line[] = [
  {
    id: 1,
    state: '部分缺失',
    missing: ['深蹲'],
    expected: ['深蹲'],
    cells: ['', '', '张三', '2026-01-01', 2, 2, '1/1', '深蹲', '伤病停训，暂未补测'],
  },
  {
    id: 2,
    state: '完整',
    missing: [],
    expected: ['深蹲'],
    cells: ['', '', '李四', '2026-01-01', 3, 3, '1/1', '', ''],
  },
];
const display = [2, 3, -1, 5, 6, 7, 8];

describe('数据采集统计列宽', () => {
  it('精简模式按内容权重铺满容器且不产生横向最小宽度', () => {
    const weights = columnWeights(head, display, rows, 4, 1, true);
    expect(weights[2]).toBeGreaterThan(weights[0]);
    expect(weights[6]).toBeGreaterThan(weights[3]);
    const { widths, minWidth } = columnWidths(weights, true);
    expect(widths).toHaveLength(display.length);
    expect(widths.every((w) => typeof w === 'string' && w.endsWith('%'))).toBe(true);
    expect(widths.map((w) => parseFloat(String(w))).reduce((a, b) => a + b, 0)).toBeCloseTo(
      100,
      1
    );
    expect(minWidth).toBeUndefined();
  });

  it('矩阵模式按内容长短给出像素列宽并保留最小宽度', () => {
    const weights = columnWeights(head, [2, 5, 8], rows, 4, 1, false);
    expect(weights[2]).toBeGreaterThan(weights[1]);
    const { widths, minWidth } = columnWidths(weights, false);
    const pixels = widths.map(Number);
    expect(widths.every((w) => typeof w === 'number')).toBe(true);
    expect(pixels.every((w) => w >= 88)).toBe(true);
    expect(pixels[2]).toBeGreaterThan(pixels[1]);
    expect(minWidth).toBe(pixels.reduce((a, b) => a + b, 0));
  });
});
