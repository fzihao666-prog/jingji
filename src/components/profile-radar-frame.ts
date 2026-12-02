import type { EChartsOption } from 'echarts';

export function profileRadarFrame(
  labels: string[],
  max: number,
  triggerEvent = false
): EChartsOption['radar'] {
  return {
    triggerEvent,
    center: ['50%', '54%'],
    radius: '52%',
    splitNumber: 4,

    indicator: labels.map((name) => ({ name, max })),

    axisName: {
      color: '#365660',
      fontSize: 11,
      lineHeight: 16,
    },

    axisLine: {
      lineStyle: {
        color: '#c8d9dc',
      },
    },

    splitLine: {
      lineStyle: {
        color: '#c8d9dc',
      },
    },

    splitArea: {
      areaStyle: {
        color: ['#f8fbfb', '#eef6f5'],
      },
    },
  };
}
