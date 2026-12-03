import type { EChartsOption } from 'echarts';
import { specialTooltip } from '../components/special-chart-options';
import { formatNumber } from '../utils';
import type { summarizePlanRange } from './week-plan-analytics';

type Trend = ReturnType<typeof summarizePlanRange>['trend'];

export function planSummaryChartOption(trend: Trend): EChartsOption {
  const xLabels = trend.map((row) => row.label);
  const units = ['时长（分钟）', '平均 RPE', '负荷（AU）'];
  const colors = ['#08756d', '#a06923', '#3163a1'];
  const showValue = (value: number | null, unit = '') =>
    value === null ? '—' : `${formatNumber(value, 1)}${unit}`;

  return {
    animation: false,
    tooltip: {
      ...specialTooltip,
      trigger: 'axis',
      axisPointer: { type: 'line' },
      formatter: (points) => {
        const index = Array.isArray(points) ? points[0]?.dataIndex : points.dataIndex;
        const row = index === undefined ? undefined : trend[index];
        if (!row) return '';
        return [
          row.detail,
          `计划时长  ${showValue(row.durationMin, ' 分钟')}`,
          `平均计划 RPE  ${showValue(row.averageRpe, ' 分')}`,
          `计划负荷  ${showValue(row.load, ' AU')}`,
          `训练项 ${row.sessionCount} · 时长 ${row.durationCount} · RPE ${row.rpeCount} · 负荷 ${row.loadCount}`,
        ].join('\n');
      },
    },
    axisPointer: { link: [{ xAxisIndex: [0, 1, 2] }] },
    grid: [28, 145, 262].map((top) => ({ top, left: 54, right: 22, height: 78 })),
    xAxis: units.map((_, gridIndex) => ({
      type: 'category',
      gridIndex,
      data: xLabels,
      axisLabel: {
        show: gridIndex === 2,
        hideOverlap: true,
        showMinLabel: true,
        showMaxLabel: true,
      },
      axisTick: { show: gridIndex === 2 },
      axisLine: { show: gridIndex === 2 },
    })),
    yAxis: units.map((name, gridIndex) => ({
      type: 'value',
      gridIndex,
      name,
      nameGap: 10,
      min: gridIndex === 1 ? 1 : 0,
      max: gridIndex === 1 ? 10 : undefined,
      splitNumber: 2,
      nameTextStyle: { align: 'left', color: colors[gridIndex], fontSize: 12 },
    })),
    series: [
      {
        name: '计划时长',
        type: 'bar',
        xAxisIndex: 0,
        yAxisIndex: 0,
        data: trend.map((row) => row.durationMin),
        barMaxWidth: 26,
        itemStyle: { color: colors[0], borderRadius: [4, 4, 0, 0] },
      },
      {
        name: '平均计划 RPE',
        type: 'line',
        xAxisIndex: 1,
        yAxisIndex: 1,
        data: trend.map((row) => row.averageRpe),
        connectNulls: false,
        symbol: 'circle',
        symbolSize: 6,
        lineStyle: { width: 2, color: colors[1] },
        itemStyle: { color: colors[1] },
      },
      {
        name: '计划负荷',
        type: 'line',
        xAxisIndex: 2,
        yAxisIndex: 2,
        data: trend.map((row) => row.load),
        connectNulls: false,
        symbol: 'circle',
        symbolSize: 5,
        lineStyle: { width: 2, color: colors[2] },
        itemStyle: { color: colors[2] },
        areaStyle: { color: colors[2], opacity: 0.18 },
      },
    ],
  };
}
