import { expect, it } from 'vitest';
import { athleteProfilePosition, isLegacyAthletePosition } from './athlete-profile-position.js';
import { PROJECTS } from './projects.js';

it.each(PROJECTS)('%s 识别明确号位并保留独立位置原值', (project) => {
  expect(isLegacyAthletePosition(project, '８号位')).toBe(true);
  expect(isLegacyAthletePosition(project, '球衣号码：108')).toBe(true);
  expect(isLegacyAthletePosition(project, '8')).toBe(false);
  expect(athleteProfilePosition(project, '个人赛', '07')).toEqual({
    eventItem: '个人赛', position: '07',
  });
});

it.each([
  ['BASKETBALL', '控球后卫'],
  ['BASKETBALL_3X3', '小前锋'],
  ['BASEBALL', '游击手'],
  ['SOFTBALL', '捕手'],
  ['BEACH_VOLLEYBALL', '拦网手'],
  ['HANDBALL', '底线球员'],
  ['HOCKEY', '后卫'],
  ['WATER_POLO', '守门员'],
  ['RUGBY_SEVENS', '支柱'],
])('%s 只在对应项目识别明确角色 %s', (project, role) => {
  expect(isLegacyAthletePosition(project, role)).toBe(true);
  expect(isLegacyAthletePosition('SWIMMING', role)).toBe(false);
});

it.each([
  ['ROWING', '男子八人单桨有舵手'],
  ['CANOE_SPRINT', '男子双人划艇500米'],
  ['SWIMMING', '100米自由泳'],
  ['ATHLETICS', '110米栏'],
])('%s 保留完整参赛小项 %s', (project, eventItem) => {
  expect(athleteProfilePosition(project, eventItem, '')).toEqual({ eventItem, position: '' });
});
