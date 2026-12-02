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
