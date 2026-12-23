import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { newWeekSession } from '../../shared/team-plan-week';
import { WeekPlanSessionDetails } from './SpecialWeekPlanSlotDialog';

const session = { ...newWeekSession('plan', '2026-12-07', 'morning'), content: '起动技术练习' };

it('只填写训练内容时，详情只展示正文', () => {
  const html = renderToStaticMarkup(createElement(WeekPlanSessionDetails, { session }));
  expect(html).toContain(session.content);
  expect(html).not.toContain('分钟');
  expect(html).not.toContain('计划强度');
  expect(html).not.toContain('week-plan-muted');
});

it('时长和强度按实际填报分别展示，显式 0 分钟与缺省值有区别', () => {
  const duration = renderToStaticMarkup(
    createElement(WeekPlanSessionDetails, {
      session: { ...session, durationMin: 0 },
    })
  );
  const intensity = renderToStaticMarkup(
    createElement(WeekPlanSessionDetails, {
      session: { ...session, intensity: 'RPE 5' },
    })
  );
  expect(duration).toContain('计划 0 分钟');
  expect(duration).not.toContain('计划强度');
  expect(intensity).toContain('计划强度 RPE 5');
  expect(intensity).not.toContain('分钟');
});

it('只提供计划距离时展示公里，不补时长或强度', () => {
  const html = renderToStaticMarkup(
    createElement(WeekPlanSessionDetails, { session: { ...session, distanceKm: 12.5 } })
  );
  expect(html).toContain('12.5 km');
  expect(html).not.toContain('分钟');
  expect(html).not.toContain('计划强度');
});
