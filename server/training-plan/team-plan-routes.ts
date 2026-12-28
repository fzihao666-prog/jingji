import { audit, scope, insertDraft, activeWeek, createRevision, preparePublication, setStatus, saveTeamPlan } from './team-plan-write.ts';
import { effectiveWeekPlans, weekPlanPriority } from './effective-week-plans.ts';
import { z } from 'zod';
import type { Express, Request, Response } from 'express';
import multer from 'multer';
import { db } from '../core/db.ts';
import { requireAuth, requireRole } from '../core/auth.ts';
import { accessibleTeams } from '../core/permissions.ts';
import { session as sessionSchema, readTeamPlans, validateTeamPlanContext } from './team-plan-service.ts';
import { readTeamCoaches } from '../core/coach-team-responsibility.ts';
import { isValidIsoDate } from '../core/date-utils.ts';
import { weekStart } from '../../shared/team-plan-week.ts';
import { buildWeekPlanWorkbook, readWeekPlanWorkbook } from './team-plan-week-workbook.ts';
import type { TeamPlan } from '../../shared/team-plan.ts';
import { buildTeamPlanWorkbook, readTeamPlanWorkbook } from './team-plan-workbook.ts';

const planUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 0, parts: 2 },
}).single('file');
const editorRoles = ['SCC', 'REG', 'TD', 'DMD'] as const;
const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function registerTeamPlanRoutes(app: Express) {
  const positiveId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
  const transitionInput = z.object({
    revision: positiveId,
    action: z.enum(['submit', 'return', 'publish', 'archive', 'revise']),
    confirmed: z.boolean().optional(),
  });
  const weekQuery = z.string().refine(value => isValidIsoDate(value) && weekStart(value) === value);
  const weekScope = z.object({ week: weekQuery, teamId: z.coerce.number().pipe(positiveId), project: z.string().min(1).max(100) });
  const rangeScope = weekScope.omit({ week: true }).extend({
    from: z.string().refine(isValidIsoDate),
    to: z.string().refine(isValidIsoDate),
  }).refine(({ from, to }) => from <= to);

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

      const sessions = effectiveWeekPlans(db, teamId, project, from, to)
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
        ...(canEdit ? {library:readLibrary(week.data.teamId,week.data.project)}:{}),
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
      const savedId = saveTeamPlan(req, teamId, req.body, existing, publish);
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
  function readLibrary(teamId:number,project:string){
    const row=db.prepare('SELECT revision,forms FROM team_plan_forms WHERE team_id=? AND project=?').get(teamId,project)
    return row?{revision:Number(row.revision),forms:JSON.parse(String(row.forms))}:{revision:0,forms:[]}
  }
  app.put('/api/team-plans/forms',requireAuth,roles,(req,res)=>{
    const parsed=weekScope.omit({week:true}).extend({
      revision:z.number().int().nonnegative(),
      forms:z.array(z.object({name:z.string().trim().min(1).max(120),session:sessionSchema.refine(s=>s.statsSource===undefined),isDefault:z.boolean()}).strict())
    }).strict().safeParse(req.body)
    if(!parsed.success)return res.status(400).json({message:'请检查表单名称、训练项目和子项参数。'})
    const {teamId,project,revision,forms}=parsed.data
    if(!scope(req).teams.some(t=>t.id===teamId&&t.project===project))return res.status(403).json({message:'无权维护该队伍表单。'})
    const defaults=forms.filter(f=>f.isDefault).map(f=>f.session.category)
    if(new Set(defaults).size!==defaults.length||new Set(forms.map(f=>f.name)).size!==forms.length)return res.status(400).json({message:'表单名称或同类默认表单重复。'})
    const result=revision===0?db.prepare('INSERT OR IGNORE INTO team_plan_forms(team_id,project,revision,forms) VALUES(?,?,1,?)').run(teamId,project,JSON.stringify(forms)):
       db.prepare('UPDATE team_plan_forms SET forms=?,revision=revision+1 WHERE team_id=? AND project=? AND revision=?').run(JSON.stringify(forms),teamId,project,revision)
    if(!result.changes)return res.status(409).json({message:'表单已被更新，请保存当前计划后刷新。'})
    res.json({revision:revision+1,forms})
  })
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
