const decimal = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 6, useGrouping: false });
const seconds = new Intl.NumberFormat('zh-CN', {
  minimumIntegerDigits: 2,
  maximumFractionDigits: 6,
  useGrouping: false,
});
const unitLabels: Record<string, string> = {
  cm: '厘米',
  kg: '千克',
  W: '瓦',
  'W/kg': '瓦/千克',
  'ml/kg/min': '毫升/千克/分钟',
};

// 只转换以秒存储的计时和配速，分钟、毫秒及速度指标保持原单位。
export function isTimedMetric(unit: string) {
  return /^(?:s|秒)(?:\s*\/\s*500\s*(?:m|米))?$/i.test(unit.trim());
}

export function championUnit(unit: string) {
  if (isTimedMetric(unit)) return unit.includes('/') ? '分:秒 / 500米' : '分:秒';
  return unitLabels[unit] ?? unit;
}

export function parseChampionValue(raw: string, unit: string): number | null {
  const text = raw.trim().replace('：', ':');
  if (!text) return null;
  if (isTimedMetric(unit) && text.includes(':')) {
    const match = /^(\d+):([0-5]\d(?:\.\d+)?)$/.exec(text);
    return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
  }
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) ? Number(text) : NaN;
}

export function formatChampionValue(value: number | null | undefined, unit: string): string {
  if (value == null || !Number.isFinite(value)) return '—';
  if (!isTimedMetric(unit) || value < 0) return decimal.format(value);
  const rounded = Number(value.toFixed(6));
  return Math.floor(rounded / 60) + ':' + seconds.format(rounded % 60);
}

export function championGap(
  actual: number | null | undefined,
  standard: number | null,
  unit: string,
  direction?: string
): string {
  if (actual == null || standard == null) return '';
  const delta = +(actual - standard).toFixed(6);
  if (!delta) return '持平';
  if (isTimedMetric(unit) && direction === 'lower_better') {
    return (
      (delta > 0 ? '慢 ' : '快 ') +
      decimal.format(Math.abs(delta)) +
      (unit.includes('/') ? ' 秒/500米' : ' 秒')
    );
  }
  return (
    (delta > 0 ? '高 ' : '低 ') +
    decimal.format(Math.abs(delta)) +
    ' ' +
    (isTimedMetric(unit) ? (unit.includes('/') ? '秒/500米' : '秒') : championUnit(unit))
  );
}
