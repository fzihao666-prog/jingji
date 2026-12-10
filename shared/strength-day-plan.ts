import type { StrengthContentAnalysisCategory } from './strength-training.ts';

export type StrengthPlannedSet = {
  id: string;
  plannedReps: number;
  plannedWeightKg: number;
};

export type StrengthPlannedAction = {
  id: string;
  name: string;
  category?: StrengthContentAnalysisCategory;
  sets: StrengthPlannedSet[];
};

export type StrengthDayPlan = {
  plannedDurationMin?: number | null;
  actualDurationMin?: number | null;
  actions: StrengthPlannedAction[];
  actual: StrengthActualSet[];
  version: number;
};

export const STRENGTH_DAY_ACTUAL_SOURCE = 'strength_day_actual';

export type StrengthActualSet = {
  id: string;
  actualReps: number | null;
  actualWeightKg: number | null;
};

export type StrengthDayPlanMissingAthlete = { name: string; rows: number[] };

export type StrengthDayPlanImportPreview = {
  teamId: number;
  plans: number;
  sets: number;
  missingAthletes?: StrengthDayPlanMissingAthlete[];
};

export type StrengthDayPlanImportResult =
  | { imported: number; sets: number; createdAthletes?: number }
  | { missingAthletes: StrengthDayPlanMissingAthlete[] };
