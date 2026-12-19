import { describe, expect, it } from 'vitest';
import type { StrengthCatalogMetric, StrengthEntryForm } from '../../shared/strength-model';
import type { Athlete, StrengthTest } from '../types';
import { resolvePhysicalFormSelection } from './strength-form-selection';

function metric(code: string): StrengthCatalogMetric {
  return {
    code,
    label: code,
    unit: '',
    group: 'test',
    min: null,
    max: null,
    targetEnabled: true,
    direction: 'higher_better',
    source: 'dictionary',
  };
}

function makeTest(id: number, athleteId: number, codes: string[]): StrengthTest {
  return {
    id,
    athleteId,
    testDate: '2026-01-01',
    metrics: {},
    targets: {},
    extraMetrics: Object.fromEntries(codes.map((code) => [code, { value: 10, target: null }])),
    notes: '',
    updatedAt: '2026-01-01',
    updatedBy: 'test',
  };
}

function makeAthlete(id: number, teamId: number): Athlete {
  return { id, teamId, name: `运动员${id}` } as Athlete;
}

function makeForm(id: number, codes: string[]): StrengthEntryForm {
  return {
    id,
    project: 'rowing',
    name: `表单${id}`,
    metricCodes: codes,
    showTargets: true,
    updatedAt: '2026-01-01',
  };
}

const metrics = [metric('a'), metric('b'), metric('c'), metric('d')];
const roster = [makeAthlete(1, 3), makeAthlete(2, 3), makeAthlete(3, 4)];

describe('resolvePhysicalFormSelection', () => {
  it('小队默认表单在个人模式下优先', () => {
    const result = resolvePhysicalFormSelection({
      teamId: 3,
      athleteId: 1,
      tests: [makeTest(1, 1, ['a', 'b'])],
      metrics,
      forms: [makeForm(9, ['c', 'd'])],
      teamDefaults: [{ teamId: 3, formId: 9 }],
      teamAthletes: roster,
    });
    expect(result.source).toBe('teamDefault');
    expect(result.choice).toBe(9);
    expect(result.metricCodes).toEqual(['c', 'd']);
    // 默认表单只决定初始选中项，历史动态选项必须仍在下拉中可选。
    expect(result.dynamicCodes).toEqual(['a', 'b']);
  });

  it('小队默认表单在团队模式下优先', () => {
    const result = resolvePhysicalFormSelection({
      teamId: 3,
      athleteId: null,
      tests: [makeTest(1, 1, ['a', 'b']), makeTest(2, 2, ['c', 'd'])],
      metrics,
      forms: [makeForm(9, ['d', 'c'])],
      teamDefaults: [{ teamId: 3, formId: 9 }],
      teamAthletes: roster,
    });
    expect(result.source).toBe('teamDefault');
    expect(result.metricCodes).toEqual(['d', 'c']);
  });

  it('无默认表单时个人模式只取本人历史指标', () => {
    const result = resolvePhysicalFormSelection({
      teamId: 3,
      athleteId: 1,
      tests: [makeTest(1, 1, ['a']), makeTest(2, 1, ['c']), makeTest(3, 2, ['b', 'd'])],
      metrics,
      forms: [makeForm(9, ['b'])],
      teamDefaults: [],
      teamAthletes: roster,
    });
    expect(result.source).toBe('dynamic');
    expect(result.choice).toBe('dynamic');
    expect(result.metricCodes).toEqual(['a', 'c']);
  });

  it('无默认表单时团队模式取指标数最多运动员的集合，并列按名单顺序', () => {
    const result = resolvePhysicalFormSelection({
      teamId: 3,
      athleteId: null,
      tests: [makeTest(1, 1, ['a', 'c']), makeTest(2, 2, ['b', 'd'])],
      metrics,
      forms: [],
      teamDefaults: [],
      teamAthletes: roster,
    });
    expect(result.source).toBe('dynamic');
    expect(result.metricCodes).toEqual(['a', 'c']);
  });

  it('没有任何历史数据时回退系统默认表单', () => {
    const result = resolvePhysicalFormSelection({
      teamId: 4,
      athleteId: 3,
      tests: [],
      metrics,
      forms: [makeForm(9, ['a'])],
      teamDefaults: [],
      teamAthletes: roster,
    });
    expect(result.source).toBe('system');
    expect(result.choice).toBe('');
    expect(result.metricCodes).toEqual(['a', 'b', 'c', 'd']);
  });

  it('切换小队后按新队默认表单更新', () => {
    const base = {
      athleteId: 3,
      tests: [makeTest(1, 3, ['a'])],
      metrics,
      forms: [makeForm(9, ['b']), makeForm(10, ['c'])],
      teamAthletes: roster,
    };
    const before = resolvePhysicalFormSelection({
      ...base,
      teamId: 3,
      teamDefaults: [{ teamId: 3, formId: 9 }],
    });
    const after = resolvePhysicalFormSelection({
      ...base,
      teamId: 4,
      teamDefaults: [{ teamId: 3, formId: 9 }, { teamId: 4, formId: 10 }],
    });
    expect(before.metricCodes).toEqual(['b']);
    expect(after.metricCodes).toEqual(['c']);
  });
});
