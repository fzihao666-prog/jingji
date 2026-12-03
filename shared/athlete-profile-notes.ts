const profileNoteLabels = {
  birthMonth: '出生年月',
  trainingRestriction: '当前训练限制',
} as const;

type ProfileNoteField = keyof typeof profileNoteLabels;
type ProfileNoteValues = Partial<Record<ProfileNoteField, string>>;

export function readAthleteProfileNotes(notes: string) {
  let birthMonth: string | undefined;
  let trainingRestriction: string | undefined;
  const otherLines = notes.split(/\r?\n/).filter((line) => {
    if (line.startsWith(`${profileNoteLabels.birthMonth}：`)) {
      birthMonth ??= line.slice(profileNoteLabels.birthMonth.length + 1);
      return false;
    }
    if (line.startsWith(`${profileNoteLabels.trainingRestriction}：`)) {
      trainingRestriction ??= line.slice(profileNoteLabels.trainingRestriction.length + 1);
      return false;
    }
    return true;
  });
  return {
    birthMonth: birthMonth ?? '',
    trainingRestriction: trainingRestriction ?? '',
    notes: otherLines.join('\n').trim(),
  };
}

export function mergeAthleteProfileNotes(notes: string, fields: ProfileNoteValues) {
  const updates = (Object.keys(profileNoteLabels) as ProfileNoteField[]).flatMap((key) => {
    const value = fields[key];
    return value === undefined
      ? []
      : [{ prefix: `${profileNoteLabels[key]}：`, value: value.trim() }];
  });
  if (!updates.length) return notes;
  const lines = notes
    .split(/\r?\n/)
    .filter((line) => !updates.some(({ prefix }) => line.startsWith(prefix)));
  const extra = updates.flatMap(({ prefix, value }) => (value ? [prefix + value] : []));
  return [...lines, ...extra].join('\n').trim();
}
