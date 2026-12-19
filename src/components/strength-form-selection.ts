import type { StrengthCatalogMetric, StrengthEntryForm } from '../../shared/strength-model';
import type { Athlete, StrengthTest } from '../types';
import { metricValue } from './strength-test-samples';

/** '' = 系统默认；'dynamic' = 按历史成绩动态生成；number = 已有专属表单。 */
export type PhysicalFormChoice = number | '' | 'dynamic';
export type PhysicalFormSource = 'teamDefault' | 'dynamic' | 'system' | 'custom';

export type PhysicalFormSelection = {
  source: PhysicalFormSource;
  choice: PhysicalFormChoice;
  form: StrengthEntryForm | null;
  metricCodes: string[];
  /** 当前范围按真实成绩算出的动态指标，供下拉中的“历史指标动态表单”使用。 */
  dynamicCodes: string[];
};

type ResolveInput = {
  teamId: number | null;
  /** null 表示团队模式；个人模式传当前运动员 id。 */
  athleteId: number | null;
  tests: StrengthTest[];
  metrics: StrengthCatalogMetric[];
  forms: StrengthEntryForm[];
  teamDefaults: Array<{ teamId: number; formId: number }>;
  /** 当前小队运动员名单，顺序作为动态表单并列时的稳定规则。 */
  teamAthletes: Athlete[];
};

const isTestMetric = (metric: StrengthCatalogMetric) => metric.key !== 'trainingYears';

function filterCatalogCodes(codes: string[], metrics: StrengthCatalogMetric[]) {
  const available = new Set(metrics.filter(isTestMetric).map((metric) => metric.code));
  return codes.filter((code) => available.has(code));
}

/** 从真实成绩中读取有效指标，顺序始终跟随指标目录，不重复创建指标。 */
export function historicalMetricCodes(tests: StrengthTest[], metrics: StrengthCatalogMetric[]) {
  const catalog = metrics.filter(isTestMetric);
  const owned = new Set<string>();
  for (const test of tests) {
    for (const metric of catalog) {
      const value = metricValue(test, metric);
      if (typeof value === 'number' && Number.isFinite(value)) owned.add(metric.code);
    }
  }
  return catalog.filter((metric) => owned.has(metric.code)).map((metric) => metric.code);
}

export function selectionFromChoice(
  choice: PhysicalFormChoice,
  dynamicCodes: string[],
  forms: StrengthEntryForm[],
  metrics: StrengthCatalogMetric[]
): PhysicalFormSelection {
  if (choice === 'dynamic') {
    return {
      source: 'dynamic',
      choice,
      form: null,
      metricCodes: [...dynamicCodes],
      dynamicCodes: [...dynamicCodes],
    };
  }
  if (choice !== '') {
    const form = forms.find((item) => item.id === choice);
    if (form) {
      return {
        source: 'custom',
        choice,
        form,
        metricCodes: filterCatalogCodes(form.metricCodes, metrics),
        dynamicCodes: [...dynamicCodes],
      };
    }
  }
  return {
    source: 'system',
    choice: '',
    form: null,
    metricCodes: metrics.filter(isTestMetric).map((metric) => metric.code),
    dynamicCodes: [...dynamicCodes],
  };
}

export function formSelectionDescription(selection: PhysicalFormSelection) {
  if (selection.source === 'teamDefault') return `表单「${selection.form?.name ?? ''}」· 本队默认`;
  if (selection.source === 'custom') return `表单「${selection.form?.name ?? ''}」`;
  if (selection.source === 'dynamic') return '历史指标动态表单';
  return '系统默认表单';
}

/**
 * 表单初始选中优先级：小队默认表单 > 历史指标动态表单 > 系统默认表单。
 * 动态指标无论是否命中默认表单都要算出来：它是下拉里的常驻选项，
 * 用户可随时从本队默认表单切回历史指标动态表单。
 */
export function resolvePhysicalFormSelection(input: ResolveInput): PhysicalFormSelection {
  const { teamId, athleteId, tests, metrics, forms, teamDefaults, teamAthletes } = input;
  const defaultFormId = teamId
    ? teamDefaults.find((item) => item.teamId === teamId)?.formId ?? null
    : null;
  const defaultForm = defaultFormId === null ? null : forms.find((form) => form.id === defaultFormId);

  const teamRoster = teamAthletes
    .map((athlete, index) => ({ athlete, index }))
    .filter(({ athlete }) => !teamId || athlete.teamId === teamId);

  let dynamicCodes: string[];
  if (athleteId) {
    dynamicCodes = historicalMetricCodes(
      tests.filter((test) => test.athleteId === athleteId),
      metrics
    );
  } else {
    // 团队模式：逐人统计有效指标数，取最多者；并列时按当前名单顺序，再按运动员 id。
    const ranked = teamRoster
      .map(({ athlete, index }) => ({
        index,
        athlete,
        codes: historicalMetricCodes(
          tests.filter((test) => test.athleteId === athlete.id),
          metrics
        ),
      }))
      .filter((item) => item.codes.length > 0)
      .sort(
        (left, right) =>
          right.codes.length - left.codes.length ||
          left.index - right.index ||
          left.athlete.id - right.athlete.id
      );
    dynamicCodes = ranked[0]?.codes ?? [];
  }

  if (defaultForm) {
    const codes = filterCatalogCodes(defaultForm.metricCodes, metrics);
    if (codes.length) {
      return {
        source: 'teamDefault',
        choice: defaultForm.id,
        form: defaultForm,
        metricCodes: codes,
        dynamicCodes,
      };
    }
  }

  if (dynamicCodes.length) {
    return {
      source: 'dynamic',
      choice: 'dynamic',
      form: null,
      metricCodes: dynamicCodes,
      dynamicCodes,
    };
  }
  return selectionFromChoice('', dynamicCodes, forms, metrics);
}
