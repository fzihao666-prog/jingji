import type { EChartsOption } from 'echarts';

export function profileRadarFrame(
  labels: string[],
  max: number,
  gridColors: string[]
): EChartsOption['radar'] {
  return {
    center: ['50%', '54%'],
    radius: '52%',
    splitNumber: gridColors.length - 1,

    indicator: labels.map((name) => ({ name, min: 0, max })),

    axisName: {
      color: '#365660',
      fontSize: 11,
      lineHeight: 16,
    },

    axisLine: {
      lineStyle: {
        color: '#dce3ea',
      },
    },

    splitLine: {
      lineStyle: {
        color: gridColors,
        width: 1,
        type: 'dashed',
      },
    },

    splitArea: {
      areaStyle: {
        color: ['#f8fbfb', '#eef6f5'],
      },
    },
  };
}
