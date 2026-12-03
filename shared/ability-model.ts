import type { Project } from './projects.js';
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
};

export type AbilityModelInput<Metric = AbilityStoredMetric> = {
  name: string;
  dimensions: Array<{ name: string; metrics: Metric[] }>;
};

export type AbilityModel = AbilityModelInput & { id: string; revision: number };
export type AbilityModelDraft = AbilityModelInput<AbilityDraftMetric> & {
  id?: string;
  revision?: number;
};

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
        evaluatedValue: number | null;
        method: 'higher_better' | 'lower_better' | 'threshold' | null;
      }
    >;
  }>;
  beforeDimensions: AbilityResult['dimensions'];
};

export type AbilityModelsPayload = {
  models: AbilityModel[];
  catalog: AbilityMetricOption[];
  canEdit: boolean;
  selectedId: string | null;
  result: AbilityResult | null;
};

export type AbilityTeamSummary = {
  id: number;
  project: Project;
  name: string;
  models: Array<Pick<AbilityModel, 'id' | 'name' | 'revision'>>;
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
