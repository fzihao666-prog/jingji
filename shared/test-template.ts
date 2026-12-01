import { fmsInputFields, type FmsInputKey } from './fms-import.js';
export const TEST_MEASUREMENT_MODES = ['single', 'left_right', 'bilateral'] as const;
export type TestMeasurementMode = (typeof TEST_MEASUREMENT_MODES)[number];
export type TestMeasurementSide = 'center' | 'left' | 'right' | 'bilateral';
export const testMeasurementModeLabels: Record<TestMeasurementMode, string> = {
  single: '单项测量', left_right: '左右侧分别测量', bilateral: '双侧同时测量',
};
export const testMeasurementSides: Record<TestMeasurementMode, readonly TestMeasurementSide[]> = {
  single: ['center'], left_right: ['left', 'right'], bilateral: ['bilateral'],
};

export const TEST_TRIAL_MODES = ['single', 'best', 'average', 'raw'] as const;
export type TestTrialMode = (typeof TEST_TRIAL_MODES)[number];
export const testTrialModeLabels: Record<TestTrialMode, string> = {
  single: '单次测量', best: '多次取最佳值', average: '多次取平均值', raw: '逐次展示',
};
export const testMeasurementSideLabels: Record<TestMeasurementSide, string> = {
  center: '', left: '左侧', right: '右侧', bilateral: '双侧',
};

export type TestTemplateMetricInput = {
  label: string;
  unit: string;
  valueKind: 'number' | 'time';
  direction: 'higher_better' | 'lower_better' | 'neutral';
  protocol: string;
  measurementMode?: TestMeasurementMode;
  trialMode?: TestTrialMode;
  displayPrecision?: number | null;
};

export type TestTemplateMetric = TestTemplateMetricInput & {
  code: string;
  domain?: string;
  projects?: readonly string[];
  protocolVersion: string;
  testType: string;
  editable: boolean;
  testProjectName?: string;
  teamScoped?: boolean;
};

export type TestProjectMetricDefinition = Pick<TestTemplateMetricInput,
  'label' | 'unit' | 'direction' | 'protocol' | 'trialMode'> & {
  measurementMode: TestMeasurementMode;
  minimum: number | null;
  maximum: number | null;
};

export type TestProjectInput = {
  name: string;
  category: string;
  active: boolean;
  aliases: string[];
  fields: Array<{ code: string; definition?: never } | { code?: string; definition: TestProjectMetricDefinition }>;
};

export type TestProject = Omit<TestProjectInput, 'fields'> & {
  id: string;
  teamScoped: boolean;
  editable: boolean;
  fields: Array<TestTemplateMetric & {
    owned: boolean;
    active: boolean;
    minimum: number | null;
    maximum: number | null;
  }>;
};

export type TestProjectDirectory = {
  projects: TestProject[];
  metrics: TestTemplateMetric[];
  categories: string[];
};

export type TestTemplateGroupInput = {
  name: string;
  fields: Array<{ label: string; unit: string; valueKind?: TestTemplateMetricInput['valueKind'] }>;
  protocol?: string;
};

export type TestTemplateGroup = {
  name: string;
  codes: string[];
  common?: boolean;
  teamScoped?: boolean;
};

export type NamedTestTemplate = {
  id: string;
  name: string;
  codes: string[];
  revision: number;
};

export type TestTemplatePreview = {
  namedTemplates: NamedTestTemplate[];
  catalog: TestTemplateMetric[];
  groups: TestTemplateGroup[];
  codes: string[];
  projectCodes: string[];
  source: 'project' | 'team';
  athleteCount: number;
  canManageProject: boolean;
};

export const TEST_TEMPLATE_IDENTITY_HEADERS = ['运动员编号', '姓名', '所属队伍', '测试日期'] as const;

export function testTemplateInputColumns(metrics: readonly TestTemplateMetric[]) {

  return metrics.flatMap<{ metric: TestTemplateMetric; metricIndex: number; fmsInput?: FmsInputKey; side?: TestMeasurementSide; label: string }>((metric, metricIndex) =>
    metric.testType === 'FMS测试'
      ? fmsInputFields(metric.code, `FMS ${metric.label}`).map(field => ({
        metric, metricIndex, fmsInput: field.key, label: field.header,
      }))
      : testMeasurementSides[metric.measurementMode ?? 'single'].map(side => ({
        metric, metricIndex, side,
        label: `${testMeasurementSideLabels[side]}${metric.label}${metric.unit ? `（${metric.unit}）` : ''}`,
      }))
  );
}

export function testTemplateIdentityHeaders(metrics: readonly { trialMode?: TestTrialMode }[]) {
  return metrics.some(metric => metric.trialMode && metric.trialMode !== 'single')
    ? [...TEST_TEMPLATE_IDENTITY_HEADERS, '试次序号'] : [...TEST_TEMPLATE_IDENTITY_HEADERS];
}

export function testTemplateHeaders(metrics: readonly TestTemplateMetric[]) {
  const labels = testTemplateInputColumns(metrics).map(column => column.label);
  const identityHeaders = testTemplateIdentityHeaders(metrics);
  const used = new Set<string>(identityHeaders);
  const columns = labels.map((label, index) => {
    let header = label;
    if (used.has(header) || labels.indexOf(label) !== labels.lastIndexOf(label))
      header = `${label} [${index + 1}]`;
    while (used.has(header)) header += '·';
    used.add(header);
    return header;
  });
  return [...identityHeaders, ...columns];
}

export function summarizeTestTrials(
  values: number[],
  mode: 'best' | 'average',
  direction: string,
): number {
  if (mode === 'average') return values.reduce((sum, value) => sum + value / values.length, 0);
  return values.reduce((best, value) => direction === 'lower_better'
    ? Math.min(best, value) : Math.max(best, value));
}
