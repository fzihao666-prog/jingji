import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Athlete } from '../types';
import type { AbilityModelsPayload } from '../../shared/ability-model';
import type { AbilityModelWorkspace } from './AthleteAbilityCard';
import { championSubject, TeamChampionModel } from './TeamChampionModel';

type View = Parameters<typeof AbilityModelWorkspace>[0];
const { workspace } = vi.hoisted(() => ({ workspace: vi.fn<(props: View) => React.ReactNode>() }));
vi.mock('./AthleteAbilityCard', () => ({
  AbilityModelWorkspace: workspace,
  metricLabel: (label: string) => label,
}));

const member = (id: number, gender = '男', eventItem = '单人艇', teamId = 5) =>
  ({ id, gender, name: '测试员' + id, project: 'ROWING', teamId, eventItem }) as Athlete;
const scope = {
  kind: 'special',
  project: 'ROWING',
  teamId: 5,
  from: '2026-01-01',
  to: '2026-01-31',
  athletes: [
    member(1),
    member(2),
    member(3, '女'),
    member(4, '男', '双人艇'),
    member(5, '男', '单人艇', 6),
  ],
} as const;
const roster = { ...scope, athletes: [...scope.athletes] };

it('个人对比固定到所选运动员，队伍不同或运动员已失效时不回退到同组第一人', () => {
  const personal = { ...roster, athleteId: 2 };
  expect(championSubject(personal, '女 · 单人艇').anchor?.id).toBe(2);
  expect(championSubject({ ...personal, teamId: null }, '').team).toBe(5);
  for (const athleteId of [5, 100]) {
    const props = { ...roster, athleteId };
    expect(championSubject(props, '').anchor).toBeUndefined();
    const html = renderToStaticMarkup(createElement(TeamChampionModel, props));
    expect(html).toContain('重新选择');
    expect(html).not.toMatch(/批量上传|导入|录入个人成绩/);
  }
});

it('同组按本队性别划分，专项再按小项划分', () => {
  const special = championSubject(roster, '男 · 双人艇');
  expect(special.groups).toEqual(['男 · 单人艇', '女 · 单人艇', '男 · 双人艇']);
  expect(special.anchor?.id).toBe(4);
  expect(special.selected).toBeUndefined();
  expect(championSubject({ ...roster, kind: 'fitness' }, '').groups).toEqual(['男', '女']);
});

function renderView(athleteId: number | null, canEdit: boolean) {
  workspace.mockImplementationOnce(({ personal, renderTeam }) => {
    const data = {
      canEdit,
      canEditStandards: canEdit,
      selectedId: 'test',
      models: [{ id: 'test', name: '测试模型' }],
      result: { dimensions: [{ metrics: [{ standard: { token: 'scope', source: '本队模型' } }] }] },
      comparison: [
        {
          dimension: 0,
          metric: 0,
          label: '2000 米',
          unit: 's',
          standard: 360,
          average: personal ? 365.3 : 360,
          sampleCount: personal ? 1 : 2,
          mixed: false,
          percent: personal ? 98.55 : 100,
          date: personal ? '2026-01-12' : null,
          direction: 'lower_better',
        },
      ],
    } as AbilityModelsPayload;
    return renderTeam?.(data, {
      configure: vi.fn(),
      select: vi.fn(),
      enterResults: vi.fn(),
      saveStandards: vi.fn(),
      setEditing: vi.fn(),
    });
  });
  return renderToStaticMarkup(createElement(TeamChampionModel, { ...roster, athleteId }));
}

it('个人成绩行保留实测、计时差距和达成率，不逐项展示测试日期', () => {
  const html = renderView(2, true);
  expect(workspace.mock.lastCall?.[0]).toMatchObject({ athleteId: 2, personal: true, teamId: 5 });
  for (const text of [
    '测试员2',
    '6:05.3',
    '2026-01-01 至 2026-01-31',
    '慢 5.3 秒',
    '98.6%',
    '本队标准',
    '修改冠军标准',
    '配置冠军指标',
    '录入个人成绩',
  ])
    expect(html).toContain(text);
  expect(html).not.toContain('2026-01-12');
  expect(html).not.toMatch(/同组平均|批量上传|数据导入|对比分组/);
});

it('同组显示实测人数，不显示个人录入。只读账号不显示编辑入口', () => {
  const html = renderView(null, true);
  expect(html).toContain('同组平均');
  expect(html).toContain('2 人');
  expect(html).toContain('对比分组');
  expect(html).not.toMatch(/录入个人成绩|批量上传|数据导入/);
  expect(renderView(2, false)).not.toMatch(/配置冠军指标|修改冠军标准|录入个人成绩/);
});
