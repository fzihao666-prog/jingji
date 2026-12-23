import { weekPlanPriority } from './effective-week-plans.ts';
import { exerciseResolver } from '../core/exercise-catalog.ts';
import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { db } from '../core/db.ts';
import { readTeamPlans, teamPlanInput, validateTeamPlanContext } from './team-plan-service.ts';
import { teamPlanScope } from './team-plan-scope.ts';
import { isScheduleOnlyTeamPlan, weekDate } from '../../shared/team-plan-week.ts';
import type { TeamPlan, TeamPlanData } from '../../shared/team-plan.ts';
export function audit(req: Request, action: string, id: number, detail: object) {
  db.prepare(
    'INSERT INTO audit_logs (user_id,action,entity_type,entity_id,detail) VALUES (?,?,?,?,?)'
  ).run(
    req.authUser!.id,
    `TEAM_PLAN_${action.toUpperCase()}`,
    'training_plan',
    id,
    JSON.stringify(detail)
  );
}
export function scope(req: Request) {
  return teamPlanScope(db, req.authUser!);
}
export function insertDraft(
  req: Request,
  teamId: number,
  athleteId: number,
  plan: { title: string; startDate: string; endDate: string },
  data: TeamPlanData
) {
  const result = db
    .prepare(
      `INSERT INTO training_plans (athlete_id,plan_date,start_date,end_date,title,plan_data,created_by,updated_by,model,team_id) VALUES (?,?,?,?,?,?,?,?,'team',?)`
    )
    .run(
      athleteId,
      randomUUID(),
      plan.startDate,
      plan.endDate,
      plan.title,
      JSON.stringify(data),
      req.authUser!.id,
      req.authUser!.id,
      teamId
    );
  const id = Number(result.lastInsertRowid);
  db.prepare('UPDATE training_plans SET root_id=? WHERE id=?').run(id, id);
  return id;
}
export function activeWeek(teamId: number, week: string) {
  const end = weekDate(week, 6);
  const plans = readTeamPlans(db, teamId, { from: week, to: end }).filter(
    (plan) => plan.startDate === week && plan.endDate === end && weekPlanPriority(plan) > 0
  );
  const priority = Math.max(0, ...plans.map(weekPlanPriority));
  const roots = new Set(
    plans.filter((plan) => weekPlanPriority(plan) === priority).map((plan) => plan.rootId)
  );
  return plans.filter((plan) => roots.has(plan.rootId));
}
export function createRevision(req: Request, current: TeamPlan) {
  const versions = readTeamPlans(db, current.teamId).filter(
    (plan) => plan.rootId === current.rootId
  );
  if (versions.some((plan) => plan.status === 'draft' || plan.status === 'pending'))
    throw new Error('409:已存在修订草稿，请刷新后继续编辑');
  const version = Math.max(...versions.map((plan) => plan.version)) + 1;
  const result = db
    .prepare(
      `INSERT INTO training_plans (athlete_id,plan_date,start_date,end_date,title,plan_data,created_by,updated_by,model,team_id,root_id,version)
     SELECT athlete_id,?,start_date,end_date,title,plan_data,?,?,model,team_id,root_id,? FROM training_plans WHERE id=?`
    )
    .run(randomUUID(), req.authUser!.id, req.authUser!.id, version, current.id);
  const id = Number(result.lastInsertRowid);
  audit(req, 'revise', id, { sourcePlanId: current.id, version });
  return id;
}
export function preparePublication(plan: TeamPlan, allowed: ReturnType<typeof scope>) {
  if (
    plan.data.overrides.some(
      (item) =>
        !allowed.athletes.some(
          (athlete) => athlete.id === item.athleteId && athlete.teamId === plan.teamId
        )
    )
  )
    throw new Error('409:个人调整名单已变化，请退回草稿更新');
  if (!isScheduleOnlyTeamPlan(plan.data) && !plan.data.sessions.length)
    throw new Error('400:至少安排一节训练课');
  if (
    readTeamPlans(db, plan.teamId).some(
      (other) =>
        other.rootId !== plan.rootId &&
        other.status === 'published' &&
        // 周课表和用于日常执行的计划可以共存，各自的发布周期仍然互斥。
        isScheduleOnlyTeamPlan(other.data) === isScheduleOnlyTeamPlan(plan.data) &&
        other.startDate <= plan.endDate &&
        other.endDate >= plan.startDate
    )
  )
    throw new Error('409:该队伍周期已有发布计划');
  db.prepare(
    "UPDATE training_plans SET status='archived',revision=revision+1,archived_at=? WHERE model='team' AND root_id=? AND status='published'"
  ).run(new Date().toISOString(), plan.rootId);
}
export function setStatus(req: Request, plan: TeamPlan, action: string, next: TeamPlan['status']) {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE training_plans SET status=?,revision=revision+1,updated_by=?,updated_at=CURRENT_TIMESTAMP,published_at=CASE WHEN ?='published' THEN ? ELSE published_at END,archived_at=CASE WHEN ?='archived' THEN ? ELSE archived_at END,reviewed_by=CASE WHEN ?='published' THEN ? ELSE reviewed_by END WHERE id=? AND revision=?`
  ).run(
    next,
    req.authUser!.id,
    next,
    now,
    next,
    now,
    next,
    req.authUser!.id,
    plan.id,
    plan.revision
  );
  audit(req, action, plan.id, { revision: plan.revision, status: next });
}

// 调用方在事务内检查目标版本并负责提交或回滚。
export function saveTeamPlan(
  req: Request,
  teamId: number,
  input: unknown,
  existing: TeamPlan | undefined,
  publish: boolean
) {
  const allowed = scope(req);
  if (!allowed.teams.some((team) => team.id === teamId) || (existing && existing.teamId !== teamId))
    throw new Error('403:无权维护整个队伍计划');
  const parsed = teamPlanInput.safeParse(input);
  if (!parsed.success)
    throw new Error(
      '400:计划字段无效：' + parsed.error.issues.map((issue) => issue.message).join('；')
    );
  const week = parsed.data.data.week;
  if (
    (existing?.data.week || week || publish) &&
    (!week ||
      (existing &&
        (existing.startDate !== parsed.data.startDate || existing.endDate !== parsed.data.endDate)))
  )
    throw new Error('400:周计划须保留原有日期和周信息');
  if (
    parsed.data.endDate === weekDate(parsed.data.startDate, 6) &&
    activeWeek(teamId, parsed.data.startDate).some(
      (plan) => plan.rootId !== existing?.rootId && (week || plan.data.week)
    )
  )
    throw new Error('409:同一队伍本周已有计划，请刷新后处理');
  try {
    validateTeamPlanContext(
      allowed.teams.find((team) => team.id === teamId)!.project,
      parsed.data.data
    );
  } catch (error) {
    throw new Error('400:' + (error instanceof Error ? error.message : '项目训练规则不匹配'));
  }
  const now = new Date().toISOString();
  const data: TeamPlanData = {
    ...parsed.data.data,
    week: week && {
      ...week,
      countsTowardExecution: existing && !isScheduleOnlyTeamPlan(existing.data) ? true : undefined,
    },
    overrides: parsed.data.data.overrides.map((item) => {
      if (
        !allowed.athletes.some(
          (athlete) => athlete.id === item.athleteId && athlete.teamId === teamId
        )
      )
        throw new Error('403:个人调整必须属于授权队伍');
      const previous = existing?.data.overrides.find(
        (old) => old.athleteId === item.athleteId && old.sessionId === item.sessionId
      );
      return {
        ...item,
        createdBy: previous?.createdBy || req.authUser!.id,
        createdAt: previous?.createdAt || now,
        updatedBy: req.authUser!.id,
        updatedAt: now,
      };
    }),
  };
  const items = [
    ...data.sessions.flatMap((session) => session.items ?? []),
    ...data.overrides.flatMap((override) => override.changes.items ?? []),
  ];
  if (items.length) {
    const resolve = exerciseResolver(db);
    for (const item of items) {
      const definition = resolve(item.title);
      if (item.exerciseCode && item.exerciseCode !== definition?.code)
        throw new Error('400:动作编码与名称不符，请重新选择动作');
      if (definition?.active) item.exerciseCode = definition.code;
      else if (item.exerciseCode && !existing) throw new Error('400:该动作已停用');
    }
  }
  let savedId = existing?.id ?? 0;
  let revision = existing?.revision;
  if (existing?.status === 'published') {
    savedId = createRevision(req, existing);
    revision = 1;
  }
  if (existing)
    db.prepare(
      'UPDATE training_plans SET title=?,start_date=?,end_date=?,plan_data=?,revision=revision+1,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND revision=?'
    ).run(
      parsed.data.title,
      parsed.data.startDate,
      parsed.data.endDate,
      JSON.stringify(data),
      req.authUser!.id,
      savedId,
      revision!
    );
  else {
    const anchor = allowed.athletes.find((athlete) => athlete.teamId === teamId)!;
    savedId = insertDraft(req, teamId, anchor.id, parsed.data, data);
  }
  audit(req, existing ? 'update' : 'create', savedId, {
    teamId,
    revision: revision === undefined ? 1 : revision + 1,
  });
  if (publish) {
    const saved = readTeamPlans(db, teamId).find((plan) => plan.id === savedId)!;
    preparePublication(saved, allowed);
    setStatus(req, saved, 'publish', 'published');
  }
  return savedId;
}
