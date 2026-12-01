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
  status: '可正式对标' | '仅供参考' | '未生效' | '展示用' | '未接入计算' | '停用';
  purpose: string;
  maintenance: string;
  review?: string;
  validity?: string;
  editableValue?: { id: number; revision: number; value: number; unit: string };
};

export type ImportMappingIssue = {
  batch: string;
  sheet: string;
  address: string;
  field: string;
  message: string;
};
