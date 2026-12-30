const DISTANCES = [2000, 5000, 6000];

function emptyErgResult(distance = 2000) {
  const count = distance / 500;
  return {
    distance: String(distance),
    time: '',
    rate: '',
    power: '',
    splits: Array(count).fill(''),
    rates: Array(count).fill(''),
  };
}

function isErgSession(content, activityCode) {
  return String(content || '').includes('测功仪') || String(activityCode || '').toLowerCase().includes('erg');
}

function parseErgTime(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  const parts = text.replace('：', ':').split(':');
  if (!/^(?:\d+:)?\d+(?:\.\d+)?$/.test(parts.join(':'))) return null;
  if (parts.length === 2 && Number(parts[1]) >= 60) return null;
  const sec = parts.reduce((total, part) => total * 60 + Number(part), 0);
  return Number.isFinite(sec) && sec > 0 ? Number(sec.toFixed(2)) : null;
}

function buildErgResult(erg) {
  const distance = Number(erg && erg.distance);
  if (DISTANCES.indexOf(distance) < 0) throw Error('请选择测功仪测试距离');
  const time = parseErgTime(erg.time);
  if (time === null) throw Error('请填写测功仪总用时（如 6:40.0 或 400）');
  const num = (value, label, max) => {
    if (String(value || '').trim() === '') throw Error('请填写' + label);
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || n > max) throw Error(label + '格式无效');
    return n;
  };
  const rate = num(erg.rate, '平均桨频', 100);
  const power = num(erg.power, '平均功率', 3000);
  const count = distance / 500;
  const splits = [];
  const rates = [];
  for (let i = 0; i < count; i++) {
    const sec = parseErgTime(erg.splits && erg.splits[i]);
    if (sec === null || sec > time) throw Error('第 ' + (i + 1) + ' 段用时无效');
    splits.push(sec);
    rates.push(num(erg.rates && erg.rates[i], '第 ' + (i + 1) + ' 段桨频', 100));
  }
  return { distance, time, rate, power, splits, rates };
}

module.exports = { DISTANCES, emptyErgResult, isErgSession, parseErgTime, buildErgResult };
