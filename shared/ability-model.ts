import type { TestMeasurementSide, TestTemplateField, TestTemplateMetric } from './test-template.js';

export type AbilityMetricInput = TestTemplateField & {
  side: TestMeasurementSide;
  target: number | null;
};

export const abilityMetricKey = ({ code, projectId, side }: Omit<AbilityMetricInput, 'target'>) =>
  JSON.stringify([code, projectId ?? '', side]);

export type AbilityModelInput = {
  name: string;
  dimensions: Array<{ name: string; metrics: AbilityMetricInput[] }>;
};

export type AbilityModel = AbilityModelInput & { id: string; revision: number };

export type AbilityMetricOption = TestTemplateMetric & { allowsTarget: boolean };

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
        basis: string | null;
        reference: number | null;
        referenceUnit: string;
        evaluatedValue: number | null;
        method: 'higher_better' | 'lower_better' | 'threshold' | null;
      }
    >;
  }>;
};

export type AbilityModelsPayload = {
  models: AbilityModel[];
  catalog: AbilityMetricOption[];
  canEdit: boolean;
  selectedId: string | null;
  result: AbilityResult | null;
};
