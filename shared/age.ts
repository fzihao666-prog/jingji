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

export function validBirthMonth(value: string, today: string) {
  return /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(value) && value <= today.slice(0, 7);
}

export function ageAtBirthMonth(birth: string | null | undefined, targetDate: string): number | null {
  const target = parseDate(targetDate);
  if (!birth || !target) return null;
  const month = birth.length === 7 ? birth : parseDate(birth) ? birth.slice(0, 7) : '';
  if (!validBirthMonth(month, targetDate)) return null;
  const [year, number] = month.split('-').map(Number);
  return target.year - year - (target.month < number ? 1 : 0);
}

export function formatBirthDate(value: string | null | undefined) {
  if (!value) return '未录入';
  const [year, month, day] = value.split('-');
  return `${year}年${month}月${day ? `${day}日` : ''}`;
}
