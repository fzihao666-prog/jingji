import { expect, it } from 'vitest';
import { mergeAthleteProfileNotes, readAthleteProfileNotes } from './athlete-profile-notes.js';

const importedNotes = '保留原备注\n\n第二段\n出生年月：2000-08\n当前训练限制：避免全力划行';

it('从已有导入备注独立读取出生年月和训练限制，保留原备注段落', () => {
  expect(readAthleteProfileNotes(importedNotes)).toEqual({
    birthMonth: '2000-08',
    trainingRestriction: '避免全力划行',
    notes: '保留原备注\n\n第二段',
  });
});

it('修改或清空单个字段时保留其他备注及字段', () => {
  const saved = mergeAthleteProfileNotes(importedNotes, { trainingRestriction: '只做技术训练' });
  expect(readAthleteProfileNotes(saved)).toEqual({
    birthMonth: '2000-08',
    trainingRestriction: '只做技术训练',
    notes: '保留原备注\n\n第二段',
  });
  expect(mergeAthleteProfileNotes(saved, { trainingRestriction: '' })).toBe(
    '保留原备注\n\n第二段\n出生年月：2000-08'
  );
});
