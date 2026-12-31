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
  completionStatus?: StrengthCompletionStatus;
  actualNote?: string;
  actions: StrengthPlannedAction[];
  actual: StrengthActualSet[];
  version: number;
};

export const STRENGTH_COMPLETION_STATUSES = ['完成', '部分完成', '未参加'] as const;
export type StrengthCompletionStatus = typeof STRENGTH_COMPLETION_STATUSES[number];

export const STRENGTH_DAY_ACTUAL_SOURCE = 'strength_day_actual';

export type StrengthActualSet = {
  id: string;
  actualReps: number | null;
  actualWeightKg: number | null;
  /** 组级事实：完成时间(min) 与 RPE 决定组 SRPE，不依赖课次级 srpe。 */
  durationMin?: number | null;
  rpe?: number | null;
};

/** 旧记录仅修改次数或重量时保留整日时长，明确清空组时间时才清空合计。 */
export function strengthActualDuration(
  sets: readonly Pick<StrengthActualSet, 'id' | 'durationMin'>[],
  original: readonly Pick<StrengthActualSet, 'id' | 'durationMin'>[],
  originalMinutes: number | null
) {
  const measured = sets.flatMap((set) => (set.durationMin == null ? [] : [set.durationMin]));
  if (measured.length) return measured.reduce((sum, minutes) => sum + minutes, 0);
  const prior = new Map(original.map((set) => [set.id, set.durationMin ?? null]));
  return sets.some((set) => (set.durationMin ?? null) !== prior.get(set.id))
    ? null
    : originalMinutes;
}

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
