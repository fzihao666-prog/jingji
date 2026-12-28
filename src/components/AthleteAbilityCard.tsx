import type { EChartsOption, RadarSeriesOption } from 'echarts';
import { ArrowDown, ArrowUp, Pencil, Plus, RefreshCw, Search, Settings2, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import {
  abilityMeasurementKey,
  abilityMetricKey,
  abilityKindLabels,
  abilityMetricKind,
  type AbilityKind,
  legacyAbilityMeasurementKey,
  type AbilityDraftMetric,
  type AbilityMeasurement,
  type AbilityMetricInput,
  type AbilityMetricAddition,
  type AbilityMetricOption,
  type AbilityModel,
  type AbilityModelDraft,
  type AbilityModelInput,
  type AbilityModelsPayload,
  type AbilityResult,
} from '../../shared/ability-model';
import { testMeasurementSideLabels, testMeasurementSides } from '../../shared/test-template';
import { api, ApiRequestError } from '../api';
import { EChart } from './EChart';
import { AppCard, ContentState } from './PageLayout';
import { profileRadarFrame } from './profile-radar-frame';
import { TemplatePreviewDialog } from './TemplatePreviewDialog';
import { AbilityResultDialog } from './AbilityResultDialog';
import './AthleteAbilityCard.css';
import { ERGOMETER_LEVELS } from '../../shared/champion-model';
import { ergometerType } from '../../shared/ability-model';
import { isProject } from '../../shared/projects';
import type { AbilityStandard, ErgLevel } from '../../shared/ability-model';

type Scope = {
  athleteId: number;
  teamId: number | null;
  from: string;
  to: string;
  kind: AbilityKind;
  profile?: boolean;
  title?: string;
  refreshKey?: number;
  onStandardSaved?: () => void;
  onResultsSaved?: () => void;
};
type StandardEdit = { standard:AbilityStandard; dimension:number; metric:number; label:string };
type StandardChange = StandardEdit & { value: number };
/** 同步失败或未能同步的冠军标准；change 保留原始变更，供只重试失败项。 */
type StandardSyncFailure = { label: string; reason: string; change?: StandardChange };
const standardFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 6 });
function standardText(standard?: AbilityStandard) {
  if (!standard || standard.label === '未配置') return '未配置冠军标准';
  return [standard.label, standard.value == null ? '' : standardFormat.format(standard.value) + ' ' + standard.unit,
    standard.source].filter(Boolean).join(' · ');
}
const scoreFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });

type MetricResult = AbilityResult['dimensions'][number]['metrics'][number];

function referenceText(item: MetricResult) {
  if (item.basisSource === 'team' || item.basisMode === 'team') {
    return `${item.basis ?? '队伍目标'} · ${item.reference ?? item.target} ${item.referenceUnit || item.unit}`;
  }
  if (item.method === 'threshold') return `${item.basis} ${item.reference} ${item.unit}`;
  return standardText(item.standard);
}

function achievementText(item: MetricResult) {
  if (item.basisSource !== 'system' || !item.method || item.method === 'threshold' || item.score === null ||
      item.reference === null || item.value === null) return null;
  const rate = `达成率 ${scoreFormat.format(item.score)}%`;
  const value = item.evaluatedValue ?? item.value;
  const difference = item.method === 'lower_better' ? item.reference - value : value - item.reference;
  if (difference < 0) return rate;
  if (difference === 0) return rate + ' · 达标';
  const delta = standardFormat.format(difference);
  return rate + ' · 优于标准' + (delta === '0' ? '' : ` ${delta} ${item.referenceUnit}`);
}

export function abilityRadarScale(result: AbilityResult) {
  const axes = [...result.beforeDimensions, ...result.dimensions];
  const highest = Math.max(100, ...axes.map(axis => axis.score ?? 0));
  // 两个周期共用量程，隐藏某次成绩时坐标不跳动。
  const step = highest <= 200 ? 20 : 100 * Math.ceil(highest / 1000);
  const splitNumber = Math.ceil(highest / step);
  return { max: splitNumber * step, splitNumber };
}

export function metricLabel(label: string, side: AbilityMetricInput['side']) {
  const suffix = testMeasurementSideLabels[side];
  return suffix ? `${label} · ${suffix}` : label;
}

const scoreText = (score: number | null) =>
  score === null ? '—' : `${scoreFormat.format(score)} 分`;
const scoreStatus = {
  scored: '',
  unmeasured: '待测',
  no_reference: '缺评分参考',
  check_configuration: '配置待核对',
  unscorable: '无法计分',
} satisfies Record<AbilityResult['dimensions'][number]['metrics'][number]['status'], string>;

export function AbilityRadar({
  result,
  showDetails = true,
  compact = false,
}: {
  result: AbilityResult;
  showDetails?: boolean;
  compact?: boolean;
}) {
  const { dimensions, beforeDimensions } = result;
  const scale = abilityRadarScale(result);
  const baseline = result.scoreDates ? '历史满分' : dimensions.every(d => d.metrics.length && d.metrics.every(m =>
    m.standard?.label === '冠军标准' && m.basisMode !== 'team' && m.method !== 'threshold' && m.basisSource !== 'team'))
    ? '冠军标准' : '参考线';
  const hasScores = [...dimensions, ...beforeDimensions].some(d => d.score !== null);
  const showLine = dimensions.length >= 3 && (hasScores || dimensions.every(d =>
    d.metrics.length && d.metrics.every(m => m.standard?.value != null || m.target != null)));
  const [visiblePhases, setVisiblePhases] = useState({ before: true, after: true });
  const phases = [
    {
      key: 'before',
      name: '上一次测试',
      dimensions: beforeDimensions,
      color: '#188047',
      fill: 'rgba(24, 128, 71, 0.15)',
      symbol: 'diamond',
      lineType: 'dashed',
      partialLabelPosition: 'top',
    },
    {
      key: 'after',
      name: '本次测试',
      dimensions,
      color: '#c52e3a',
      fill: 'rgba(197, 46, 58, 0.17)',
      symbol: 'circle',
      lineType: 'solid',
      partialLabelPosition: 'bottom',
    },
  ] as const;
  const shownPhases = phases.filter(({ key }) => visiblePhases[key]);
  const emptyMetricCount = result.scoreDates ? 0 : dimensions.filter((dimension) => !dimension.metrics.length).length;
  const data: NonNullable<RadarSeriesOption['data']> = showLine ? [
    {
      name: baseline,
      value: dimensions.map(() => 100),
      symbol: 'none',
      itemStyle: { color: '#c16815' },
      lineStyle: { color: '#c16815', type: 'dashed', width: 2 },
    },
  ] : [];
  const scoreDescriptions: string[] = [];
  for (const phase of shownPhases) {
    const value = phase.dimensions.map((dimension) => dimension.score);
    const scored = phase.dimensions.flatMap(({ name, score }) =>
      score === null ? [] : [`${name} ${scoreFormat.format(score)} 分`]
    );
    if (!scored.length) continue;
    const complete = scored.length === value.length;
    scoreDescriptions.push(`${phase.name} ${scored.join('、')}`);
    data.push({
      name: phase.name,
      value,
      symbol: phase.symbol,
      // 雷达图把缺测点定位在中心。缺测时仅显示有效分数的标签。
      symbolSize: complete ? 6 : 0,
      itemStyle: { color: phase.color },
      ...(complete
        ? { lineStyle: { type: phase.lineType, width: 2 }, areaStyle: { color: phase.fill } }
        : {
            lineStyle: { opacity: 0 },
            label: { show: true, color: phase.color, position: phase.partialLabelPosition },
          }),
    });
  }
  const option: EChartsOption = {
    animation: false,
    radar: {
      ...profileRadarFrame(
        dimensions.map((dimension) => dimension.name),
        scale.max
      ),
      radius: '59%',
      splitNumber: scale.splitNumber,
      splitArea: { show: false },
    },
    series: [{ type: 'radar', data }],
  };
  return (
    <section className="ability-radar-result" aria-label="能力维度评分">
      <div className="ability-radar-legend" role="group" aria-label="显示测试成绩">
        {showLine && <span>
          <span className="ability-radar-legend-standard" aria-hidden />
          {baseline}（100 分）
        </span>}
        {showLine && scale.max > 100 && <span>外圈 {scoreFormat.format(scale.max)} 分</span>}
        {phases.map(({ key, name, color }) => (
          <button
            key={key}
            type="button"
            className="secondary-button"
            aria-pressed={visiblePhases[key]}
            onClick={() => setVisiblePhases((current) => ({ ...current, [key]: !current[key] }))}
          >
            <span
              className="ability-radar-legend-marker"
              style={{ backgroundColor: color }}
              aria-hidden
            />
            {name}
          </button>
        ))}
      </div>
      {dimensions.length < 3 ? (
        compact ? (
          <p className="ability-radar-short-hint">当前有 {dimensions.length} 个维度，满 3 个可绘制雷达图。</p>
        ) : (
          <ContentState
            className="ability-radar-empty-state"
            kind="empty"
            title="维度不足，暂无法绘制雷达图"
            description={`当前有 ${dimensions.length} 个维度，满 3 个可绘制雷达图；请在配置能力模型中补充维度。`}
          />
        )
      ) : <EChart
        option={option}
        label={[
          '各能力维度',
          ...(showLine ? [`${baseline} 100 分，外圈 ${scale.max} 分`] : []),
          ...scoreDescriptions,
        ].join('。')}
      />}
      {showDetails && shownPhases.length > 0 && (
        <div className="ability-radar-details">
          {!compact && emptyMetricCount > 0 && (
            <p className="ability-radar-metrics-note">{emptyMetricCount} 个维度尚未配置指标</p>
          )}
          <dl
            className={compact ? 'ability-preview-scores' : 'ability-radar-metrics'}
            aria-label={compact ? '各维度评分' : '各维度指标与评分'}
          >
          {dimensions.map((dimension, index) => (
            <div key={`${index}:${dimension.name}`}>
              <dt>{dimension.name}</dt>
              <dd>
                {!compact && dimension.metrics.length > 0 && (
                  <ul className="ability-radar-reference-list" aria-label={`${dimension.name}参考标准`}>
                    {dimension.metrics.map(item => {
                      const achievement = achievementText(item);
                      const unmeasured = item.value == null;
                      return (
                      <li key={abilityMetricKey(item)} className={unmeasured ? 'ability-metric-unmeasured' : 'ability-metric-measured'}>
                        {metricLabel(item.label,item.side)} · {unmeasured ? '未测' : `${item.value} ${item.unit}`}
                        {' · '}{referenceText(item)}
                        {achievement && (
                          <small className={(item.score ?? 0) > 100 ? 'ability-above-standard' : undefined}>
                            {achievement}
                          </small>
                        )}
                      </li>
                      );
                    })}
                  </ul>
                )}
                <small>
                  {shownPhases
                    .map((phase) => {
                      const { score, metrics } = phase.dimensions[index];
                      const reasons =
                        !compact && score === null
                          ? [
                              ...new Set(
                                metrics.map(({ status }) => scoreStatus[status]).filter(Boolean)
                              ),
                            ]
                          : [];
                      return `${phase.name} ${scoreText(score)}${reasons.length ? `（${reasons.join('、')}）` : ''}`;
                    })
                    .join(' · ')}
                </small>
              </dd>
            </div>
          ))}
          </dl>
        </div>
      )}
    </section>
  );
}

type MetricIdentity = Pick<AbilityMetricInput, 'code' | 'projectId' | 'side'>;
type DraftMetric = {
  addition?: Omit<AbilityMetricAddition, 'standard'> & { standard: string };
  key: number;
  selection: MetricIdentity | null;
  target: string;
  basisMode?: AbilityMetricInput['basisMode'];
  measurement?: AbilityMeasurement;
  source?: 'saved' | 'catalog';
  championStandard?: string;
};
type DraftDimension = { key: number; name: string; metrics: DraftMetric[] };
const blankMetric = (key: number): DraftMetric => ({
  key,
  selection: null,
  target: '',
  basisMode: 'system',
});

function storedDraftMetric(
  {
    target,
    basisMode,
    measurement,
    ...selection
  }: AbilityModel['dimensions'][number]['metrics'][number],
  key: number,
  source: DraftMetric['source'] = 'saved'
): DraftMetric {
  return {
    key,
    selection,
    target: target?.toString() ?? '',
    basisMode,
    measurement,
    source,
  };
}

type MetricComboOption = {
  key: string;
  label: string;
  searchText: string;
  disabled: boolean;
};

function MetricCombobox({
  options,
  value,
  onSelect,
}: {
  options: MetricComboOption[];
  value: string;
  onSelect: (key: string) => void;
}) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const selected = options.find((item) => item.key === value);
  const keyword = query.trim().toLowerCase();
  const matches = keyword
    ? options.filter((item) => item.searchText.toLowerCase().includes(keyword))
    : options;
  const visible = selected && !matches.some((item) => item.key === value)
    ? [selected, ...matches]
    : matches;
  const index = Math.min(active, Math.max(0, visible.length - 1));
  const expanded = open && visible.length > 0;
  const optionId = (position: number) => `${listId}-${position}`;

  function commit(option: MetricComboOption) {
    if (option.disabled) return;
    onSelect(option.key);
    setQuery('');
    setOpen(false);
    setActive(0);
    inputRef.current?.blur();
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      if (open) {
        event.preventDefault();
        setOpen(false);
        setQuery('');
      }
      return;
    }
    if (event.key === 'Enter') {
      // 吞掉回车：既不提交所在表单，也只在展开时选中当前项
      event.preventDefault();
      if (expanded && visible[index]) commit(visible[index]);
      else setOpen(false);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      const next = expanded
        ? Math.max(0, Math.min(visible.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))
        : 0;
      setActive(next);
      requestAnimationFrame(() =>
        document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' })
      );
    }
  }

  return (
    <div className="ability-metric-combo">
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label="测试指标"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={expanded && visible[index] ? optionId(index) : undefined}
        required
        autoComplete="off"
        placeholder="选择指标"
        value={open ? query : selected?.label ?? ''}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          setQuery('');
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={handleKey}
      />
      <Search size={16} aria-hidden />
      {expanded && (
        <ul role="listbox" id={listId} aria-label="匹配的测试指标" className="ability-metric-combo-list">
          {visible.map((item, position) => (
            <li
              key={item.key}
              id={optionId(position)}
              role="option"
              aria-selected={position === index}
              aria-disabled={item.disabled || undefined}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(position)}
              onClick={() => commit(item)}
              className={position === index ? 'is-active' : undefined}
            >
              {item.label}
            </li>
          ))}
          {!visible.length && <li role="status">未找到匹配的测试指标</li>}
        </ul>
      )}
    </div>
  );
}

export function AbilityEditor({
  fixedKind,
  title = '配置队伍能力模型',
  saveDraft,
  previewDraft,
  loadModel,
  model,
  defaultModel,
  structureOnly = false,
  catalog,
  onClose,
  onSaved,
  deleteModel,
  canEditStandards = false,
  syncStandards,
}: {
  title?: string;
  fixedKind?: AbilityKind;
  saveDraft: (draft: AbilityModelDraft) => Promise<AbilityModel>;
  previewDraft?: (draft: AbilityModelDraft, signal: AbortSignal) => Promise<AbilityResult>;
  loadModel: (id: string) => Promise<{ models: AbilityModel[]; catalog: AbilityMetricOption[] }>;
  model: AbilityModel | null;
  defaultModel?: AbilityModelInput;
  structureOnly?: boolean;
  catalog: AbilityMetricOption[];
  onClose: () => void;
  onSaved: (model: AbilityModel) => void;
  deleteModel?: (id: string, revision: number) => Promise<void>;
  canEditStandards?: boolean;
  syncStandards?: (changes: StandardChange[], model: AbilityModel) => Promise<StandardSyncFailure[]>;
}) {
  const nextKey = useRef(30);
  const initialModel = model ?? defaultModel;
  const [kind, setKind] = useState<AbilityKind | undefined>(initialModel ? initialModel.kind : fixedKind ?? 'fitness');
  const [ergLevel,setErgLevel] = useState<ErgLevel>(initialModel?.ergLevel ?? 'INTERNATIONAL_EXCELLENT');
  const [name, setName] = useState(initialModel?.name ?? '');
  const [dimensions, setDimensions] = useState<DraftDimension[]>(() =>
    initialModel
      ? initialModel.dimensions.map((dimension, index) => ({
          key: index,
          name: dimension.name,
          metrics: dimension.metrics.map((metric, key) =>
            storedDraftMetric(metric, key, model ? 'saved' : 'catalog')
          ),
        }))
      : (fixedKind ? [0] : [0, 1, 2]).map((key) => ({ key, name: `维度 ${key + 1}`, metrics: [blankMetric(0)] }))
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const errorRef = useRef<HTMLParagraphElement>(null);
  const [preview, setPreview] = useState<{
    draft: AbilityModelDraft;
    result?: AbilityResult;
    error?: string;
  }>();
  const [savedModel, setSavedModel] = useState(model);
  const revision = savedModel?.revision;
  // 模型保存成功后，冠军标准可能部分未同步；保留明细而不是让模型保存看起来失败。
  const [syncNotice, setSyncNotice] = useState<{
    failures: StandardSyncFailure[];
    skipped: string[];
  } | null>(null);
  const [conflict, setConflict] = useState(false);
  const [latest, setLatest] = useState<AbilityModel>();
  const [updatedCatalog, setUpdatedCatalog] = useState<AbilityMetricOption[]>();
  const draftSignature = JSON.stringify([name, kind, ergLevel, dimensions]);
  const initialSignature = useRef(draftSignature);
  const options = (updatedCatalog ?? catalog).filter(metric =>
    !kind || abilityMetricKind(metric.measurement.testType) === kind
  ).flatMap((metric) =>
    testMeasurementSides[metric.measurementMode ?? 'single'].map((side) => {
      const selection = { code: metric.code, projectId: metric.templateProjectId, side };
      return { metric, side, selection, key: abilityMetricKey(selection) };
    })
  );
  const choices = new Map(options.map((option) => [option.key, option]));

  function discard(action: () => void) {
    if (draftSignature === initialSignature.current || window.confirm('放弃当前未保存的模型修改？'))
      action();
  }

  function showConflict(cause: unknown) {
    if (cause instanceof ApiRequestError && cause.code === 'ABILITY_REVISION_CONFLICT') {
      setConflict(true);
      setLatest(undefined);
    }
    setError(cause instanceof Error ? cause.message : '能力模型操作失败。');
  }

  async function loadLatest() {
    if (!model || pending) return;
    setPending(true);
    setError('');
    try {
      const data = await loadModel(model.id);
      const next = data.models.find((item) => item.id === model.id);
      if (!next) throw new Error('当前队伍的模型已不可编辑。');
      setLatest(next);
      setUpdatedCatalog(data.catalog);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '最新模型读取失败。');
    } finally {
      setPending(false);
    }
  }

  function changeDimensions(next: DraftDimension[]) {
    setDimensions(next);
    setError('');
  }

  function updateDimension(key: number, changes: Partial<Omit<DraftDimension, 'key'>>) {
    changeDimensions(
      dimensions.map((dimension) =>
        dimension.key === key ? { ...dimension, ...changes } : dimension
      )
    );
  }

  function move(index: number, direction: -1 | 1) {
    const next = [...dimensions];
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    changeDimensions(next);
  }

  // 冠军标准不进入模型 draft，避免输入标准值时反复触发预览刷新。
  const dimensionsSignature = JSON.stringify(dimensions.map(dimension => ({
    ...dimension,
    metrics: dimension.metrics.map(({ championStandard, ...metric }) => metric),
  })));
  const draft = useMemo<AbilityModelDraft>(
    () => ({
      additions: dimensions.some(d => d.metrics.some(item => item.addition))
        ? dimensions.flatMap(d => d.metrics.flatMap(({ addition }) => addition ? [{
        ...addition, label: addition.label.trim(), unit: addition.unit.trim(),
        standard: addition.standard.trim() ? Number(addition.standard) : undefined,
      }] : [])) : undefined,
      name: name.trim(),
      kind,
      ...(kind === 'special' && {ergLevel}),
      ...(model && { id: model.id, revision }),
      dimensions: dimensions.map((dimension) => ({
        name: dimension.name.trim(),
        metrics: dimension.metrics.flatMap((item): AbilityDraftMetric[] => {
          if (item.addition) return [{ code: item.addition.code, side: 'center', target: null, basisMode: 'system' }];
          if (!item.selection) return [];
          const measurementKey = item.measurement && abilityMeasurementKey(item.measurement);
          return [
            {
              ...item.selection,
              basisMode: item.basisMode,
              target: item.target ? Number(item.target) : null,
              ...(item.source === 'saved' && {
                savedMeasurementKey: measurementKey ?? legacyAbilityMeasurementKey,
              }),
              ...(item.source === 'catalog' && { catalogMeasurementKey: measurementKey }),
            },
          ];
        }),
      })),
    }),
    [name, kind, ergLevel, model, revision, dimensionsSignature]
  );
  const invalidTarget = draft.dimensions.some(({ metrics }) =>
    metrics.some(({ basisMode, target }) =>
      target === null ? basisMode === 'team' : !Number.isFinite(target) || target <= 0
    )
  );
  const missingNameIndex = draft.dimensions.findIndex((d) => !d.name);
  const invalidChampionStandard = dimensions.some(d => d.metrics.some(item =>
    item.championStandard !== undefined && item.championStandard !== '' && !(Number(item.championStandard) > 0)
  ));
  const draftError =
    draft.additions?.some(m => !m.label || !m.unit || (m.standard !== undefined && !(m.standard > 0))) || invalidChampionStandard
      ? '请填写指标名称和单位，冠军标准可留空或填写正数。'
      : invalidTarget
      ? '队伍目标值须大于零。'
      : !draft.name
      ? '请填写模型名称。'
      : missingNameIndex >= 0
      ? `请填写第 ${missingNameIndex + 1} 个维度的名称。`
      : draft.dimensions.length < (kind || model ? 1 : 3)
      ? structureOnly
        ? '请至少配置三个维度，并保留至少一个已配置评分的维度。'
        : kind || fixedKind
        ? '请至少配置一个维度。'
        : '请至少配置三个维度。'
      : !draft.dimensions.some(({ metrics }) => metrics.length)
      ? structureOnly
        ? '请保留至少一个已配置评分的维度。'
        : '请至少选择一项测试指标。'
      : '';

  useEffect(() => {
    if (!previewDraft || draftError || pending || conflict) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      previewDraft(draft, controller.signal).then(
        (result) => {
          if (!controller.signal.aborted) setPreview({ draft, result });
        },
        (cause: unknown) => {
          if (!controller.signal.aborted)
            setPreview({
              draft,
              error: cause instanceof Error ? cause.message : '雷达图预览失败。',
            });
        }
      );
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [previewDraft, draft, draftError, pending, conflict]);

  const currentPreview = preview?.draft === draft && !draftError && !conflict ? preview : undefined;
  const previewAxes = draft.dimensions.map(({ name }, index) => ({
    name: name || `维度 ${index + 1}`,
    metrics: [],
    score: null,
    validCount: 0,
  }));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || conflict) return;
    if (draftError) {
      setError(draftError);
      const form = errorRef.current?.closest('form');
      const firstInvalid = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
      if (firstInvalid) {
        firstInvalid.scrollIntoView({ block: 'center' });
        firstInvalid.focus({ preventScroll: true });
      } else {
        errorRef.current?.scrollIntoView({ block: 'nearest' });
      }
      return;
    }
    const standardChanges: StandardChange[] = [];
    const skipped: string[] = [];
    dimensions.forEach((dimension, dimensionIndex) => {
      dimension.metrics.forEach((item) => {
        const selection = item.selection;
        if (item.championStandard === undefined || item.championStandard === '' || !selection) return;
        const value = Number(item.championStandard);
        if (!(value > 0)) return;
        const metrics = currentPreview?.result?.dimensions[dimensionIndex]?.metrics ?? [];
        const metricIndex = metrics.findIndex(metric => abilityMetricKey(metric) === abilityMetricKey(selection));
        const standard = metrics[metricIndex]?.standard;
        // 预览尚未返回标准时不能静默丢弃，否则用户会以为已经保存。
        if (!standard) {
          skipped.push(item.measurement?.label ?? selection.code);
          return;
        }
        if (standard.value === value) return;
        standardChanges.push({
          standard, dimension: dimensionIndex, metric: metricIndex,
          label: metrics[metricIndex].label, value,
        });
      });
    });
    setPending(true);
    setError('');
    try {
      const saved = await saveDraft(draft);
      initialSignature.current = draftSignature;
      setSavedModel(saved);
      const failures =
        standardChanges.length && syncStandards ? await syncStandards(standardChanges, saved) : [];
      if (failures.length || skipped.length) setSyncNotice({ failures, skipped });
      else onSaved(saved);
    } catch (cause) {
      showConflict(cause);
    } finally {
      setPending(false);
    }
  }

  async function retryStandards() {
    if (!syncNotice || !syncStandards || !savedModel || pending) return;
    const changes = syncNotice.failures.flatMap((failure) => (failure.change ? [failure.change] : []));
    if (!changes.length) return;
    setPending(true);
    setError('');
    try {
      const failures = await syncStandards(changes, savedModel);
      if (failures.length) setSyncNotice({ ...syncNotice, failures });
      else if (syncNotice.skipped.length) setSyncNotice({ failures, skipped: syncNotice.skipped });
      else onSaved(savedModel);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '冠军标准同步失败。');
    } finally {
      setPending(false);
    }
  }

  async function removeModel() {
    if (!savedModel || !deleteModel || pending || conflict) return;
    if (
      !window.confirm(`确定删除「${savedModel.name}」？删除后本队将无法使用该模型，操作无法撤销。`)
    )
      return;
    setPending(true);
    setError('');
    try {
      await deleteModel(savedModel.id, savedModel.revision);
    } catch (cause) {
      showConflict(cause);
    } finally {
      setPending(false);
    }
  }

  return (
    <TemplatePreviewDialog
      title={title}
      busy={pending}
      onClose={() => discard(onClose)}
      closeLabel={structureOnly ? '返回模型选择' : '关闭'}
      className={previewDraft ? 'ability-model-preview-dialog' : undefined}
    >
      <form
        className={`test-template-editor ability-model-editor${previewDraft ? ' ability-model-editor-split' : ''}${structureOnly ? ' ability-model-structure-editor' : ''}`}
        onSubmit={submit}
        aria-busy={pending}
      >
        <div className="ability-model-editor-config">
          <fieldset className="ability-model-fields" disabled={pending}>
            <div className="test-template-actions">
              <label>
                模型名称
                <input
                  value={name}
                  required
                  maxLength={80}
                  aria-invalid={!draft.name}
                  className={!draft.name ? 'field-invalid' : undefined}
                  onChange={(event) => {
                    setName(event.target.value);
                    setError('');
                  }}
                />
              </label>
              {kind && (
                <label>
                  模型类型
                  <select value={kind} disabled={!!model || !!fixedKind} onChange={(event) => {
                    const next = event.target.value === 'special' ? 'special' : 'fitness';
                    if (dimensions.some(d => d.metrics.some(m => m.selection)) &&
                      !window.confirm('切换模型类型将清空已选指标，保留维度名称。继续切换？')) return;
                    setKind(next);
                    changeDimensions(dimensions.map(d => ({ ...d, metrics: [blankMetric(nextKey.current++)] })));
                  }}>
                    <option value="fitness">体能</option>
                    <option value="special">专项</option>
                  </select>
                </label>
              )}
              {kind === 'special' && draft.dimensions.some(d => d.metrics.some(m => ergometerType(m.code))) &&
                <label>测功仪参考等级
                  <select value={ergLevel} onChange={e => setErgLevel(e.target.value as ErgLevel)}>
                    {ERGOMETER_LEVELS.map(level => <option key={level.code} value={level.code}>{level.label}</option>)}
                  </select>
                </label>}
              {model && deleteModel && (
                <button data-action="danger"
                  type="button"
                  className="secondary-button danger-button"
                  disabled={conflict}
                  onClick={removeModel}
                >
                  <Trash2 size={16} aria-hidden />
                  删除模型
                </button>
              )}
            </div>
            {dimensions.map((dimension, index) => (
              <fieldset key={dimension.key} className="ability-model-fields">
                <legend className="visually-hidden">
                  {dimension.name || `维度 ${index + 1}`}
                </legend>
                <div className="test-template-actions ability-dimension-heading">
                  <label className="ability-dimension-name-field">
                    <span className="visually-hidden">
                      {structureOnly ? `维度 ${index + 1} 名称` : '维度名称'}
                    </span>
                    <input
                      value={dimension.name}
                      required
                      maxLength={40}
                      aria-invalid={!dimension.name}
                      className={`ability-dimension-name${!dimension.name ? ' field-invalid' : ''}`}
                      onChange={(event) =>
                        updateDimension(dimension.key, { name: event.target.value })
                      }
                    />
                  </label>
                  <div className="ability-dimension-actions">
                    <button
                      type="button"
                      className="secondary-button ability-icon-button"
                      disabled={index === 0}
                      aria-label={`上移维度 ${index + 1}`}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp size={16} aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="secondary-button ability-icon-button"
                      disabled={index === dimensions.length - 1}
                      aria-label={`下移维度 ${index + 1}`}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown size={16} aria-hidden />
                    </button>
                    <button data-action="danger"
                      type="button"
                      className="secondary-button ability-icon-button ability-icon-danger"
                      aria-label={`删除维度 ${index + 1}`}
                      onClick={() =>
                        changeDimensions(dimensions.filter((item) => item.key !== dimension.key))
                      }
                    >
                      <Trash2 size={16} aria-hidden />
                    </button>
                  </div>
                </div>
                {!structureOnly &&
                  dimension.metrics.map((row, rowIndex) => {
                    const selectionKey = row.selection ? abilityMetricKey(row.selection) : '';
                    const option = choices.get(selectionKey);
                    const measurement = row.measurement ?? option?.metric.measurement;
                    const catalogMeasurement = option?.metric.measurement;
                    const metricOptions: MetricComboOption[] = [
                      ...(row.selection && !option
                        ? [{
                            key: selectionKey,
                            label: `${measurement?.label ?? row.selection.code} · 目录不可选`,
                            searchText: measurement?.label ?? row.selection.code,
                            disabled: false,
                          }]
                        : []),
                      ...options.map(({ metric, side, key }) => ({
                        key,
                        label: [
                          selectionKey === key && row.measurement
                            ? metricLabel(row.measurement.label, side)
                            : metricLabel(metric.measurement.label, side),
                          (selectionKey === key ? measurement : metric.measurement)?.unit,
                        ].filter(Boolean).join(' · '),
                        searchText: [
                          metric.measurement.label,
                          metric.measurement.protocol,
                          metric.domain,
                          metric.templateProjectName,
                        ].filter(Boolean).join(' '),
                        disabled:
                          selectionKey !== key &&
                          dimension.metrics.some(
                            (item) =>
                              item.selection && abilityMetricKey(item.selection) === key
                          ),
                      })),
                    ];
                    const selectMetric = (key: string) => {
                      const choice = choices.get(key);
                      update({
                        selection: choice?.selection ?? null,
                        measurement: choice?.metric.measurement,
                        source: choice ? 'catalog' : undefined,
                        basisMode: 'system',
                        target: '',
                      });
                    };
                    const newVersion =
                      catalogMeasurement &&
                      (!row.measurement ||
                        abilityMeasurementKey(catalogMeasurement) !==
                          abilityMeasurementKey(row.measurement));
                    const update = (changes: Partial<DraftMetric>) =>
                      updateDimension(dimension.key, {
                        metrics: dimension.metrics.map((item) =>
                          item.key === row.key ? { ...item, ...changes } : item
                        ),
                      });
                    const resultMetric = currentPreview?.result?.dimensions[index]?.metrics
                      .find(metric => abilityMetricKey(metric) === selectionKey);
                    const standard = resultMetric?.standard;
                    const standardUnsupported = standard?.unsupported;
                    const canEditStandard =
                      canEditStandards && !!syncStandards && !!standard && !standardUnsupported;
                    const championValue = row.championStandard ?? (standard?.value == null ? '' : String(standard.value));
                    const addition = row.addition;
                    if (addition) {
                      const change = (patch: Partial<typeof addition>) => {
                        const next = {...addition,...patch};
                        updateDimension(dimension.key, {
                          name: patch.label !== undefined && (!dimension.name || dimension.name === addition.label.slice(0,40))
                            ? patch.label.slice(0,40) : dimension.name,
                          metrics: dimension.metrics.map(item => item.key === row.key ? {...item,addition:next} : item),
                        });
                      };
                      return (
                        <fieldset key={row.key} className="ability-new-metric">
                          <legend>{abilityKindLabels[kind ?? fixedKind ?? 'fitness']}测试指标</legend>
                          <label>指标名称
                            <input value={addition.label} required maxLength={80} onChange={e=>change({label:e.target.value})}/>
                          </label>
                          <label>单位
                            <input value={addition.unit} required maxLength={24} onChange={e=>change({unit:e.target.value})}/>
                          </label>
                          <label>成绩方向
                            <select value={addition.direction} onChange={e=>change({direction:e.target.value === 'lower_better'?'lower_better':'higher_better'})}>
                              <option value="higher_better">越大越好</option>
                              <option value="lower_better">越小越好</option>
                            </select>
                          </label>
                          <label>冠军标准（选填）
                            <input type="number" min="0" step="any" value={addition.standard}
                              onChange={e=>change({standard:e.target.value})}/>
                          </label>
                          <button data-action="danger" type="button" className="secondary-button" onClick={()=>updateDimension(dimension.key,
                            {metrics:dimension.metrics.filter(item=>item.key!==row.key)})}>
                            <Trash2 size={16} aria-hidden/>移除指标
                          </button>
                          <p className="ability-new-metric-note">
                            新建指标从保存后开始记录成绩，不会继承同名旧指标的历史成绩。
                          </p>
                        </fieldset>
                      );
                    }
                    return (
                      <div key={row.key} className="ability-metric-row">
                        <div className="ability-metric-first-row">
                        <label className="ability-inline-field">
                          <span>测试指标</span>
                          <MetricCombobox
                            options={metricOptions}
                            value={selectionKey}
                            onSelect={selectMetric}
                          />
                        </label>
                        {row.selection && (
                          <label className="ability-inline-field">
                            <span>评分依据</span>
                            <select
                              value={row.basisMode ?? 'legacy'}
                              disabled={!measurement}
                              onChange={(event) => {
                                const basisMode =
                                  event.target.value === 'team' ? 'team' : 'system';
                                update({ basisMode, target: '' });
                              }}
                            >
                              {!row.basisMode && (
                                <option value="legacy" disabled>
                                  旧规则（系统参考优先）
                                </option>
                              )}
                              <option value="system">系统参考</option>
                              <option value="team" disabled={!measurement?.allowsTarget}>
                                队伍目标
                              </option>
                            </select>
                          </label>
                        )}
                        {row.selection && newVersion && (
                          <button
                            type="button"
                            className="secondary-button ability-icon-button ability-metric-tool"
                            title={row.measurement ? '改用目录版本' : '核对并采用目录口径'}
                            aria-label={row.measurement ? '改用目录版本' : '核对并采用目录口径'}
                            onClick={() => {
                              const preserveTarget =
                                measurement?.unit === catalogMeasurement.unit &&
                                measurement?.direction === catalogMeasurement.direction &&
                                catalogMeasurement.allowsTarget;
                              update({
                                measurement: catalogMeasurement,
                                source: 'catalog',
                                ...(!preserveTarget && { target: '', basisMode: 'system' }),
                              });
                            }}
                          >
                            <RefreshCw size={14} aria-hidden />
                          </button>
                        )}
                        {(row.basisMode === 'team' || (!row.basisMode && row.target)) && (
                          <label className="ability-inline-field ability-metric-target">
                            <span>
                              {row.basisMode === 'team' ? '队伍目标' : '后备目标'}
                              {measurement?.unit ? `（${measurement.unit}）` : ''}
                            </span>
                            <input
                              type="number"
                              step="any"
                              value={row.target}
                              disabled={!measurement?.allowsTarget}
                              required={row.basisMode === 'team'}
                              onChange={(event) => update({ target: event.target.value })}
                            />
                          </label>
                        )}
                        </div>
                        <div className="test-template-actions ability-metric-standard-row">
                          {row.selection && (
                            <label className="ability-inline-field ability-metric-champion-field">
                              <span>冠军标准</span>
                              <span className="ability-champion-control">
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={championValue}
                                  disabled={!canEditStandard}
                                  aria-invalid={row.championStandard !== undefined && !(Number(row.championStandard) > 0)}
                                  onChange={(event) => update({ championStandard: event.target.value })}
                                />
                                {(standard?.unit || measurement?.unit) && (
                                  <small>{standard?.unit || measurement?.unit}</small>
                                )}
                              </span>
                            </label>
                          )}
                          {row.selection && standardUnsupported && (
                            <span className="ability-champion-hint" role="note">
                              {standardUnsupported}
                              {standard?.unsupportedCode === 'direction' && fixedKind && measurement?.unit && (
                                <button
                                  type="button"
                                  className="secondary-button ability-metric-action"
                                  title="将新建同名同单位、方向明确的指标；原指标的历史成绩不会迁移。"
                                  onClick={() => {
                                    const key = nextKey.current++;
                                    updateDimension(dimension.key, {
                                      metrics: dimension.metrics.map((item) =>
                                        item.key === row.key
                                          ? {
                                              ...blankMetric(key),
                                              addition: {
                                                code: 'inline:' + key,
                                                label: measurement.label.slice(0, 80),
                                                unit: measurement.unit,
                                                standard: '',
                                                direction:
                                                  measurement.unit === 's' || fixedKind === 'special'
                                                    ? 'lower_better'
                                                    : 'higher_better',
                                              },
                                            }
                                          : item
                                      ),
                                    });
                                  }}
                                >
                                  换成有方向的同名指标
                                </button>
                              )}
                            </span>
                          )}
                          {row.selection && !standard && !draftError && (
                            <span className="ability-champion-hint" role="status">
                              正在读取标准…
                            </span>
                          )}
                            {rowIndex === 0 && !structureOnly && (
                              <>
                                <button data-action="edit"
                                  type="button"
                                  className="secondary-button ability-metric-action"
                                  disabled={dimension.metrics.length >= 30}
                                  onClick={() =>
                                    updateDimension(dimension.key, {
                                      metrics: [...dimension.metrics, blankMetric(nextKey.current++)],
                                    })
                                  }
                                >
                                  <Plus size={16} aria-hidden />
                                  {fixedKind ? '选择已有指标' : '添加指标'}
                                </button>
                                {fixedKind && (
                                  <button data-action="edit" type="button" className="secondary-button ability-metric-action"
                                    disabled={dimension.metrics.length >= 30 && dimension.metrics.every(item => item.selection || item.addition)}
                                    onClick={() => {
                                      const key = nextKey.current++;
                                      updateDimension(dimension.key, {
                                        metrics: [...dimension.metrics.filter(item=>item.selection || item.addition), {
                                          ...blankMetric(key), addition: {code:'inline:'+key,label:'',unit:'',standard:'',
                                            direction:fixedKind==='special'?'lower_better':'higher_better'},
                                        }],
                                      });
                                    }}>
                                    <Plus size={16} aria-hidden/>新建测试指标
                                  </button>
                                )}
                              </>
                            )}
                            <button data-action="danger"
                              type="button"
                              className="secondary-button ability-metric-action ability-icon-danger"
                              aria-label="删除指标"
                              onClick={() =>
                                updateDimension(dimension.key, {
                                  metrics: dimension.metrics.filter((item) => item.key !== row.key),
                                })
                              }
                            >
                              <Trash2 size={14} aria-hidden />删除指标
                            </button>
                        </div>
                      </div>
                    );
                  })}
                {dimension.metrics.length === 0 && !structureOnly && (
                  <div className="test-template-actions ability-metric-standard-row">
                    <button data-action="edit"
                      type="button"
                      className="secondary-button ability-metric-action"
                      onClick={() =>
                        updateDimension(dimension.key, {
                          metrics: [blankMetric(nextKey.current++)],
                        })
                      }
                    >
                      <Plus size={16} aria-hidden />
                      {fixedKind ? '选择已有指标' : '添加指标'}
                    </button>
                    {fixedKind && (
                      <button data-action="edit"
                        type="button"
                        className="secondary-button ability-metric-action"
                        onClick={() => {
                          const key = nextKey.current++;
                          updateDimension(dimension.key, {
                            metrics: [{
                              ...blankMetric(key),
                              addition: {
                                code: 'inline:' + key,
                                label: '',
                                unit: '',
                                standard: '',
                                direction: fixedKind === 'special' ? 'lower_better' : 'higher_better',
                              },
                            }],
                          });
                        }}
                      >
                        <Plus size={16} aria-hidden />新建测试指标
                      </button>
                    )}
                  </div>
                )}
              </fieldset>
            ))}
            <div className="test-template-actions">
              <button data-action="edit"
                type="button"
                className="secondary-button"
                disabled={dimensions.length >= 20}
                onClick={() =>
                  changeDimensions([
                    ...dimensions,
                    { key: nextKey.current++, name: `维度 ${dimensions.length + 1}`, metrics: [blankMetric(0)] },
                  ])
                }
              >
                <Plus size={16} aria-hidden />
                添加维度
              </button>
              <button data-action="save" type="submit" className="primary-button" disabled={conflict}>
                保存模型
              </button>
            </div>
          </fieldset>
          <p ref={errorRef} role="alert" className={error ? undefined : 'visually-hidden'}>
            {error}
          </p>
          {syncNotice && (
            <section className="ability-sync-notice" aria-label="冠军标准同步结果">
              <p>模型已保存，以下冠军标准尚未同步：</p>
              <ul>
                {syncNotice.failures.map((failure, position) => (
                  <li key={`${failure.label}-${position}`}>
                    {failure.label} · {failure.reason}
                  </li>
                ))}
                {syncNotice.skipped.map((label, position) => (
                  <li key={`${label}-${position}`}>
                    {label} · 标准读取未完成，请待预览计算完成后重新保存。
                  </li>
                ))}
              </ul>
              <div className="test-template-actions">
                {syncNotice.failures.some((failure) => failure.change) && (
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={pending}
                    onClick={retryStandards}
                  >
                    重试同步
                  </button>
                )}
                <button
                  type="button"
                  className="primary-button"
                  disabled={pending}
                  onClick={() => {
                    const saved = savedModel;
                    setSyncNotice(null);
                    if (saved) onSaved(saved);
                  }}
                >
                  知道了
                </button>
              </div>
            </section>
          )}
          {conflict && (
            <section aria-label="保存冲突">
              <p>草稿已保留。查看队伍最新版本，核对后再保存。</p>
              {!latest ? (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={pending}
                  onClick={loadLatest}
                >
                  查看最新版本
                </button>
              ) : (
                <>
                  <h3>
                    {latest.name} · 修订 {latest.revision}
                  </h3>
                  <ul>
                    {latest.dimensions.map((dimension, index) => (
                      <li key={index}>
                        {dimension.name}
                        {!structureOnly && (
                          <ul>
                            {dimension.metrics.map((item) => (
                              <li key={abilityMetricKey(item)}>
                                {metricLabel(item.measurement?.label ?? item.code, item.side)}
                                {item.measurement?.protocol && ` · ${item.measurement.protocol}`}
                                {item.measurement?.protocolVersion &&
                                  ` · v${item.measurement.protocolVersion}`}
                                {` · ${item.basisMode === 'team' ? '队伍目标' : item.basisMode === 'system' ? '系统参考' : '旧规则'}`}
                                {item.target !== null &&
                                  ` · ${item.target} ${item.measurement?.unit ?? ''}`}
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    ))}
                  </ul>
                  <button data-action="edit"
                    type="button"
                    className="secondary-button"
                    onClick={() => {
                      setSavedModel(latest);
                      setLatest(undefined);
                      setError('');
                      setConflict(false);
                    }}
                  >
                    已核对，保留草稿继续编辑
                  </button>
                </>
              )}
            </section>
          )}
        </div>
        {previewDraft && (
          <section className="ability-model-live-preview" aria-label="雷达图预览">
            <h3>雷达图预览</h3>
            <p className="ability-model-preview-status" role="status">
              {conflict
                ? '模型已更新，请先核对最新版本。'
                : (currentPreview?.error ?? (draftError || (!currentPreview ? '正在计算…' : '')))}
            </p>
            {previewAxes.length > 0 && (
              <AbilityRadar
                result={
                  currentPreview?.result ?? {
                    dimensions: previewAxes,
                    beforeDimensions: previewAxes,
                  }
                }
                showDetails={Boolean(currentPreview?.result)}
                compact={structureOnly}
              />
            )}
          </section>
        )}
      </form>
    </TemplatePreviewDialog>
  );
}

function AbilityModelConfiguration({
  teamView,
  fixedKind,
  data,
  loadModel,
  previewDraft,
  saveDraft,
  deleteModel,
  onDefault,
  onApply,
  onSaved,
  canEditStandards,
  syncStandards,
  onClose,
}: {
  teamView: boolean;
  data: AbilityModelsPayload;
  fixedKind?: AbilityKind;
  loadModel: (id: string, signal?: AbortSignal) => Promise<AbilityModelsPayload>;
  previewDraft: (draft: AbilityModelDraft, signal: AbortSignal) => Promise<AbilityResult>;
  saveDraft: (draft: AbilityModelDraft) => Promise<AbilityModel>;
  deleteModel: (id: string, revision: number) => Promise<void>;
  onDefault: (id: string | null) => Promise<void>;
  onApply: (id: string) => void;
  onSaved: (model: AbilityModel) => void;
  canEditStandards: boolean;
  syncStandards: (changes: StandardChange[], model: AbilityModel) => Promise<StandardSyncFailure[]>;
  onClose: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [defaultError, setDefaultError] = useState('');
  const [choice, setChoice] = useState(data.selectedId ?? '');
  const [editing, setEditing] = useState<'existing' | 'new' | null>(null);
  const [preview, setPreview] = useState<{ id: string; result: AbilityResult | null }>();
  const [retry, setRetry] = useState(0);
  const originalChoice = data.selectedId ?? '';
  const selected = data.models.find(({ id }) => id === choice) ?? null;
  const model = selected ?? data.defaultModel;
  const current = choice === originalChoice ? data : preview?.id === choice ? preview : undefined;

  useEffect(() => {
    if (teamView || !choice || choice === originalChoice || editing) return;
    const controller = new AbortController();
    loadModel(choice, controller.signal).then(
      ({ result }) => {
        if (!controller.signal.aborted) setPreview({ id: choice, result });
      },
      () => {
        if (!controller.signal.aborted) setPreview({ id: choice, result: null });
      }
    );
    return () => controller.abort();
  }, [teamView, choice, originalChoice, editing, loadModel, retry]);

  if (data.canEdit && (editing || (!model && fixedKind))) {
    return (
      <AbilityEditor
        fixedKind={fixedKind}
        model={editing === 'existing' ? selected : null}
        defaultModel={editing === 'existing' ? data.defaultModel : undefined}
        structureOnly={!fixedKind && editing === 'existing' && !selected?.kind}
        catalog={data.catalog}
        loadModel={loadModel}
        previewDraft={teamView ? undefined : previewDraft}
        saveDraft={saveDraft}
        deleteModel={deleteModel}
        onSaved={onSaved}
        canEditStandards={canEditStandards}
        syncStandards={syncStandards}
        onClose={() => model ? setEditing(null) : onClose()}
      />
    );
  }

  return (
    <TemplatePreviewDialog
      title={data.canEdit ? '配置队伍能力模型' : '选择能力模型'}
      className="ability-model-preview-dialog"
      closeLabel="关闭"
      busy={false}
      onClose={onClose}
    >
      <div className="test-template-actions ability-model-picker">
        <label>
          选择模型
          <select value={choice} onChange={(event) => setChoice(event.target.value)}>
            {data.defaultModel && <option value="">{data.defaultModel.name}</option>}
            {data.models.map(({ id, name, kind }) => (
              <option key={id} value={id}>
                {kind ? abilityKindLabels[kind] : '原有模型'} · {name}
              </option>
            ))}
          </select>
        </label>
        {data.models.length > 1 && (
          <button
            type="button"
            className="primary-button"
            disabled={choice === originalChoice}
            onClick={() => onApply(choice)}
          >
            应用模型
          </button>
        )}
        {data.canEdit && choice && (
          <button type="button" className="secondary-button" disabled={pending}
            onClick={async () => {
              setPending(true);
              try { await onDefault(choice === data.teamDefaultId ? null : choice); }
              catch (error) { setDefaultError(error instanceof Error ? error.message : '默认模型保存失败'); }
              finally { setPending(false); }
            }}>
            {choice === data.teamDefaultId ? '取消小队默认' : '设为小队默认'}
          </button>
        )}
        {defaultError && <span role="alert">{defaultError}</span>}
        {data.canEdit && model && (
          <>
            <button data-action="edit"
              type="button"
              className="secondary-button"
              onClick={() => setEditing('existing')}
            >
              <Pencil size={16} aria-hidden />
              编辑模型
            </button>
            <button data-action="edit" type="button" className="secondary-button" onClick={() => setEditing('new')}>
              <Plus size={16} aria-hidden />
              新建模型
            </button>
          </>
        )}
      </div>
      <div className={teamView ? "ability-model-layout" : "ability-model-layout ability-model-editor-split"}>
        <ol className="ability-model-dimension-list" aria-label="模型维度">
          {model?.dimensions.map(({ name }, index) => (
            <li key={index}>{name}</li>
          ))}
        </ol>
        {!teamView && <section className="ability-model-live-preview" aria-label="雷达图预览">
          <h3>雷达图预览</h3>
          {!current ? (
            <ContentState kind="loading" title="正在读取预览" />
          ) : current.result ? (
            <AbilityRadar compact result={current.result} />
          ) : (
            <ContentState
              kind="error"
              title="预览读取失败"
              action={
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    setPreview(undefined);
                    setRetry((attempt) => attempt + 1);
                  }}
                >
                  重试
                </button>
              }
            />
          )}
        </section>}
      </div>
    </TemplatePreviewDialog>
  );
}

export function AthleteAbilityCard(scope: Scope) {
  return <AbilityModelWorkspace {...scope} />;
}

export function AbilityModelWorkspace(scope: Scope & {
  renderTeam?: (data: AbilityModelsPayload, actions: {
    saved: (model: AbilityModel) => void;
    refresh: () => void;
    configure: () => void;
    select: (id: string) => void;
    edit: (item: StandardEdit) => void;
  }) => ReactNode;
}) {
  const comparison = Boolean(scope.renderTeam);
  const { athleteId, from, to, kind, profile } = scope;
  const [edit,setEdit] = useState<(StandardEdit & {key:string}) | null>(null);
  const [standardError,setStandardError] = useState('');
  const [saving,setSaving] = useState(false);
  const [selection, setSelection] = useState<{ teamId: number | null; id: string } | null>(null);
  const [version, setVersion] = useState(0);
  const [configurationKey, setConfigurationKey] = useState<string | null>(null);
  const [entryKey, setEntryKey] = useState<string | null>(null);
  const [emptyFlash, setEmptyFlash] = useState(false);
  const emptyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!emptyFlash) return;
    const timer = window.setTimeout(() => setEmptyFlash(false), 1600);
    return () => window.clearTimeout(timer);
  }, [emptyFlash]);
  const [response, setResponse] = useState<{
    key: string;
    teamId: number | null;
    data: AbilityModelsPayload | null;
  }>();
  const requestedTeam = scope.teamId;
  const teamId = requestedTeam ?? response?.data?.teamId ?? null;
  const selectedId = selection?.teamId === teamId ? selection.id : undefined;
  const queryKey = `${athleteId}:${requestedTeam}:${kind}:${from}:${to}:${selectedId ?? ''}:${version}:${scope.refreshKey ?? 0}`;
  // 其他标签页可能已保存模型或导入成绩。返回时刷新，编辑中的草稿仍由版本校验保护。
  useEffect(() => {
    if (configurationKey === queryKey || entryKey === queryKey || edit?.key === queryKey) return;
    const refresh = () => {
      if (document.visibilityState === 'visible' && !document.querySelector('dialog[open]')) setVersion(value => value + 1);
    };
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, [configurationKey, entryKey, edit, queryKey]);
  const previewDraft = useCallback(
    (draft: AbilityModelDraft, signal: AbortSignal) =>
      teamId === null
        ? Promise.reject(new Error('运动员尚未加入队伍。'))
        : api.previewAbilityModel(athleteId, teamId, from, to, draft, signal),
    [athleteId, teamId, from, to]
  );
  const loadModel = useCallback(
    (id: string, signal?: AbortSignal) =>
      api.abilityModels(athleteId, teamId, from, to, id, signal, kind, profile),
    [athleteId, teamId, from, to, kind, profile]
  );
  useEffect(() => {
    const controller = new AbortController();
    api
      .abilityModels(athleteId, requestedTeam, from, to, selectedId, controller.signal, kind, profile, comparison)
      .then((data) => {
        if (!controller.signal.aborted) setResponse({ key: queryKey, teamId: requestedTeam ?? data.teamId ?? null, data });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (selectedId && error instanceof ApiRequestError && error.status === 404) {
          setSelection((current) =>
            current?.id === selectedId ? null : current
          );
          return;
        }
        setResponse({ key: queryKey, teamId: requestedTeam, data: null });
      });
    return () => controller.abort();
  }, [athleteId, requestedTeam, from, to, selectedId, queryKey, kind, profile, comparison]);

  const current = response?.key === queryKey ? response : null;
  const data = current?.data;
  const available = current ? data : response?.teamId === teamId ? response?.data : null;
  const selectedModel = data?.models.find((model) => model.id === data.selectedId) ?? null;
  const closeDialog = () => setConfigurationKey(null);
  const saveDraft = (draft: AbilityModelDraft) =>
    teamId === null
      ? Promise.reject(new Error('运动员尚未加入队伍。'))
      : api.saveAbilityModel(athleteId, teamId, from, to, draft);
  async function deleteModel(id: string, revision: number) {
    if (teamId === null) throw new Error('运动员尚未加入队伍。');
    try {
      await api.deleteAbilityModel(athleteId, teamId, from, to, id, revision);
    } catch (error) {
      if (!(error instanceof ApiRequestError && error.code === 'ABILITY_MODEL_NOT_FOUND')) {
        throw error;
      }
    }
    closeDialog();
    setSelection((current) => (current?.teamId === teamId && current.id === id ? null : current));
    setVersion((currentVersion) => currentVersion + 1);
  }

  function onSaved(model: AbilityModel) {
    closeDialog();
    setResponse((previous) =>
      previous?.data
        ? {
            ...previous,
            data: {
              ...previous.data,
              selectedId: model.id,
              models: [...previous.data.models.filter((item) => item.id !== model.id), model],
            },
          }
        : previous
    );
    setSelection({ teamId, id: model.id });
    setVersion((currentVersion) => currentVersion + 1);
  }

  async function syncStandards(
    changes: StandardChange[],
    model: AbilityModel
  ): Promise<StandardSyncFailure[]> {
    if (!data?.project || !isProject(data.project))
      return changes.map((change) => ({
        label: change.label,
        reason: '当前项目冠军标准不可维护。',
        change,
      }));
    const failures: StandardSyncFailure[] = [];
    for (const change of changes) {
      const { standard, value } = change;
      try {
        if (standard.physicalId) {
          await api.updatePhysicalChampionValues({ project: data.project, values: [
            { id: standard.physicalId, expectedRevision: standard.revision ?? 0, value },
          ] });
        } else if (standard.physicalGroup && standard.physicalKey) {
          await api.updatePhysicalChampionValues({ project: data.project, groupId: standard.physicalGroup,
            effectiveFrom: from, values: [{ key: standard.physicalKey, value }] });
        } else if (standard.physicalGroup && standard.physicalCode) {
          await api.addPhysicalChampionDimension({ project: data.project, groupId: standard.physicalGroup,
            metricCode: standard.physicalCode, value, effectiveFrom: from });
        } else if (standard.token && teamId) {
          await api.saveAbilityStandard(athleteId, from, to, model.id, {
            teamId, revision: model.revision, dimension: change.dimension, metric: change.metric,
            token: standard.token, expectedRevision: standard.revision ?? 0, value,
          });
        } else throw new Error('标准口径已更新，请重新加载后再试。');
      } catch (cause) {
        // 单项失败不中断其余指标，失败明细交由编辑弹窗展示并支持重试。
        failures.push({
          label: change.label,
          reason: cause instanceof Error ? cause.message : '冠军标准同步失败。',
          change,
        });
      }
    }
    if (failures.length < changes.length) {
      setVersion((currentVersion) => currentVersion + 1);
      scope.onStandardSaved?.();
    }
    return failures;
  }

  return (
    <>
    {scope.renderTeam ? !current ? <ContentState kind="loading" title="正在读取队伍模型" /> :
      !data ? <ContentState kind="error" title="读取队伍模型失败" action={
        <button type="button" className="secondary-button" onClick={() => setVersion(v => v+1)}>重试</button>
      } /> : scope.renderTeam(data, {
        saved: onSaved,
        refresh: () => setVersion(v => v + 1),
        configure: () => setConfigurationKey(queryKey),
        select: id => setSelection({teamId, id}),
        edit: item => { setStandardError(''); setEdit({...item,key:queryKey}); },
      }) : (
    <AppCard
      variant="chart"
      className="professional-panel analysis-feature-panel personal-ability-card"
    >
      <header className="personal-analysis-card-heading">
        <h3>{scope.title ?? (kind === 'fitness' ? '体能雷达图' : '专项能力雷达图')}</h3>
        {(available?.canEdit || (available?.models.length ?? 0) > 1) && (
          <div className="ability-card-actions">
            {profile && data?.canEdit && (
              <button
                type="button"
                className="primary-button" data-action="edit"
                onClick={() => {
                  if (data.result) setEntryKey(queryKey);
                  else {
                    emptyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    setEmptyFlash(true);
                  }
                }}
              >
                <Pencil size={14} aria-hidden />
                录入/编辑
              </button>
            )}
            <button data-action="edit"
              type="button"
              className="secondary-button"
              aria-disabled={!data}
              onClick={() => data && setConfigurationKey(queryKey)}
            >
              <Settings2 size={14} aria-hidden />
              {available?.canEdit ? '配置能力模型' : '切换模型'}
            </button>
          </div>
        )}
      </header>
      <div className="ability-radar-body">
        <div aria-busy={!current}>
          {!current ? (
            <ContentState kind="loading" title="正在读取能力模型" />
          ) : !data ? (
            <ContentState
              kind="error"
              title="能力模型读取失败"
              action={
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => setVersion((value) => value + 1)}
                >
                  重试
                </button>
              }
            />
          ) : !data.result ? (
            <div ref={emptyRef} className={emptyFlash ? 'ability-empty-flash' : undefined}>
              <ContentState
                kind="empty"
                title={`尚未配置${kind ? abilityKindLabels[kind] : '队伍'}能力模型`}
                description="请先配置模型后再录入成绩。"
              />
            </div>
          ) : (
            <>
              <p className="ability-model-name">
                {selectedModel && !selectedModel.kind && '原有模型 · '}
                {selectedModel?.name ?? data.defaultModel?.name}
              </p>
              {data.result.scoreDates && (
                <p>
                  历史评分 · 上一次 {data.result.scoreDates.previous ?? '—'} · 本次{' '}
                  {data.result.scoreDates.current}
                </p>
              )}
              {data.historicalScores && (
                <details>
                  <summary>历史评分</summary>
                  {data.historicalScores.map(row => (
                    <p key={row.date}>{row.date} · {row.scores.map((score, index) =>
                      data.result?.dimensions[index]?.name + ' ' + score + ' 分').join(' · ')}</p>
                  ))}
                </details>
              )}
              <AbilityRadar result={data.result} />
            </>
          )}
        </div>
      </div>
    </AppCard>)}
      {entryKey === queryKey && data?.canEdit && data.result && teamId !== null && (
        <AbilityResultDialog
          athleteId={athleteId}
          teamId={teamId}
          modelId={data.selectedId}
          kind={kind}
          from={from}
          to={to}
          name={selectedModel?.name ?? data.defaultModel?.name ?? '测试结果'}
          onClose={() => setEntryKey(null)}
          onSaved={() => {
            setEntryKey(null);
            setVersion(value => value + 1);
            scope.onResultsSaved?.();
          }}
        />
      )}
      {edit?.key === queryKey && data && teamId && (
        <TemplatePreviewDialog title={edit.label + ' · 项目共享标准'} closeLabel="关闭" busy={saving} onClose={() => setEdit(null)}>
          <form className="test-template-editor" onSubmit={async event => {
            event.preventDefault();
            const value = Number(new FormData(event.currentTarget).get('value'));
            if (!(value > 0 && Number.isFinite(value))) return setStandardError('请输入大于零的参考值。');
            const {standard,dimension,metric} = edit;
            setSaving(true);
            try {
              if (standard.physicalGroup && data.project && isProject(data.project)) {
                const group = {project:data.project,groupId:standard.physicalGroup,effectiveFrom:from};
                if (standard.physicalKey) await api.updatePhysicalChampionValues({...group, values:[{key:standard.physicalKey,value}]});
                else await api.addPhysicalChampionDimension({...group,metricCode:standard.physicalCode!,value});
              } else if (standard.physicalId && data.project && isProject(data.project)) {
                await api.updatePhysicalChampionValues({project:data.project, values:[{id:standard.physicalId,expectedRevision:standard.revision!,value}]});
              } else if (selectedModel && standard.token) {
                await api.saveAbilityStandard(athleteId,from,to,selectedModel.id,{
                  teamId,revision:selectedModel.revision,dimension,metric,token:standard.token,expectedRevision:standard.revision!,value,
                });
              } else throw new Error('模型已更新，请刷新。');
              setEdit(null);
              setVersion(v => v+1);
              scope.onStandardSaved?.();
            } catch (cause) {setStandardError(cause instanceof Error ? cause.message : '保存失败。');}
            finally {setSaving(false);}
          }}>
            <label>{edit.standard.scope} · 手填参考（{edit.standard.unit}）
              <input type="number" step="any" name="value" defaultValue={edit.standard.value ?? ''} required disabled={saving}/>
            </label>
            {standardError && <p role="alert">{standardError}</p>}
            <div className="test-template-actions">
              <button className="secondary-button" disabled={saving} type="button" onClick={() => setEdit(null)}>取消</button>
              <button data-action="save" className="primary-button" disabled={saving} type="submit">保存标准</button>
            </div>
          </form>
        </TemplatePreviewDialog>
      )}
      {configurationKey === queryKey && data && (
        <AbilityModelConfiguration
          teamView={comparison}
          fixedKind={kind}
          data={data}
          loadModel={loadModel}
          previewDraft={previewDraft}
          saveDraft={saveDraft}
          deleteModel={deleteModel}
          onDefault={async id => {
            if (!teamId) return;
            await api.setTeamAbilityDefault(athleteId, teamId, kind, from, to, id);
            closeDialog();
            setSelection(null);
            setVersion(v => v + 1);
          }}
          onApply={(id) => {
            closeDialog();
            setSelection({ teamId, id });
          }}
          onSaved={onSaved}
          canEditStandards={!!data.canEditStandards}
          syncStandards={syncStandards}
          onClose={closeDialog}
        />
      )}
    </>
  );
}
