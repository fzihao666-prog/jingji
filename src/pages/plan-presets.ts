import {
  Bike,
  Dumbbell,
  Footprints,
  Gauge,
  PersonStanding,
  Target,
  Waves,
  Plus,
  Activity,
} from 'lucide-react';
import type { TeamPlanItem, TeamPlanSession } from '../../shared/team-plan';
export const categories = { special: '专项', physical: '体能', recovery: '恢复' };
type Category = keyof typeof categories;
function preset(
  name: string,
  category: Category,
  icon: typeof Gauge,
  hint: string,
  metrics: string[],
  tags = ''
) {
  return { name, category, icon, hint, metrics, tags };
}
const strength = ['每组次数|次', '重量|kg', '组间歇|秒'];
export const cards = [
  preset('测功仪', 'special', Gauge, '距离、组数、桨频', [
    '组间歇|秒',
    '目标成绩|分:秒',
    '桨频|次/分',
    '心率|bpm',
    '功率|W',
    '目标配速|分:秒/500m',
  ]),
  preset(
    '静水专项',
    'special',
    Waves,
    '划行、负重、间歇',
    ['负重|kg', '组间歇|秒', '桨频|次/分'],
    '沙袋负重划 水上训练'
  ),
  preset('最大力量', 'physical', Dumbbell, '次数、重量、逐组设置', strength, '深蹲 硬拉 卧推'),
  preset(
    '核心训练',
    'physical',
    Target,
    '组数、次数、保持时间',
    ['每组保持|秒', ...strength],
    '平板支撑 卷腹'
  ),
  preset(
    '跑步',
    'physical',
    Footprints,
    '距离、用时、配速',
    ['目标配速|分/km', '心率|bpm'],
    '慢跑 有氧'
  ),
  preset('骑行', 'special', Bike, '功率、踏频、距离', ['功率|W', '踏频|rpm', '心率|bpm']),
  preset(
    '拉伸放松',
    'recovery',
    PersonStanding,
    '部位、保持时间',
    ['每组保持|秒', '组间歇|秒'],
    '拉伸'
  ),
  preset('爆发力', 'physical', Activity, '组数、次数、负重', strength, '高翻 跳箱'),
  preset('专项技术', 'special', Target, '内容、组数、间歇', ['组间歇|秒']),
  preset('自定义项目', 'special', Plus, '自由填写训练内容', []),
];
export function choices(project: string) {
  const water = /ROWING|CANOE|皮划艇|激流|赛艇/.test(project);
  return cards.filter((c) => !['测功仪', '静水专项'].includes(c.name) || water);
}
export function presetOf(s: TeamPlanSession) {
  const title = s.content.trim();
  return (
    cards.find((c) => c.name === title) ??
    (title.includes('测功仪')
      ? cards[0]
      : /水上|静水/.test(title)
        ? cards[1]
        : /力量/.test(title)
          ? cards[2]
          : /核心/.test(title)
            ? cards[3]
            : /拉伸/.test(title)
              ? cards[6]
              : cards[cards.length - 1])
  );
}
export function metricsFor(s: TeamPlanSession, p: TeamPlanItem) {
  const fields = [...(p.fields ?? [])];
  for (const text of presetOf(s).metrics) {
    const [name, unit] = text.split('|');
    if (!fields.some((f) => f.name === name))
      fields.push({ name, unit, value: '', actual: name !== '组间歇', target: true });
  }
  return fields;
}
export function weightMode(session: TeamPlanSession) {
  const weight = presetOf(session)
    .metrics.find((text) => /^(负重|重量)\|/.test(text))
    ?.split('|')[0];
  const fields = session.items?.map((part) => part.fields?.find((f) => f.name === weight));
  return { weight, split: !!fields?.length && fields.every((f) => f?.byGender) };
}

export function setWeightMode(
  session: TeamPlanSession,
  part: TeamPlanItem,
  split: boolean
): TeamPlanItem {
  const { weight } = weightMode(session);
  if (!weight) return part;
  return {
    ...part,
    fields: metricsFor(session, part).map((f) => {
      if (f.name !== weight) return f;
      if (split) return f.byGender ? f : { ...f, byGender: { male: f.value, female: f.value } };
      if (!f.byGender) return f;
      const { byGender, ...common } = f;
      return { ...common, value: byGender.male === byGender.female ? byGender.male : f.value };
    }),
  };
}
export function makePart(s: TeamPlanSession): TeamPlanItem {
  const title =
    presetOf(s).name === '测功仪'
      ? '测功仪'
      : ['骑行', '跑步'].includes(s.content)
        ? s.content
        : '';
  const part = { id: crypto.randomUUID(), title, description: '' };
  return weightMode(s).split ? setWeightMode(s, part, true) : part;
}
export function withErgPart(s: TeamPlanSession): TeamPlanSession {
  if (s.items?.length || presetOf(s).name !== '测功仪') return s;
  return {
    ...s,
    items: [{ ...makePart(s), durationMin: s.durationMin, distanceKm: s.distanceKm }],
  };
}
export function summarize(s: TeamPlanSession) {
  const parts = s.items ?? [];
  const pieces: string[] = [];
  let kg = 0,
    known = false;
  for (const p of parts) {
    const get = (name: string) =>
      p.fields
        ?.find(
          (f) =>
            f.name === name &&
            f.target &&
            !f.byGender &&
            (name !== '重量' || f.unit.toLowerCase() === 'kg')
        )
        ?.value.trim();
    const reps = get('每组次数'),
      w = get('重量');
    if (p.groups && reps && w && Number.isFinite(+reps) && Number.isFinite(+w)) {
      known = true;
      kg += p.groups * +reps * +w;
      for (const v of p.setChanges ?? [])
        if (v.order <= p.groups) kg += (v.reps ?? +reps) * (v.kg ?? +w) - +reps * +w;
    }
  }
  const first = parts[0];
  if (parts.length === 1 && first.groups && first.metres != null)
    pieces.push(first.metres + ' 米 × ' + first.groups + ' 组');
  else if (parts.some((p) => p.groups))
    pieces.push(parts.reduce((v, p) => v + (p.groups ?? 0), 0) + ' 组');
  if (known) pieces.push(kg.toLocaleString('zh-CN') + ' kg');
  if (s.distanceKm != null) pieces.push(s.distanceKm + ' km');
  if (s.durationMin != null) pieces.push(s.durationMin + ' 分钟');
  return (
    pieces.join(' · ') ||
    parts
      .map((p) => p.title)
      .filter(Boolean)
      .join('、')
  );
}
