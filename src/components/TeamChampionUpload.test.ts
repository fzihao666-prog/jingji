import { expect, it } from 'vitest';
import { changedResults } from './TeamChampionUpload';

it('批量预览只提交勾选且有变更的成绩，空白保留原值，零值正常保存', () => {
  const entries = [1, 2].map((athleteId) => ({
    athleteId,
    token: 'revision',
    multipleAttempts: false,
    fields: ['a', 'b', 'c', 'd'].map((key) => ({
      key,
      label: key,
      unit: '次',
      value: 12,
      protocol: '',
      min: 0,
    })),
  }));
  expect(
    changedResults(entries, { 1: { a: '', b: '0', c: '12' }, 2: { b: '7' } }, new Set([2]))
  ).toEqual([{ athleteId: 1, token: 'revision', changes: [{ key: 'b', value: 0 }] }]);
  expect(() => changedResults(entries, { 1: { a: '-1' } }, new Set())).toThrow('取值范围');
});
