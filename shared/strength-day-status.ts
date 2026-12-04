export const STRENGTH_DAY_STATUSES = [
  '在训',
  '休息日',
  '伤病限制',
  '康复训练',
  '缺席',
  '临时调整',
  '未安排训练',
  '训练数据未录入',
] as const;
export type StrengthDayStatusValue = typeof STRENGTH_DAY_STATUSES[number];

export function strengthDayStatusLabel(status?: string | null) {
  if (status == null) return '在训';
  return STRENGTH_DAY_STATUSES.find(option => option === status) ?? '非在训';
}

export type StrengthDayStatus = {
  date: string;
  status: StrengthDayStatusValue;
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
