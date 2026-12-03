import { expect, it } from 'vitest';
import type { BarSeriesOption, LineSeriesOption } from 'echarts';
import { testosteroneCortisolRatio } from '../../shared/athlete-biochemistry';
import { biochemistryChart } from './athlete-biochemistry-chart';

const record = { id: 1, date: '2026-10-21', testosterone: 20, cortisol: 400, urea: null, hemoglobin: null, ck: 100, note: '' };

it('用同次检测的同单位数值计算 T/C，保留真实 0，缺测或零分母不计算', () => {
  expect(testosteroneCortisolRatio(20, 400)).toBe(0.05);
  expect(testosteroneCortisolRatio(0, 400)).toBe(0);
  expect(testosteroneCortisolRatio(null, 400)).toBeNull();
  expect(testosteroneCortisolRatio(20, 0)).toBeNull();
  const chart = biochemistryChart([record, { ...record, id: 2, date: '2026-10-20', cortisol: null }], 'testosterone');
  expect(chart.xAxis).toMatchObject({ data: ['2026-10-20', '2026-10-21'] });
  expect(chart.series).toMatchObject([
    { type: 'bar', data: [20, 20] },
    { type: 'bar', data: [null, 400] },
    { type: 'line', yAxisIndex: 1, data: [null, 0.05] },
  ]);
});

it('仅绘制已配置的参考线，并换算 CK 参考单位', () => {
  const configured = biochemistryChart([record], 'ck', {
    metric: 'ck', institution: '测试机构', population: '测试人群', unit: 'µkat/L', lower: 1, upper: 3,
  });
  const series = configured.series as [BarSeriesOption, LineSeriesOption, LineSeriesOption];
  expect(series[1].markLine?.data).toEqual([{ yAxis: 60 }]);
  expect(series[2].markLine?.data).toEqual([{ yAxis: 180 }]);
  expect(biochemistryChart([record], 'ck').series).toHaveLength(1);
});

it('每张图按日期显示最近六次该指标有值的检测', () => {
  const records = [8, 2, 4, 7, 1, 6, 3, 5, 9].map((id) => ({
    ...record, id, date: `2026-10-0${id}`, ck: id === 9 ? null : id,
  }));
  const chart = biochemistryChart(records, 'ck');
  expect(chart.xAxis).toMatchObject({
    data: ['2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08'],
  });
  expect(chart.series).toMatchObject([{ type: 'bar', data: [3, 4, 5, 6, 7, 8] }]);
});
