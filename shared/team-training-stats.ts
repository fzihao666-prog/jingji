export type TeamTrainingWaterGroup = 'water' | 'land';
export type TeamTrainingLessonGroup = 'main' | 'auxiliary';
export type TeamTrainingColumnMapping = {
  category: string;
  unit: string;
  waterGroup?: TeamTrainingWaterGroup;
  lessonGroup?: TeamTrainingLessonGroup;
};

export type TeamTrainingUnknownColumn = {
  key: string;
  label: string;
  category: string;
  unit: string;
};
export type TeamTrainingImportResult =
  | { status: 'mapping_required'; columns: TeamTrainingUnknownColumn[] }
  | {
      status: 'imported';
      planDate?: string;
      changedWeeks?: number;
      created: number;
      updated: number;
      unchanged: number;
      undatedRows: number;
      latestDate: string | null;
    };

export type TeamTrainingMeasure = {
  category: string;
  unit: string;
  value: number;
  waterGroup: TeamTrainingWaterGroup | null;
  lessonGroup: TeamTrainingLessonGroup | null;
};

export const TEAM_TRAINING_PERIODS = ['week', 'month', 'year','day'] as const;
export type TeamTrainingPeriod = (typeof TEAM_TRAINING_PERIODS)[number];
export type TeamTrainingBucket = {
  start: string;
  distance: number | null;
  minutes: number | null;
  water: number | null;
  slalomProxy: number | null;
  maxStrength: number | null;
  endurance: number | null;
  explosive: number | null;
  functionalCore: number | null;
};
export type TeamTrainingStatistics = {
  start: string;
  end: string;
  anchorDate: string;
  buckets: TeamTrainingBucket[];
  categories: TeamTrainingMeasure[];
  otherMeasures: (TeamTrainingMeasure & { date: string })[];
};

export type TeamTrainingBoardPoint = {
  start: string;
  minutes: number | null;
  distance: number | null;
};
export type TeamTrainingBoardDetail = {
  category: string;
  unit: string;
  total: number | null;
  values: Record<string, number>;
  waterGroup: TeamTrainingWaterGroup | null;
};
export type TeamTrainingBoardGroup = { name: string; value: number; percentage: number | null };
export type TeamTrainingBoard = {
  start: string;
  end: string;
  anchorDate: string;
  waterProject: boolean;
  totals: { minutes: number | null; distance: number | null };
  buckets: TeamTrainingBoardPoint[];
  lessonRatio: TeamTrainingBoardGroup[];
  waterRatio: TeamTrainingBoardGroup[];
  timeAnalysis: { title: string; total: number | null; points: TeamTrainingBoardGroup[] }[];
  details: TeamTrainingBoardDetail[];
};

export type TrainingAmount = { distanceKm: number | null; durationMin: number | null };
export type TrainingSource = TrainingAmount & { date: string; category: string };
export type TrainingPart = TrainingAmount & { period: string };
export type TrainingPreview = {
  status: 'preview';
  rows: TrainingSource[];
  snapshot: string;
  future: boolean;
  hasStats: boolean;
};
export type TrainingConfirmation = {
  mode: 'stats' | 'plans' | 'both';
  snapshot: string;
  allocations?: TrainingPart[][];
  reviewed?: boolean;
};
export type TrainingReview = {
  status: 'review';
  changes: { date: string; before: string; after: string; overrides: number }[];
};
export type TrainingUploadResult = TeamTrainingImportResult | TrainingPreview | TrainingReview;
