export const ATHLETE_TRAINING_STATUSES = ['在训', '集训', '休整', '离队'] as const;
export type AthleteTrainingStatus = typeof ATHLETE_TRAINING_STATUSES[number];

export function strengthDayStatusLabel(status?: string | null) {
  return (status ?? '在训') === '在训' ? '在训' : '非在训';
}

export type StrengthDayStatus = {
  date: string;
  status: AthleteTrainingStatus;
  hasPlan: boolean;
  actualComplete: boolean;
};

export type StrengthTeamAttendance = {
  baseline: { expected: number; planned: number } | null;
  canSetBaseline: boolean;
};

export type StrengthPersonalAttendance = {
  dayStatus: '已参训' | '待完成' | '未参训';
  isRestDay: boolean;
  period: { planned: number; completed: number; incomplete: number; noTraining: number };
};

export type StrengthWorkbenchMember = {
  id: number;
  name: string;
  injuryStatus: 'observation' | 'restricted' | 'rehab' | 'suspended' | null;
  hasPhysicalSession: boolean;
};
