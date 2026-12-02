import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { StrengthPersonalAttendance } from '../../shared/strength-day-status';
import type { StrengthOverviewPeriod } from './StrengthOverviewCalendar';
import { StrengthPersonalAttendanceCard } from './StrengthPersonalAttendanceCard';

function renderPeriod(breakdown: StrengthPersonalAttendance['period'], period: StrengthOverviewPeriod = 'week') {
  return renderToStaticMarkup(createElement(StrengthPersonalAttendanceCard, {
    period,
    attendance: { dayStatus: '待完成', isRestDay: false, period: breakdown },
    loadError: '',
  }));
}

it('个人日视图显示参训状态', () => {
  const html = renderPeriod({ planned: 1, completed: 0, incomplete: 0, noTraining: 0 }, 'day');
  expect(html).toContain('待完成');
  expect(html).not.toContain('conic-gradient');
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
