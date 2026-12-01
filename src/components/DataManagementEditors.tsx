import { useState } from 'react';
import { api } from '../api';
import type { MetricDefinition } from '../../shared/data-management';
import { PROJECT_DEFINITIONS, normalizeProject, type Project } from '../../shared/projects';
import {
  exerciseParameters,
  type ExerciseDefinition,
  type ExerciseParameter,
} from '../../shared/exercise-catalog';
import {
  STRENGTH_BODY_POSITIONS,
  STRENGTH_TRAINING_CATEGORIES,
} from '../../shared/strength-training';
import { ManagementForm } from './DataManagementWorkspace';

export type Alias = Awaited<ReturnType<typeof api.dataManagementMetrics>>['aliases'][number];
export const directionLabels = {
  higher_better: '越大越好',
  lower_better: '越小越好',
  neutral: '不评价',
};
const domainLabels: Record<string, string> = {
  fitness: '体能测试',
  strength: '力量',
  power: '爆发力',
  explosive: '爆发力',
  endurance: '耐力',
  body: '身体测量',
  body_composition: '身体成分',
  special: '专项测试',
  motor: '动作筛查',
  fms: '动作筛查',
  wellness: '身体状态',
  training: '训练',
  physiology: '生理生化',
  speed: '速度',
  custom: '自定义',
};
export function metricDomainLabel(domain: string) {
  return Object.hasOwn(domainLabels, domain) ? domainLabels[domain] : domain;
}

export const sideLabels: Record<string, string> = {
  center: '中央',
  left: '左侧',
  right: '右侧',
  bilateral: '双侧',
};

type Actions = { close: () => void; onSaved: () => void };
const emptyMetric: MetricDefinition = {
  code: '',
  label: '',
  domain: 'fitness',
  unit: '',
  direction: 'neutral',
  frequency: 'phase',
  active: 1,
  projects: [],
  protocol: '',
  valueKind: 'number',
  minimum: null,
  maximum: null,
  protocolVersion: '',
  testType: '专项测试',
};
const emptyExercise: ExerciseDefinition = {
  code: '',
  name: '',
  category: '基础力量',
  bodyPosition: '全身',
  unit: '',
  parameters: [],
  active: true,
};

export function MetricEditor({
  metric,
  project,
  domains,
  ...actions
}: Actions & {
  metric?: MetricDefinition;
  project: Project;
  domains: string[];
}) {
  const [draft, setDraft] = useState(() => metric ?? { ...emptyMetric, projects: [project] });
  const [projectSpecific, setProjectSpecific] = useState(() =>
    Boolean(draft.projects.length && !draft.projects.includes('*'))
  );
  function update<K extends keyof MetricDefinition>(key: K, value: MetricDefinition[K]) {
    setDraft((previous) => ({ ...previous, [key]: value }));
  }
  function save() {
    const {
      label,
      unit,
      domain,
      active,
      projects,
      direction,
      protocol,
      valueKind,
      minimum,
      maximum,
    } = draft;
    return api.updateDataManagementMetric(
      metric?.code ?? `custom_${crypto.randomUUID().replaceAll('-', '')}`,
      {
        label,
        unit,
        domain,
        active: Boolean(active),
        projects: projectSpecific
          ? projects.flatMap((value) => normalizeProject(value) ?? [])
          : metric?.projects.includes('*')
            ? metric.projects
            : [],
        direction,
        protocol,
        valueKind,
        minimum,
        maximum,
        create: !metric,
      }
    );
  }
  const deactivating = Boolean(metric?.active && !draft.active);
  return (
    <ManagementForm save={save} submitLabel={deactivating ? '保存并停用' : undefined} {...actions}>
      <fieldset>
        <legend>基本定义</legend>
        <label>
          指标名称
          <input
            required
            maxLength={80}
            value={draft.label}
            onChange={(e) => update('label', e.target.value)}
          />
        </label>
        {metric && (
          <label>
            指标编码
            <input readOnly value={metric.code} />
          </label>
        )}
        <label>
          指标分类
          <input
            required
            maxLength={40}
            list="management-metric-domains"
            value={draft.domain}
            onChange={(e) => update('domain', e.target.value)}
          />
        </label>
        <datalist id="management-metric-domains">
          {domains.map((domain) => (
            <option key={domain} value={domain}>
              {metricDomainLabel(domain)}
            </option>
          ))}
        </datalist>
        <label>
          标准单位
          <input
            maxLength={24}
            value={draft.unit}
            onChange={(e) => update('unit', e.target.value)}
          />
        </label>
        <label>
          适用项目
          <select
            value={projectSpecific ? 'specific' : 'all'}
            onChange={(e) => {
              const specific = e.target.value === 'specific';
              setProjectSpecific(specific);
              if (specific && !draft.projects.some((value) => normalizeProject(value)))
                update('projects', [project]);
            }}
          >
            <option value="all">通用</option>
            <option value="specific">指定项目</option>
          </select>
        </label>
        {projectSpecific && (
          <label>
            指定项目（可多选）
            <select
              multiple
              required
              size={5}
              value={draft.projects.flatMap((value) => normalizeProject(value) ?? [])}
              onChange={(e) =>
                update(
                  'projects',
                  Array.from(e.currentTarget.selectedOptions, (option) => option.value)
                )
              }
            >
              {PROJECT_DEFINITIONS.map((item) => (
                <option value={item.code} key={item.code}>
                  {item.nameZh}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          状态
          <select value={draft.active} onChange={(e) => update('active', Number(e.target.value))}>
            <option value={1}>启用</option>
            <option value={0}>停用</option>
          </select>
        </label>
      </fieldset>
      <fieldset>
        <legend>测试规则</legend>
        <label>
          测试协议
          <input
            maxLength={160}
            value={draft.protocol}
            onChange={(e) => update('protocol', e.target.value)}
          />
        </label>
        <label>
          成绩方向
          <select
            value={draft.direction}
            onChange={(e) => {
              const value = e.target.value;
              if (value === 'higher_better' || value === 'lower_better' || value === 'neutral')
                update('direction', value);
            }}
          >
            {Object.entries(directionLabels).map(([value, label]) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          数值类型
          <select
            value={draft.valueKind}
            onChange={(e) =>
              setDraft((previous) => ({
                ...previous,
                valueKind: e.target.value === 'time' ? 'time' : 'number',
                unit: e.target.value === 'time' ? 's' : previous.unit,
              }))
            }
          >
            <option value="number">数值</option>
            <option value="time">计时（秒）</option>
          </select>
        </label>
        {(['minimum', 'maximum'] as const).map((bound) => (
          <label key={bound}>
            {bound === 'minimum' ? '有效下限' : '有效上限'}
            <input
              type="number"
              step="any"
              value={draft[bound] ?? ''}
              onChange={(e) => update(bound, e.target.value === '' ? null : e.target.valueAsNumber)}
            />
          </label>
        ))}
      </fieldset>
      {deactivating && (
        <p className="management-muted">停用后，新模板和导入将停止选用该指标，历史成绩保留。</p>
      )}
      <p className="management-muted">
        空白范围表示无相应边界。模板、成绩或评价已引用的测试口径须通过测试模板创建新版本。
      </p>
    </ManagementForm>
  );
}

export function ExerciseEditor({
  exercise,
  ...actions
}: Actions & { exercise?: ExerciseDefinition }) {
  const [draft, setDraft] = useState(exercise ?? emptyExercise);
  const [aliases, setAliases] = useState('');
  const update = <K extends keyof ExerciseDefinition>(key: K, value: ExerciseDefinition[K]) =>
    setDraft((previous) => ({ ...previous, [key]: value }));
  const deactivating = Boolean(exercise?.active && !draft.active);
  return (
    <ManagementForm
      {...actions}
      submitLabel={deactivating ? '保存并停用' : undefined}
      save={() =>
        api.saveExercise(
          {
            ...draft,
            aliases: aliases
              .split(/[\n、]/)
              .map((value) => value.trim())
              .filter(Boolean),
          },
          !exercise
        )
      }
    >
      <label>
        动作名称
        <input
          required
          maxLength={80}
          value={draft.name}
          onChange={(e) => update('name', e.target.value)}
        />
      </label>
      <label>
        动作编码
        <input
          required
          maxLength={80}
          pattern="[A-Za-z][A-Za-z0-9_]{0,79}"
          readOnly={Boolean(exercise)}
          value={draft.code}
          onChange={(e) => update('code', e.target.value)}
        />
      </label>
      <label>
        动作分类
        <select
          value={draft.category}
          onChange={(e) => {
            const value = STRENGTH_TRAINING_CATEGORIES.find((item) => item === e.target.value);
            if (value) update('category', value);
          }}
        >
          {STRENGTH_TRAINING_CATEGORIES.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </label>
      <label>
        主要训练部位
        <select
          value={draft.bodyPosition}
          onChange={(e) => {
            const value = STRENGTH_BODY_POSITIONS.find((item) => item === e.target.value);
            if (value) update('bodyPosition', value);
          }}
        >
          {STRENGTH_BODY_POSITIONS.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </label>
      <label>
        默认单位
        <input maxLength={24} value={draft.unit} onChange={(e) => update('unit', e.target.value)} />
      </label>
      <fieldset className="management-checks">
        <legend>记录参数</legend>
        {(Object.keys(exerciseParameters) as ExerciseParameter[]).map((key) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={draft.parameters.includes(key)}
              onChange={(e) =>
                update(
                  'parameters',
                  e.target.checked
                    ? [...draft.parameters, key]
                    : draft.parameters.filter((item) => item !== key)
                )
              }
            />
            {exerciseParameters[key]}
          </label>
        ))}
      </fieldset>
      {Boolean(exercise?.aliases?.length) && <p>已有别名 · {exercise?.aliases?.join('、')}</p>}
      <label>
        添加别名（每行一个）
        <textarea
          rows={2}
          maxLength={4050}
          value={aliases}
          onChange={(e) => setAliases(e.target.value)}
        />
      </label>
      <label>
        状态
        <select
          value={String(draft.active)}
          onChange={(e) => update('active', e.target.value === 'true')}
        >
          <option value="true">启用</option>
          <option value="false">停用</option>
        </select>
      </label>
      {deactivating && (
        <p className="management-muted">停用后，新计划的动作建议中将移除此项，历史记录保留。</p>
      )}
    </ManagementForm>
  );
}

export function AliasEditor({
  alias,
  metricCode,
  field,
  metrics,
  defaultProject,
  ...actions
}: Actions & {
  alias?: Alias;
  metricCode?: string;
  field?: string;
  metrics: MetricDefinition[];
  defaultProject?: Project;
}) {
  const [draft, setDraft] = useState(() => ({
    id: alias?.id,
    alias: alias?.alias ?? field ?? '',
    metricCode: alias?.metricCode ?? metricCode ?? '',
    side: alias?.side ?? 'center',
    source: alias?.source ?? '',
    project: alias?.project ?? defaultProject ?? '',
    protocol: alias?.protocol ?? '',
  }));
  const update = (key: keyof Omit<typeof draft, 'id'>, value: string) =>
    setDraft((previous) => ({ ...previous, [key]: value }));
  return (
    <ManagementForm {...actions} save={() => api.saveMetricAlias(draft)}>
      <label>
        原始字段
        <input
          required
          maxLength={80}
          value={draft.alias}
          onChange={(e) => update('alias', e.target.value)}
        />
      </label>
      <label>
        标准指标
        <select
          required
          value={draft.metricCode}
          onChange={(e) => update('metricCode', e.target.value)}
        >
          <option value="">请选择指标</option>
          {metrics
            .filter((item) => item.active || item.code === draft.metricCode)
            .map((item) => (
              <option key={item.code} value={item.code}>
                {item.label}
                {item.unit && `（${item.unit}）`}
                {item.protocol && ` · ${item.protocol}`}
              </option>
            ))}
        </select>
      </label>
      <label>
        表内来源值
        <input
          maxLength={80}
          value={draft.source}
          onChange={(e) => update('source', e.target.value)}
          placeholder="留空表示不限来源"
        />
      </label>
      <label>
        适用项目
        <select value={draft.project} onChange={(e) => update('project', e.target.value)}>
          <option value="">通用</option>
          {PROJECT_DEFINITIONS.map((item) => (
            <option key={item.code} value={item.code}>
              {item.nameZh}
            </option>
          ))}
        </select>
      </label>
      <label>
        测试协议
        <input
          maxLength={160}
          value={draft.protocol}
          onChange={(e) => update('protocol', e.target.value)}
          placeholder="留空表示不限协议"
        />
      </label>
      <label>
        侧别
        <select value={draft.side} onChange={(e) => update('side', e.target.value)}>
          {Object.entries(sideLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
    </ManagementForm>
  );
}
