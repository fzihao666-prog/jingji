import type { EChartsOption } from 'echarts';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  abilityMetricKey,
  type AbilityMetricInput,
  type AbilityMetricOption,
  type AbilityModel,
  type AbilityModelInput,
  type AbilityModelsPayload,
  type AbilityResult,
} from '../../shared/ability-model';
import { testMeasurementSideLabels, testMeasurementSides } from '../../shared/test-template';
import { api } from '../api';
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

function metricDetail(item: MetricResult) {
  const score = item.score === null ? '待评价' : `${scoreFormat.format(item.score)} 分`;
  const observed =
    item.value === null
      ? '待测'
      : [item.date, `${valueFormat.format(item.value)} ${item.unit}`.trim(), score].join(' · ');
  if (!item.basis || item.reference === null) {
    return item.target === null
      ? observed
      : `${observed} · 自定义目标值 ${valueFormat.format(item.target)} ${item.unit}`.trim();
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
  return `${observed}${evaluated} · ${item.basis} ${valueFormat.format(item.reference)} ${item.referenceUnit}${formula}`.trim();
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
    radar: frame,
    legend: { top: 0 },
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
            name: '参考目标',
            value: dimensions.map(() => 100),
            symbol: 'none',
            itemStyle: { color: '#c59745' },
            lineStyle: { type: 'dashed', width: 2 },
          },
          ...(complete
            ? [
                {
                  name: '当前运动员',
                  value: dimensions.map((dimension) => dimension.score),
                  symbol: 'circle',
                  symbolSize: 6,
                  itemStyle: { color: '#176f7f' },
                  areaStyle: { color: 'rgba(27, 157, 149, 0.20)' },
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
        label={complete ? '运动员能力得分与参考目标对照' : '部分维度数据不足，雷达图显示参考目标'}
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
                ? `数据不足（${dimension.validCount}/${dimension.metrics.length}）`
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

type DraftMetric = { key: number; selection: string; target: string };
type DraftDimension = { key: number; name: string; metrics: DraftMetric[] };
const blankMetric = (key: number): DraftMetric => ({ key, selection: '', target: '' });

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
          metrics: dimension.metrics.map((metric, itemIndex) => ({
            key: itemIndex,
            selection: abilityMetricKey(metric),
            target: metric.target?.toString() ?? '',
          })),
        }))
      : [0, 1, 2].map((key) => ({ key, name: '', metrics: [blankMetric(0)] }))
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<AbilityResult | null>(null);
  const options = catalog.flatMap((metric) =>
    testMeasurementSides[metric.measurementMode ?? 'single'].map((side) => ({
      metric,
      side,
      key: abilityMetricKey({ code: metric.code, projectId: metric.templateProjectId, side }),
    }))
  );
  const choices = new Map(options.map((option) => [option.key, option]));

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
    if (dimensions.some(dimension => dimension.metrics.some(item => !choices.has(item.selection)))) {
      setError('请为每行选择可用指标，或移除无需保留的指标。');
      return;
    }
    const draft: AbilityModelInput = {
      name: name.trim(),
      dimensions: dimensions.map((dimension) => ({
        name: dimension.name.trim(),
        metrics: dimension.metrics.flatMap((item) => {
          const choice = choices.get(item.selection);
          return choice
            ? [
                {
                  code: choice.metric.code,
                  ...(choice.metric.templateProjectId ? { projectId: choice.metric.templateProjectId } : {}),
                  side: choice.side,
                  target: item.target ? Number(item.target) : null,
                },
              ]
            : [];
        }),
      })),
    };
    if (
      draft.dimensions.some((dimension) =>
        dimension.metrics.some((item) => item.target !== null && !(item.target > 0))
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
        const saved = await api.saveAbilityModel(
          athleteId,
          teamId,
          from,
          to,
          model ? { ...draft, id: model.id, revision: model.revision } : draft
        );
        onSaved(saved);
      } else {
        setPreview(await api.previewAbilityModel(athleteId, teamId, from, to, draft));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '能力模型操作失败。');
    } finally {
      setPending(false);
    }
  }

  return (
    <TemplatePreviewDialog title="配置能力模型" busy={pending} onClose={onClose} closeLabel="关闭">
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
                  setError('');
                }}
              />
            </label>
            {model && (
              <button type="button" className="secondary-button" onClick={onCreate}>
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
                const option = choices.get(row.selection);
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
                        value={row.selection}
                        onChange={(event) => update({ selection: event.target.value, target: '' })}
                      >
                        <option value="">选择指标</option>
                        {row.selection && !option && (
                          <option value={row.selection}>当前指标不可用</option>
                        )}
                        {options.map(({ metric, side, key }) => (
                          <option
                            key={key}
                            value={key}
                            disabled={
                              row.selection !== key &&
                              dimension.metrics.some((item) => item.selection === key)
                            }
                          >
                            {[
                              metric.templateProjectName,
                              metricLabel(metric.label, side),
                              metric.unit,
                              metric.protocol,
                              metric.protocolVersion && `v${metric.protocolVersion}`,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      自定义比例目标值
                      <input
                        type="number"
                        step="any"
                        value={row.target}
                        disabled={!option?.metric.allowsTarget}
                        placeholder="优先匹配现有标准"
                        onChange={(event) => update({ target: event.target.value })}
                      />
                    </label>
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
            <button type="submit" className="secondary-button" value="preview">
              预览雷达图
            </button>
            <button type="submit" className="primary-button" value="save">
              保存模型
            </button>
          </div>
        </fieldset>
        <p role="alert" className={error ? undefined : 'visually-hidden'}>
          {error}
        </p>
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
        <h3>自定义能力雷达</h3>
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
