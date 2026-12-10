/** @param {number} value */
function pad(value) {
  return String(value).padStart(2, '0');
}

/** @param {Date} date */
function toDateString(date) {
  const beijing = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return `${beijing.getUTCFullYear()}-${pad(beijing.getUTCMonth() + 1)}-${pad(beijing.getUTCDate())}`;
}

function todayBeijing() { return toDateString(new Date()); }

/** @param {'day' | 'week' | 'month'} range */
function periodFor(range) {
  const to = todayBeijing();
  const fromDate = new Date(`${to}T00:00:00Z`);
  fromDate.setUTCDate(fromDate.getUTCDate() - (range === 'day' ? 0 : range === 'week' ? 6 : 29));
  return { from: fromDate.toISOString().slice(0, 10), to };
}

/** @param {string} value */
function shortDate(value) {
  if (!value || value.length < 10) return value || '—';
  return `${Number(value.slice(5, 7))}/${Number(value.slice(8, 10))}`;
}

/** @param {string} value @param {string} [targetValue] */
function ageAt(value, targetValue) {
  if (!value) return null;
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?$/.test(value)) return null;
  const birthValue = value.length === 7 ? `${value}-01` : value;
  const asOf = targetValue || todayBeijing();
  const birth = new Date(`${birthValue}T12:00:00Z`);
  const target = new Date(`${asOf}T12:00:00Z`);
  if (!Number.isFinite(birth.getTime()) || !Number.isFinite(target.getTime())) return null;
  if (birth.toISOString().slice(0, 10) !== birthValue || target.toISOString().slice(0, 10) !== asOf
    || value.slice(0, 7) > asOf.slice(0, 7)) return null;
  let age = target.getUTCFullYear() - birth.getUTCFullYear();
  const beforeBirthday = target.getUTCMonth() < birth.getUTCMonth();
  if (beforeBirthday) age -= 1;
  return age >= 0 ? age : null;
}

/** @param {string} value */
function formatBirthDate(value) {
  if (!value) return '未录入';
  const [year, month, day] = value.split('-');
  return `${year}年${month}月${day ? `${day}日` : ''}`;
}

module.exports = { toDateString, todayBeijing, periodFor, shortDate, ageAt, formatBirthDate };
