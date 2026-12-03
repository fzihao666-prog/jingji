import type { EChartsOption } from 'echarts';
import type { SpecialTrainingAnalytics } from '../../shared/special-training';

export const specialTooltip = {
  renderMode: 'richText' as const, confine: true, padding: [12, 16],
  borderWidth: 1, borderColor: '#dce6e9', backgroundColor: '#ffffff',
  textStyle: { fontSize: 12, lineHeight: 22, color: '#234b55' },
};
export function contentOption(
  data: SpecialTrainingAnalytics,
  isPlaceholder = false
): EChartsOption {
  const rows = isPlaceholder ? [] : data.content;
  return {
    animation: false,
    tooltip: {
      ...specialTooltip,
      trigger: 'axis',
      renderMode: 'richText',
      confine: true,
      valueFormatter: (value) => `${value} 课次`,
    },
    grid: {
      top: 16,
      right: 44,
      bottom: 28,
      left: 90,
      outerBoundsMode: 'same',
      outerBoundsContain: 'axisLabel',
    },
    xAxis: { type: 'value', name: '课次', minInterval: 1, splitLine: { lineStyle: { color: '#e4eded', type: 'dashed' } } },
    yAxis: { type: 'category', data: rows.map((row) => row.name), inverse: true },
    series: [
      {
        id: 'content',
        name: '课次数',
        type: 'bar',
        barMaxWidth: 24,
        data: rows.map((row) => row.count),
        itemStyle: { borderRadius: [0, 5, 5, 0], opacity: 0.85 },
        label: { show: true, position: 'right', fontSize: 12 },
      },
    ],
  };
}
