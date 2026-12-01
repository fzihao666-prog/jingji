import type { TestTemplateMetric } from './test-template.js';

export type MetricDefinition = Omit<TestTemplateMetric, 'editable' | 'domain' | 'projects'> & {
  domain: string;
  projects: string[];
  active: number;
  frequency: string;
  minimum: number | null;
  maximum: number | null;
};

export type ExerciseReferences = { plans: number; sets: number };

export type MetricReferences = { templates: string[]; measurements: number };

export type EvaluationStandard = {
  key: string;
  name: string;
  metrics: string[];
  type: string;
  audience: string;
  protocol: string;
  source: string;
  values: string[];
  status: string;
};

export type ImportMappingIssue = {
  batch: string;
  sheet: string;
  address: string;
  field: string;
  message: string;
};
