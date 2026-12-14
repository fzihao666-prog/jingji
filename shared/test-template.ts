import { BODY_TEMPLATE_FIELDS, IMPORT_WORKSHEET_MAX_CELLS } from './data-import-template.js';
import { canConvertMeasurementUnit } from './measurement-normalization.js';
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
  libraryProject?: boolean;
  sharedProject?: boolean;
  teamScoped?: boolean;
  templateProjectId?: string;
  templateProjectName?: string;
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
  source?: TestProjectSource;
  fields: Array<TestTemplateMetric & {
    owned: boolean;
    active: boolean;
    minimum: number | null;
    maximum: number | null;
  }>;
};

export type TestProjectSource = {
  code: string;
  name: string;
  ability: string;
  applicability: string;
  groups: string[];
  equipment: string;
  protocol: string;
  reference: string;
  verification: string;
  metrics: Array<{ code: string; label: string; role: string; identifier: string; notes: string; direction: string }>;
};

export type TestProjectLibraryImport = {
  tests: number;
  metrics: number;
  added: number;
  existing: number;
};

export type TestProjectDirectory = {
  projects: TestProject[];
  metrics: TestTemplateMetric[];
  categories: string[];
  canManageProject: boolean;
};

export type TestTemplateGroupInput = {
  name: string;
  fields: Array<{ label: string; unit: string; valueKind?: TestTemplateMetricInput['valueKind'] }>;
  protocol?: string;
};

export type TestTemplateGroup = {
  category?: string;
  id?: string;
  name: string;
  codes: string[];
  common?: boolean;
  teamScoped?: boolean;
  shared?: boolean;
};

export const TEST_TEMPLATE_MAX_FIELDS = 100;
export type TestTemplateField = { code: string; projectId?: string };

export const testTemplateFieldKey = ({ code, projectId }: TestTemplateField) =>
  JSON.stringify([code, projectId ?? '']);

export function resolveTestTemplateField(
  field: TestTemplateField, catalog: ReadonlyMap<string, TestTemplateMetric>, groups: ReadonlyMap<string, TestTemplateGroup>,
) {
  const metric = catalog.get(field.code);
  if (!metric || !field.projectId) return metric;
  const group = groups.get(field.projectId);
  if (!group || (!group.codes.includes(field.code) && metric.testProjectName !== group.name)) return;
  return { ...metric, templateProjectId: field.projectId, templateProjectName: group.name,
    testType: resolveTemplateTestType(metric.testType, group.category, metric.domain) };
}

export function testTemplateBodyField(code: string) {
  const definition = BODY_TEMPLATE_FIELDS.find(([, , metricCode]) => metricCode === code);
  if (!definition || definition[1] === 'armSpanCm') return;
  return { field: definition[1], unit: definition[4] };
}

export function testTemplateMetricContext(metric: Pick<TestTemplateMetric, 'testProjectName' | 'templateProjectId' | 'testType'>) {
  return templateTestContext(metric.testProjectName || metric.testType === 'FMS测试' ? undefined : metric.templateProjectId);
}

export function testTemplateCombinationIssue(metrics: readonly TestTemplateMetric[], athleteCount = 0) {
  if (metrics.length > TEST_TEMPLATE_MAX_FIELDS)
    return `模板最多可选 ${TEST_TEMPLATE_MAX_FIELDS} 个指标，请先移除多余指标。`;
  if (metrics.length && (athleteCount + 1) *
    (testTemplateIdentityHeaders(metrics).length + testTemplateInputColumns(metrics).length) > IMPORT_WORKSHEET_MAX_CELLS)
    return '当前队伍人数和展开后的测试列超出单表导入容量，请减少本模板的指标。';
  const recorded = new Set<string>();
  for (const metric of metrics) {
    const body = testTemplateBodyField(metric.code);
    const identity = body ? `body:${body.field}` : JSON.stringify([metric.code, testTemplateMetricContext(metric)]);
    if (recorded.has(identity))
      return body ? `「${metric.label}」按运动员和日期记录一项身体测量，请仅保留一列。`
        : `「${metric.label}」已用于同一项测试，请移除重复字段。`;
    recorded.add(identity);
    if (!body) continue;
    if ((metric.measurementMode ?? 'single') !== 'single' || (metric.trialMode ?? 'single') !== 'single' ||
      !canConvertMeasurementUnit(metric.unit, body.unit))
      return `「${metric.label}」的单位、侧别或试次与身体测量口径不一致，请选用标准指标。`;
  }
}

export type NamedTestTemplate = {
  id: string;
  name: string;
  codes: string[];
  revision: number;
  fields?: TestTemplateField[];
};

export type TestTemplatePreview = {
  namedTemplates: NamedTestTemplate[];
  catalog: TestTemplateMetric[];
  groups: TestTemplateGroup[];
  projectGroups: TestTemplateGroup[];
  fields: TestTemplateField[];
  projectFields: TestTemplateField[];
  codes: string[];
  projectCodes: string[];
  source: 'project' | 'team';
  athleteCount: number;
  canManageProject: boolean;
};

export const TEST_TEMPLATE_IDENTITY_HEADERS = ['运动员编号', '姓名', '所属队伍', '测试日期'] as const;

export const testWorkbookHeaderKey = (value: unknown) => String(value ?? '').split(/\r?\n/)[0]
  .normalize('NFKC').trim().toLowerCase().replace(/\s+/g, '');

export const TEST_TEMPLATE_CONTEXT_PREFIX = 'test-template-project:';
const templateTestContext = (projectId?: string) => projectId ? `${TEST_TEMPLATE_CONTEXT_PREFIX}${projectId}` : '';

export function testTemplateSelectionKey(metrics: readonly TestTemplateMetric[]) {
  return JSON.stringify([
    testTemplateHeaders(metrics),
    metrics.map(metric => [metric.code, metric.label, metric.unit, metric.protocol, metric.protocolVersion,
      metric.measurementMode ?? 'single', metric.valueKind, metric.trialMode ?? 'single', metric.displayPrecision ?? null,
      metric.testType, metric.testProjectName ?? '', metric.templateProjectId ?? '', metric.templateProjectName ?? '']),
  ]);
}

export function testTemplateInputColumns(metrics: readonly TestTemplateMetric[]) {
  return metrics.flatMap<{ metric: TestTemplateMetric; metricIndex: number; fmsInput?: FmsInputKey; side?: TestMeasurementSide; label: string }>((metric, metricIndex) => {
    if (metric.testType === 'FMS测试')
      return fmsInputFields(metric.code, `FMS ${metric.label}`).map(field => ({
        metric, metricIndex, fmsInput: field.key, label: field.header,
      }));
    const group = metric.libraryProject ? metric.testProjectName
      : metric.templateProjectName !== metric.testProjectName ? metric.templateProjectName : undefined;
    const prefix = group ? `${group} · ` : '';
    return testMeasurementSides[metric.measurementMode ?? 'single'].map(side => ({
      metric, metricIndex, side,
      label: `${prefix}${testMeasurementSideLabels[side]}${metric.label}${metric.unit ? `（${metric.unit}）` : ''}`,
    }));
  });
}

export function testTemplateIdentityHeaders(metrics: readonly { trialMode?: TestTrialMode }[]) {
  return metrics.some(metric => metric.trialMode && metric.trialMode !== 'single')
    ? [...TEST_TEMPLATE_IDENTITY_HEADERS, '试次序号'] : [...TEST_TEMPLATE_IDENTITY_HEADERS];
}

const fitnessDomains = new Set(['fitness', 'strength', 'strength_endurance', 'power', 'explosive',
  'endurance', 'anaerobic', 'vo2max', 'core', 'flexibility', 'balance', 'symmetry', 'asymmetry', 'foundation', 'speed']);
const specialDomains = new Set(['special', 'project', 'technique', 'slalom']);

// 项目分类优先于通用指标领域，实测 1RM、FMS 等专用测试保留原记录口径。
export function resolveTemplateTestType(type: string, category?: string, metricDomain?: string) {
  if (type !== '体能测试' && type !== '专项测试') return type;
  for (const domain of [category, metricDomain]) {
    if (!domain) continue;
    if (fitnessDomains.has(domain)) return '体能测试';
    if (specialDomains.has(domain)) return '专项测试';
  }
  return type;
}

function testTemplateCategory(metric: TestTemplateMetric) {
  if (testTemplateBodyField(metric.code)) return '身体测量';
  return metric.testType === '力量素质测试' ? '体能测试' : metric.testType;
}

export function testTemplateHeaders(metrics: readonly TestTemplateMetric[]) {
  const inputs = testTemplateInputColumns(metrics);
  const labels = inputs.map(column => column.label.replace(/\s+/g, ' ').trim());
  const identityHeaders = testTemplateIdentityHeaders(metrics);
  const key = testWorkbookHeaderKey;
  const used = new Set(identityHeaders.map(key));
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(key(label), (counts.get(key(label)) ?? 0) + 1);
  const columns = labels.map((label, index) => {
    const base = label;
    let header = base;
    if (used.has(key(base)) || (counts.get(key(base)) ?? 0) > 1)
      header = `${base} [${index + 1}]`;
    while (used.has(key(header))) header += '·';
    used.add(key(header));
    return `${header}\n${testTemplateCategory(inputs[index].metric)}`;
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
