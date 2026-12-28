import type { ImportStatistics } from '../shared/import-statistics';
import type { ProfilePhysiologyRecord } from '../shared/profile-physiology';
import type { AreaLevel, Role } from '../shared/access';
import type { ChampionModelStandardType } from '../shared/champion-model';
import type { Project } from '../shared/projects';
import type { StrengthMetricValues } from '../shared/strength-model';
import type {
  StrengthBodyPosition,
  StrengthIntensityZone,
  StrengthTrainingCategory,
  StrengthTrainingEnvironment,
} from '../shared/strength-training';

export type { AreaLevel, ChampionModelStandardType, Project, Role };
export type TrainingStatus = 'normal' | 'attention' | 'alert' | 'rest' | 'missing';

import type { CoachCategory } from '../shared/coach-categories';

export type User = {
  id: number;
  username: string;
  displayName: string;
  role: Role;
  coachCategories?: CoachCategory[];
  athleteId: number | null;
};

export type ProjectTeam = {
  id: number;
  project: Project;
  name: string;
  athleteCount: number;
  canRename?: boolean;
  canDelete?: boolean;
};

export type TrainingBreakdown = {
  waterMinutes: number;
  ergMinutes: number;
  landMinutes: {
    functional: number;
    endurance: number;
    maxStrength: number;
    speedStrength: number;
    recovery: number;
    running: number;
    other: number;
  };
  waterDistanceByZone: Record<'U3' | 'U2' | 'U1' | 'AT' | 'TPT' | 'AN' | 'ATP', number>;
  waterTimeByZone: Record<'U3' | 'U2' | 'U1' | 'AT' | 'TPT' | 'AN' | 'ATP', number>;
  ergDistanceByZone: Record<'U3' | 'U2' | 'U1' | 'AT' | 'TPT' | 'AN' | 'ATP', number>;
};

export type Athlete = {
  id: number;
  athleteNumber?: string;
  teamId?: number | null;
  name: string;
  project: string;
  team: string;
  gender: string;
  region: string;
  province: string;
  city: string;
  county: string;
  coaches: string;
  headCoaches?: string;
  photoUrl: string;
  birthDate: string | null;
  birthMonth?: string | null;
  profileStatus: 'incomplete' | 'complete';
  source: string;
  hasAccount: number;
  heightCm: number | null;
  weightKg: number | null;
  bodyFatPct: number | null;
  skeletalMuscleKg: number | null;
  muscleMassKg: number | null;
  upperLimbMuscleKg: number | null;
  lowerLimbMuscleKg: number | null;
  trunkMuscleKg: number | null;
  subcutaneousFatMm: number | null;
  tricepsSkinfoldMm: number | null;
  abdominalSkinfoldMm: number | null;
  thighSkinfoldMm: number | null;
  calfSkinfoldMm: number | null;
  visceralFatLevel: number | null;
  basalMetabolismKcal: number | null;
  totalBodyWaterKg: number | null;
  ecwTbwRatio: number | null;
  phaseAngleDeg: number | null;
  visceralFatAreaCm2: number | null;
  leftArmLeanKg: number | null;
  rightArmLeanKg: number | null;
  trunkLeanKg: number | null;
  leftLegLeanKg: number | null;
  rightLegLeanKg: number | null;
  bodyMeasurementDate: string | null;
  bodyMeasurementNote: string;
  ethnicity: string;
  phone: string;
  bloodType: string;
  emergencyContact: string;
  emergencyPhone: string;
  education: string;
  technicalLevel: string;
  athletePosition: string;
  healthStatus: string;
  bestResult: string;
  eventItem?: string;
  representativeUnit?: string;
  trainingStartYear?: number | null;
  trainingStartMonth?: string | null;
  trainingYears?: number | null;
  bestResultEvent?: string;
  bestResultDate?: string;
  nativePlace: string;
  homeAddress: string;
  athleteStatus: string;
  startSportDate: string;
  trainingVenue: string;
  currentEvent: string;
  trainingPhase: string;
  campPeriod: string;
  originPlace: string;
  originUnit: string;
  originCoach: string;
  specialties: string;
  notes: string;
  createdAt: string;
  coachUsers?: Array<{ id: number; displayName: string }>;
};

export type TrainingPlanWeekEntry = {
  sets: string;
  reps: string;
  percentage: number | null;
  actualCompleted: string;
  arrangement?: string;
};

export type TrainingPlanLine = {
  id: string;
  weeks: Record<string, TrainingPlanWeekEntry>;
};

export type TrainingPlanExercise = {
  exerciseCode?: string;
  id: string;
  name: string;
  maxWeight: number | null;
  unitNote: string;
  category?: StrengthTrainingCategory;
  bodyPosition?: StrengthBodyPosition;
  targetIntensity?: number | null;
  estimatedMinutes?: number | null;
  lines: TrainingPlanLine[];
};

export type TrainingPlanData = {
  startDate: string;
  endDate: string;
  title: string;
  scheduleLabel: string;
  bodyWeight: number | null;
  age: number | null;
  exercises: TrainingPlanExercise[];
  weekKeys?: string[];
  weekLabels?: Record<string, string>;
  sourceType?: 'ai_import' | 'ai_generated';
  summary?: string;
  durationWeeks?: number | null;
  weeklyPlans?: Array<Record<string, unknown>>;
  confidence?: number | null;
  warnings?: string[];
  unmappedContent?: string[];
};

export type TrainingPlan = {
  id: number;
  athleteId: number;
  athleteName: string;
  project: string;
  team: string;
  photoUrl: string;
  data: TrainingPlanData;
  updatedAt: string;
  updatedBy: string;
};

export type StrengthResultSet = {
  id: number;
  exerciseName: string;
  setIndex: number;
  targetReps: number | null;
  actualReps: number;
  actualWeightKg: number;
  plannedWeightKg: number | null;
  trainingCategory: StrengthTrainingCategory;
  bodyPosition: StrengthBodyPosition;
  trainingEnvironment: StrengthTrainingEnvironment;
  durationMin: number;
  distanceKm: number;
  intensityPercent: number | null;
  intensityZone: StrengthIntensityZone;
  rpe: number | null;
  completed: boolean;
  note: string;
  importBatchId: string;
  confidence: number | null;
};

export type StrengthTrainingSession = {
  id: number;
  trainingDate: string;
  sessionOrder: number;
  sessionLabel: string;
  rpe: number | null;
  volume: number;
  durationMin: number;
  durationReported?: boolean;
  distanceKm: number;
  trainingType: string;
  structureType: string;
  intensityZone: StrengthIntensityZone;
  srpe: number | null;
  source: string;
  sourceFilename: string;
  modelUsed: string;
  importedAt: string;
  sets: StrengthResultSet[];
};

export type StrengthImportRow = {
  rowNumber: number;
  athleteId: number | null;
  athleteName: string;
  matchedAthleteName: string;
  team: string;
  trainingDate: string;
  sessionLabel: string;
  trainingCategory: StrengthTrainingCategory;
  bodyPosition: StrengthBodyPosition;
  trainingEnvironment: StrengthTrainingEnvironment;
  exerciseName: string;
  setIndex: number;
  targetReps: number | null;
  actualReps: number | null;
  actualWeightKg: number | null;
  plannedWeightKg: number | null;
  durationMin: number;
  distanceKm: number;
  intensityPercent: number | null;
  intensityZone: StrengthIntensityZone;
  rpe: number | null;
  completed: boolean;
  note: string;
  confidence: number | null;
  originalText: string;
  duplicate: boolean;
  errors: string[];
  warnings: string[];
};

export type StrengthImportPreview = {
  token: string;
  filename: string;
  modelUsed: string;
  total: number;
  valid: number;
  invalid: number;
  duplicate: number;
  rows: StrengthImportRow[];
};

export type DataImportQuality = 'valid' | 'warning' | 'error' | 'skipped';
export type DataImportResolution = '' | 'skip' | 'update';
export type DataImportItemType =
  | 'athlete_profile'
  | 'wellness'
  | 'training_session'
  | 'training_set'
  | 'test_measurement'
  | 'body_measurement'
  | 'injury_record'
  | 'competitive_state'
  | 'scoring_rule'
  | 'invalid_row';

export type DataImportConflictField = {
  field: string;
  label: string;
  oldValue: string;
  newValue: string;
  overwrites: boolean;
};

export type DataImportConflict = {
  exists: boolean;
  entityType: string;
  entityId: number | null;
  identical: boolean;
  fields: DataImportConflictField[];
};

export type DataImportItem = {
  id: number;
  batchId: string;
  itemType: DataImportItemType;
  athleteId: number | null;
  rawAthleteName: string;
  athleteName: string;
  athleteProject: string;
  athleteTeam: string;
  eventDate: string;
  sessionLabel: string;
  testType: string;
  metricCode: string;
  metricLabel: string;
  standardProjectName?: string;
  side: 'left' | 'right' | 'bilateral' | 'center';
  valueNum: number | null;
  unit: string;
  exerciseName: string;
  setIndex: number;
  targetReps: number | null;
  actualReps: number | null;
  actualWeightKg: number | null;
  intensityPercent: number | null;
  payload: Record<string, unknown>;
  sourceSheet: string;
  sourceAddress: string;
  rawValue: string;
  quality: DataImportQuality;
  messages: string[];
  businessKey: string;
  resolution: DataImportResolution;
  conflict: DataImportConflict | null;
  committedEntityType: string;
  committedEntityId: number | null;
};

export type DataImportPersonSuggestion = {
  id: number;
  name: string;
  team: string;
  gender: string;
  birthDate: string;
};

export type DataImportAthleteCandidate = {
  id: number;
  batchId: string;
  normalizedName: string;
  name: string;
  project: string;
  team: string;
  gender: string;
  region: string;
  city: string;
  county: string;
  status: 'pending' | 'matched' | 'created';
  matchedAthleteId: number | null;
  createdAthleteId: number | null;
  suggested: DataImportPersonSuggestion[];
  confirmed: boolean;
  excluded: boolean;
  sourceSheet: string;
  messages: string[];
};

export type DataImportBatch = {
  id: string;
  revision: number;
  filename: string;
  project: string;
  status: 'reviewing' | 'committed' | 'failed' | 'rolled_back';
  parserVersion: string;
  sheetCount: number;
  itemCount: number;
  validCount: number;
  warningCount: number;
  errorCount: number;
  importedCount: number;
  skippedCount: number;
  createdAt: string;
  committedAt: string | null;
  summary: {
    recognizedSheets: Array<{ name: string; type: string; items: number; note: string }>;
    ignoredSheets: Array<{ name: string; reason: string }>;
    unfilledRows?: number;
    receipt?: ImportStatistics;
    duplicateFile?: boolean;
    team?: string;
    teamId?: number;
    testTemplateId?: string;
  };
  counts: {
    newCount: number;
    duplicateCount: number;
    overwriteCount: number;
    invalidCount: number;
    personMatched: number;
    personPending: number;
    personAmbiguous: number;
  };
  athleteCandidates: DataImportAthleteCandidate[];
  items: DataImportItem[];
};

export type DataImportBatchSummary = Omit<
  DataImportBatch,
  'revision' | 'sheetCount' | 'summary' | 'items' | 'counts' | 'athleteCandidates'
> & { importerName: string };

export type InjuryStatus = 'healthy' | 'observation' | 'restricted' | 'rehab' | 'suspended';

export type InjuryRecord = {
  id: number;
  athleteId: number;
  recordType: 'formal' | 'feedback';
  injuryName: string;
  bodyPart: string;
  side: 'left' | 'right' | 'bilateral' | 'center' | 'unspecified';
  status: InjuryStatus;
  painScore: number | null;
  onsetDate: string;
  restrictions: string;
  rehabPlan: string;
  reviewDate: string;
  note: string;
  createdBy: string;
  creatorRole: Role;
  createdAt: string;
};

export type PainTrendPoint = { date: string; painScore: number; recordType: string };
export type PainTrendPart = {
  bodyPart: string;
  latestPainScore: number;
  latestStatus: string;
  latestRecordAt: string;
  series: PainTrendPoint[];
};
export type PainTrend = {
  athleteId: number;
  days: number;
  startDate: string;
  endDate: string;
  parts: PainTrendPart[];
};

export type InjuryRtpWorkflow = {
  injuryRecordId: number;
  stage: 'initial' | 'rehab' | 'function' | 'sport' | 'rtp';
  stageGoal: string;
  painReviewed: boolean;
  trainingRestrictionReviewed: boolean;
  strengthTestReviewed: boolean;
  specialTestReviewed: boolean;
  rehabConfirmed: boolean;
  conditioningConfirmed: boolean;
  headCoachConfirmed: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
};

export type InjuryFeedback = {
  id: number;
  athleteId: number;
  athleteName: string;
  recordType: 'feedback';
  injuryName: string;
  bodyPart: string;
  side: InjuryRecord['side'];
  status: InjuryStatus;
  painScore: number | null;
  onsetDate: string;
  reviewDate: string;
  restrictions: string;
  createdAt: string;
  workflowStatus: 'pending';
};

export type SpecialTestResult = {
  id: number;
  rank: number;
  crewName: string;
  memberAthleteIds: number[];
  memberNames: string[];
  previousBestMs: number | null;
  attemptsMs: number[];
  averageMs: number;
  bestMs: number;
  deltaPreviousMs: number | null;
  gapLeaderMs: number;
};

export type SpecialTestEvent = {
  id: number;
  project: Project;
  testDate: string;
  distanceM: number;
  boatClass: string;
  genderGroup: string;
  session: string;
  windConditions: string;
  location: string;
  note: string;
  dataSource?: string;
  dataQuality?: 'valid' | 'unverified';
  results: SpecialTestResult[];
};

export type SpecialTestImportRow = {
  rowNumber: number;
  testDate: string;
  project: Project | '';
  distanceM: number;
  boatClass: string;
  genderGroup: string;
  crewName: string;
  memberNames: string[];
  session: string;
  windConditions: string;
  location: string;
  note: string;
  previousBestMs: number | null;
  attemptsMs: number[];
  averageMs: number;
  bestMs: number;
  errors: string[];
  warnings: string[];
};

export type SpecialTestImportPreview = {
  importId: string;
  fileName: string;
  total: number;
  valid: number;
  invalid: number;
  warningCount: number;
  rows: SpecialTestImportRow[];
};

export type TrainingRecord = {
  projectCode?: string | null;
  projectStatus?: string;
  activityCode?: string | null;
  trainingCategory?: string | null;
  intensitySystem?: string | null;
  cadenceRpm?: number | null;
  id: number;
  athleteId: number;
  athleteName: string;
  project: string;
  team: string;
  region: string;
  province: string;
  city: string;
  county: string;
  date: string;
  trainingType: string;
  structureType: string;
  intensityZone: string;
  content: string;
  durationMin: number;
  distanceKm: number;
  durationReported: boolean;
  distanceReported: boolean;
  rpe: number | null;
  srpe: number | null;
  smvl: number;
  morningPulse: number | null;
  weightKg: number | null;
  sleepHours: number | null;
  fatigueIndex: number | null;
  averageHeartRate?: number | null;
  maxHeartRate?: number | null;
  averagePowerW?: number | null;
  strokeRateSpm?: number | null;
  status: TrainingStatus;
  coachNote: string;
  trainingBreakdown: TrainingBreakdown;
  updatedAt: string;
  updatedBy: string;
};

export type RegistrationRequest = {
  id: number;
  username: string;
  displayName: string;
  requestedRole: 'ATL' | 'SCC';
  coachCategory: CoachCategory | null;
  project: string | null;
  team: string | null;
  gender: string | null;
  birthDate: string | null;
  nativePlace: string | null;
  phone: string | null;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  reviewedAt: string | null;
  teamVerification?: 'pending' | 'verified' | null;
};

export type AreaPermission = {
  areaLevel: AreaLevel;
  province: string;
  city: string;
  county: string;
};

export type TeamPermission = {
  project: string;
  team: string;
};

export type AccessAccount = {
  id: number;
  username: string;
  displayName: string;
  role: Role;
  roleLabel: string;
  roleLevel: number;
  athleteId: number | null;
  active: number;
  parentUserId: number | null;
  parentName: string | null;
  accountCode: string;
  standardName: string;
  areaPending?: boolean;
  areas: AreaPermission[];
  projects: string[];
  teams: TeamPermission[];
};

export type AccessPayload = {
  current: AccessAccount;
  accounts: AccessAccount[];
  possibleParents: Array<{ id: number; displayName: string; role: Role; roleLabel: string }>;
  meta: {
    roles: Record<Role, { code: Role; label: string; level: number; scope: string }>;
    hierarchy: Role[][];
    areaLevels: Record<AreaLevel, { label: string; rank: number }>;
    provinces: string[];
    projects: string[];
  };
};

export type AuditLog = {
  id: number;
  action: string;
  entityType: string;
  entityId: number | null;
  detail: string | null;
  createdAt: string;
  actorId: number;
  actorName: string;
  actorUsername: string;
};

export type StrengthTest = {
  protocol?: string;
  protocolVersion?: string;
  contextKey?: string;
  attemptOrder?: number;
  id: number;
  athleteId: number;
  testDate: string;
  metrics: StrengthMetricValues;
  targets: StrengthMetricValues;
  /** 指标字典中新增的指标（不在固定清单内），按指标编码读写。 */
  extraMetrics?: Record<string, { value: number; target: number | null }>;
  notes: string;
  updatedAt: string;
  updatedBy: string;
};

export type OverviewMeasurement = {
  code: string;
  label: string;
  domain: string;
  value: number | null;
  target: number | null;
  previous: number | null;
  changePct: number | null;
  unit: string;
  quality: 'valid' | 'partial' | 'insufficient' | 'outlier' | 'estimated';
  source: string;
  sampleCount: number;
  isDemo: boolean;
};

export type ChampionBenchmarkRow = {
  code: string;
  label: string;
  domain: string;
  unit: string;
  direction: 'higher_better' | 'lower_better' | 'neutral';
  value: number | null;
  previous: number | null;
  targetMin: number | null;
  targetMax: number | null;
  eliteMean: number | null;
  percent: number | null;
  score: number | null;
  gap: number | null;
  standardDistance: number | null;
  eliteGapPct: number | null;
  priorityIndex: number | null;
  status: 'elite' | 'near' | 'develop' | 'missing';
  weight: number;
  rationale: string;
  sourceNote: string;
  testDate: string | null;
};

export type ChampionBenchmarkDimension = {
  key: string;
  label: string;
  current: number | null;
  champion: number;
  gap: number | null;
  priorityIndex: number | null;
  comparable: number;
  achieved: number;
};

export type ChampionBenchmarkPayload = {
  athleteId: number;
  athleteName: string;
  project: string;
  gender: string;
  modelVersion: string;
  rows: ChampionBenchmarkRow[];
  dimensions: ChampionBenchmarkDimension[];
  summary: {
    score: number | null;
    averageStandardDistance: number | null;
    topPriorityIndex: number | null;
    achieved: number;
    comparable: number;
    primaryGap: string;
    source: string;
  };
};

export type SpecialChampionModelEvent = {
  eventCode: string;
  eventName: string;
  country: string | null;
  bestPerformance: string | null;
  pace: string | null;
  competition: string | null;
  location: string | null;
};
//冠军模型

export const ERGOMETER_LEVELS = [
  'BASIC',
  'YOUTH_3',
  'YOUTH_2',
  'YOUTH_1',
  'PROVINCIAL',
  'PROVINCIAL_EXCELLENT',
  'NATIONAL_EXCELLENT',
  'U23_INTERNATIONAL',
  'INTERNATIONAL_EXCELLENT',
] as const;

export const ERGOMETER_LEVEL_LABELS = {
  BASIC: '基础入门',
  YOUTH_3: '青少年三级',
  YOUTH_2: '青少年二级',
  YOUTH_1: '青少年一级',
  PROVINCIAL: '省市标准',
  PROVINCIAL_EXCELLENT: '省市优秀',
  NATIONAL_EXCELLENT: '全国优秀',
  U23_INTERNATIONAL: 'U23国际',
  INTERNATIONAL_EXCELLENT: '国际优秀',
} as const;

export const ERGOMETER_GENDERS = ['MALE', 'FEMALE'] as const;

export const ERGOMETER_TEST_TYPES = ['2000M', '5000M', '30MIN_20SPM'] as const;

export const ERGOMETER_GENDER_LABELS = {
  MALE: '男子',
  FEMALE: '女子',
} as const;

export const ERGOMETER_TEST_TYPE_LABELS = {
  '2000M': '2000m',
  '5000M': '5000m',
  '30MIN_20SPM': '30分钟（20桨）',
} as const;

export type SpecialChampionModelPayload = {
  project: Project;
  events: SpecialChampionModelEvent[];
};

export type ErgometerChampionModelRow = {
  bodyWeightKg: number;
  levelCode: string;
  standardValue: string;
  sortOrder: number;
};

export type ErgometerChampionModelPayload = {
  project: Project;
  gender: 'MALE' | 'FEMALE';
  testType: '2000M' | '5000M' | '30MIN_20SPM';
  rows: ErgometerChampionModelRow[];
};

export type CompetitiveStateLevel = 'peak' | 'good' | 'build' | 'adjust';

export type BodyCompositionRecord = {
  measurementDate: string;
  heightCm: number | null;
  weightKg: number | null;
  bodyFatPct: number | null;
  skeletalMuscleKg: number | null;
  muscleMassKg: number | null;
  upperLimbMuscleKg: number | null;
  lowerLimbMuscleKg: number | null;
  trunkMuscleKg: number | null;
  subcutaneousFatMm: number | null;
  tricepsSkinfoldMm: number | null;
  abdominalSkinfoldMm: number | null;
  thighSkinfoldMm: number | null;
  calfSkinfoldMm: number | null;
  visceralFatLevel: number | null;
  basalMetabolismKcal: number | null;
  totalBodyWaterKg: number | null;
  ecwTbwRatio: number | null;
  phaseAngleDeg: number | null;
  visceralFatAreaCm2: number | null;
  leftArmLeanKg: number | null;
  rightArmLeanKg: number | null;
  trunkLeanKg: number | null;
  leftLegLeanKg: number | null;
  rightLegLeanKg: number | null;
  note: string;
};

export type WellnessTrendPoint = {
  date: string;
  personalValue: number | null;
  teamMean: number | null;
  teamSampleCount: number | null;
  hasPersonalValue: boolean;
};

export type WellnessTrend = {
  key: 'rpe' | 'sleepHours' | 'morningPulse' | 'weightKg' | 'fatigue';
  label: string;
  unit: string;
  points: WellnessTrendPoint[];
};
export type WellnessTrendsPayload = { trends: WellnessTrend[] };

export type AerobicEnduranceMetric = {
  code: string;
  label: string;
  unit: string;
  personalValue: number;
  teamMean: number | null;
  difference: number | null;
  teamSampleCount: number | null;
  measurementDate: string;
  unavailableReason: string | null;
};

export type AerobicEndurancePayload = {
  metrics: AerobicEnduranceMetric[];
  trend: {
    code: string;
    label: string;
    unit: string;
    points: Array<{ date: string; value: number }>;
  } | null;
  latestTest: {
    testType: string;
    testDate: string;
    label: string;
    value: number;
    unit: string;
  } | null;
};

export type ProfileComparisonItem = {
  key: string;
  label: string;
  unit: string;
  personalValue: number | null;
  teamMean: number | null;
  difference: number | null;
  teamSampleCount: number | null;
  dateLabel: string | null;
  unavailableReason: string | null;
};

export type ProfileComparisonPayload = {
  scope: {
    athleteId: number;
    teamId: number | null;
    project: string;
    from: string;
    to: string;
    athleteCount: number;
  };
  items: ProfileComparisonItem[];
  teamSessionCount: number;
};

export type TrainingStatusMetric = {
  key: 'duration' | 'load' | 'sessionCount' | 'distance' | 'intensity';
  label: string;
  unit: string;
  personalValue: number | null;
  teamMean: number | null;
  difference: number | null;
  differencePercent: number | null;
  teamSampleCount: number | null;
};

export type TrainingStatusTrendPoint = {
  date: string;
  personalValue: number | null;
  teamMean: number | null;
  teamSampleCount: number | null;
};

export type TrainingStatusCard = {
  kind: 'physical' | 'special';
  title: string;
  metrics: TrainingStatusMetric[];
  trend: {
    label: string;
    unit: string;
    points: TrainingStatusTrendPoint[];
  };
};

export type ProfileTrainingStatusPayload = {
  scope: ProfileComparisonPayload['scope'];
  cards: TrainingStatusCard[];
};

export type OverviewAthleteProfile = {
  athleteId: number;
  athleteName: string;
  project: string;
  team: string;
  gender: string;
  athletePosition: string;
  bestResult: string;
  technicalLevel: string | null;
  currentEvent: string | null;
  originUnit: string;
  province: string;
  city: string;
  county: string;
  originSource: string;
  originIsDemo: boolean;
  birthDate: string | null;
  birthMonth?: string | null;
  startSportDate: string | null;
  trainingStartMonth?: string | null;
  age: number | null;
  recordedAnthropometrics?: {
    height: { date: string; value: number } | null;
    weight: { date: string; value: number } | null;
  };
  bodyMeasurementDate: string | null;
  heightCm: number | null;
  weightKg: number | null;
  heightMeasurementDate?: string | null;
  previousWeightKg: number | null;
  bodyFatPct: number | null;
  skeletalMuscleKg: number | null;
  muscleMassKg: number | null;
  upperLimbMuscleKg: number | null;
  lowerLimbMuscleKg: number | null;
  trunkMuscleKg: number | null;
  subcutaneousFatMm: number | null;
  tricepsSkinfoldMm: number | null;
  abdominalSkinfoldMm: number | null;
  thighSkinfoldMm: number | null;
  calfSkinfoldMm: number | null;
  visceralFatLevel: number | null;
  basalMetabolismKcal: number | null;
  totalBodyWaterKg: number | null;
  ecwTbwRatio: number | null;
  phaseAngleDeg: number | null;
  visceralFatAreaCm2: number | null;
  leftArmLeanKg: number | null;
  rightArmLeanKg: number | null;
  trunkLeanKg: number | null;
  leftLegLeanKg: number | null;
  rightLegLeanKg: number | null;
  bodyMeasurementNote: string;
  bodyCompositionHistory: BodyCompositionRecord[];
  competitiveAssessmentDate: string | null;
  competitiveScore: number | null;
  previousCompetitiveScore: number | null;
  competitiveLevel: CompetitiveStateLevel | null;
  competitiveDimensions: {
    endurance: number | null;
    power: number | null;
    technique: number | null;
    loadAdaptation: number | null;
    recovery: number | null;
    competition: number | null;
  };
  source: string;
  isDemo: boolean;
};

export type OverviewPayload = {
  plan?: import('../shared/overview-plan').OverviewPlan;
  records: TrainingRecord[];
  physiologyHeatmap: {
    metrics: Array<{
      code: string;
      label: string;
      unit: string;
      direction: 'higher' | 'lower';
      thresholds: [number, number, number];
      baseline: number;
      days: Array<{
        date: string;
        status: 'NORMAL' | 'FLUCTUATION' | 'ATTENTION' | 'ABNORMAL' | 'MISSING';
        median: number | null;
        sampleCount: number;
        normal: number;
        fluctuation: number;
        attention: number;
        abnormal: number;
        abnormalRateChange: number | null;
        isEstimated: boolean;
      }>;
      trend: Array<{ date: string; value: number; status: string }>;
      waveform: {
        previous: { date: string; average: number; values: Array<{ athleteId: number; athleteName: string; value: number }> };
        current: { date: string; average: number; values: Array<{ athleteId: number; athleteName: string; value: number }> };
        isSimulated: boolean;
      } | null;
      summary: {
        latest: { date: string; value: number; status: string } | null;
        trendDirection: 'up' | 'down' | 'stable';
        minValue: number | null;
        maxValue: number | null;
        avgValue: number | null;
        dataDays: number;
      };
    }>;
  };
  trainingVolume: {
    days: Array<{
      date: string;
      durationMin: number | null;
      distanceKm: number | null;
      sessionCount: number;
    }>;
    totalDurationMin: number | null;
    totalDistanceKm: number | null;
    averageDurationMin: number | null;
    averageDistanceKm: number | null;
    durationDayCount: number;
    distanceDayCount: number;
  };
  trainingAnalytics: {
    summary: {
      totalDurationMin: number | null;
      testDurationMin: number | null;
      recoveryDurationMin: number | null;
      specialDurationMin: number | null;
      specialDistanceKm: number | null;
      specialLoad: number | null;
      specialSessionCount: number;
      physicalDurationMin: number | null;
      physicalLoad: number | null;
      physicalSessionCount: number;
      rpeAverage: number | null;
      rpeHighest: number | null;
      rpeLowest: number | null;
    };
    days: Array<{
      date: string;
      physicalDurationMin: number | null;
      physicalLoad: number | null;
      specialLoad: number | null;
      specialDurationMin: number | null;
      specialDistanceKm: number | null;
      recoveryDurationMin?: number | null;
      totalDurationMin?: number | null;
      averageRpe: number | null;
      stdRpe: number | null;
      lowerRpe: number | null;
      upperRpe: number | null;
      rpeCount: number;
      morningPulse: number | null;
      averageHeartRate: number | null;
    }>;
  };
  intensityDistribution: Array<{
    zone: string;
    durationMin: number;
    sessionCount: number;
    percentage: number;
  }>;
  trainingLoadRatio: {
    specialLoad: number;
    physicalLoad: number;
    recoveryLoad: number;
    totalLoad: number;
    specialPercentage: number;
    physicalPercentage: number;
    recoveryPercentage: number;
  };
  strengthTests: StrengthTest[];
  measurements: OverviewMeasurement[];
  physiologyRecords?: ProfilePhysiologyRecord[];
  profiles: OverviewAthleteProfile[];
  injuries: Array<{
    athleteId: number;
    athleteName: string;
    recordType: InjuryRecord['recordType'];
    injuryName: string;
    bodyPart: string;
    side: 'left' | 'right' | 'bilateral' | 'center' | 'unspecified';
    status: 'healthy' | 'observation' | 'restricted' | 'rehab' | 'suspended';
    painScore: number | null;
    onsetDate: string;
    reviewDate: string;
    restrictions: string;
    createdAt: string;
    isDemo: boolean;
  }>;
  pendingFeedback: InjuryFeedback[];
  meta: {
    project: string;
    from: string;
    to: string;
    period: 'day' | 'week' | 'month' | null;
    athleteCount: number;
    sessionCount: number;
    wellnessDays: number;
    testCount: number;
    coverage: number;
    containsDemoData: boolean;
    sources: string[];
    scope: 'individual' | 'team';
    generatedAt: string;
  };
};
