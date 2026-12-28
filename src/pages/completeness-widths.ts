import type { Line } from './completenessReport';

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
// 中文按两个半角字符宽度估算；字号 13~14px 时一个半角单位约 7.5px。
const measure = (v: string | number | undefined) =>
  [...String(v ?? '')].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 2 : 1), 0);
const pxPerUnit = 7.5;

/** 根据表头与实际单元格内容长短估算列宽权重（半角字符单位）。 */
export function columnWeights(
  head: string[],
  display: number[],
  rows: Line[],
  metricStart: number,
  metricCount: number,
  test: boolean
): number[] {
  return display.map((i) => {
    const label = i === -1 ? (test ? '测试成绩' : '档案信息') : head[i];
    const header = measure(label) + 4;
    if (i === -1) {
      let volume = 0;
      for (const r of rows)
        for (let j = metricStart; j < metricStart + metricCount; j++) {
          const v = r.cells[j];
          if (v === '' || v == null) continue;
          volume += measure(head[j]) + measure(v) + 4;
        }
      return clamp(Math.max(header, volume / 3.5), 30, 52);
    }
    let longest = 0;
    for (const r of rows) longest = Math.max(longest, measure(r.cells[i]));
    return clamp(Math.max(header, longest + 2), 14, 40);
  });
}

/** 精简模式按权重铺满容器（百分比），矩阵模式按权重给出像素列宽。 */
export function columnWidths(
  weights: number[],
  compact: boolean
): { widths: Array<number | string>; minWidth?: number } {
  if (!compact) {
    const pixels = weights.map((w) => Math.round(w * pxPerUnit));
    return { widths: pixels, minWidth: pixels.reduce((a, b) => a + b, 0) };
  }
  const total = weights.reduce((a, b) => a + b, 0);
  const percent = weights.map((w) => +((w / total) * 100).toFixed(2));
  if (percent.length)
    percent[percent.length - 1] = +(
      100 - percent.slice(0, -1).reduce((a, b) => a + b, 0)
    ).toFixed(2);
  return { widths: percent.map((v) => `${v}%`) };
}
