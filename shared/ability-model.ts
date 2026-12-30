import type { Project } from './projects.js';
import { radarMetricAliases } from './athlete-radar-model.js';
export function ergometerType(code: string) {
  if (radarMetricAliases.rowing_erg_2000_time?.some(alias => alias === code)) return '2000M';
  if (radarMetricAliases.rowing_erg_5000_time?.some(alias => alias === code)) return '5000M';
  if (radarMetricAliases.rowing_erg_30min_20spm_split?.some(alias => alias === code)) return '30MIN_20SPM';
}
import type { ERGOMETER_LEVELS } from './champion-model.js';
export type ErgLevel = (typeof ERGOMETER_LEVELS)[number]['code'];
export type AbilityStandard = {
  label: string;
  value: number | null;
  unit: string;
  source?: string;
  physicalId?: number;
  physicalGroup?: string;
  physicalKey?: (typeof import('./physical-champion.js').PHYSICAL_CHAMPION_DIMENSIONS)[number]['key'];
  physicalCode?: string;
  revision?: number;
  scope?: string;
  token?: string;
  /** 该指标无法维护冠军标准时的原因；前端据此禁用输入并说明，避免能填却存不上。 */
  unsupported?: string;
  /** 原因分类，供前端决定提供哪种补救入口（例如换用有成绩方向的同名指标）。 */
  unsupportedCode?: 'model_kind' | 'direction' | 'target' | 'auto' | 'gender';
};
import type {
  TestMeasurementSide,
  TestTemplateField,
  TestTemplateMetric,
  TestTrialMode,
} from './test-template.js';

export type AbilityMetricInput = TestTemplateField & {
  side: TestMeasurementSide;
  target: number | null;
  basisMode?: 'system' | 'team';
};

export const abilityMetricKey = ({ code, projectId, side }: Omit<AbilityMetricInput, 'target'>) =>
  JSON.stringify([code, projectId ?? '', side]);

export type AbilityMeasurement = Pick<
  TestTemplateMetric,
  'label' | 'unit' | 'protocol' | 'protocolVersion' | 'testType' | 'direction'
> & {
  testContext: string;
  legacySpecial?: boolean;
  trialMode: TestTrialMode;
  allowsTarget: boolean;
};

export function abilityMeasurementKey(measurement: AbilityMeasurement) {
  const {
    unit,
    protocol,
    protocolVersion,
    testType,
    testContext,
    trialMode,
    direction,
    allowsTarget,
  } = measurement;
  return JSON.stringify([
    unit,
    protocol,
    protocolVersion,
    testType,
    testContext,
    trialMode,
    direction,
    allowsTarget,
  ]);
}

export const legacyAbilityMeasurementKey = 'legacy';

export type AbilityStoredMetric = AbilityMetricInput & { measurement?: AbilityMeasurement };
export type AbilityDraftMetric = AbilityMetricInput & {
  savedMeasurementKey?: string;
  catalogMeasurementKey?: string;
  /** 仅提交已改动的队伍冠军值，不存入模型维度或评分签名。 */
  standard?: number;
  expectedRevision?: number;
  standardToken?: string;
};

export const abilityKindLabels = { fitness: '体能', special: '专项' } as const;
export type AbilityKind = keyof typeof abilityKindLabels;

export function abilityMetricKind(testType: string): AbilityKind | undefined {
  if (testType === '专项测试') return 'special';
  if (testType === '体能测试' || testType === '力量素质测试') return 'fitness';
}

export type AbilityModelScope = {
  gender?: '男' | '女' | null;
  event?: string | null;
};

export type AbilityModelInput<Metric = AbilityStoredMetric> = AbilityModelScope & {
  kind?: AbilityKind;
  ergLevel?: ErgLevel;
  name: string;
  dimensions: Array<{ name: string; metrics: Metric[] }>;
};

export type AbilityModel = AbilityModelInput & { id: string; revision: number };
export type AbilityModelCopyInput = AbilityModelScope & {
  teamId: number;
  revision: number;
  name: string;
};

export type AbilityStandardChange = {
  dimension: number;
  metric: number;
  token: string;
  expectedRevision: number;
  value: number;
};
export type AbilityStandardsInput = {
  teamId: number;
  revision: number;
  values: AbilityStandardChange[];
};
export type AbilityModelDraft = AbilityModelInput<AbilityDraftMetric> & {
  additions?: AbilityMetricAddition[];
  id?: string;
  revision?: number;
};

export type AbilityMetricAddition = {
  code: string;
  label: string;
  unit: string;
  direction: 'higher_better' | 'lower_better';
  standard?: number;
};

export const defaultAbilityModelName = '默认八维能力模型';

export const defaultAbilityDimensions = [
  { name: '体脂率', codes: ['body_fat_pct'] },
  { name: '纵跳摸高', codes: ['vertical_jump_cm'] },
  { name: '无氧能力', codes: ['wingate_peak_power_wkg', 'anaerobic_power_wkg'] },
  { name: '速度', codes: ['sprint_200_sec', 'boat_speed_mps'] },
  { name: '有氧能力', codes: ['vo2max_ml_kg_min'] },
  { name: '最大力量', codes: ['squat_kg'] },
  { name: '核心稳定', codes: ['front_plank_sec'] },
  { name: '力量耐力', codes: ['pull_ups_reps'] },
] as const;

export type AbilityMetricOption = TestTemplateMetric & {
  allowsTarget: boolean;
  measurement: AbilityMeasurement;
};

export type AbilityMetricStatus =
  'scored' | 'unmeasured' | 'no_reference' | 'check_configuration' | 'unscorable';

export type AbilityResult = {
  dimensions: Array<{
    name: string;
    score: number | null;
    validCount: number;
    metrics: Array<
      AbilityMetricInput & {
        label: string;
        unit: string;
        protocol: string;
        date: string | null;
        value: number | null;
        score: number | null;
        status: AbilityMetricStatus;
        basis: string | null;
        basisSource: 'system' | 'team' | null;
        reference: number | null;
        referenceUnit: string;
        standard?: AbilityStandard;
        evaluatedValue: number | null;
        method: 'higher_better' | 'lower_better' | 'threshold' | null;
      }
    >;
  }>;
  beforeDimensions: AbilityResult['dimensions'];
  scoreDates?: { current: string; previous?: string };
};

export type AbilityEntryField = {
  key: string;
  label: string;
  unit: string;
  protocol: string;
  value: number | null;
  min?: number;
  max?: number;
  issue?: string;
};

export type AbilityEntry = {
  token: string;
  fields: AbilityEntryField[];
  multipleAttempts: boolean;
};

export type TeamComparisonMetric = {
  dimension: number;
  metric: number;
  label: string;
  unit: string;
  standard: number | null;
  average: number | null;
  sampleCount: number;
  percent: number | null;
  mixed: boolean;
  date?: string | null;
  direction?: 'higher_better' | 'lower_better' | 'neutral';
  canSetStandard?: boolean;
};

export type AbilityModelsPayload = {
  gender?: string | null;
  event?: string;
  teamDefaultId?: string;
  comparison?: TeamComparisonMetric[];
  historicalScores?: { date: string; scores: number[] }[];
  canEditStandards?: boolean;
  teamId?: number | null;
  project?: string;
  modelKey?: string;
  models: AbilityModel[];
  defaultModel?: AbilityModelInput;
  catalog: AbilityMetricOption[];
  canEdit: boolean;
  selectedId: string | null;
  result: AbilityResult | null;
};

export type AbilityTeamSummary = {
  id: number;
  project: Project;
  name: string;
  models: Array<Pick<AbilityModel, 'id' | 'name' | 'revision' | 'kind'>>;
};

export type AbilityTeamEditorData = {
  models: AbilityModel[];
  catalog: AbilityMetricOption[];
};

export type AbilityModelSync = {
  sourceTeamId: number;
  sourceId: string;
  sourceRevision: number;
  targets: Array<{ teamId: number; id?: string; revision?: number }>;
};
