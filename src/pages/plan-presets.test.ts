import { it, expect } from 'vitest';
import { newWeekSession } from '../../shared/team-plan-week';
import {
  choices,
  metricsFor,
  summarize,
  setWeightMode,
  weightMode,
  makePart,
} from './plan-presets';
import { sessionText } from './plan-session-text';
const base = newWeekSession('s', '2026-12-21', 'morning');
const part = { id: 'p', title: '深蹲', description: '', groups: 5 };
it('分男女负重保留已有项目参数，新动作继承分列方式', () => {
  const plan = { ...base, content: '静水专项' };
  const row = {
    ...part,
    fields: [{ name: '负重', value: '10', unit: 'kg', target: true, actual: true }],
  };
  const split = setWeightMode(plan, row, true);
  const session = { ...plan, items: [split] };
  expect(weightMode(session).split).toBe(true);
  expect(split.fields?.[0].byGender).toEqual({ male: '10', female: '10' });
  expect(makePart(session).fields?.[0].byGender).toEqual({ male: '', female: '' });
  expect(setWeightMode(session, split, false).fields?.[0]).toEqual(row.fields[0]);
});
it('按运动项目提供测功仪，自动补齐指标且保留已有桨频', () => {
  expect(choices('ROWING').some((c) => c.name === '测功仪')).toBe(true);
  expect(choices('VOLLEYBALL').some((c) => c.name === '测功仪')).toBe(false);
  const fields = metricsFor(
    { ...base, content: '测功仪' },
    { ...part, fields: [{ name: '桨频', value: '24', unit: '次/分', target: true, actual: true }] }
  );
  expect(fields.map((f) => f.name)).toEqual(['桨频', '组间歇', '目标成绩', '心率', '功率']);
  expect(fields[0].value).toBe('24');
});
it('逐组覆盖默认重量，摘要与导出反映单组调整', () => {
  const session = { ...base, content: '最大力量' };
  const fields = metricsFor(session, part).map((f, i) => ({ ...f, value: ['5', '100', '90'][i] }));
  const input = { ...session, items: [{ ...part, fields, setChanges: [{ order: 1, kg: 110 }] }] };
  expect(summarize(input)).toContain('2,550 kg');
  expect(sessionText(input)).toContain('第1组 110kg');
});
