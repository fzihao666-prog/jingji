import { expect, it } from 'vitest';
import { sessionText } from './exportWeekPlan';

it('导出队伍课次的子项和真实零值，省略缺失指标', () => {
  const text = sessionText({
    id: 'a',
    date: '2026-12-21',
    period: 'afternoon',
    category: 'physical',
    content: '最大力量',
    items: [{ id: 'b', title: '深蹲', description: '5组 × 5次 × 100kg' }],
    sets: null,
    reps: null,
    load: null,
    notes: '注意动作',
    intensity: '',
    durationMin: 0,
    distanceKm: null,
  });
  expect(text).toBe('体能：最大力量\n深蹲：5组 × 5次 × 100kg\n计划 0 分钟\n注意动作');
});
