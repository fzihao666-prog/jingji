export type OverviewPlanValues = {
  specialDurationMin: number | null;
  physicalDurationMin: number | null;
  specialLoadAu: number | null;
  physicalLoadKg: number | null;
};

export type OverviewPlan = {
  durationRows?: import('./plan-duration.js').DurationRow[];
  sessions?: import('./team-plan.js').TeamPlanSession[];
  days: Array<OverviewPlanValues & { date: string }>;
  summary: OverviewPlanValues & { totalDurationMin: number | null };
};
