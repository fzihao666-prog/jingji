import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { OverviewPayload } from '../types';
const charts = vi.hoisted(() => ({
  data: [] as unknown[][],
  axes: [] as unknown[],
  radars: [] as unknown[],
  lines: [] as Record<string, unknown>[],
  areas: [] as Record<string, unknown>[],
}));
vi.mock('recharts', () => {
  const component = ({ children, data }: { children?: ReactNode; data?: unknown[] }) => {
    if (data) charts.data.push(data);
    return createElement('svg', null, children);
  };
  return Object.fromEntries(
    [
      'Area',
      'AreaChart',
      'Bar',
      'BarChart',
      'CartesianGrid',
      'Cell',
      'ComposedChart',
      'Legend',
      'Line',
      'Pie',
      'PieChart',
      'ReferenceLine',
      'ResponsiveContainer',
      'Tooltip',
      'XAxis',
      'YAxis',
      'RadarChart',
      'Radar',
      'PolarGrid',
      'PolarAngleAxis',
      'PolarRadiusAxis',
    ].map((key) => [
      key,
      ['Line', 'Area'].includes(key)
        ? (props: Parameters<typeof component>[0]) => {
            (key === 'Line' ? charts.lines : charts.areas).push(props as Record<string, unknown>);
            return component(props);
          }
        : ['XAxis', 'YAxis', 'Radar'].includes(key)
          ? (props: Parameters<typeof component>[0]) => {
              (key === 'Radar' ? charts.radars : charts.axes).push(props);
              return component(props);
            }
          : component,
    ])
  );
});
import {
  FmsPersonalChart,
  FmsTeamChart,
  TrainingContentChart,
  TrainingIntensityChart,
  TrainingLoadEnergyChart,
  TrainingVolumeChart,
  TrainingVolumeDashboard,
} from './TrainingAnalysisCharts';
import { TrendChart, TypeDonut } from '../pages/SpecialTestsPage';
beforeEach(() => {
  charts.data = [];
  charts.axes = [];
  charts.radars = [];
  charts.lines = [];
  charts.areas = [];
});
const summary: OverviewPayload['trainingAnalytics']['summary'] = {
  totalDurationMin: null,
  testDurationMin: null,
  recoveryDurationMin: null,
  specialDurationMin: null,
  specialDistanceKm: null,
  specialLoad: null,
  specialSessionCount: 0,
  physicalDurationMin: null,
  physicalLoad: null,
  physicalSessionCount: 0,
  rpeAverage: null,
  rpeHighest: null,
  rpeLowest: null,
};
it('空训练图表保留模块与空状态，不生成趋势、FMS、热图或占比测量', () => {
  const html = renderToStaticMarkup(
    createElement(
      'div',
      null,
      createElement(TrainingVolumeChart, {
        data: {
          days: [],
          totalDurationMin: null,
          totalDistanceKm: null,
          averageDurationMin: null,
          averageDistanceKm: null,
          durationDayCount: 0,
          distanceDayCount: 0,
        },
        from: '2026-01-01',
        to: '2026-01-03',
      }),
      createElement(TrainingVolumeDashboard, {
        data: { summary, days: [] },
        from: '2026-01-01',
        to: '2026-01-03',
      }),
      createElement(TrainingContentChart, { records: [] }),
      createElement(TrainingIntensityChart, { data: [] }),
      createElement(FmsTeamChart, { measurements: [] }),
      createElement(FmsPersonalChart, { measurements: [] }),
      createElement(TrainingLoadEnergyChart, {
        data: {
          specialLoad: 0,
          physicalLoad: 0,
          recoveryLoad: 0,
          totalLoad: 0,
          specialPercentage: 0,
          physicalPercentage: 0,
          recoveryPercentage: 0,
        },
      })
    )
  );
  expect(html).toContain('暂无');
  expect(html).not.toContain('示例');
  expect(html).not.toContain('sample-');
  expect(html).not.toContain('指标一');
  expect(html).not.toMatch(/height:(50|30|20)%/);
  for (const rows of charts.data)
    for (const row of rows) {
      if (typeof row !== 'object' || row === null) continue;
      // 圆环底色只有几何尺寸，不是测量序列。
      if (Object.keys(row).length === 1) continue;
      for (const [key, value] of Object.entries(row)) {
        if (
          [
            'durationMin',
            'distanceKm',
            'specialLoad',
            'physicalLoad',
            'averageRpe',
            'score',
          ].includes(key)
        )
          expect(value).toBeNull();
        if (key === 'name' && 'value' in row) expect((row as { value: unknown }).value).toBe(0);
      }
    }
});
it('强度图保留传入体系分组，不丢失非固定区间', () => {
  const data = [
    { zone: 'FTP · Z2', durationMin: 30, sessionCount: 1, percentage: 50 },
    { zone: 'HR · Z2', durationMin: 30, sessionCount: 1, percentage: 50 },
  ];
  const html = renderToStaticMarkup(createElement(TrainingIntensityChart, { data }));
  expect(html).toContain('FTP · Z2');
  expect(html).toContain('HR · Z2');
  expect(charts.data).toContainEqual(data.map((row) => expect.objectContaining(row)));
});
it('专项趋势与占比无记录不造数，真实零仍保留', () => {
  const html = renderToStaticMarkup(
    createElement(
      'div',
      null,
      createElement(TrendChart, { data: [], metric: 'power' }),
      createElement(TypeDonut, { sessions: [] })
    )
  );
  expect(html).toContain('暂无');
  expect(html).not.toContain('示例');
  expect(charts.data.every((rows) => rows.length === 0)).toBe(true);
  charts.data = [];
  renderToStaticMarkup(
    createElement(TrendChart, {
      data: [
        {
          date: '01/01',
          isoDate: '2026-01-01',
          duration: 0,
          distance: 0,
          load: 0,
          rate: null,
          heart: null,
          power: 0,
          chronic: 0,
          rateCount: 0,
          heartCount: 0,
          powerCount: 1,
        },
      ],
      metric: 'power',
    })
  );
  expect(charts.data.flat()).toContainEqual(expect.objectContaining({ power: 0, date: '01/01' }));
});

it.each(['ROWING','VOLLEYBALL','CYCLING_ROAD'])('%s占比图例不显示其他项目类别',project=>{
 const html=renderToStaticMarkup(createElement(TrainingContentChart,{records:[],project}));
 if(project==='VOLLEYBALL'){expect(html).not.toContain('水上');expect(html).not.toContain('测功仪');expect(html).toContain('排球技术');}
 if(project==='CYCLING_ROAD'){expect(html).not.toContain('排球技术');expect(html).not.toContain('水上');}
 if(project==='ROWING'){expect(html).toContain('骑行');expect(html).not.toContain('排球技术');}
});

it('FMS缺测保留雷达结构和空提示，不伪造零分', () => {
  const html = renderToStaticMarkup(createElement(FmsPersonalChart, { measurements: [] }));
  expect(html).toContain('暂无FMS测试数据');
  expect(html).toContain('fms-radar-center');
  expect(charts.data.at(-1)).toHaveLength(7);
  expect(charts.data.at(-1)).toEqual(expect.arrayContaining([expect.objectContaining({ score: null })]));
  expect(html).not.toContain('training-analytics-empty');
  expect(html).toContain('已完成 0/7 项筛查');
  expect(html).toMatch(/<details[^>]* open[^>]*><summary>动作明细/);
  expect(html.match(/<td>—<\/td>/g)).toHaveLength(7);
  expect(charts.radars).not.toContainEqual(expect.objectContaining({ dataKey: 'score' }));
});
it('FMS真实零分仍显示评分与雷达，不误判为空状态', () => {
  const measurement: import('../types').OverviewMeasurement = {
    code: 'fms_deep_squat',
    label: '深蹲',
    domain: 'fms',
    value: 0,
    target: 2,
    previous: null,
    changePct: null,
    unit: '分',
    quality: 'valid',
    source: 'manual',
    sampleCount: 1,
    isDemo: false,
  };
  const html = renderToStaticMarkup(
    createElement(FmsPersonalChart, { measurements: [measurement] })
  );
  expect(html).not.toContain('暂无FMS测试数据');
  expect(html).toContain('fms-radar-center');
  expect(html).toContain('已完成 1/7 项筛查');
  expect(charts.radars).toContainEqual(expect.objectContaining({ dataKey: 'score', stroke: 'none', fill: 'none' }));
});

it('强度空态保留七类图例，缺失显示横线，真实零正常显示', () => {
  const empty = renderToStaticMarkup(createElement(TrainingIntensityChart, { data: [] }));
  for (const zone of ['U3', 'U2', 'U1', 'AT', 'TPT', 'AN', 'ATP']) expect(empty).toContain(`<b>${zone}</b>`);
  expect(empty).toContain('—');
  const zero = renderToStaticMarkup(createElement(TrainingIntensityChart, { data: [{ zone: 'U3', durationMin: 0, sessionCount: 1, percentage: 0 }] }));
  expect(zero).toContain('0 分');
  expect(zero).toContain('0%');
});

it('周计划时长全缺失时保留分析卡片和独立负荷图', () => {
  const day: OverviewPayload['trainingAnalytics']['days'][number] = {
    date: '2026-01-02',
    specialDistanceKm: 5,
    specialLoad: 120,
    physicalLoad: null,
    specialDurationMin: null,
    physicalDurationMin: null,
    averageRpe: null,
    upperRpe: null,
    lowerRpe: null,
    stdRpe: null,
    rpeCount: 0,
    morningPulse: null,
    averageHeartRate: null,
  };
  const html = renderToStaticMarkup(createElement(TrainingVolumeDashboard, {
    data: { summary, days: [day] },
    plan: { summary: { totalDurationMin: null, specialDurationMin: null, physicalDurationMin: null, specialLoadAu: 120, physicalLoadKg: null },
      days: [{ date: day.date, specialDurationMin: null, physicalDurationMin: null, specialLoadAu: 120, physicalLoadKg: null }] },
    from: '2026-01-01',
    to: '2026-01-03',
  }));
  expect(charts.data.flat()).toEqual(expect.arrayContaining([
    expect.objectContaining({ date: day.date, specialLoad: 120 }),
  ]));
  expect(html).toContain('暂无已填写的计划时长');
  expect(html).toContain('计划时长分析');
  expect(html).toContain('计划训练负荷分析');
  expect(html).not.toContain('生理生化');
  expect(html).not.toContain('>RPE<');
});

it('计划图表使用填写的分钟数和各自单位，实际数据保持独立', () => {
  const plan = { summary: { totalDurationMin: 150, specialDurationMin: 75, physicalDurationMin: 75, specialLoadAu: 315, physicalLoadKg: 10000 },
    durationRows: [{kind:'体能',name:'核心',value:30}],
    days: [{ date: '2026-01-02', specialDurationMin: 75, physicalDurationMin: 75, specialLoadAu: 315, physicalLoadKg: 10000 }] };
  const html = renderToStaticMarkup(createElement(TrainingVolumeDashboard, {
    data: { summary: { ...summary, totalDurationMin: 9999 }, days: [] }, plan,
    from: '2026-01-01', to: '2026-01-03',
  }));
  expect(html).toContain('累计计划时长');
  expect(html).toContain('共 30 分钟');
  expect(html).toContain('核心');
  expect(html).not.toContain('体能与专项计划时长');
  expect(html).toContain('专项负荷（AU）');
  expect(html).toContain('体能负荷（kg）');
  expect(html).not.toContain('9,999');
  expect(charts.data.flat()).toEqual(expect.arrayContaining([
    expect.objectContaining({ date: '2026-01-02', specialLoad: 315, physicalLoad: 10000 }),
    expect.objectContaining({ date: '2026-01-01', specialLoad: null, physicalLoad: null }),
  ]));
  expect(charts.axes).toContainEqual(expect.objectContaining({ yAxisId: 'kg', orientation: 'right' }));
  expect(charts.lines).toContainEqual(expect.objectContaining({ dataKey: 'physicalLoad', yAxisId: 'kg' }));
});

it('团队 FMS 缺测时保留七个动作及 0–3 分坐标', () => {
  renderToStaticMarkup(createElement(FmsTeamChart, { measurements: [] }));
  expect(charts.axes).toContainEqual(expect.objectContaining({
    domain: [0, 3],
    ticks: [0, 1, 2, 3],
    allowDataOverflow: true,
  }));
  expect(charts.data[0]).toHaveLength(7);
  expect(charts.data[0][0]).toMatchObject({ name: '深蹲', score: null });
});

it('日期不连续的折线与面积边界统一连接真实点', () => {
  const day = (date: string, distance: number) => ({
    date,
    durationMin: null,
    distanceKm: distance,
    sessionCount: 1,
  });
  renderToStaticMarkup(
    createElement(
      'div',
      null,
      createElement(TrainingVolumeChart, {
        data: {
          days: [day('2026-10-29', 4), day('2026-11-02', 8)],
          totalDurationMin: null,
          totalDistanceKm: 12,
          averageDurationMin: null,
          averageDistanceKm: 6,
          durationDayCount: 0,
          distanceDayCount: 2,
        },
        from: '2026-10-29',
        to: '2026-11-02',
      }),
      createElement(TrendChart, {
        data: [
          { date: '10/29', isoDate: '2026-10-29', duration: 30, distance: 4, power: 120, powerCount: 1 },
          { date: '11/02', isoDate: '2026-11-02', duration: 40, distance: 8, power: 150, powerCount: 1 },
        ] as Parameters<typeof TrendChart>[0]['data'],
        metric: 'power',
      })
    )
  );
  expect(charts.lines.length).toBeGreaterThan(0);
  expect(charts.lines.every((line) => line.connectNulls === true)).toBe(true);
  expect(charts.areas.length).toBeGreaterThan(0);
  expect(charts.areas.every((area) => area.connectNulls === true)).toBe(true);
});

function trainingContentRecord(overrides: Partial<Parameters<typeof TrainingContentChart>[0]['records'][number]>) {
  return {
    id: 1,
    athleteId: 1,
    athleteName: '测试',
    project: 'ROWING',
    team: '',
    region: '',
    province: '',
    city: '',
    county: '',
    date: '2026-12-01',
    trainingType: '',
    structureType: '',
    intensityZone: '',
    content: '跑步训练',
    durationMin: 30,
    distanceKm: 0,
    durationReported: true,
    distanceReported: false,
    rpe: null,
    srpe: null,
    smvl: 0,
    morningPulse: null,
    weightKg: null,
    sleepHours: null,
    fatigueIndex: null,
    status: 'confirmed' as never,
    coachNote: '',
    trainingBreakdown: { items: [] } as never,
    updatedAt: '',
    updatedBy: '',
    ...overrides,
  };
}

it('训练内容占比按已记录时长求和，未填报时长的记录不参与', () => {
  renderToStaticMarkup(createElement(TrainingContentChart, {
    records: [
      trainingContentRecord({ id: 1, durationMin: 30, durationReported: true }),
      trainingContentRecord({ id: 2, durationMin: 60, durationReported: true }),
      trainingContentRecord({ id: 3, durationMin: 90, durationReported: false }),
      trainingContentRecord({ id: 4, durationMin: 0, durationReported: true }),
    ],
  }));
  const pie = charts.data.find((rows) => rows.some((row) => typeof row === 'object' && row !== null && 'name' in row && (row as { name: string }).name === '跑步'));
  expect(pie).toBeDefined();
  const running = (pie as Array<{ name: string; value: number }>).find((row) => row.name === '跑步');
  expect(running?.value).toBe(90);
  expect((pie as Array<{ name: string; value: number }>).every((row) => row.name === '跑步' || row.value === 0)).toBe(true);
});

it('训练内容占比总时长超过60分钟换算成小时显示', () => {
  const html = renderToStaticMarkup(createElement(TrainingContentChart, {
    records: [
      trainingContentRecord({ id: 1, durationMin: 40, durationReported: true }),
      trainingContentRecord({ id: 2, durationMin: 50, durationReported: true, content: '力量训练' }),
    ],
  }));
  expect(html).toContain('1.5');
  expect(html).toContain('小时');
  expect(html).not.toContain('总课次');
  expect(html).not.toContain('90课');
});

it('训练总览使用完整计划时长分析布局并移除独立测试时长卡片', () => {
  const session = (id: string, date: string, category: 'special' | 'recovery', content: string, durationMin: number) => ({
    id, date, category, period: 'morning', content, durationMin, distanceKm: null,
    intensity: '', sets: null, reps: null, load: null, notes: '',
  });
  const html = renderToStaticMarkup(createElement(TrainingVolumeDashboard, {
    data: { summary: { ...summary, testDurationMin: 120, recoveryDurationMin: 60 }, days: [] },
    plan: {
      summary: { totalDurationMin: 80, specialDurationMin: 60, physicalDurationMin: null, specialLoadAu: null, physicalLoadKg: null },
      days: [],
      sessions: [
        session('a', '2026-01-02', 'special', '水上训练', 60),
        session('b', '2026-01-02', 'recovery', '静态拉伸', 20),
      ],
    },
    from: '2026-01-01',
    to: '2026-01-03',
  }));
  expect(html).toContain('大项对比');
  expect(html).toContain('>恢复</button>');
  expect(html).toContain('按天');
  expect(html).toContain('全周期');
  expect(html).toContain('分类');
  expect(html).toContain('小项');
  expect(html).toContain('训练小项');
  expect(html).toContain('静态拉伸');
  expect(html.match(/class="daily-cluster"/g)).toHaveLength(3);
  const summarySection = html.match(/<section class="training-analytics-summary"[^>]*>([\s\S]*?)<\/section>/)?.[1] ?? '';
  expect(summarySection.match(/<article>/g)).toHaveLength(4);
  expect(html).not.toContain('未录入测试时长');
  expect(html).not.toContain('按队伍测试日去重累计');
});
