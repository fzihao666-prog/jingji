export type OverviewPlanValues = {
  specialDurationMin: number | null;
  physicalDurationMin: number | null;
  specialLoadAu: number | null;
  physicalLoadKg: number | null;
};

export type OverviewPlan = {
  days: Array<OverviewPlanValues & { date: string }>;
  summary: OverviewPlanValues & { totalDurationMin: number | null };
};
