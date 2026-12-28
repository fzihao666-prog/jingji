export type ErgScore = {
  athleteId: number;
  time: number;
  rate: number | null;
  power: number | null;
  splits: (number | null)[];
  rates: (number | null)[];
};
export type ErgResult = ErgScore & { date: string; protocol: string; editable: boolean };
export type ErgQuery = { teamId: number | null; distance: number; from: string; to: string };
export const ergDistances = [2000, 5000, 6000] as const;
