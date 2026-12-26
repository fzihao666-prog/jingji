import { useId, useState } from 'react';
import type { EChartsOption, RadarSeriesOption } from 'echarts';
import { ProfileTestDetails } from './ProfileTestDetails';
import {
  abilityMetricKey,
  type AbilityResult,
  type AbilityStandard,
} from '../../shared/ability-model';
import { metricLabel } from './champion-draft';
import { EChart } from './EChart';
import { ContentState } from './PageLayout';
import { profileRadarFrame } from './profile-radar-frame';

const standardFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 6 });
function standardText(standard?: AbilityStandard) {
  if (!standard || standard.label === '未配置') return '未配置冠军标准';
  return [
    standard.label,
    standard.value == null ? '' : standardFormat.format(standard.value) + ' ' + standard.unit,
    standard.source,
  ]
    .filter(Boolean)
    .join(' · ');
}
const scoreFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
const referenceColor = '#858e9c';

type MetricResult = AbilityResult['dimensions'][number]['metrics'][number];

function referenceText(item: MetricResult) {
  if (item.basisSource === 'team' || item.basisMode === 'team') {
    return `${item.basis ?? '队伍目标'} · ${item.reference ?? item.target} ${item.referenceUnit || item.unit}`;
  }
  if (item.method === 'threshold') return `${item.basis} ${item.reference} ${item.unit}`;
  return standardText(item.standard);
}

function achievementText(item: MetricResult) {
  if (
    item.basisSource !== 'system' ||
    !item.method ||
    item.method === 'threshold' ||
    item.score === null ||
    item.reference === null ||
    item.value === null
  )
    return null;
  const rate = `达成率 ${scoreFormat.format(item.score)}%`;
  const value = item.evaluatedValue ?? item.value;
  const difference =
    item.method === 'lower_better' ? item.reference - value : value - item.reference;
  if (difference < 0) return rate;
  if (difference === 0) return rate + ' · 达标';
  const delta = standardFormat.format(difference);
  return rate + ' · 优于标准' + (delta === '0' ? '' : ` ${delta} ${item.referenceUnit}`);
}

export function abilityRadarScale(result: AbilityResult) {
  const axes = [...result.beforeDimensions, ...result.dimensions];
  const highest = Math.max(100, ...axes.map((axis) => axis.score ?? 0));
  // 两个周期共用量程，隐藏某次成绩时坐标不跳动。
  const step = highest <= 200 ? 20 : 100 * Math.ceil(highest / 1000);
  const splitNumber = Math.ceil(highest / step);
  return { max: splitNumber * step, splitNumber };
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

type Axes = AbilityResult['dimensions'];

// 服务端按指标取最近两个不同的测试日，同一天的测试才共用一个日期。
function sharedDate(axes: Axes) {
  const dates = new Set(
    axes.flatMap((axis) =>
      axis.metrics.flatMap((item) => (item.value != null && item.date ? [item.date] : []))
    )
  );
  return dates.size === 1 ? [...dates][0] : undefined;
}

function MetricCell({ item, showDate }: { item?: MetricResult; showDate: boolean }) {
  if (!item || item.value == null) {
    return (
      <td>{item?.status === 'check_configuration' ? scoreStatus.check_configuration : '未测'}</td>
    );
  }
  return (
    <td>
      {standardFormat.format(item.value)} {item.unit}
      <small>{item.score === null ? scoreStatus[item.status] : scoreText(item.score)}</small>
      {showDate && item.date && <time dateTime={item.date}>{item.date}</time>}
    </td>
  );
}

function ProfileDetails({
  result,
  compare,
  currentDate,
  previousDate,
}: {
  result: AbilityResult;
  compare: boolean;
  currentDate?: string;
  previousDate?: string;
}) {
  // 同一来源只标一次。历史参考或评价口径不同时仍分项说明。
  const axes = compare ? [...result.dimensions, ...result.beforeDimensions] : result.dimensions;
  const teamStandards =
    !result.scoreDates &&
    result.dimensions.some((axis) => axis.metrics.length > 0) &&
    axes.every((axis) =>
      axis.metrics.every(
        (item) =>
          item.standard?.source === '本队模型' &&
          item.standard.label === '手填参考' &&
          item.standard.value != null &&
          item.basisMode !== 'team' &&
          item.basisSource !== 'team' &&
          item.method !== 'threshold'
      )
    );
  const displayReference = (item: MetricResult) =>
    teamStandards && item.standard?.value != null
      ? standardFormat.format(item.standard.value) + ' ' + item.standard.unit
      : referenceText(item);

  return (
    <ProfileTestDetails title="测试明细">
      <table aria-label="各维度指标与评分">
        <thead>
          <tr>
            <th scope="col">项目{teamStandards && <small>参考值</small>}</th>
            {compare && (
              <th scope="col">
                上次{previousDate && <time dateTime={previousDate}>{previousDate}</time>}
              </th>
            )}
            <th scope="col">
              本次{currentDate && <time dateTime={currentDate}>{currentDate}</time>}
            </th>
          </tr>
        </thead>
        {result.dimensions.map((axis, index) => {
          const previous = result.beforeDimensions[index];
          const metrics = result.scoreDates ? [] : axis.metrics;
          const grouped = metrics.length !== 1;
          return (
            <tbody key={index}>
              {grouped && (
                <tr>
                  <th scope="row">{axis.name}</th>
                  {compare && <td>{scoreText(previous?.score ?? null)}</td>}
                  <td>{scoreText(axis.score)}</td>
                </tr>
              )}
              {metrics.map((item) => {
                const key = abilityMetricKey(item);
                const prior = compare
                  ? previous?.metrics.find((m) => abilityMetricKey(m) === key)
                  : undefined;
                const label = metricLabel(item.label, item.side);
                const reference = displayReference(item);
                const priorReference = prior?.value == null ? null : displayReference(prior);
                const changed = priorReference && priorReference !== reference;
                return (
                  <tr key={key}>
                    <th scope="row">
                      {grouped || axis.name === label ? label : axis.name + ' · ' + label}
                      {changed && <small>上次 {priorReference}</small>}
                      <small>
                        {changed && '本次 '}
                        {reference}
                      </small>
                    </th>
                    {compare && <MetricCell item={prior} showDate={!previousDate} />}
                    <MetricCell item={item} showDate={!currentDate} />
                  </tr>
                );
              })}
            </tbody>
          );
        })}
      </table>
    </ProfileTestDetails>
  );
}

export function AbilityRadar({
  result,
  showDetails = true,
  compact = false,
  profile = false,
}: {
  result: AbilityResult;
  showDetails?: boolean;
  compact?: boolean;
  profile?: boolean;
}) {
  const { dimensions, beforeDimensions } = result;
  const scale = abilityRadarScale(result);
  const baseline = result.scoreDates
    ? '历史满分'
    : dimensions.every(
          (d) =>
            d.metrics.length &&
            d.metrics.every(
              (m) =>
                m.standard?.label === '冠军标准' &&
                m.basisMode !== 'team' &&
                m.method !== 'threshold' &&
                m.basisSource !== 'team'
            )
        )
      ? '冠军标准'
      : '参考线';
  const hasCurrent = dimensions.some((d) => d.score !== null);
  const hasPrevious = beforeDimensions.some((d) => d.score !== null);
  const hasScores = hasCurrent || hasPrevious;
  const viewName = useId();
  const [compare, setCompare] = useState(true);
  const hasReadings = (axes: Axes) =>
    axes.some((axis) => axis.metrics.some((item) => item.value != null));
  const previousAvailable = hasPrevious || hasReadings(beforeDimensions);
  const canCompare =
    profile && showDetails
      ? previousAvailable && (hasCurrent || hasReadings(dimensions))
      : dimensions.length >= 3 && hasCurrent && hasPrevious;
  const showPrevious = canCompare ? compare : previousAvailable;
  const currentDate = result.scoreDates?.current ?? sharedDate(dimensions);
  const previousDate = result.scoreDates?.previous ?? sharedDate(beforeDimensions);
  const sameYear =
    currentDate && previousDate && currentDate.slice(0, 4) === previousDate.slice(0, 4);
  const dateLabel = (date: string) => (
    <time dateTime={date} title={date}>
      {sameYear ? date.slice(5).replace('-', '/') : date}
    </time>
  );
  const showLine =
    dimensions.length >= 3 &&
    (hasScores ||
      dimensions.every(
        (d) =>
          d.metrics.length && d.metrics.every((m) => m.standard?.value != null || m.target != null)
      ));
  const phases = [
    {
      key: 'before',
      name: '上一次测试',
      dimensions: beforeDimensions,
      color: '#2563d4',
      fill: 'rgba(37, 99, 212, 0.10)',
      symbol: 'diamond',
      lineType: 'dashed',
      partialLabelPosition: 'top',
    },
    {
      key: 'after',
      name: '本次测试',
      dimensions,
      color: '#c52e3a',
      fill: 'rgba(197, 46, 58, 0.10)',
      symbol: 'circle',
      lineType: 'solid',
      partialLabelPosition: 'bottom',
    },
  ] as const;
  const shownPhases = phases.filter(({ key }) => key === 'after' || showPrevious);
  const emptyMetricCount = result.scoreDates
    ? 0
    : dimensions.filter((dimension) => !dimension.metrics.length).length;
  // 网格从圆心的第 0 圈开始。100 分落在刻度上时直接使用该圈，避免画两遍。
  const referenceTick = (100 * scale.splitNumber) / scale.max;
  const gridColors = Array.from({ length: scale.splitNumber + 1 }, (_, index) =>
    showLine && index === referenceTick ? referenceColor : '#dce3ea'
  );
  const data: NonNullable<RadarSeriesOption['data']> = [];
  // 大量程的刻度间隔可能超过 100 分，仍按真实比例标出参考线。
  if (showLine && !Number.isInteger(referenceTick)) {
    data.push({
      name: baseline,
      value: dimensions.map(() => 100),
      symbol: 'none',
      lineStyle: { color: referenceColor, type: 'dashed', width: 1 },
      emphasis: { disabled: true },
    });
  }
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
        scale.max,
        gridColors
      ),
      ...(profile && { center: ['50%', '50%'] }),
      radius: '59%',
      splitArea: { show: false },
    },
    series: [{ type: 'radar', data }],
  };
  return (
    <section className="ability-radar-result" aria-label="能力维度评分">
      {(canCompare || showLine) && (
        <div className="ability-radar-toolbar">
          {canCompare ? (
            <div className="ability-view-switch" role="radiogroup" aria-label="成绩显示方式">
              {[false, true].map((both) => (
                <label key={String(both)}>
                  <input
                    type="radio"
                    name={viewName}
                    className="visually-hidden"
                    value={both ? 'compare' : 'current'}
                    checked={compare === both}
                    onChange={() => setCompare(both)}
                  />
                  <span>{both ? '两次对比' : '最近一次'}</span>
                </label>
              ))}
            </div>
          ) : (
            <span>{hasScores ? (hasCurrent ? '本次测试' : '上次测试') : '暂无评分'}</span>
          )}
          {showLine && scale.max > 100 && <span>外圈 {scoreFormat.format(scale.max)} 分</span>}
        </div>
      )}
      {showLine && (
        <div className="ability-radar-legend" role="group" aria-label="图例">
          {hasCurrent && (
            <span>
              <i className="ability-radar-legend-marker" aria-hidden />
              本次{currentDate && dateLabel(currentDate)}
            </span>
          )}
          {hasPrevious && showPrevious && (
            <span>
              <i className="ability-radar-legend-marker ability-marker-previous" aria-hidden />
              上次{previousDate && dateLabel(previousDate)}
            </span>
          )}
          <span>
            <i className="ability-radar-legend-standard" aria-hidden />
            {scale.max === 100 ? '外圈 100 分' : `${baseline}（100 分）`}
          </span>
        </div>
      )}
      {dimensions.length < 3 ? (
        compact ? (
          <p className="ability-radar-short-hint">
            当前有 {dimensions.length} 个维度，满 3 个可绘制雷达图。
          </p>
        ) : (
          <ContentState
            className="ability-radar-empty-state"
            kind="empty"
            title="维度不足，暂无法绘制雷达图"
            description={`当前有 ${dimensions.length} 个维度，满 3 个可绘制雷达图。`}
          />
        )
      ) : (
        <EChart
          option={option}
          label={[
            '各能力维度',
            ...(showLine
              ? [
                  scale.max === 100
                    ? `外圈${baseline} 100 分`
                    : `${baseline} 100 分，外圈 ${scale.max} 分`,
                ]
              : []),
            ...scoreDescriptions,
          ].join('。')}
        />
      )}
      {showDetails && profile && (
        <ProfileDetails
          result={result}
          compare={showPrevious}
          currentDate={currentDate}
          previousDate={previousDate}
        />
      )}
      {showDetails && !profile && (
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
                    <ul
                      className="ability-radar-reference-list"
                      aria-label={`${dimension.name}参考标准`}
                    >
                      {dimension.metrics.map((item) => {
                        const achievement = achievementText(item);
                        const unmeasured = item.value == null;
                        return (
                          <li
                            key={abilityMetricKey(item)}
                            className={
                              unmeasured ? 'ability-metric-unmeasured' : 'ability-metric-measured'
                            }
                          >
                            {metricLabel(item.label, item.side)} ·{' '}
                            {unmeasured ? '未测' : `${item.value} ${item.unit}`}
                            {' · '}
                            {referenceText(item)}
                            {achievement && (
                              <small
                                className={
                                  (item.score ?? 0) > 100 ? 'ability-above-standard' : undefined
                                }
                              >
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
                        const { score, metrics } = phase.dimensions[index] ?? {
                          score: null,
                          metrics: [],
                        };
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
