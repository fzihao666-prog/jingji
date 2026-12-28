import { expect, it } from 'vitest';
import { newWeekSession } from '../../shared/team-plan-week.ts';
import { resolveTeamPlanSessions } from '../../shared/team-plan.ts';
import { rollup } from '../../shared/plan-detail.ts';
import { session as schema } from './team-plan-service.ts';
it.each(['special', 'physical', 'recovery'] as const)('按组计时和男女参数 %s', (category) => {
  const team = schema.parse({
    ...newWeekSession('s', '2026-12-21', 'morning'),
    content: category === 'recovery' ? '拉伸' : '静水专项',
    category,
    items: [
      {
        id: 'p',
        title: '沙袋负重划',
        durationMin: 999,
        minutesPerGroup: 10,
        groups: 4,
        fields: [
          {
            name: '负重',
            value: '',
            unit: 'kg',
            target: true,
            actual: false,
            byGender: { male: '10', female: '8' },
          },
        ],
      },
    ],
  });
  expect(team.durationMin).toBe(40);
  const personal = (gender: string) =>
    resolveTeamPlanSessions({ data: { sessions: [team], overrides: [] } }, 1, gender)[0].items?.[0]
      .fields?.[0];
  expect(personal('男')?.value).toBe('10');
  expect(personal('女')?.value).toBe('8');
  expect(personal('')?.byGender).toEqual({ male: '10', female: '8' });
  expect(
    rollup({ ...team, items: team.items?.map((p) => ({ ...p, groups: 3 })) }).durationMin
  ).toBe(30);
  expect(
    schema.safeParse({ ...team, items: team.items?.map((p) => ({ ...p, groups: null })) }).success
  ).toBe(false);
});
