import type { BarSeriesOption, EChartsOption, LineSeriesOption } from 'echarts';
import {
  biochemistryMetrics,
  testosteroneCortisolRatio,
  type BiochemistryRecord,
  type BiochemistryReference,
} from '../../shared/athlete-biochemistry';

type Metric = (typeof biochemistryMetrics)[number][0];
const blue = '#367bc4';
const green = '#228361';

export function biochemistryChart(
  records: BiochemistryRecord[],
  metric: 'testosterone' | 'urea' | 'hemoglobin' | 'ck',
  reference?: BiochemistryReference,
): EChartsOption {
  const combined = metric === 'testosterone';
  const rows = records.filter((row) => row[metric] !== null || (combined && row.cortisol !== null))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
    .slice(-6);
  function bar(key: Metric, color = blue): BarSeriesOption {
    const [, name, unit] = biochemistryMetrics.find(([metric]) => metric === key)!;
    return {
      type: 'bar',
      name,
      data: rows.map((row) => row[key]),
      barMaxWidth: 30,
      itemStyle: { color, borderRadius: [3, 3, 0, 0] },
      tooltip: { valueFormatter: (value) => value == null || value === '-' ? '—' : `${value} ${unit}` },
    };
  }
  const series: (BarSeriesOption | LineSeriesOption)[] = [bar(metric)];
  if (combined) {
    series.push(bar('cortisol', green), {
      type: 'line',
      name: 'T/C 比值',
      yAxisIndex: 1,
      itemStyle: { color: '#647182' },
      data: rows.map(({ testosterone, cortisol }) => testosteroneCortisolRatio(testosterone, cortisol)),
      tooltip: { valueFormatter: (value) => typeof value === 'number' ? value.toPrecision(4) : '—' },
    });
  }
  const unit = biochemistryMetrics.find(([key]) => key === metric)![2];
  const bounds = [
    { value: reference?.lower, name: '参考下限', color: green },
    { value: reference?.upper, name: '参考上限', color: '#ba393d' },
  ];
  for (const { value, name, color } of bounds) {
    if (value === null || value === undefined) continue;
    const converted = reference?.unit === 'µkat/L' ? Number((value * 60).toPrecision(12)) : value;
    series.push({
      type: 'line', name, data: [], itemStyle: { color },
      markLine: {
        silent: true, symbol: 'none', lineStyle: { color, type: 'solid' },
        label: { position: 'insideEndTop', color, formatter: `${name} ${converted}` },
        data: [{ yAxis: converted }],
      },
    });
  }
  const referenceMax = Math.max(reference?.lower ?? 0, reference?.upper ?? 0)
    * (reference?.unit === 'µkat/L' ? 60 : 1);
  const paddedReferenceMax = Math.max(1, referenceMax + Math.min(referenceMax * 0.12, Number.MAX_VALUE - referenceMax));
  return {
    animation: false,
    legend: { top: 0, type: 'scroll' },
    grid: { top: 66, bottom: 40, left: 14, right: 14, containLabel: true },
    tooltip: { trigger: 'axis', renderMode: 'richText', confine: true, show: rows.length > 0 },
    xAxis: { type: 'category', data: rows.length ? rows.map((row) => row.date) : [''], axisLabel: { hideOverlap: true } },
    yAxis: [
      { type: 'value', name: unit, min: 0,
        max: rows.length === 0 ? paddedReferenceMax : reference
          ? ({ max }) => Math.max(max, paddedReferenceMax)
          : undefined },
      ...(combined ? [{ type: 'value' as const, name: 'T/C 比值', min: 0, max: rows.length ? undefined : 1, splitLine: { show: false } }] : []),
    ],
    series,
  };
}
