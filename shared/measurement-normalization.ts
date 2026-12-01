// 倍率采用整数分子与分母，换算后的正式值保留输入精度。
const units = new Map<string, readonly [string, number, number]>([
  ['kg', ['mass', 1, 1]],
  ['公斤', ['mass', 1, 1]],
  ['千克', ['mass', 1, 1]],
  ['lb', ['mass', 45359237, 100000000]],
  ['lbs', ['mass', 45359237, 100000000]],
  ['磅', ['mass', 45359237, 100000000]],
  ['m', ['distance', 1, 1]],
  ['米', ['distance', 1, 1]],
  ['km', ['distance', 1000, 1]],
  ['公里', ['distance', 1000, 1]],
  ['千米', ['distance', 1000, 1]],
  ['s', ['time', 1, 1]],
  ['秒', ['time', 1, 1]],
  ['min', ['time', 60, 1]],
  ['分钟', ['time', 60, 1]],
]);

export function measurementUnitGroups() {
  const groups = new Map<string, string[]>();
  for (const [unit, [dimension]] of units) {
    const group = groups.get(dimension) ?? [];
    group.push(unit);
    groups.set(dimension, group);
  }
  return groups;
}

function knownUnit(raw: string) {
  return units.get(raw.trim().normalize('NFKC').toLowerCase());
}

export function canConvertMeasurementUnit(from: string, to: string) {
  if (from === to) return true;
  const source = knownUnit(from);
  return Boolean(source && source[0] === knownUnit(to)?.[0]);
}

export function convertMeasurementUnit(value: number, from: string, to: string): number | null {
  if (!Number.isFinite(value)) return null;
  if (from === to) return value;
  const source = knownUnit(from);
  const target = knownUnit(to);
  if (!source || !target || source[0] !== target[0]) return null;
  const converted = (value * (source[1] * target[2])) / (source[2] * target[1]);
  return Number.isFinite(converted) ? converted : null;
}

export function parseMeasurementNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!/^[+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text))
    return null;
  const value = Number(text.replaceAll(',', ''));
  return Number.isFinite(value) ? value : null;
}
