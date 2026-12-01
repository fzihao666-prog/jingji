import type { StrengthBodyPosition, StrengthTrainingCategory } from './strength-training.ts';

export const exerciseParameters = {
  sets: '组数',
  reps: '次数',
  load: '重量',
  durationMin: '时长（分钟）',
  distanceKm: '距离（公里）',
} as const;
export type ExerciseParameter = keyof typeof exerciseParameters;
export interface ExerciseDefinition {
  code: string;
  name: string;
  category: StrengthTrainingCategory;
  bodyPosition: StrengthBodyPosition;
  unit: string;
  parameters: ExerciseParameter[];
  active: boolean;
  aliases?: string[];
}
