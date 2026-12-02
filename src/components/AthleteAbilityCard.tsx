import type { EChartsOption } from 'echarts';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  abilityMeasurementKey,
  abilityMetricKey,
  legacyAbilityMeasurementKey,
  type AbilityDraftMetric,
  type AbilityMeasurement,
  type AbilityMetricInput,
  type AbilityMetricOption,
  type AbilityModel,
  type AbilityModelDraft,
  type AbilityModelsPayload,
  type AbilityResult,
} from '../../shared/ability-model';
import { testMeasurementSideLabels, testMeasurementSides } from '../../shared/test-template';
import { api, ApiRequestError } from '../api';
import { EChart } from './EChart';
import { AppCard, ContentState } from './PageLayout';
import { profileRadarFrame } from './profile-radar-frame';
import { TemplatePreviewDialog } from './TemplatePreviewDialog';
import './AthleteAbilityCard.css';

type Scope = { athleteId: number; teamId: number | null; from: string; to: string };
type MetricResult = AbilityResult['dimensions'][number]['metrics'][number];
const scoreFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
const valueFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 8 });

function metricLabel(label: string, side: AbilityMetricInput['side']) {
  const suffix = testMeasurementSideLabels[side];
  return suffix ? `${label} · ${suffix}` : label;
}

const metricStatusLabels = {
  scored: '已评分',
  unmeasured: '待测',
  no_reference: '缺少适用参考',
  check_configuration: '测试配置需核对',
  unscorable: '实测值不适用当前评分规则',
};

function metricDetail(item: MetricResult) {
  const score =
    item.score === null ? metricStatusLabels[item.status] : `${scoreFormat.format(item.score)} 分`;
  const observed =
    item.value === null
      ? score
      : [item.date, `${valueFormat.format(item.value)} ${item.unit}`.trim(), score].join(' · ');
  if (!item.basis || item.reference === null) {
    return item.target === null
      ? observed
      : `${observed} · ${item.basisMode === 'team' ? '队伍目标' : '旧规则后备目标'} ${valueFormat.format(item.target)} ${item.unit}`.trim();
  }
  const evaluated =
    item.evaluatedValue === null
      ? ''
      : ` · 评价值 ${valueFormat.format(item.evaluatedValue)} ${item.referenceUnit}`;
  const formula =
    item.method === 'higher_better'
      ? ' · 评价值 ÷ 参考值'
      : item.method === 'lower_better'
        ? ' · 参考值 ÷ 评价值'
        : '';
  const basis =
    item.basisSource === 'system' && item.method !== 'threshold'
      ? `系统参考 · ${item.basis}`
      : item.basis;
  return `${observed}${evaluated} · ${basis} ${valueFormat.format(item.reference)} ${item.referenceUnit}${formula}`.trim();
}

function AbilityRadar({ result }: { result: AbilityResult }) {
  const { dimensions } = result;
  const complete = dimensions.every((dimension) => dimension.score !== null);
  const details = useRef<Array<HTMLDetailsElement | null>>([]);
  const labels = dimensions.map((dimension) => dimension.name);
  const frame = profileRadarFrame(labels, 100, true);
  function showDimension(event: unknown) {
    if (
      typeof event !== 'object' ||
      event === null ||
      !('targetType' in event) ||
      event.targetType !== 'axisName' ||
      !('name' in event)
    )
      return;
    dimensions.forEach(({ name }, index) => {
      const detail = details.current[index];
      if (event.name === name && detail) {
        detail.open = true;
        detail.scrollIntoView({ block: 'nearest' });
      }
    });
  }
  const option: EChartsOption = {
    animation: false,
    radar: {
      ...frame,
      splitNumber: 5,
      splitArea: { show: false },
    },
    legend: { top: 0, itemWidth: 12, itemHeight: 12 },
    tooltip: {
      trigger: 'item',
      renderMode: 'richText',
      confine: true,
      formatter: () =>
        dimensions
          .map((dimension) =>
            [
              dimension.name,
              ...dimension.metrics.map(
                (item) => `${metricLabel(item.label, item.side)} · ${metricDetail(item)}`
              ),
            ].join('\n')
          )
          .join('\n\n'),
    },
    series: [
      {
        type: 'radar',
        data: [
          {
            name: '满分（100 分）',
            value: dimensions.map(() => 100),
            symbol: 'none',
            itemStyle: { color: '#bd4937' },
            lineStyle: { type: 'dashed', width: 2 },
          },
          ...(complete
            ? [
                {
                  name: '当前得分',
                  value: dimensions.map((dimension) => dimension.score),
                  symbol: 'circle',
                  symbolSize: 6,
                  itemStyle: { color: '#176f7f' },
                  lineStyle: { width: 2 },
                  areaStyle: { color: 'rgba(27, 157, 149, 0.24)' },
                },
              ]
            : []),
        ],
      },
    ],
  };
  return (
    <section className="ability-radar-result" aria-label="能力维度评分">
      <EChart
        option={option}
        onChartClick={showDimension}
        label={
          complete
            ? '各项能力当前得分与 100 分满分对照'
            : '雷达图显示 100 分满分轮廓，已评分维度和缺项原因可在下方查看'
        }
      />
      <div className="ability-radar-details">
        {dimensions.map((dimension, index) => (
          <details
            key={`${index}:${dimension.name}`}
            ref={(element) => {
              details.current[index] = element;
            }}
          >
            <summary>
              {dimension.name} ·{' '}
              {dimension.score === null
                ? `${[...new Set(dimension.metrics.filter((item) => item.score === null).map((item) => metricStatusLabels[item.status]))].join('、')}（${dimension.validCount}/${dimension.metrics.length} 项已评分）`
                : `${scoreFormat.format(dimension.score)} 分`}
            </summary>
            <ul>
              {dimension.metrics.map((item) => (
                <li key={abilityMetricKey(item)}>
                  <strong>{metricLabel(item.label, item.side)}</strong>
                  <span>
                    {metricDetail(item)}
                    {item.protocol && ` · ${item.protocol}`}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
    </section>
  );
}

type MetricIdentity = Pick<AbilityMetricInput, 'code' | 'projectId' | 'side'>;
type DraftMetric = {
  key: number;
  selection: MetricIdentity | null;
  target: string;
  basisMode?: AbilityMetricInput['basisMode'];
  measurement?: AbilityMeasurement;
  source?: 'saved' | 'catalog';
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
  key: number
): DraftMetric {
  return {
    key,
    selection,
    target: target?.toString() ?? '',
    basisMode,
    measurement,
    source: 'saved',
  };
}

function AbilityEditor({
  scope,
  model,
  catalog,
  onClose,
  onCreate,
  onSaved,
}: {
  scope: Scope;
  model: AbilityModel | null;
  catalog: AbilityMetricOption[];
  onClose: () => void;
  onCreate: () => void;
  onSaved: (model: AbilityModel) => void;
}) {
  const nextKey = useRef(30);
  const [name, setName] = useState(model?.name ?? '');
  const [dimensions, setDimensions] = useState<DraftDimension[]>(() =>
    model
      ? model.dimensions.map((dimension, index) => ({
          key: index,
          name: dimension.name,
          metrics: dimension.metrics.map(storedDraftMetric),
        }))
      : [0, 1, 2].map((key) => ({ key, name: '', metrics: [blankMetric(0)] }))
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<AbilityResult | null>(null);
  const [revision, setRevision] = useState(model?.revision);
  const [conflict, setConflict] = useState(false);
  const [latest, setLatest] = useState<AbilityModel>();
  const [updatedCatalog, setUpdatedCatalog] = useState<AbilityMetricOption[]>();
  const draftSignature = JSON.stringify([name, dimensions]);
  const initialSignature = useRef(draftSignature);
  const options = (updatedCatalog ?? catalog).flatMap((metric) =>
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
      setPreview(null);
    }
    setError(cause instanceof Error ? cause.message : '能力模型操作失败。');
  }

  async function loadLatest() {
    if (!model || pending) return;
    setPending(true);
    setError('');
    try {
      const data = await api.abilityModels(
        scope.athleteId,
        scope.teamId,
        scope.from,
        scope.to,
        model.id
      );
      const next = data.models.find((item) => item.id === model.id);
      if (!data.canEdit || !next) throw new Error('当前队伍的模型已不可编辑。');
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
    setPreview(null);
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

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const saving = submitter instanceof HTMLButtonElement && submitter.value === 'save';
    if (pending || conflict) return;
    const draft: AbilityModelDraft = {
      name: name.trim(),
      ...(model && { id: model.id, revision }),
      dimensions: dimensions.map((dimension) => ({
        name: dimension.name.trim(),
        metrics: dimension.metrics.flatMap((item): AbilityDraftMetric[] => {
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
    };
    if (
      draft.dimensions.some((dimension) =>
        dimension.metrics.some(
          (item) =>
            (item.basisMode === 'team' && item.target === null) ||
            (item.target !== null && !(item.target > 0))
        )
      )
    ) {
      setError('自定义比例目标值须大于零。');
      return;
    }
    if (
      !draft.name ||
      draft.dimensions.length < 3 ||
      draft.dimensions.some(
        (dimension, index) =>
          !dimension.name ||
          !dimension.metrics.length ||
          dimension.metrics.length !== dimensions[index].metrics.length
      )
    ) {
      setError('请填写模型名称，配置至少三个维度，并为每个维度选择有效测试指标。');
      return;
    }
    setPending(true);
    setError('');
    try {
      const { athleteId, teamId, from, to } = scope;
      if (teamId === null) return;
      if (saving) {
        const saved = await api.saveAbilityModel(athleteId, teamId, from, to, draft);
        onSaved(saved);
      } else {
        setPreview(await api.previewAbilityModel(athleteId, teamId, from, to, draft));
      }
    } catch (cause) {
      showConflict(cause);
    } finally {
      setPending(false);
    }
  }

  return (
    <TemplatePreviewDialog
      title="配置队伍能力模型"
      busy={pending}
      onClose={() => discard(onClose)}
      closeLabel="关闭"
    >
      <form
        className="test-template-editor ability-model-editor"
        onSubmit={submit}
        aria-busy={pending}
      >
        <fieldset className="ability-model-fields" disabled={pending}>
          <div className="test-template-actions">
            <label>
              模型名称
              <input
                value={name}
                required
                maxLength={80}
                onChange={(event) => {
                  setName(event.target.value);
                  setPreview(null);
                  setError('');
                }}
              />
            </label>
            {model && (
              <button type="button" className="secondary-button" onClick={() => discard(onCreate)}>
                <Plus size={16} aria-hidden />
                新建模型
              </button>
            )}
          </div>
          {dimensions.map((dimension, index) => (
            <fieldset key={dimension.key} className="ability-model-fields">
              <legend>维度 {index + 1}</legend>
              <div className="test-template-actions">
                <label>
                  维度名称
                  <input
                    value={dimension.name}
                    required
                    maxLength={40}
                    onChange={(event) =>
                      updateDimension(dimension.key, { name: event.target.value })
                    }
                  />
                </label>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={index === 0}
                  aria-label={`上移维度 ${index + 1}`}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp size={16} aria-hidden />
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={index === dimensions.length - 1}
                  aria-label={`下移维度 ${index + 1}`}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown size={16} aria-hidden />
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  aria-label={`删除维度 ${index + 1}`}
                  onClick={() =>
                    changeDimensions(dimensions.filter((item) => item.key !== dimension.key))
                  }
                >
                  <Trash2 size={16} aria-hidden />
                </button>
              </div>
              {dimension.metrics.map((row, rowIndex) => {
                const selectionKey = row.selection ? abilityMetricKey(row.selection) : '';
                const option = choices.get(selectionKey);
                const measurement = row.measurement ?? option?.metric.measurement;
                const catalogMeasurement = option?.metric.measurement;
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
                return (
                  <div key={row.key} className="test-template-actions">
                    <label>
                      测试指标
                      <select
                        required
                        value={selectionKey}
                        onChange={(event) => {
                          const choice = choices.get(event.target.value);
                          update({
                            selection: choice?.selection ?? null,
                            measurement: choice?.metric.measurement,
                            source: choice ? 'catalog' : undefined,
                            basisMode: 'system',
                            target: '',
                          });
                        }}
                      >
                        <option value="">选择指标</option>
                        {row.selection && !option && (
                          <option value={selectionKey}>
                            {measurement?.label ?? row.selection.code} · 目录不可选
                          </option>
                        )}
                        {options.map(({ metric, side, key }) => (
                          <option
                            key={key}
                            value={key}
                            disabled={
                              selectionKey !== key &&
                              dimension.metrics.some(
                                (item) => item.selection && abilityMetricKey(item.selection) === key
                              )
                            }
                          >
                            {[
                              selectionKey === key && row.measurement
                                ? metricLabel(row.measurement.label, side)
                                : metricLabel(metric.measurement.label, side),
                              (selectionKey === key ? measurement : metric.measurement)?.unit,
                              (selectionKey === key ? measurement : metric.measurement)?.protocol,
                              (selectionKey === key ? measurement : metric.measurement)
                                ?.protocolVersion &&
                                `v${(selectionKey === key ? measurement : metric.measurement)?.protocolVersion}`,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </option>
                        ))}
                      </select>
                    </label>
                    {row.selection && (
                      <div className="ability-metric-configuration">
                        <p>
                          {measurement
                            ? [
                                measurement.label,
                                measurement.unit,
                                measurement.protocol,
                                measurement.protocolVersion && `v${measurement.protocolVersion}`,
                              ]
                                .filter(Boolean)
                                .join(' · ')
                            : '测试配置需核对'}
                          {!row.measurement && option && ' · 旧口径'}
                        </p>
                        {newVersion && (
                          <button
                            type="button"
                            className="secondary-button"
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
                            {row.measurement ? '改用目录版本' : '核对并采用目录口径'}
                          </button>
                        )}
                        <label>
                          评分依据
                          <select
                            value={row.basisMode ?? 'legacy'}
                            disabled={!measurement}
                            onChange={(event) => {
                              const basisMode = event.target.value === 'team' ? 'team' : 'system';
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
                        {(row.basisMode === 'team' || (!row.basisMode && row.target)) && (
                          <label>
                            {row.basisMode === 'team' ? '队伍目标' : '旧规则后备目标'}
                            {measurement?.unit && `（${measurement.unit}）`}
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
                    )}
                    <button
                      type="button"
                      className="secondary-button"
                      aria-label={`删除维度 ${index + 1} 的指标 ${rowIndex + 1}`}
                      onClick={() =>
                        updateDimension(dimension.key, {
                          metrics: dimension.metrics.filter((item) => item.key !== row.key),
                        })
                      }
                    >
                      <Trash2 size={16} aria-hidden />
                    </button>
                  </div>
                );
              })}
              <button
                type="button"
                className="secondary-button"
                disabled={dimension.metrics.length >= 30}
                onClick={() =>
                  updateDimension(dimension.key, {
                    metrics: [...dimension.metrics, blankMetric(nextKey.current++)],
                  })
                }
              >
                <Plus size={16} aria-hidden />
                添加指标
              </button>
            </fieldset>
          ))}
          <div className="test-template-actions">
            <button
              type="button"
              className="secondary-button"
              disabled={dimensions.length >= 20}
              onClick={() =>
                changeDimensions([
                  ...dimensions,
                  { key: nextKey.current++, name: '', metrics: [blankMetric(0)] },
                ])
              }
            >
              <Plus size={16} aria-hidden />
              添加维度
            </button>
            <button type="submit" className="secondary-button" value="preview" disabled={conflict}>
              预览雷达图
            </button>
            <button type="submit" className="primary-button" value="save" disabled={conflict}>
              保存模型
            </button>
          </div>
        </fieldset>
        <p role="alert" className={error ? undefined : 'visually-hidden'}>
          {error}
        </p>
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
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    setRevision(latest.revision);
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
        {preview && <AbilityRadar result={preview} />}
      </form>
    </TemplatePreviewDialog>
  );
}

export function AthleteAbilityCard(scope: Scope) {
  const { athleteId, teamId, from, to } = scope;
  const [selection, setSelection] = useState<{ teamId: number | null; id: string } | null>(null);
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<{ key: string; model: AbilityModel | null } | null>(null);
  const [response, setResponse] = useState<{
    key: string;
    teamId: number | null;
    data: AbilityModelsPayload | null;
  }>();
  const selectedId = selection?.teamId === teamId ? selection.id : undefined;
  const queryKey = `${athleteId}:${teamId}:${from}:${to}:${selectedId ?? ''}:${version}`;
  useEffect(() => {
    const controller = new AbortController();
    api
      .abilityModels(athleteId, teamId, from, to, selectedId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setResponse({ key: queryKey, teamId, data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResponse({ key: queryKey, teamId, data: null });
      });
    return () => controller.abort();
  }, [athleteId, teamId, from, to, selectedId, queryKey]);

  const current = response?.key === queryKey ? response : null;
  const data = current?.data;
  const available = current ? data : response?.teamId === teamId ? response?.data : null;
  function onSaved(model: AbilityModel) {
    setEditing(null);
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

  return (
    <AppCard
      variant="chart"
      className="professional-panel analysis-feature-panel personal-ability-card"
    >
      <header className="personal-analysis-card-heading">
        <h3>多要素雷达图</h3>
        {available?.canEdit && (
          <button
            type="button"
            className="primary-button"
            aria-disabled={!data}
            onClick={() => {
              if (data)
                setEditing({
                  key: queryKey,
                  model: data.models.find((model) => model.id === data.selectedId) ?? null,
                });
            }}
          >
            配置能力模型
          </button>
        )}
      </header>
      <div className="ability-radar-body">
        {available && available.models.length > 1 && (
          <label className="ability-model-select">
            能力模型
            <select
              value={selectedId ?? available.selectedId ?? ''}
              onChange={(event) => setSelection({ teamId, id: event.target.value })}
            >
              {available.models.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.name}
                </option>
              ))}
            </select>
          </label>
        )}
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
            <ContentState kind="empty" title="暂无队伍能力模型" />
          ) : (
            <>
              {data.models.length === 1 && (
                <p className="ability-model-name">{data.models[0].name}</p>
              )}
              <AbilityRadar result={data.result} />
            </>
          )}
        </div>
      </div>
      {editing?.key === queryKey && data?.canEdit && (
        <AbilityEditor
          key={editing.model?.id ?? 'new'}
          scope={scope}
          model={editing.model}
          catalog={data.catalog}
          onClose={() => setEditing(null)}
          onCreate={() => setEditing({ key: queryKey, model: null })}
          onSaved={onSaved}
        />
      )}
    </AppCard>
  );
}
