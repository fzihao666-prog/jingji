import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Athlete } from '../types';
import { ErgEmptyState, ErgTests, ErgToolbar } from './ErgTests';

const roster: Athlete[] = [
  { id: 1, name: '任晓宁' } as Athlete,
  { id: 2, name: '任玉瑞' } as Athlete,
];
const noop = vi.fn();

describe('测功仪 P1 工具条与空态', () => {
  it('测试距离改为胶囊分段控件，带显式标签且无原生 select', () => {
    const html = renderToStaticMarkup(
      createElement(ErgTests, {
        teamId: 12,
        from: '2026-12-28',
        to: '2026-12-28',
        roster,
        date: '2026-12-28',
        selectedAthleteId: null,
        select: noop,
        canEditEntry: true,
      })
    );
    expect(html).toContain('测试距离');
    expect(html).toContain('week-plan-switch solid-switch');
    expect(html).not.toContain('<select');
    expect(html).toMatch(/aria-pressed="true"[^>]*>2000 m<\/button>/);
    for (const label of ['5000 m', '6000 m']) expect(html).toContain('>' + label + '</button>');
    expect(html).toContain('录入成绩');
    expect(html).not.toContain('返回全组');
  });

  it('个人态面包屑与返回全组常驻工具条', () => {
    const html = renderToStaticMarkup(
      createElement(ErgToolbar, {
        distance: 2000,
        setDistance: noop,
        athleteName: '任晓宁',
        canEditEntry: true,
        onEntry: noop,
        onBack: noop,
      })
    );
    expect(html).toContain('全组 › <strong>任晓宁</strong>');
    expect(html).toContain('返回全组');
    expect(html).toContain('secondary-button erg-back-button');
    expect(html).toContain('录入成绩');
  });

  it('全组空态提供录入引导与默认折叠的未参测名单', () => {
    const html = renderToStaticMarkup(
      createElement(ErgEmptyState, {
        distance: 2000,
        athletes: roster,
        canEditEntry: true,
        onEntry: noop,
        onSelectAthlete: noop,
      })
    );
    expect(html).toContain('本期暂无 2000 m 测功仪成绩');
    expect(html).toContain('录入本期成绩');
    expect(html).toContain('未参测名单（2 人）');
    expect(html).toContain('aria-label="搜索未参测运动员"');
    expect(html).toContain('>展开</button>');
    expect(html).not.toContain('>任晓宁</button>');
    expect(html).not.toContain('erg-table');
  });

  it('个人无成绩空态说明已参测人数，返回全组只保留在工具条', () => {
    const html = renderToStaticMarkup(
      createElement(ErgEmptyState, {
        distance: 5000,
        athleteName: '任晓宁',
        participatedCount: 12,
        athletes: [],
        canEditEntry: false,
        onEntry: noop,
        onSelectAthlete: noop,
      })
    );
    expect(html).toContain('任晓宁 本期暂无 5000 m 测功仪成绩');
    expect(html).toContain('当前周期已有 12 人参测');
    expect(html).not.toContain('返回全组');
    expect(html).not.toContain('录入本期成绩');
    expect(html).not.toContain('未参测名单');
  });
});
