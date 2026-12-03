export const CHAMPION_MODEL_STANDARD_TYPES = ['ASIA', 'INTERNATIONAL', 'GOLD'] as const;

export type ChampionModelStandardType = (typeof CHAMPION_MODEL_STANDARD_TYPES)[number];

export const CHAMPION_MODEL_STANDARD_LABELS: Record<ChampionModelStandardType, string> = {
  ASIA: '亚洲标准',
  INTERNATIONAL: '国际标准',
  GOLD: '金牌标准',
};

export function isChampionModelStandardType(value: unknown): value is ChampionModelStandardType {
  return (
    typeof value === 'string' &&
    (CHAMPION_MODEL_STANDARD_TYPES as readonly string[]).includes(value)
  );
}

export const ERGOMETER_LEVELS = [
  { code: 'BASIC', label: '基础' },
  { code: 'YOUTH_3', label: '青少三级' },
  { code: 'YOUTH_2', label: '青少二级' },
  { code: 'YOUTH_1', label: '青少一级' },
  { code: 'PROVINCIAL', label: '省市' },
  { code: 'PROVINCIAL_EXCELLENT', label: '省优' },
  { code: 'NATIONAL_EXCELLENT', label: '国优' },
  { code: 'U23_INTERNATIONAL', label: 'U23' },
  { code: 'INTERNATIONAL_EXCELLENT', label: '国际' },
] as const;
