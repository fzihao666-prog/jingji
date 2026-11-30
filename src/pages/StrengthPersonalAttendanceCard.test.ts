import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { StrengthPersonalAttendance } from '../../shared/strength-day-status';
import type { StrengthOverviewPeriod } from './StrengthOverviewCalendar';
import { StrengthPersonalAttendanceCard } from './StrengthPersonalAttendanceCard';
import { StrengthTeamAttendanceCard } from './StrengthTeamAttendanceCard';

function renderPeriod(breakdown: StrengthPersonalAttendance['period'], period: StrengthOverviewPeriod = 'week') {
  return renderToStaticMarkup(createElement(StrengthPersonalAttendanceCard, {
    athleteName: '测试运动员',
    period,
    attendance: { dayStatus: '待完成', isRestDay: false, period: breakdown },
    loadError: '',
  }));
}

it.each([
  ['day', '当日'],
  ['week', '本周'],
  ['month', '本月'],
] as const)('按 %s 视图显示参训对象和周期，并以空格分隔', (period, label) => {
  expect(renderPeriod({ planned: 1, completed: 0, incomplete: 0, noTraining: 0 }, period))
    .toContain(`测试运动员 ${label}参训情况`);
  const team = renderToStaticMarkup(createElement(StrengthTeamAttendanceCard, {
    project: 'ROWING',
    teamId: 1,
    teamName: '测试队',
    period,
    from: '2026-11-30',
    to: '2026-11-30',
    attendance: { baseline: null, canSetBaseline: true },
    loadError: '',
  }));
  expect(team).toContain(`测试队 ${label}参训情况`);
});

it('显示已完成、未完成和无训练的百分比及对应天数', () => {
  const html = renderPeriod({ planned: 3, completed: 2, incomplete: 1, noTraining: 1 });
  expect(html).toContain('已完成 50%（2 天）');
  expect(html).toContain('未完成 25%（1 天）');
  expect(html).toContain('无训练 25%（1 天）');
  expect(html).not.toContain('有计划');
});

it('周期内只有尚待完成的计划时显示空状态', () => {
  const html = renderPeriod({ planned: 7, completed: 0, incomplete: 0, noTraining: 0 });
  expect(html).toContain('暂无可统计日期');
  expect(html).not.toContain('conic-gradient');
});
