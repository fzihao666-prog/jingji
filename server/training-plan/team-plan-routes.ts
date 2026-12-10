import { exerciseResolver } from '../core/exercise-catalog.ts';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import multer from 'multer';
import { db } from '../core/db.ts';
import { requireAuth, requireRole } from '../core/auth.ts';
import { accessibleTeams } from '../core/permissions.ts';
import { readTeamPlans, teamPlanInput, validateTeamPlanContext } from './team-plan-service.ts';
import { teamPlanScope } from './team-plan-scope.ts';
import { readTeamCoaches } from '../core/coach-team-responsibility.ts';
import { isValidIsoDate } from '../core/date-utils.ts';
import { isScheduleOnlyTeamPlan, weekDate, weekStart } from '../../shared/team-plan-week.ts';
import { buildWeekPlanWorkbook, readWeekPlanWorkbook } from './team-plan-week-workbook.ts';
import type { TeamPlan, TeamPlanData } from '../../shared/team-plan.ts';
import { buildTeamPlanWorkbook, readTeamPlanWorkbook } from './team-plan-workbook.ts';

const planUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 0, parts: 2 },
}).single('file');
const editorRoles = ['SCC', 'REG', 'TD', 'DMD'] as const;
const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function weekPlanPriority(plan: TeamPlan) {
  if (plan.status === 'published' && plan.publishedAt) return plan.data.week ? 3 : 2;
  // 已存的展示周课表也可以直接使用。执行计划仍按原有发布状态筛选。
  return (plan.status === 'draft' || plan.status === 'pending') && isScheduleOnlyTeamPlan(plan.data) ? 1 : 0;
}

export function registerTeamPlanRoutes(app: Express) {
  const positiveId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
  const transitionInput = z.object({
    revision: positiveId,
    action: z.enum(['submit', 'return', 'publish', 'archive', 'revise']),
    confirmed: z.boolean().optional(),
  });
  function audit(req: Request, action: string, id: number, detail: object) {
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
  function scope(req: Request) {
    return teamPlanScope(db, req.authUser!);
  }
  function insertDraft(
    req: Request,
    teamId: number,
    athleteId: number,
    plan: { title: string; startDate: string; endDate: string },
    data: TeamPlanData
  ) {
    const result = db.prepare(
      `INSERT INTO training_plans (athlete_id,plan_date,start_date,end_date,title,plan_data,created_by,updated_by,model,team_id) VALUES (?,?,?,?,?,?,?,?,'team',?)`
    ).run(athleteId, randomUUID(), plan.startDate, plan.endDate, plan.title, JSON.stringify(data), req.authUser!.id, req.authUser!.id, teamId);
    const id = Number(result.lastInsertRowid);
    db.prepare('UPDATE training_plans SET root_id=? WHERE id=?').run(id, id);
    return id;
  }
  function activeWeek(teamId: number, week: string) {
    const end = weekDate(week, 6);
    const plans = readTeamPlans(db, teamId).filter(plan =>
      plan.startDate === week && plan.endDate === end && weekPlanPriority(plan) > 0);
    const priority = Math.max(0, ...plans.map(weekPlanPriority));
    const roots = new Set(plans.filter(plan => weekPlanPriority(plan) === priority).map(plan => plan.rootId));
    return plans.filter(plan => roots.has(plan.rootId));
  }
  const weekQuery = z.string().refine(value => isValidIsoDate(value) && weekStart(value) === value);
  const weekScope = z.object({ week: weekQuery, teamId: z.coerce.number().pipe(positiveId), project: z.string().min(1).max(100) });
  const rangeScope = weekScope.omit({ week: true }).extend({
    from: z.string().refine(isValidIsoDate),
    to: z.string().refine(isValidIsoDate),
  }).refine(({ from, to }) => from <= to);

  function createRevision(req: Request, current: TeamPlan) {
    const versions = readTeamPlans(db, current.teamId).filter(plan => plan.rootId === current.rootId);
    if (versions.some(plan => plan.status === 'draft' || plan.status === 'pending'))
      throw new Error('409:已存在修订草稿，请刷新后继续编辑');
    const version = Math.max(...versions.map(plan => plan.version)) + 1;
    const result = db.prepare(
      `INSERT INTO training_plans (athlete_id,plan_date,start_date,end_date,title,plan_data,created_by,updated_by,model,team_id,root_id,version)
       SELECT athlete_id,?,start_date,end_date,title,plan_data,?,?,model,team_id,root_id,? FROM training_plans WHERE id=?`
    ).run(randomUUID(), req.authUser!.id, req.authUser!.id, version, current.id);
    const id = Number(result.lastInsertRowid);
    audit(req, 'revise', id, { sourcePlanId: current.id, version });
    return id;
  }
  function preparePublication(plan: TeamPlan, allowed: ReturnType<typeof scope>) {
    if (plan.data.overrides.some(item => !allowed.athletes.some(
      athlete => athlete.id === item.athleteId && athlete.teamId === plan.teamId
    ))) throw new Error('409:个人调整名单已变化，请退回草稿更新');
    if (!isScheduleOnlyTeamPlan(plan.data) && !plan.data.sessions.length)
      throw new Error('400:至少安排一节训练课');
    if (readTeamPlans(db, plan.teamId).some(other =>
      other.rootId !== plan.rootId && other.status === 'published' &&
      // 周课表和用于日常执行的计划可以共存，各自的发布周期仍然互斥。
      isScheduleOnlyTeamPlan(other.data) === isScheduleOnlyTeamPlan(plan.data) &&
      other.startDate <= plan.endDate && other.endDate >= plan.startDate
    )) throw new Error('409:该队伍周期已有发布计划');
    db.prepare(
      "UPDATE training_plans SET status='archived',revision=revision+1,archived_at=? WHERE model='team' AND root_id=? AND status='published'"
    ).run(new Date().toISOString(), plan.rootId);
  }
  function setStatus(req: Request, plan: TeamPlan, action: string, next: TeamPlan['status']) {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE training_plans SET status=?,revision=revision+1,updated_by=?,updated_at=CURRENT_TIMESTAMP,published_at=CASE WHEN ?='published' THEN ? ELSE published_at END,archived_at=CASE WHEN ?='archived' THEN ? ELSE archived_at END,reviewed_by=CASE WHEN ?='published' THEN ? ELSE reviewed_by END WHERE id=? AND revision=?`
    ).run(next, req.authUser!.id, next, now, next, now, next, req.authUser!.id, plan.id, plan.revision);
    audit(req, action, plan.id, { revision: plan.revision, status: next });
  }
  app.get('/api/team-plans', requireAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = req.authUser!;
    if (user.role === 'ATL' && !user.athleteId)
      return res.status(403).json({ message: '账号尚未关联运动员' });
    if (req.query.from !== undefined || req.query.to !== undefined) {
      const parsed = rangeScope.safeParse(req.query);
      if (!parsed.success) return res.status(400).json({ message: '计划分析周期或队伍无效。' });
      const { project, teamId, from, to } = parsed.data;
      const canRead = accessibleTeams(user).some(team => team.id === teamId && team.project === project);
      if (!canRead) return res.status(403).json({ message: '无权查看所选队伍的计划分析。' });

      // 周课表优先，同周期的旧整周执行计划保留为兼容来源；独立单日计划不重复计入。
      const plansByWeek = new Map<string, TeamPlan>();
      for (const plan of readTeamPlans(db, teamId, { from, to })) {
        const priority = weekPlanPriority(plan);
        if (!priority || plan.project !== project || !isValidIsoDate(plan.startDate) || plan.startDate !== weekStart(plan.startDate) ||
            plan.endDate !== weekDate(plan.startDate, 6)) continue;
        const previous = plansByWeek.get(plan.startDate);
        if (!previous || priority > weekPlanPriority(previous) ||
            (priority === weekPlanPriority(previous) &&
              (plan.publishedAt ?? '') > (previous.publishedAt ?? ''))) plansByWeek.set(plan.startDate, plan);
      }
      const sessions = [...plansByWeek.values()]
        .flatMap(plan => plan.data.sessions)
        .filter(session => session.date >= from && session.date <= to)
        .sort((a, b) => a.date.localeCompare(b.date))
        .map(({ date, period, durationMin, intensity }) => ({ date, period, durationMin, intensity }));
      return res.json({ sessions });
    }
    const allowed = scope(req);
    const requested =
      req.query.athleteId === undefined ? null : positiveId.safeParse(Number(req.query.athleteId));
    if (requested && !requested.success) return res.status(400).json({ message: '运动员 ID 无效' });
    const target = user.role === 'ATL' ? user.athleteId : requested?.data || null;
    if (target && !allowed.athletes.some((athlete) => athlete.id === target))
      return res.status(403).json({ message: '无权查看该运动员计划' });
    const historyIds =
      user.role === 'ATL' &&
      target &&
      db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='training_plan_execution_links'"
        )
        .get()
        ? new Set(
            (
              db
                .prepare(
                  'SELECT DISTINCT l.plan_id AS id FROM training_plan_execution_links l JOIN training_sessions s ON s.id=l.training_session_id WHERE s.athlete_id=?'
                )
                .all(target) as Array<{ id: number }>
            ).map((row) => row.id)
          )
        : new Set<number>();
    const week = req.query.week === undefined ? null : weekScope.safeParse(req.query);
    if (week && !week.success) return res.status(400).json({ message: '周计划筛选无效' });
    const weekTeam = week?.data;
    const canReadWeek = !!weekTeam && user.role !== 'ATL' && accessibleTeams(user)
      .some(team => team.id === weekTeam.teamId && team.project === weekTeam.project);
    const weekPlans = weekTeam ? activeWeek(weekTeam.teamId, weekTeam.week) : undefined;
    const visiblePriority = Math.max(0, ...(weekPlans ?? []).map(weekPlanPriority));
    const isVisibleWeekPlan = (plan: TeamPlan) => visiblePriority > 0 && weekPlanPriority(plan) === visiblePriority;
    let plans = (weekPlans ?? readTeamPlans(db)).filter((plan) =>
      user.role === 'ATL'
        ? historyIds.has(plan.id) ||
          allowed.athletes.some((athlete) => athlete.teamId === plan.teamId)
        : (allowed.teams.some((team) => team.id === plan.teamId) && (!weekPlans || user.role !== 'OBS')) ||
          (canReadWeek && isVisibleWeekPlan(plan))
    );
    if (target)
      plans = plans.filter((plan) =>
        allowed.athletes.some(
          (athlete) =>
            athlete.id === target && (athlete.teamId === plan.teamId || historyIds.has(plan.id))
        )
      );
    if (req.query.project) plans = plans.filter((plan) => plan.project === req.query.project);
    if (user.role === 'ATL')
      plans = plans
        .filter(
          (plan) => weekPlans ? isVisibleWeekPlan(plan) :
            (plan.publishedAt !== null && ['published', 'archived'].includes(plan.status))
        )
        .map((plan) => ({
          ...plan,
          // 运动员端不下发 AI 生成信息。
          aiMetadata: null,
          data: {
            ...plan.data,
            overrides: plan.data.overrides.filter((item) => item.athleteId === target),
          },
        }));
    else
      // 管理端下发 AI 摘要与对话，不下发内部历史快照（撤销在服务端处理）。
      plans = plans.map((plan) =>
        plan.aiMetadata
          ? {
              ...plan,
              aiMetadata: {
                source: plan.aiMetadata.source,
                model: plan.aiMetadata.model,
                generatedAt: plan.aiMetadata.generatedAt,
                targetDate: plan.aiMetadata.targetDate,
                dataNotes: plan.aiMetadata.dataNotes,
                warnings: plan.aiMetadata.warnings,
                conversation: plan.aiMetadata.conversation,
              },
            }
          : plan
      );
    if (user.role === 'OBS') plans = plans.map((plan) => ({ ...plan, aiMetadata: null }));
    const team = week?.success
      ? allowed.teams.find(item => item.id === week.data.teamId && item.project === week.data.project)
      : undefined;
    const canEdit = !!team && editorRoles.some(role => role === user.role);
    res.json({
      plans,
      ...(week?.success ? {
        canEdit,
        coachNames: canEdit && team ? [...new Set(readTeamCoaches(db, team.project, team.name).map(coach => coach.displayName))] : [],
      } : {}),
      teams: user.role === 'ATL' ? [] : allowed.teams,
      athletes: allowed.athletes,
    });
  });
  function write(req: Request, res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    let allowed = scope(req);
    const parsedId =
      req.params.id === undefined ? null : positiveId.safeParse(Number(req.params.id));
    if (parsedId && !parsedId.success) return res.status(400).json({ message: '计划 ID 无效' });
    const id = parsedId?.data || 0;
    const isTransition = req.path.endsWith('/transition');
    const control = isTransition
      ? transitionInput.safeParse(req.body)
      : z.object({ revision: positiveId }).safeParse(req.body);
    if (id && !control.success) return res.status(400).json({ message: '版本或操作无效' });
    if (!id && !positiveId.safeParse(req.body?.teamId).success)
      return res.status(400).json({ message: '队伍 ID 无效' });
    let existing = id ? readTeamPlans(db).find((plan) => plan.id === id) : undefined;
    if (id && !existing) return res.status(404).json({ message: '计划不存在' });
    const teamId = existing?.teamId || Number(req.body?.teamId);
    const publish = req.body?.data?.week !== undefined || req.body?.publishConfirmed === true;
    if (!allowed.teams.some((team) => team.id === teamId))
      return res.status(403).json({ message: '无权维护整个队伍计划' });
    db.exec('BEGIN IMMEDIATE');
    try {
      allowed = scope(req);
      if (!allowed.teams.some((team) => team.id === teamId))
        throw new Error('403:队伍访问范围已变化，请刷新');
      if (existing) {
        const current = readTeamPlans(db).find((plan) => plan.id === id)!;
        if (isTransition && transitionInput.safeParse(req.body).data?.action === 'publish') {
          try {
            validateTeamPlanContext(current.project, current.data);
          } catch (error) {
            throw new Error('400:' + (error instanceof Error ? error.message : '计划活动不适用'));
          }
        }
        if (current.revision !== req.body?.revision) throw new Error('409:计划已变化，请刷新');
        if (isTransition) {
          const action = req.body?.action;
          if (action === 'revise') {
            if (current.status !== 'published') throw new Error('409:仅已发布计划可以修订');
            const revisedId = createRevision(req, current);
            db.exec('COMMIT');
            return res.json({ plan: readTeamPlans(db, teamId).find(plan => plan.id === revisedId) });
          }
          const next =
            action === 'submit' && current.status === 'draft'
              ? 'pending'
              : action === 'return' && current.status === 'pending'
                ? 'draft'
                : action === 'publish' &&
                    current.status === 'pending' &&
                    req.body.confirmed === true
                  ? 'published'
                  : action === 'archive' && current.status === 'published'
                    ? 'archived'
                    : null;
          if (!next) throw new Error('409:状态转换无效，发布必须明确确认');
          if (next === 'published') preparePublication(current, allowed);
          setStatus(req, current, action, next);
          db.exec('COMMIT');
          return res.json({ plan: readTeamPlans(db).find((plan) => plan.id === id) });
        }
        const weeklySave = req.body?.data?.week &&
          (current.status === 'published' || (current.status === 'pending' && publish));
        if (current.status !== 'draft' && !weeklySave)
          throw new Error('409:只能编辑草稿，已发布计划请创建修订');
        existing = current;
      }
      const parsed = teamPlanInput.safeParse(req.body);
      if (!parsed.success)
        throw new Error(
          '400:计划字段无效：' + parsed.error.issues.map((issue) => issue.message).join('；')
        );
      const week = parsed.data.data.week;
      if ((existing?.data.week || week || publish) &&
          (!week || existing && (existing.startDate !== parsed.data.startDate || existing.endDate !== parsed.data.endDate)))
        throw new Error('400:周计划须保留原有日期和周信息');
      if (parsed.data.endDate === weekDate(parsed.data.startDate, 6) &&
          activeWeek(teamId, parsed.data.startDate).some(plan =>
            plan.rootId !== existing?.rootId && (week || plan.data.week)
          )) throw new Error('409:同一队伍本周已有计划，请刷新后处理');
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
      const items = [...data.sessions.flatMap(session => session.items ?? []),
        ...data.overrides.flatMap(override => override.changes.items ?? [])];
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
      let savedId = id;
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
        const saved = readTeamPlans(db, teamId).find(plan => plan.id === savedId)!;
        preparePublication(saved, allowed);
        setStatus(req, saved, 'publish', 'published');
      }
      db.exec('COMMIT');
      res.json({ plan: readTeamPlans(db).find((plan) => plan.id === savedId) });
    } catch (error) {
      db.exec('ROLLBACK');
      if (error instanceof Error && /^\d{3}:/.test(error.message))
        return res
          .status(Number(error.message.slice(0, 3)))
          .json({ message: error.message.slice(4) });
      throw error;
    }
  }
  const roles = requireRole(...editorRoles);
  app.get('/api/team-plans/template', requireAuth, roles, async (req, res) => {
    let workbook;
    if (req.query.week !== undefined) {
      const parsed = weekScope.safeParse(req.query);
      if (!parsed.success) return res.status(400).json({ message: '请选择有效的项目、队伍和周次。' });
      const { week, project, teamId } = parsed.data;
      const team = scope(req).teams.find(item => item.id === teamId && item.project === project);
      if (!team) return res.status(403).json({ message: '无权维护所选队伍计划。' });
      const coaches = readTeamCoaches(db, team.project, team.name);
      workbook = buildWeekPlanWorkbook(week, team, coaches.length === 1 ? coaches[0].displayName : undefined);
    } else workbook = buildTeamPlanWorkbook();
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', "attachment; filename=\"team-plan-template.xlsx\"; filename*=UTF-8''" + encodeURIComponent(req.query.week === undefined ? '竞迹队伍训练计划模板.xlsx' : '竞迹专项周训练计划模板.xlsx'));
    return res.type(xlsxType).send(buffer);
  });
  app.post('/api/team-plans/import', requireAuth, roles, (req, res, next) => {
    const id = positiveId.safeParse(Number(req.query.teamId));
    const project = z.string().min(1).safeParse(req.query.project);
    if (!id.success || !project.success) return res.status(400).json({ message: '请选择运动项目和队伍。' });
    const teamId = id.data;
    const matches = (team: { id: number; project: string }) => team.id === teamId && team.project === project.data;
    if (!scope(req).teams.some(matches)) return res.status(403).json({ message: '无权维护所选项目的整支队伍计划。' });
    planUpload(req, res, (error: unknown) => {
      if (error || !req.file || !/\.xlsx$/i.test(req.file.originalname))
        return res.status(400).json({ message: '请选择不超过 2 MB 的 .xlsx 计划文件。' });
      if (req.query.week !== undefined) {
        const parsed = weekScope.safeParse(req.query);
        if (!parsed.success) return res.status(400).json({ message: '请选择有效的周次。' });
        const team = scope(req).teams.find(matches);
        if (!team) return res.status(403).json({ message: '无权维护所选队伍计划。' });
        try {
          const input = readWeekPlanWorkbook(req.file.buffer, team);
          validateTeamPlanContext(team.project, input.data);
          const conflicts = activeWeek(teamId, input.startDate).map(({ id, revision }) => ({ id, revision }));
          res.setHeader('Cache-Control', 'no-store');
          return res.json({ input, conflicts });
        } catch (failure) {
          return res.status(400).json({ message: failure instanceof Error ? failure.message : '计划文件无效。' });
        }
      }
      let plans: ReturnType<typeof readTeamPlanWorkbook>;
      try {
        plans = readTeamPlanWorkbook(req.file.buffer);
        for (const plan of plans) validateTeamPlanContext(project.data, plan.data);
      } catch (failure) {
        return res.status(400).json({ message: failure instanceof Error ? failure.message : '计划文件无效。' });
      }
      try {
        db.exec('BEGIN IMMEDIATE');
        const allowed = scope(req);
        const anchor = allowed.athletes.find((athlete) => athlete.teamId === teamId);
        if (!anchor || !allowed.teams.some(matches)) {
          db.exec('ROLLBACK');
          return res.status(403).json({ message: '队伍访问范围已变化，请刷新。' });
        }
        const existing = readTeamPlans(db, teamId).filter((plan) => plan.status !== 'archived');
        const drafts = [];
        let skipped = 0;
        for (const plan of plans) {
          const samePeriod = existing.filter((current) => current.startDate === plan.startDate && current.endDate === plan.endDate);
          if (samePeriod.some((current) => current.title === plan.title && JSON.stringify(current.data) === JSON.stringify(plan.data))) {
            skipped++;
            continue;
          }
          if (samePeriod.length) {
            db.exec('ROLLBACK');
            return res.status(409).json({ message: `${plan.startDate} 至 ${plan.endDate} 已有队伍计划，请在训练计划中处理该周期。` });
          }
          const draftId = insertDraft(req, teamId, anchor.id, plan, plan.data);
          audit(req, 'import', draftId, { teamId, revision: 1 });
          drafts.push({ id: draftId, title: plan.title, sessions: plan.data.sessions.length });
        }
        db.exec('COMMIT');
        return res.json({ drafts, skipped });
      } catch (failure) {
        if (db.isTransaction) db.exec('ROLLBACK');
        next(failure);
      }
    });
  });
  app.post('/api/team-plans', requireAuth, roles, write);
  app.put('/api/team-plans/:id', requireAuth, roles, write);
  app.post('/api/team-plans/:id/transition', requireAuth, roles, write);
}
