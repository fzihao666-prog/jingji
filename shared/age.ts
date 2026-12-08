function parseDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? { year, month, day }
    : null;
}

export function ageAtDate(birthDate: string | null | undefined, targetDate: string): number | null {
  if (!birthDate) return null;
  const birth = parseDate(birthDate);
  const target = parseDate(targetDate);
  if (!birth || !target) return null;
  let age = target.year - birth.year;
  if (target.month < birth.month || (target.month === birth.month && target.day < birth.day)) age -= 1;
  return age >= 0 ? age : null;
}
