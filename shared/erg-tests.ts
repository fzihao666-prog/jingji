export type ErgScore = {
  athleteId: number;
  time: number;
  rate: number | null;
  power: number | null;
  splits: (number | null)[];
  rates: (number | null)[];
};
export type ErgResult = ErgScore & { date: string; protocol: string; editable: boolean; source?: string };
export type ErgSource = 'manual' | 'training' | 'all';
export type ErgQuery = { teamId: number | null; distance: number; from: string; to: string; source?: ErgSource };
export const ergDistances = [2000, 5000, 6000] as const;
export type ErgResultInput = {
  distance: number;
  groupMetres?: number;
  elapsed?: number;
  averageHeartRate?: number;
  maxHeartRate?: number;
  hearts?: (number|null)[];
  powers?: (number|null)[];
  time: number;
  rate: number | null;
  power: number | null;
  splits: (number | null)[];
  rates: (number | null)[];
};

export function isErgSession(content: string, activityCode?: string | null): boolean {
  return content.includes('测功仪') || (activityCode ?? '').toLowerCase().includes('erg');
}

export function normalizeErgTime(value: string) {
  return value.replace(/[：；;]/g, ':');
}

export function parseErgTime(value: string): number | null {
  const text = value.trim();
  if (!text) return null;
  const parts = normalizeErgTime(text).split(':');
  if (!/^(?:\d+:)?\d+(?:\.\d+)?$/.test(parts.join(':'))) return null;
  if (parts.length === 2 && Number(parts[1]) >= 60) return null;
  const sec = parts.reduce((total, part) => total * 60 + Number(part), 0);
  return Number.isFinite(sec) && sec > 0 ? Number(sec.toFixed(2)) : null;
}
