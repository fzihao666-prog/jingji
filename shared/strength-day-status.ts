export const ATHLETE_TRAINING_STATUSES = ['在训', '集训', '休整', '离队'] as const;
export type AthleteTrainingStatus = typeof ATHLETE_TRAINING_STATUSES[number];

export type StrengthDayStatus = {
  date: string;
  status: AthleteTrainingStatus;
  hasPlan: boolean;
  actualComplete: boolean;
};
