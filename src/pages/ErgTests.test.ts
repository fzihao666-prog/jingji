import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Athlete } from '../types';
import type { ErgResult } from '../../shared/erg-tests';
import {
  ErgEmptyState,
  ErgKpis,
  ErgPersonView,
  ErgTests,
  ErgToolbar,
  ergGroupKpis,
  ergHistory,
  ergPaceOption,
  ergPersonKpis,
  ergSplitRows,
  ergTableRows,
  type ErgRow,
} from './ErgTests';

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

const result = (athleteId: number, time: number, date: string, extra: Partial<ErgResult> = {}) =>
  ({
    athleteId,
    time,
    rate: 30,
    power: 300,
    splits: [time / 4, time / 4, time / 4, time / 4],
    rates: [30, 30, 30, 30],
    date,
    protocol: '2000m',
    editable: false,
    ...extra,
  }) as ErgResult;

const p2Roster: Athlete[] = [...roster, { id: 3, name: '党万博' } as Athlete];
const rows: ErgRow[] = [
  { a: p2Roster[0], now: result(1, 400, '2026-12-28'), prev: result(1, 410, '2026-12-21') },
  { a: p2Roster[1], now: result(2, 420, '2026-12-28'), prev: result(2, 415, '2026-12-21') },
  { a: p2Roster[2] },
];

describe('测功仪 P2 指标卡与全组表格', () => {
  it('全组指标卡沿用现有口径，缺失显示占位符', () => {
    const kpis = ergGroupKpis({
      group: rows,
      times: [400, 420],
      mean: 410,
      distance: 2000,
      prevDate: '2026-12-21',
    });
    expect(kpis).toHaveLength(4);
    expect([kpis[0].value, kpis[0].unit, kpis[0].sub]).toEqual([
      '2',
      '/ 3 人',
      '67% · 1 人未测',
    ]);
    expect([kpis[1].value, kpis[1].sub]).toEqual(['6:50.0', '配速 1:42.5 / 500 m']);
    expect([kpis[2].value, kpis[2].sub, kpis[2].good]).toEqual([
      '6:40.0',
      '任晓宁 · 快组均 10.0 秒',
      true,
    ]);
    expect([kpis[3].value, kpis[3].unit, kpis[3].sub]).toEqual(['1', '人', '较上期 12-21']);

    const solo = ergGroupKpis({ group: rows.slice(0, 1), times: [400], mean: 400, distance: 2000 });
    expect(solo[2].sub).toBe('任晓宁 · 与组均持平');

    const empty = ergGroupKpis({ group: [], times: [], mean: null, distance: 2000 });
    expect(empty[0].value).toBe('0');
    expect(empty.slice(1).map((k) => k.value)).toEqual(['—', '—', '—']);
  });

  it('个人指标卡不伪造缺失成绩', () => {
    const kpis = ergPersonKpis({
      current: rows[0].now,
      prior: rows[0].prev,
      mean: 410,
      place: 1,
      total: 2,
      distance: 2000,
      date: '2026-12-28',
    });
    expect(kpis.map((k) => k.value)).toEqual(['6:40.0', '1', '快 10 秒', '快 10 秒']);
    expect(kpis[2].good).toBe(true);
    expect(kpis[3].good).toBe(true);

    const missed = ergPersonKpis({
      mean: null,
      place: null,
      total: 0,
      distance: 2000,
    });
    expect(missed.map((k) => k.value)).toEqual(['—', '—', '—', '—']);
  });

  it('全组表格支持搜索、参测筛选与排序，未测恒排末尾', () => {
    expect(ergTableRows(rows, '', 0, 'time', 1, 2000, 410).map((r) => r.a.name)).toEqual([
      '任晓宁',
      '任玉瑞',
      '党万博',
    ]);
    expect(ergTableRows(rows, '', 1, 'time', 1, 2000, 410).map((r) => r.a.id)).toEqual([1, 2]);
    expect(ergTableRows(rows, '', 2, 'time', 1, 2000, 410).map((r) => r.a.id)).toEqual([3]);
    expect(ergTableRows(rows, '任', 0, 'time', 1, 2000, 410).map((r) => r.a.id)).toEqual([1, 2]);
    expect(ergTableRows(rows, '', 0, 'time', -1, 2000, 410).map((r) => r.a.id)).toEqual([
      2, 1, 3,
    ]);
    const byName = ergTableRows(rows, '', 0, 'name', 1, 2000, 410).map((r) => r.a.name);
    expect(byName).toEqual([...byName].sort((a, b) => a.localeCompare(b, 'zh-CN')));
  });

  it('指标卡组件渲染四张卡片', () => {
    const html = renderToStaticMarkup(createElement(ErgKpis, { items: ergGroupKpis({ group: rows, times: [400, 420], mean: 410, distance: 2000 }) }));
    expect((html.match(/class="erg-kpi"/g) ?? [])).toHaveLength(4);
    expect(html).toContain('参测率');
    expect(html).toContain('erg-kpi-sub good');
  });
});

describe('测功仪 P3 个人态双栏', () => {
  it('分段行按 500 m 生成，缺失值保留为空而不补零', () => {
    const current = result(1, 400, '2026-12-28', {
      splits: [100, null, 100, 100],
      rates: [30, null, 30, 30],
    });
    const prior = result(1, 410, '2026-12-21', { splits: [102, 103, 103, 102] });
    const rows = ergSplitRows(current, prior, 2000);
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => r.label)).toEqual(['500 m', '1000 m', '1500 m', '2000 m']);
    expect(rows[0]).toEqual({ label: '500 m', now: 100, prior: 102, rate: 30 });
    expect(rows[1]).toEqual({ label: '1000 m', now: null, prior: 103, rate: null });
  });

  it('近期成绩按同人同 protocol 日期倒序取最近三条', () => {
    const scores = [
      result(1, 405, '2026-12-14', { protocol: '0' }),
      result(1, 400, '2026-12-28', { protocol: '0' }),
      result(1, 410, '2026-12-21', { protocol: '0' }),
      result(1, 800, '2026-12-27', { protocol: '1' }),
      result(2, 390, '2026-12-28', { protocol: '0' }),
      result(1, 420, '2026-12-07', { protocol: '0' }),
    ];
    expect(ergHistory(scores, 1, '0').map((s) => s.date)).toEqual([
      '2026-12-28',
      '2026-12-21',
      '2026-12-14',
    ]);
    expect(ergHistory(scores, null, '0')).toEqual([]);
  });

  it('个人态双栏渲染分段明细、走势图与近期成绩，不跨缺失段补点', () => {
    const current = result(1, 400, '2026-12-28', { splits: [100, null, 100, 100] });
    const option = ergPaceOption(ergSplitRows(current, undefined, 2000));
    const series = option.series as { type: string; data: (number | null)[] }[];
    expect(series).toHaveLength(2);
    expect(series[0].type).toBe('line');
    expect(series[0].data).toEqual([100, null, 100, 100]);
    const html = renderToStaticMarkup(
      createElement(ErgPersonView, {
        current,
        distance: 2000,
        history: [current],
        secondHalfDiff: createElement('span', null, '快 2 秒'),
      })
    );
    expect(html).toContain('erg-personal-grid');
    expect(html).toContain('分段明细');
    expect(html).toContain('配速 / 500 m');
    expect(html).toContain('aria-label="分段配速走势"');
    expect(html).toContain('近期成绩');
    expect(html).toContain('快 2 秒');
    const noSplits = renderToStaticMarkup(
      createElement(ErgPersonView, {
        current: result(1, 400, '2026-12-28', { splits: [null, null, null, null] }),
        distance: 2000,
        history: [],
      })
    );
    expect(noSplits).toContain('暂无分段配速数据');
    expect(noSplits).not.toContain('aria-label="分段配速走势"');
  });
});

describe('测功仪来源筛选', () => {
  it('工具条提供测试录入、平时训练、全部来源胶囊，默认选中测试录入', () => {
    const html = renderToStaticMarkup(
      createElement(ErgToolbar, {
        distance: 2000,
        setDistance: noop,
        source: 'manual',
        setSource: noop,
        canEditEntry: true,
        onEntry: noop,
        onBack: noop,
      })
    );
    expect(html).toContain('class="week-plan-switch solid-switch" data-count="3" data-index="0" role="group" aria-label="成绩来源"');
    expect(html).toMatch(/aria-pressed="true"[^>]*>测试录入<\/button>/);
    for (const label of ['平时训练', '全部来源']) expect(html).toContain('>' + label + '</button>');
    expect(html).toMatch(/erg-toolbar-right"><span class="erg-crumb">全组/);
  });
});
