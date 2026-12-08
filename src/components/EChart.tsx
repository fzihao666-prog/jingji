import { useEffect, useRef } from 'react';
import { init, use as registerEChartsComponents, type EChartsType } from 'echarts/core';
import { BarChart, LineChart, PieChart, RadarChart, ScatterChart } from 'echarts/charts';
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
  MarkLineComponent,
  RadarComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsOption } from 'echarts';
import './EChart.css';
import { emptyChartOption } from './empty-chart-option';
import { connectTrendLines } from './trend-connection';

registerEChartsComponents([
  BarChart,
  ScatterChart,
  LineChart,
  PieChart,
  RadarChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  MarkLineComponent,
  RadarComponent,
  CanvasRenderer,
]);
const resizers = new Map<Element, () => void>();
let observer: ResizeObserver | undefined;

/** 共用容器尺寸监听；隐藏容器显示后再初始化，卸载时释放实例。 */
export function EChart({
  option,
  label,
  isPlaceholder = false,
  preserveTrendGaps = false,
  onChartClick,
}: {
  option: EChartsOption;
  label: string;
  isPlaceholder?: boolean;
  preserveTrendGaps?: boolean;
  onChartClick?: (event: unknown) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const chart = useRef<EChartsType | null>(null);
  const trendOption = preserveTrendGaps ? option : connectTrendLines(option);
  const displayOption = isPlaceholder ? emptyChartOption(trendOption) : trendOption;
  const currentOption = useRef(displayOption);
  const clickHandler = useRef(onChartClick);
  clickHandler.current = onChartClick;
  currentOption.current = displayOption;
  useEffect(() => {
    const container = element.current;
    if (!container) return;
    const resize = () => {
      if (!container.clientWidth || !container.clientHeight) return;
      if (!chart.current) {
        const styles = getComputedStyle(container);
        const token = (name: string) => styles.getPropertyValue(name).trim();
        chart.current = init(container, {
          color: ['--teal', '--river', '--amber', '--mint', '--signal', '--ink'].map(token),
          textStyle: { fontFamily: styles.fontFamily, color: token('--muted') },
          categoryAxis: { axisLine: { lineStyle: { color: token('--line') } } },
          timeAxis: { axisLine: { lineStyle: { color: token('--line') } } },
          valueAxis: { splitLine: { lineStyle: { color: token('--line') } } },
          legend: { textStyle: { color: token('--muted') } },
        });
        if (clickHandler.current) chart.current.on('click', event => clickHandler.current?.(event));
        chart.current.setOption(currentOption.current);
      } else chart.current.resize();
    };
    observer ??= new ResizeObserver((entries) =>
      entries.forEach((entry) => resizers.get(entry.target)?.())
    );
    resizers.set(container, resize);
    observer.observe(container);
    resize();
    return () => {
      observer?.unobserve(container);
      resizers.delete(container);
      chart.current?.dispose();
      chart.current = null;
    };
  }, []);
  useEffect(() => {
    // 系列数量随成绩分组/数据变化；替换系列避免残留，同时保留其他交互状态。
    chart.current?.setOption(displayOption, { notMerge: true });
  }, [displayOption]);
  return (
    <div className="app-echart-wrap">
      <div
        ref={element}
        className="app-echart"
        role="img"
        aria-label={isPlaceholder ? `${label}；暂无当前周期真实数据` : label}
      />
      {isPlaceholder && <p className="app-chart-example-note">暂无当前周期真实数据</p>}
    </div>
  );
}
