import type { TeamPlan, TeamPlanSession } from '../../shared/team-plan';
import {fieldText} from '../../shared/team-plan';
export type PlanView = 'all' | 'special' | 'physical';
export function planSessions(sessions: TeamPlanSession[], view: PlanView) {
  return sessions.filter(
    (s) =>
      view === 'all' ||
      (view === 'physical' ? s.category === 'physical' : s.category !== 'physical')
  );
}
export function sessionText(s: TeamPlanSession) {
  const category = { special: '专项', physical: '体能', recovery: '恢复' }[s.category];
  const dose = [
    s.sets != null && s.sets + '组',
    s.reps != null && s.reps + '次',
    s.load != null && '负荷 ' + s.load,
  ]
    .filter(Boolean)
    .join(' × ');
  return [
    category + '：' + s.content,
    ...(s.items ?? []).map((item) =>
      [
        item.title,
        item.ergMode==='time'?'固定时间 · 每'+(item.ergSplit??5)+'分钟分段':
        item.ergMode==='distance'?'固定距离 · 每'+(item.ergSplit??500)+'米分段':item.ergMode==='interval'?'分组间歇':'',
        item.minutesPerGroup!=null ? item.minutesPerGroup+' 分钟 × '+item.groups+' 组（合计 '+item.durationMin+' 分钟）':item.durationMin!=null && item.durationMin+' 分钟',
        item.metres!=null && item.metres+' 米',
        item.ergMode!=='time' && item.ergMode!=='distance' && item.minutesPerGroup==null && item.groups!=null && item.groups+' 组',
        item.distanceKm!=null && item.distanceKm+' km',
        item.description,
        ...(item.fields ?? []).map(fieldText),
        ...(item.setChanges??[]).map(s=>'第'+s.order+'组 '+[s.reps!=null&&s.reps+'次',s.kg!=null&&s.kg+'kg'].filter(Boolean).join(' × ')),
      ]
        .filter(Boolean)
        .join('：')
    ),
    dose,
    [
      s.distanceKm != null && s.distanceKm + ' km',
      s.durationMin != null && '计划 ' + s.durationMin + ' 分钟',
      s.intensity && '计划强度 ' + s.intensity,
      s.interval && '间歇 ' + s.interval,
      s.strokeRateSpm != null && '桨频 ' + s.strokeRateSpm + ' 次/分',
      s.cadenceRpm != null && '踏频 ' + s.cadenceRpm + ' rpm',
    ]
      .filter(Boolean)
      .join(' · '),
    s.notes,
  ]
    .filter(Boolean)
    .join('\n');
}

export function activePlan(plans: TeamPlan[], editing = false) {
  const rootIds = new Set(plans.map((plan) => plan.rootId));
  if (rootIds.size !== 1) return undefined;
  const ordered = [...plans].sort((a, b) => b.version - a.version);
  return (
    ordered.find((plan) =>
      editing ? plan.status === 'draft' || plan.status === 'pending' : plan.status === 'published'
    ) ?? ordered[0]
  );
}
