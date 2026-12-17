// 全队成绩多日期折线对比的数据与颜色规则。
// 横轴为运动员姓名，每个测试日期一条独立折线；缺失成绩保持 null，不补 0、不插值。

export type AllModeRow = {
  name: string;
  [date: string]: string | number | null;
};

export type AllModeBatch = {
  date: string;
  rows: Array<{ id: number; athleteId: number; name: string; value: number }>;
};

// 每个测试日期一条折线，颜色稳定且互异；超出预设色板后用黄金角生成色相。
const DATE_SERIES_COLORS = [
  '#3b82f6', '#0d9488', '#f59e0b', '#8b5cf6', '#ef4444',
  '#14b8a6', '#d946ef', '#65a30d', '#f97316', '#6366f1',
];

function hslToHex(hue: number, saturation: number, lightness: number) {
  const s = saturation / 100;
  const l = lightness / 100;
  const k = (n: number) => (n + hue / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) =>
    Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
  return `#${[channel(0), channel(8), channel(4)]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')}`;
}

export function dateSeriesColor(index: number) {
  if (index < DATE_SERIES_COLORS.length) return DATE_SERIES_COLORS[index];
  return hslToHex((index * 137.508) % 360, 62, 45);
}

export function buildDateColorMap(dates: readonly string[]) {
  const map = new Map<string, string>();
  dates.forEach((date, index) => map.set(date, dateSeriesColor(index)));
  return map;
}

export function rgba(hex: string, alpha: number) {
  const value = hex.replace('#', '');
  const red = parseInt(value.slice(0, 2), 16);
  const green = parseInt(value.slice(2, 4), 16);
  const blue = parseInt(value.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

/** 按当前名单顺序生成横轴数据；某日期无该运动员成绩时留 null，不写 0。 */
export function buildAllModeRows(
  athletes: readonly { id: number; name: string }[],
  batches: readonly AllModeBatch[]
): AllModeRow[] {
  return athletes.map((athlete) => {
    const row: AllModeRow = { name: athlete.name };
    for (const batch of batches) {
      const hit = batch.rows.find((item) => item.athleteId === athlete.id);
      row[batch.date] = hit ? hit.value : null;
    }
    return row;
  });
}
