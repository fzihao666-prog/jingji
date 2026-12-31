import { canManageRehab } from './rehab-access.ts';
import { testTemplateCatalog } from '../data-import/test-template-store.ts';
import { athleteProfilePosition } from '../../shared/athlete-profile-position.ts';
import { registerFmsEditRoutes } from './fms-edit-routes.ts';
import { currentTrainingDate, resolveTrainingStartMonth, trainingYearsFromMonth } from '../../shared/training-years.ts';
import { registerAthleteBiochemistryRoutes } from './athlete-biochemistry-routes.ts';
import { bodyCompositionFields } from '../../shared/body-composition.ts';
import { isOfficialBodyMeasurement } from '../core/body-measurement-quality.ts';
import { AthleteReactivationError, reactivateAthlete } from '../core/athlete-reactivation.ts';
import { formatAthleteNumber } from '../../shared/athlete-number.ts';
import { assertAthleteProjectChangeAllowed, AthleteProjectChangeError } from '../core/athlete-project-change.ts';
import { normalizeTechnicalLevel, validTechnicalLevel } from '../../shared/athlete-technical-level.ts';
import bcrypt from 'bcryptjs';
import type { Express, RequestHandler } from 'express';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { clearRateLimit, consumeRateLimit, requireAuth, requireRole } from '../core/auth.ts';
import { logger } from '../core/logger.ts';
import {
  accountPermissions,
  accountCodeFor,
  canManageAccount,
  hasAthleteAccess,
  permissionsAllowProjectTeam,
  replaceAccountScope,
  accessibleAthleteIds,
} from '../core/permissions.ts';
import {
  cleanString,
  isValidIsoDate,
  numberOrNull,
  parseDate,
  userById,
  validatePersonName,
} from '../core/utils.ts';
import { db, upsertAthleteOrigin } from '../core/db.ts';
import { resolveAthleteParent } from '../core/athlete-parent.ts';
import { buildPainTrend, painTrendWindow, type PainTrendRow } from '../core/pain-trend.ts';
import { beijingDate } from '../core/coach-daily-todos.ts';
import { canManageRole } from '../../shared/access.ts';
import {
  athletePhotoRoot,
  photoUpload,
  removeAthletePhotoFile,
  transcodeAthletePhoto,
} from '../core/uploads.ts';
import {
  athleteHealthStatuses,
  athletePayloadErrors,
  athleteProfileComplete,
  athleteScopeError,
  athleteTrainingStatuses,
  injuryRecordById,
  injuryStatuses,
  injurySides,
  readAthleteAdminPayload,
  selfAthleteProfileSchema,
  adminAthleteProfileSchema,
  selfAthleteProfileValidationMessage,
  upsertAthleteProfile,
} from './athlete-module.ts';
import {
  coachScopeConflict,
  readCoachAthleteRelations,
  readTeamCoaches,
} from '../core/coach-team-responsibility.ts';

import {readOrganization} from '../access/coach-organization.ts';
import {supervisorName} from '../../shared/coach-organization.ts';
import {teamPlanScope} from '../training-plan/team-plan-scope.ts';
import {readTeamPlans} from '../training-plan/team-plan-service.ts';
import {weeklyStatus} from '../../shared/weekly-status.ts';
import {weekDate,weekStart} from '../../shared/team-plan-week.ts';
import {actualTraining} from './actual-training.ts';
export function registerAthleteRoutes(app: Express) {
  app.get('/api/data-completeness/actual-training',requireAuth,requireRole('SCC','REG','TD','DMD'),(req,res)=>{
    const today=beijingDate(new Date());
    const from=String(req.query.from),to=String(req.query.to);
    if(!isValidIsoDate(from)||!isValidIsoDate(to)||from>to||to>today||Date.parse(to)-Date.parse(from)>366*86400000)
      return res.status(400).json({message:'请检查日期范围，最长一年'});
    res.setHeader('Cache-Control','no-store');
    res.json(actualTraining(req.authUser!,from,to,today,String(req.query.coach||'')));
  });
  app.get('/api/data-completeness/weekly-plans',requireAuth,requireRole('SCC','REG','TD','DMD'),(req,res)=>{
    const now=Date.now();
    const today=beijingDate(new Date(now));
    const from=String(req.query.from||today),to=String(req.query.to||today);
    if(from>today||to>today)return res.status(400).json({message:'不能选择未来日期'});
    if(!isValidIsoDate(from)||!isValidIsoDate(to)||from>to||Date.parse(to)-Date.parse(from)>366*86400000)
      return res.status(400).json({message:'请选择一年以内的日期范围'});
    const entries=readOrganization().entries;
    const teams=teamPlanScope(db,req.authUser!).teams;
    const rows=teams.flatMap(team=>{
      const coaches=readTeamCoaches(db,team.project,team.name);
      if(req.query.coach&&!coaches.some(c=>String(c.id)===req.query.coach))return [];
      const created=String(db.prepare("SELECT date(created_at,'+8 hours') AS day FROM project_teams WHERE id=?").get(team.id)?.day||'');
      const plans=readTeamPlans(db,team.id).filter(p=>p.startDate>=weekStart(from)&&p.startDate<=to&&p.endDate===weekDate(p.startDate,6));
      const result=[];
      for(let week=weekStart(from);week<=to;week=weekDate(week,7)){
        const versions=plans.filter(p=>p.startDate===week);
        if(weekDate(week,6)<created&&!versions.length)continue;
        const assigned=coaches.filter(c=>!req.query.coach||String(c.id)===req.query.coach)
          .map(c=>({id:c.id,name:c.displayName,leader:supervisorName(entries,c.displayName)}));
        result.push({...team,...weeklyStatus(week,versions,now),coaches:assigned,
          coach:assigned.map(c=>c.name).join('、'),leader:[...new Set(assigned.map(c=>c.leader).filter(Boolean))].join('、')});
      }
      return result;
    });
    res.setHeader('Cache-Control','no-store');
    res.json(rows);
  });
  registerFmsEditRoutes(app);
  registerAthleteBiochemistryRoutes(app);
  app.get('/api/admin/athletes/inactive', requireAuth, requireRole('REG', 'TD', 'DMD'), (req, res) => {
    const permissions = accountPermissions(req.authUser!.id);
    const athletes = db.prepare(`
      SELECT a.id, a.name, a.project, a.team_id AS teamId, COALESCE(t.name, a.team, '') AS team,
        (SELECT COUNT(*) FROM training_sessions s WHERE s.athlete_id = a.id AND s.is_demo = 0) AS sessionCount,
        (SELECT group_concat(session_date, ',') FROM (
          SELECT DISTINCT session_date FROM training_sessions WHERE athlete_id = a.id AND is_demo = 0
          ORDER BY session_date DESC LIMIT 5
        )) AS recentSessionDates
      FROM athletes a LEFT JOIN project_teams t ON t.id = a.team_id
      WHERE a.active = 0 ORDER BY a.project, team, a.name
    `).all() as Array<{ id: number; name: string; project: string; teamId: number | null; team: string; sessionCount: number; recentSessionDates: string | null }>;
    res.json({ athletes: athletes.filter(a => permissionsAllowProjectTeam(permissions, a.project, a.team)) });
  });

  app.post('/api/admin/athletes/:id/restore', requireAuth, requireRole('REG', 'TD', 'DMD'), (req, res) => {
    const actor = req.authUser!;
    const id = Number(req.params.id);
    const teamId = req.body?.teamId;
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(teamId) || teamId < 1)
      return res.status(400).json({ message: '请选择有效的运动员和队伍。' });
    db.exec('BEGIN IMMEDIATE');
    let committed = false;
    try {
      const permissions = accountPermissions(actor.id);
      const athlete = db.prepare(`
        SELECT a.project, a.team_id AS teamId, COALESCE(t.name, a.team, '') AS team
        FROM athletes a LEFT JOIN project_teams t ON t.id = a.team_id WHERE a.id = ? AND a.active = 0
      `).get(id) as { project: string; team: string; teamId: number | null } | undefined;
      if (!athlete || !permissionsAllowProjectTeam(permissions, athlete.project, athlete.team))
        return res.status(404).json({ message: '停用档案不存在或不在可管理范围内。' });
      const team = db.prepare('SELECT name FROM project_teams WHERE id = ? AND project = ? AND active = 1')
        .get(teamId, athlete.project) as { name: string } | undefined;
      if (!team || !permissionsAllowProjectTeam(permissions, athlete.project, team.name))
        return res.status(400).json({ message: '请选择同项目且在管理范围内的启用队伍。' });
      reactivateAthlete(id, teamId);
      if (teamId !== athlete.teamId) {
        const accounts = db.prepare(`
          SELECT u.id, ap.parent_user_id AS parentUserId FROM users u
          LEFT JOIN account_profiles ap ON ap.user_id = u.id WHERE u.role = 'ATL' AND u.athlete_id = ?
        `).all(id) as Array<{ id: number; parentUserId: number | null }>;
        for (const account of accounts) {
          const scope = {
            areas: accountPermissions(account.id).areas,
            projects: [athlete.project],
            teams: [{ project: athlete.project, team: team.name }],
          };
          replaceAccountScope({
            userId: account.id,
            role: 'ATL',
            parentUserId: resolveAthleteParent({
              athleteId: id, parentUserId: account.parentUserId, currentUser: actor, permissions: scope,
            }),
            permissions: scope,
            grantedBy: actor.id,
          });
        }
      }
      db.prepare('INSERT INTO audit_logs (user_id, action, entity_type, entity_id) VALUES (?, ?, ?, ?)')
        .run(actor.id, 'RESTORE_ATHLETE', 'athlete', id);
      db.exec('COMMIT');
      committed = true;
      res.json({ message: '运动员档案已恢复，登录账号可按需启用。' });
    } catch (error) {
      res.status(error instanceof AthleteReactivationError ? 409 : 500)
        .json({ message: error instanceof AthleteReactivationError ? error.message : '恢复运动员失败。' });
    } finally {
      if (!committed) db.exec('ROLLBACK');
    }
  });

  app.put('/api/me/athlete-profile', requireAuth, (req, res) => {
    const currentUser = req.authUser!;
    if (currentUser.role !== 'ATL' || !currentUser.athleteId) {
      return res.status(403).json({ message: '只有运动员本人可以修改个人资料。' });
    }
    const parsed = selfAthleteProfileSchema.safeParse(req.body);
    if (!parsed.success)
      return res.status(400).json({ message: selfAthleteProfileValidationMessage(parsed.error) });

    const athleteId = currentUser.athleteId;
    if (!hasAthleteAccess(currentUser, athleteId)) {
      return res.status(403).json({ message: '无权修改该运动员资料。' });
    }
    const athlete = db
      .prepare(
        `
        SELECT a.id, a.project, COALESCE(pt.name, a.team, '') AS team,
          COALESCE(ao.province, '未设置') AS region, COALESCE(ao.city, '') AS city,
          COALESCE(ao.county, '') AS county
        FROM athletes a
        LEFT JOIN project_teams pt ON pt.id = a.team_id
        LEFT JOIN athlete_origins ao ON ao.athlete_id = a.id
        WHERE a.id = ? AND a.active = 1
      `
      )
      .get(athleteId) as
      | { id: number; project: string; team: string; region: string; city: string; county: string }
      | undefined;
    if (!athlete) return res.status(404).json({ message: '运动员不存在。' });

    const payload = readAthleteAdminPayload({
      ...parsed.data,
      project: athlete.project,
      team: athlete.team,
      region: athlete.region,
      city: athlete.city,
      county: athlete.county,
    });
    const errors = athletePayloadErrors(payload);
    if (errors.length) return res.status(400).json({ message: [...new Set(errors)].join('；') });
    const selectedTeam = db
      .prepare('SELECT id FROM project_teams WHERE project = ? AND name = ? AND active = 1')
      .get(payload.project, payload.team) as { id: number } | undefined;

    db.exec('BEGIN');
    try {
      db.prepare(
        `UPDATE athletes SET name = ?, project = ?, team = ?, team_id = ?, gender = ?, birth_date = ?, region = ?, city = ?, county = ?, profile_status = ? WHERE id = ?`
      ).run(
        payload.name,
        payload.project,
        payload.team,
        selectedTeam!.id,
        payload.gender,
        payload.birthDate || null,
        payload.region,
        payload.city,
        payload.county,
        athleteProfileComplete(payload) ? 'complete' : 'incomplete',
        athleteId
      );
      upsertAthleteOrigin({
        athleteId,
        province: payload.region,
        city: payload.city,
        county: payload.county,
      });
      upsertAthleteProfile(athleteId, payload);
      db.prepare("UPDATE users SET display_name = ? WHERE id = ? AND role = 'ATL'").run(
        payload.name,
        currentUser.id
      );
      db.prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id) VALUES (?, ?, ?, ?)'
      ).run(currentUser.id, 'UPDATE_OWN_ATHLETE_PROFILE', 'athlete', athleteId);
      db.exec('COMMIT');
      res.json({ message: '个人资料已更新。' });
    } catch (error) {
      db.exec('ROLLBACK');
      res.status(409).json({
        message:
          error instanceof Error && error.message.includes('UNIQUE')
            ? '该姓名已被其他运动员使用。'
            : '个人资料更新失败。',
      });
    }
  });
  // 添加页面只读取当前账号的创建范围，写入仍由原有创建路由重新校验。
  app.get(
    '/api/admin/athletes/create-options',
    requireAuth,
    requireRole('SCC', 'REG', 'TD', 'DMD'),
    (req, res) => {
      const permissions = accountPermissions(req.authUser!.id);
      const teams = (db.prepare(
        'SELECT id, project, name FROM project_teams WHERE active = 1 ORDER BY project, name'
      ).all() as Array<{ id: number; project: string; name: string }>).filter((team) =>
        permissionsAllowProjectTeam(permissions, team.project, team.name)
      );
      res.json({ teams });
    }
  );
  app.post(
    '/api/admin/athletes',
    requireAuth,
    requireRole('SCC', 'REG', 'TD', 'DMD'),
    (req, res) => {
      const currentUser = req.authUser!;
      const quickRequest = z.uuid().optional().safeParse(req.body?.rehabRequestId);
      if (!quickRequest.success) return res.status(400).json({ message: '建档请求格式无效。' });
      const quickId = quickRequest.data;
      if (quickId && !canManageRehab(currentUser))
        return res.status(403).json({ message: '当前账号无权通过康复入口建档。' });
      const input = { ...req.body };
      delete input.rehabRequestId;
      const parsed = adminAthleteProfileSchema.safeParse(quickId ? input : req.body);
      if (!parsed.success) return res.status(400).json({ message: '运动员资料格式无效。' });
      const payload = readAthleteAdminPayload(parsed.data);
      const username = cleanString(parsed.data.username).toLowerCase();
      const password = parsed.data.password || '';
      const createAccount = parsed.data.createAccount === true;
      const errors = athletePayloadErrors(payload);
      if (quickId && createAccount) errors.push('康复建档仅创建运动员档案');
      if (createAccount && currentUser.role === 'SCC')
        errors.push('教练可创建和维护运动员档案，但不能直接创建登录账号');
      if (createAccount && !/^[a-z0-9_]{4,24}$/.test(username))
        errors.push('登录账号须为4—24位字母、数字或下划线');
      if (
        createAccount &&
        (password.length < 8 ||
          password.length > 72 ||
          !/[A-Za-z]/.test(password) ||
          !/\d/.test(password))
      )
        errors.push('初始密码须为8—72位，并同时包含字母和数字');
      const permissions = {
        areas: [
          {
            areaLevel: 'county' as const,
            province: payload.region,
            city: payload.city,
            county: payload.county,
          },
        ],
        projects: [payload.project],
        teams: [{ project: payload.project, team: payload.team }],
      };
      const scopeError = athleteScopeError(currentUser, payload);
      if (scopeError) errors.push(scopeError);
      if (createAccount && db.prepare('SELECT id FROM users WHERE username = ?').get(username))
        errors.push('该登录账号已存在');
      const selectedTeam = db
        .prepare('SELECT id FROM project_teams WHERE project = ? AND name = ? AND active = 1')
        .get(payload.project, payload.team) as { id: number } | undefined;
      const coach = payload.coachId ? userById(payload.coachId) : null;
      if (
        currentUser.role !== 'SCC' &&
        payload.coachId &&
        (!coach || coach.role !== 'SCC' || !canManageAccount(currentUser, coach))
      )
        errors.push('请选择可管理范围内的教练');
      if (errors.length) return res.status(400).json({ message: [...new Set(errors)].join('；') });
      if (payload.coachId && !readTeamCoaches(db, payload.project, payload.team)
        .some((teamCoach) => teamCoach.id === payload.coachId))
        return res.status(409).json(coachScopeConflict);

      db.exec(quickId ? 'BEGIN IMMEDIATE' : 'BEGIN');
      try {
        if (quickId) {
          const prior = db.prepare(`
            SELECT a.id, a.project, a.team_id AS teamId, a.active
            FROM rehab_athlete_requests r JOIN athletes a ON a.id = r.athlete_id
            WHERE r.user_id = ? AND r.request_id = ?
          `).get(currentUser.id, quickId) as
            { id: number; project: string; teamId: number; active: number } | undefined;
          if (prior) {
            db.exec('COMMIT');
            if (!prior.active || prior.project !== payload.project || prior.teamId !== selectedTeam!.id ||
                !hasAthleteAccess(currentUser, prior.id))
              return res.status(409).json({ message: '已有建档请求，请重新选择运动员。' });
            return res.json({ id: prior.id, athleteNumber: formatAthleteNumber(prior.id), accountId: null });
          }
        }
        const athleteResult = db
          .prepare(
            `
      INSERT INTO athletes (name, project, team, team_id, gender, birth_date, region, city, county, profile_status, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual')
    `
          )
          .run(
            payload.name,
            payload.project,
            payload.team,
            selectedTeam!.id,
            payload.gender,
            payload.birthDate || null,
            payload.region,
            payload.city,
            payload.county,
            athleteProfileComplete(payload) ? 'complete' : 'incomplete'
          );
        const athleteId = Number(athleteResult.lastInsertRowid);
        if (quickId) db.prepare(
          'INSERT INTO rehab_athlete_requests (user_id, request_id, athlete_id) VALUES (?, ?, ?)'
        ).run(currentUser.id, quickId, athleteId);
        upsertAthleteOrigin({
          athleteId,
          province: payload.region,
          city: payload.city,
          county: payload.county,
        });
        upsertAthleteProfile(athleteId, payload);
        let userId: number | null = null;
        if (createAccount) {
          const userResult = db
            .prepare(
              `INSERT INTO users (username, password_hash, display_name, role, athlete_id, active) VALUES (?, ?, ?, 'ATL', ?, 1)`
            )
            .run(username, bcrypt.hashSync(password, 11), payload.name, athleteId);
          userId = Number(userResult.lastInsertRowid);
          db.prepare(
            'INSERT INTO account_profiles (user_id, parent_user_id, account_code) VALUES (?, ?, ?)'
          ).run(
            userId,
            currentUser.id,
            accountCodeFor(userId, 'ATL', payload.project)
          );
          replaceAccountScope({
            userId,
            role: 'ATL',
            parentUserId: currentUser.id,
            permissions,
            grantedBy: currentUser.id,
          });
        }
        db.prepare(
          'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, detail) VALUES (?, ?, ?, ?, ?)'
        ).run(
          currentUser.id,
          'CREATE_ATHLETE',
          'athlete',
          athleteId,
          JSON.stringify({
            username: createAccount ? username : '',
            createAccount,
            project: payload.project,
            team: payload.team,
          })
        );
        db.exec('COMMIT');
        res.status(201).json({
          message: createAccount
            ? '运动员及登录账号已创建。'
            : '运动员档案已创建，暂未创建登录账号。',
          id: athleteId,
          athleteNumber: formatAthleteNumber(athleteId),
          accountId: userId,
        });
      } catch (error) {
        db.exec('ROLLBACK');
        res.status(409).json({
          message:
            error instanceof Error && error.message.includes('UNIQUE')
              ? '登录账号已存在。'
              : '运动员创建失败。',
        });
      }
    }
  );
  app.put(
    '/api/admin/athletes/:id',
    requireAuth,
    requireRole('SCC', 'REG', 'TD', 'DMD'),
    (req, res) => {
      const currentUser = req.authUser!;
      const athleteId = Number(req.params.id);
      if (!hasAthleteAccess(currentUser, athleteId))
        return res.status(404).json({ message: '运动员不存在或不在可管理范围内。' });
      const currentAthlete = db
        .prepare(`
          SELECT a.project, COALESCE(t.name, a.team, '') AS team,
            COALESCE((SELECT CASE ir.status
              WHEN 'healthy' THEN '健康'
              WHEN 'observation' THEN '观察'
              WHEN 'rehab' THEN '康复中'
              ELSE '训练受限'
            END
            FROM injury_records ir
            WHERE ir.athlete_id = a.id
            ORDER BY datetime(ir.created_at) DESC, ir.id DESC LIMIT 1), ap.health_status, '健康') AS healthStatus
          FROM athletes a
          LEFT JOIN project_teams t ON t.id = a.team_id
          LEFT JOIN athlete_profiles ap ON ap.athlete_id = a.id
          WHERE a.id = ?
        `)
        .get(athleteId) as { project: string; team: string; healthStatus: string } | undefined;
      if (!currentAthlete)
        return res.status(404).json({ message: '运动员不存在或不在可管理范围内。' });
      const parsed = adminAthleteProfileSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: '运动员资料格式无效。' });
      const payload = readAthleteAdminPayload(parsed.data);
      if (payload.project !== currentAthlete.project || payload.team !== currentAthlete.team)
        return res.status(400).json({ message: '所属队伍由队伍管理维护，不能在此修改。' });
      if (payload.healthStatus !== currentAthlete.healthStatus)
        return res.status(400).json({ message: '身体状态由伤病模块维护，不能在此修改。' });
      const errors = athletePayloadErrors(payload);
      const permissions = {
        areas: [
          {
            areaLevel: 'county' as const,
            province: payload.region,
            city: payload.city,
            county: payload.county,
          },
        ],
        projects: [payload.project],
        teams: [{ project: payload.project, team: payload.team }],
      };
      const scopeError = athleteScopeError(currentUser, payload);
      if (scopeError) errors.push(scopeError);
      const coach = payload.coachId ? userById(payload.coachId) : null;
      if (
        currentUser.role !== 'SCC' &&
        payload.coachId &&
        (!coach || coach.role !== 'SCC' || !canManageAccount(currentUser, coach))
      )
        errors.push('请选择可管理范围内的教练');
      if (errors.length) return res.status(400).json({ message: [...new Set(errors)].join('；') });
      if (payload.coachId && !readTeamCoaches(db, payload.project, payload.team)
        .some((teamCoach) => teamCoach.id === payload.coachId))
        return res.status(409).json(coachScopeConflict);

      db.exec('BEGIN');
      try {
        assertAthleteProjectChangeAllowed(db, athleteId, payload.project);
        const selectedTeam = db
          .prepare('SELECT id FROM project_teams WHERE project = ? AND name = ? AND active = 1')
          .get(payload.project, payload.team) as { id: number } | undefined;
        db.prepare(
          `UPDATE athletes SET name = ?, project = ?, team = ?, team_id = ?, gender = ?, birth_date = ?, region = ?, city = ?, county = ?, profile_status = ? WHERE id = ?`
        ).run(
          payload.name,
          payload.project,
          payload.team,
          selectedTeam!.id,
          payload.gender,
          payload.birthDate || null,
          payload.region,
          payload.city,
          payload.county,
          athleteProfileComplete(payload) ? 'complete' : 'incomplete',
          athleteId
        );
        upsertAthleteOrigin({
          athleteId,
          province: payload.region,
          city: payload.city,
          county: payload.county,
        });
        upsertAthleteProfile(athleteId, payload);
        db.prepare("UPDATE users SET display_name = ? WHERE role = 'ATL' AND athlete_id = ?").run(
          payload.name,
          athleteId
        );
        const athleteUser = db
          .prepare(
            "SELECT u.id, ap.parent_user_id AS parentUserId FROM users u LEFT JOIN account_profiles ap ON ap.user_id = u.id WHERE u.role = 'ATL' AND u.athlete_id = ?"
          )
          .get(athleteId) as { id: number; parentUserId: number | null } | undefined;
        if (athleteUser)
          replaceAccountScope({
            userId: athleteUser.id,
            role: 'ATL',
            parentUserId: resolveAthleteParent({
              athleteId,
              parentUserId: athleteUser.parentUserId,
              currentUser,
              permissions,
            }),
            permissions,
            grantedBy: currentUser.id,
          });
        db.prepare(
          'INSERT INTO audit_logs (user_id, action, entity_type, entity_id) VALUES (?, ?, ?, ?)'
        ).run(currentUser.id, 'UPDATE_ATHLETE_PROFILE', 'athlete', athleteId);
        db.exec('COMMIT');
        res.json({ message: '运动员资料已更新。' });
      } catch (error) {
        db.exec('ROLLBACK');
        res.status(409).json({ message: '运动员资料更新失败。' });
      }
    }
  );
  app.put(
    '/api/admin/athletes/bulk/profile',
    requireAuth,
    requireRole('REG', 'TD', 'DMD'),
    (req, res) => {
      const ids = Array.isArray(req.body?.ids)
        ? ([...new Set(req.body.ids.map(Number).filter(Number.isFinite))] as number[])
        : [];
      if (!ids.length || ids.some((id) => !hasAthleteAccess(req.authUser!, id)))
        return res.status(400).json({ message: '请选择可管理范围内的运动员。' });
      const allowed = [
        ['technicalLevel', 'technical_level'],
        ['athletePosition', 'position'],
        ['healthStatus', 'health_status'],
        ['currentEvent', 'current_event'],
        ['athleteStatus', 'athlete_status'],
        ['trainingPhase', 'training_phase'],
      ] as const;
      if (!validTechnicalLevel(normalizeTechnicalLevel(req.body?.technicalLevel))) return res.status(400).json({ message: '技术等级须为未定级或有效运动员等级。' });
      const changes = allowed
        .map(([key, column]) => ({ column, value: key === 'technicalLevel' ? normalizeTechnicalLevel(req.body?.[key]) : cleanString(req.body?.[key]) }))
        .filter((item) => item.value);
      if (!changes.length) return res.status(400).json({ message: '请至少填写一项批量修改内容。' });
      if (
        changes.some(
          (item) => item.column === 'health_status' && !athleteHealthStatuses.has(item.value)
        )
      )
        return res.status(400).json({ message: '身体状态无效。' });
      if (
        changes.some(
          (item) => item.column === 'athlete_status' && !athleteTrainingStatuses.has(item.value)
        )
      )
        return res.status(400).json({ message: '运动员状态无效。' });
      db.exec('BEGIN');
      try {
        for (const id of ids) {
          db.prepare('INSERT OR IGNORE INTO athlete_profiles (athlete_id) VALUES (?)').run(id);
          for (const change of changes)
            db.prepare(
              `UPDATE athlete_profiles SET ${change.column} = ?, updated_at = CURRENT_TIMESTAMP WHERE athlete_id = ?`
            ).run(change.value, id);
          db.prepare(
            'INSERT INTO audit_logs (user_id, action, entity_type, entity_id) VALUES (?, ?, ?, ?)'
          ).run(req.authUser!.id, 'BULK_UPDATE_ATHLETE', 'athlete', id);
        }
        db.exec('COMMIT');
        res.json({ message: `已更新 ${ids.length} 名运动员。` });
      } catch {
        db.exec('ROLLBACK');
        res.status(500).json({ message: '批量修改失败。' });
      }
    }
  );
  app.post(
    '/api/admin/athletes/bulk/delete',
    requireAuth,
    requireRole('SCC', 'REG', 'TD', 'DMD'),
    (req, res) => {
      const ids = Array.isArray(req.body?.ids)
        ? ([...new Set(req.body.ids.map(Number).filter(Number.isFinite))] as number[])
        : [];
      if (!ids.length || ids.some((id) => !hasAthleteAccess(req.authUser!, id)))
        return res.status(400).json({ message: '请选择可管理范围内的运动员。' });
      const placeholders = ids.map(() => '?').join(',');
      db.exec('BEGIN');
      try {
        db.prepare(`UPDATE athletes SET active = 0 WHERE id IN (${placeholders})`).run(...ids);
        db.prepare(
          `UPDATE users SET active = 0, session_version = session_version + 1 WHERE role = 'ATL' AND athlete_id IN (${placeholders})`
        ).run(...ids);
        for (const id of ids)
          db.prepare(
            'INSERT INTO audit_logs (user_id, action, entity_type, entity_id) VALUES (?, ?, ?, ?)'
          ).run(req.authUser!.id, 'DELETE_ATHLETE', 'athlete', id);
        db.exec('COMMIT');
        res.json({ message: `已停用 ${ids.length} 名运动员。` });
      } catch {
        db.exec('ROLLBACK');
        res.status(500).json({ message: '运动员停用失败。' });
      }
    }
  );
  app.delete(
    '/api/admin/athletes/:id',
    requireAuth,
    requireRole('SCC', 'REG', 'TD', 'DMD'),
    (req, res) => {
      const athleteId = Number(req.params.id);
      if (!hasAthleteAccess(req.authUser!, athleteId))
        return res.status(404).json({ message: '运动员不存在或不在可管理范围内。' });
      db.exec('BEGIN');
      try {
        db.prepare('UPDATE athletes SET active = 0 WHERE id = ?').run(athleteId);
        db.prepare("UPDATE users SET active = 0, session_version = session_version + 1 WHERE role = 'ATL' AND athlete_id = ?").run(
          athleteId
        );
        db.prepare(
          'INSERT INTO audit_logs (user_id, action, entity_type, entity_id) VALUES (?, ?, ?, ?)'
        ).run(req.authUser!.id, 'DELETE_ATHLETE', 'athlete', athleteId);
        db.exec('COMMIT');
        res.json({ message: '运动员已停用。' });
      } catch {
        db.exec('ROLLBACK');
        res.status(500).json({ message: '运动员停用失败。' });
      }
    }
  );
  app.put('/api/admin/athletes/:id/name', requireAuth, (req, res) => {
    const athleteId = Number(req.params.id);
    if (!canManageRole(req.authUser!.role, 'ATL') || !hasAthleteAccess(req.authUser!, athleteId)) {
      return res.status(403).json({ message: '当前账户不能修改该运动员姓名。' });
    }
    const athlete = db.prepare('SELECT id, name FROM athletes WHERE id = ?').get(athleteId) as
      { id: number; name: string } | undefined;
    if (!athlete) return res.status(404).json({ message: '运动员不存在。' });
    const { name, error } = validatePersonName(req.body?.name);
    if (error) return res.status(400).json({ message: error });

    db.exec('BEGIN');
    try {
      db.prepare('UPDATE athletes SET name = ? WHERE id = ?').run(name, athleteId);
      db.prepare("UPDATE users SET display_name = ? WHERE athlete_id = ? AND role = 'ATL'").run(
        name,
        athleteId
      );
      db.prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, detail) VALUES (?, ?, ?, ?, ?)'
      ).run(
        req.authUser!.id,
        'UPDATE_ATHLETE_NAME',
        'athlete',
        athleteId,
        JSON.stringify({ from: athlete.name, to: name })
      );
      db.exec('COMMIT');
      res.json({ message: '运动员姓名已修改。', name });
    } catch (renameError) {
      db.exec('ROLLBACK');
      const message =
        renameError instanceof Error && renameError.message.includes('UNIQUE')
          ? '该姓名已被其他运动员使用。'
          : '姓名修改失败。';
      res.status(409).json({ message });
    }
  });
  app.post('/api/auth/change-password', requireAuth, (req, res) => {
    if (consumeRateLimit(req, 'change-password', 6, 15 * 60 * 1000)) {
      return res.status(429).json({ message: '操作次数过多，请稍后再试。' });
    }
    const currentPassword = cleanString(req.body?.currentPassword);
    const newPassword = cleanString(req.body?.newPassword);
    if (
      newPassword.length < 8 ||
      newPassword.length > 72 ||
      !/[A-Za-z]/.test(newPassword) ||
      !/\d/.test(newPassword)
    ) {
      return res.status(400).json({ message: '新密码须为8—72位，并同时包含字母和数字。' });
    }
    if (currentPassword === newPassword)
      return res.status(400).json({ message: '新密码不能与当前密码相同。' });
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.authUser!.id) as
      { password_hash: string } | undefined;
    if (!row || !bcrypt.compareSync(currentPassword, row.password_hash)) {
      return res.status(401).json({ message: '当前密码不正确。' });
    }
    db.prepare(
      'UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?'
    ).run(bcrypt.hashSync(newPassword, 11), req.authUser!.id);
    db.prepare(
      'INSERT INTO audit_logs (user_id, action, entity_type, entity_id) VALUES (?, ?, ?, ?)'
    ).run(req.authUser!.id, 'CHANGE_PASSWORD', 'user', req.authUser!.id);
    clearRateLimit(req, 'change-password');
    res.json({ message: '密码已修改。' });
  });
  app.get('/api/data-completeness', requireAuth, requireRole('SCC', 'REG', 'TD', 'DMD'), (req, res) => {
    const ids = accessibleAthleteIds(req.authUser!);
    const today = currentTrainingDate();
    if (!ids.length)
      return res.json({ today, tests: [], plans: [], notes: [] });
    const tests = db.prepare(`
      SELECT DISTINCT a.id AS athleteId, s.test_date AS day,
        CASE WHEN s.test_type='FMS测试' THEN 'fms' ELSE 'fitness' END AS kind,
        m.metric_code AS code, d.label, m.value_num AS value, m.unit, m.side
      FROM athletes a JOIN test_sessions s ON s.athlete_id=a.id
      LEFT JOIN test_measurements m ON m.test_session_id=s.id AND m.is_demo=0
        AND m.value_num IS NOT NULL AND m.quality IN ('valid','partial')
      LEFT JOIN metric_definitions d ON d.code=m.metric_code
      WHERE a.active=1 AND a.id IN (${ids.map(() => '?').join(',')})
        AND s.is_demo=0 AND s.quality IN ('valid','partial')
        AND ((s.test_type='FMS测试' AND s.project_status='confirmed' AND s.project_code=a.project AND (m.side='center' OR m.id IS NULL))
          OR (s.test_type IN ('体能测试','力量素质测试') AND m.id IS NOT NULL
            AND (s.project_code IS NULL OR s.project_code=a.project)))
      ORDER BY day
    `).all(...ids);
    const expected = db.prepare(`
      SELECT a.id AS athleteId, a.project, a.team_id AS teamId, e.from_date AS start, e.to_date AS end, e.metric_codes_json AS codes
      FROM test_collection_expectations e JOIN athletes a ON a.team_id=e.team_id
      JOIN project_teams t ON t.id=a.team_id AND t.project=a.project
      JOIN json_each(e.athlete_ids_json) j ON j.value=a.id
      WHERE a.active=1 AND a.id IN (${ids.map(() => '?').join(',')})
    `).all(...ids);
    const catalogs = new Map<number, ReturnType<typeof testTemplateCatalog>>();
    const plans = expected.flatMap(({ athleteId, project, teamId, start, end, codes }) => {
      const team = Number(teamId);
      const catalog = catalogs.get(team) ?? testTemplateCatalog(db, String(project), undefined, team);
      catalogs.set(team, catalog);
      const selected = new Set<string>(JSON.parse(String(codes)));
      return catalog.filter(m => selected.has(m.code) && ['体能测试','力量素质测试'].includes(m.testType))
        .map(({ code, label, unit }) => ({ athleteId, start, end, code, label, unit }));
    });
    const notes = db.prepare(`
      SELECT athlete_id AS athleteId, category, day, note, updated_by AS updatedBy, updated_at AS updatedAt
      FROM test_collection_notes
      WHERE athlete_id IN (${ids.map(() => '?').join(',')})
    `).all(...ids);
    res.setHeader('Cache-Control','no-store');
    const entries=readOrganization().entries;
    const names=new Set(readCoachAthleteRelations(db,ids).map(c=>c.displayName.trim()));
    const supervisors=Object.fromEntries([...names].map(name=>[name,supervisorName(entries,name)]));
    res.json({ today, tests, plans, notes, supervisors });
  });

  app.post('/api/data-completeness/notes', requireAuth, requireRole('SCC', 'REG', 'TD', 'DMD'), (req, res) => {
    const athleteId = Number(req.body?.athleteId);
    const category = cleanString(req.body?.category);
    const rawDay = cleanString(req.body?.day);
    const day = category === 'basic' ? '' : rawDay;
    const note = cleanString(req.body?.note).slice(0, 500);
    if (
      !Number.isInteger(athleteId) ||
      athleteId <= 0 ||
      !['basic', 'fitness', 'fms'].includes(category) ||
      rawDay.length > 40 ||
      (category !== 'basic' && !day)
    )
      return res.status(400).json({ message: '备注信息无效。' });
    if (!accessibleAthleteIds(req.authUser!).includes(athleteId))
      return res.status(403).json({ message: '无权操作该运动员的备注。' });
    const userId = req.authUser!.id;
    if (note) {
      db.prepare(`
        INSERT INTO test_collection_notes (athlete_id, category, day, note, updated_by)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(athlete_id, category, day) DO UPDATE SET
          note = excluded.note, updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP
      `).run(athleteId, category, day, note, userId);
    } else {
      db.prepare(
        'DELETE FROM test_collection_notes WHERE athlete_id = ? AND category = ? AND day = ?'
      ).run(athleteId, category, day);
    }
    db.prepare(
      'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, detail) VALUES (?, ?, ?, ?, ?)'
    ).run(userId, 'SAVE_TEST_COLLECTION_NOTE', 'athlete', athleteId, JSON.stringify({ category, day, note }));
    res.json({ message: '备注已保存。' });
  });

  app.get('/api/athletes', requireAuth, (req, res) => {
    const ids = accessibleAthleteIds(req.authUser!);
    if (!ids.length) return res.json({ athletes: [] });
    const placeholders = ids.map(() => '?').join(',');
    const athletes = db
      .prepare(
        `
    SELECT a.id, a.name, a.project, a.team_id AS teamId, COALESCE(pt.name, a.team, '') AS team, a.gender, COALESCE(ao.province, '未设置') AS region, COALESCE(ao.province, '未设置') AS province, COALESCE(ao.city, '') AS city, COALESCE(ao.county, '') AS county,
      CASE WHEN a.photo_url IS NOT NULL AND a.photo_url != '' THEN '/api/athletes/' || a.id || '/photo' ELSE '' END AS photoUrl, a.birth_date AS birthDate, a.birth_month AS birthMonth, a.profile_status AS profileStatus, a.source,
      EXISTS(SELECT 1 FROM users athlete_user WHERE athlete_user.role = 'ATL' AND athlete_user.athlete_id = a.id AND athlete_user.active = 1) AS hasAccount,
      COALESCE(ap.ethnicity, '汉族') AS ethnicity, COALESCE(ap.phone, '') AS phone,
      COALESCE(ap.blood_type, '') AS bloodType, COALESCE(ap.emergency_contact, '') AS emergencyContact,
      COALESCE(ap.emergency_phone, '') AS emergencyPhone, COALESCE(ap.education, '') AS education,
      COALESCE(ap.technical_level, '') AS technicalLevel, COALESCE(ap.position, '') AS athletePosition,
      COALESCE(ap.best_result, '') AS bestResult,
      COALESCE(ap.event_item, '') AS eventItem, COALESCE(ap.representative_unit, '') AS representativeUnit,
      ap.training_start_year AS trainingStartYear, COALESCE(ap.best_result_event, '') AS bestResultEvent,
      COALESCE(ap.best_result_date, '') AS bestResultDate,
      COALESCE(ap.native_place, '') AS nativePlace, COALESCE(ap.home_address, '') AS homeAddress,
      COALESCE(ap.athlete_status, '在训') AS athleteStatus, COALESCE(ap.start_sport_date, '') AS startSportDate,
      COALESCE(ap.training_venue, '') AS trainingVenue, COALESCE(ap.current_event, '') AS currentEvent,
      COALESCE(ap.training_phase, '') AS trainingPhase, COALESCE(ap.camp_period, '') AS campPeriod,
      COALESCE(ap.origin_place, '') AS originPlace, COALESCE(ap.origin_unit, '') AS originUnit,
      COALESCE(ap.origin_coach, '') AS originCoach, COALESCE(ap.specialties, '') AS specialties,
      COALESCE(ap.notes, '') AS notes, COALESCE(ap.created_at, '2026-01-01 00:00:00') AS createdAt,
      COALESCE((SELECT CASE ir.status WHEN 'healthy' THEN '健康' WHEN 'observation' THEN '观察' WHEN 'rehab' THEN '康复中' ELSE '训练受限' END
        FROM injury_records ir WHERE ir.athlete_id = a.id ORDER BY datetime(ir.created_at) DESC, ir.id DESC LIMIT 1), ap.health_status, '健康') AS healthStatus,
      (SELECT bm.height_cm FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS heightCm,
      (SELECT bm.weight_kg FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS weightKg,
      (SELECT bm.body_fat_pct FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS bodyFatPct,
      (SELECT bm.skeletal_muscle_kg FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS skeletalMuscleKg,
      (SELECT bm.muscle_mass_kg FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS muscleMassKg,
      (SELECT bm.upper_limb_muscle_kg FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS upperLimbMuscleKg,
      (SELECT bm.lower_limb_muscle_kg FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS lowerLimbMuscleKg,
      (SELECT bm.trunk_muscle_kg FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS trunkMuscleKg,
      (SELECT bm.subcutaneous_fat_mm FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS subcutaneousFatMm,
      (SELECT bm.triceps_skinfold_mm FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS tricepsSkinfoldMm,
      (SELECT bm.abdominal_skinfold_mm FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS abdominalSkinfoldMm,
      (SELECT bm.thigh_skinfold_mm FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS thighSkinfoldMm,
      (SELECT bm.calf_skinfold_mm FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS calfSkinfoldMm,
      (SELECT bm.visceral_fat_level FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS visceralFatLevel,
      (SELECT bm.basal_metabolism_kcal FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS basalMetabolismKcal,
      (SELECT bm.total_body_water_kg FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS totalBodyWaterKg,
      (SELECT bm.ecw_tbw_ratio FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS ecwTbwRatio,
      (SELECT bm.phase_angle_deg FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS phaseAngleDeg,
      (SELECT bm.visceral_fat_area_cm2 FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS visceralFatAreaCm2,
      (SELECT bm.left_arm_lean_kg FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS leftArmLeanKg,
      (SELECT bm.right_arm_lean_kg FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS rightArmLeanKg,
      (SELECT bm.trunk_lean_kg FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS trunkLeanKg,
      (SELECT bm.left_leg_lean_kg FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS leftLegLeanKg,
      (SELECT bm.right_leg_lean_kg FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS rightLegLeanKg,
      (SELECT bm.measurement_date FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1) AS bodyMeasurementDate,
      COALESCE((SELECT bm.note FROM athlete_body_measurements bm WHERE bm.athlete_id = a.id ORDER BY bm.measurement_date DESC, bm.id DESC LIMIT 1), '') AS bodyMeasurementNote,
      '' AS coaches
    FROM athletes a
    LEFT JOIN project_teams pt ON pt.id = a.team_id
    LEFT JOIN athlete_origins ao ON ao.athlete_id = a.id
    LEFT JOIN athlete_profiles ap ON ap.athlete_id = a.id
    WHERE a.id IN (${placeholders}) AND a.active = 1
    GROUP BY a.id ORDER BY a.project, pt.name, a.name
  `
      )
      .all(...ids) as Array<{
      id: number;
      name: string;
      project: string;
      team: string;
      gender: string;
      region: string;
      province: string;
      city: string;
      county: string;
      photoUrl: string;
      birthDate: string | null;
      birthMonth: string | null;
      profileStatus: 'incomplete' | 'complete';
      source: string;
      hasAccount: number;
      heightCm: number | null;
      weightKg: number | null;
      bodyFatPct: number | null;
      skeletalMuscleKg: number | null;
      muscleMassKg: number | null;
      upperLimbMuscleKg: number | null;
      lowerLimbMuscleKg: number | null;
      trunkMuscleKg: number | null;
      subcutaneousFatMm: number | null;
      tricepsSkinfoldMm: number | null;
      abdominalSkinfoldMm: number | null;
      thighSkinfoldMm: number | null;
      calfSkinfoldMm: number | null;
      visceralFatLevel: number | null;
      basalMetabolismKcal: number | null;
      totalBodyWaterKg: number | null;
      ecwTbwRatio: number | null;
      phaseAngleDeg: number | null;
      visceralFatAreaCm2: number | null;
      leftArmLeanKg: number | null;
      rightArmLeanKg: number | null;
      trunkLeanKg: number | null;
      leftLegLeanKg: number | null;
      rightLegLeanKg: number | null;
      bodyMeasurementDate: string | null;
      bodyMeasurementNote: string;
      ethnicity: string;
      phone: string;
      bloodType: string;
      emergencyContact: string;
      emergencyPhone: string;
      education: string;
      technicalLevel: string;
      athletePosition: string;
      healthStatus: string;
      bestResult: string;
      eventItem: string;
      representativeUnit: string;
      trainingStartYear: number | null;
      bestResultEvent: string;
      bestResultDate: string;
      nativePlace: string;
      homeAddress: string;
      athleteStatus: string;
      startSportDate: string;
      trainingVenue: string;
      currentEvent: string;
      trainingPhase: string;
      campPeriod: string;
      originPlace: string;
      originUnit: string;
      originCoach: string;
      specialties: string;
      notes: string;
      createdAt: string;
      coaches: string | null;
    }>;
    const coachRows = readCoachAthleteRelations(db, ids);
    const headCoachRows = readCoachAthleteRelations(db, ids, true);
    const today = currentTrainingDate();
    res.json({
      athletes: athletes.map((athlete) => {
        const trainingStartMonth = resolveTrainingStartMonth(athlete.startSportDate, athlete.trainingStartYear);
        const { eventItem, position } = athleteProfilePosition(
          athlete.project,
          athlete.eventItem,
          athlete.athletePosition
        );
        return {
          ...athlete,
          trainingStartMonth,
          trainingYears: trainingYearsFromMonth(trainingStartMonth, today),
          eventItem,
          athletePosition: position,
          athleteNumber: formatAthleteNumber(athlete.id),
          headCoaches: headCoachRows.filter((coach) => coach.athleteId === athlete.id)
            .map((coach) => coach.displayName).join('、'),
          coaches: coachRows.filter((coach) => coach.athleteId === athlete.id)
            .map((coach) => coach.displayName).join('、'),
          coachUsers: coachRows
            .filter((coach) => coach.athleteId === athlete.id)
            .map(({ id, displayName }) => ({ id, displayName })),
        };
      }),
    });
  });
  app.put('/api/athletes/:id/position', requireAuth, (req, res) => {
    const user = req.authUser!;
    const athleteId = Number(req.params.id);
    if (!athleteId || !hasAthleteAccess(user, athleteId)) {
      return res.status(403).json({ message: '无权维护该运动员的位置/号位。' });
    }
    if (user.role === 'ATL' && user.athleteId !== athleteId) {
      return res.status(403).json({ message: '运动员只能修改本人的位置/号位。' });
    }
    const athletePosition = cleanString(req.body?.athletePosition);
    if (athletePosition.length > 40)
      return res.status(400).json({ message: '位置/号位不能超过40个字符。' });
    const athlete = db
      .prepare('SELECT id FROM athletes WHERE id = ? AND active = 1')
      .get(athleteId);
    if (!athlete) return res.status(404).json({ message: '运动员不存在。' });
    db.prepare('INSERT OR IGNORE INTO athlete_profiles (athlete_id) VALUES (?)').run(athleteId);
    db.prepare(
      'UPDATE athlete_profiles SET position = ?, updated_at = CURRENT_TIMESTAMP WHERE athlete_id = ?'
    ).run(athletePosition, athleteId);
    db.prepare(
      'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, detail) VALUES (?, ?, ?, ?, ?)'
    ).run(
      user.id,
      'UPDATE_ATHLETE_POSITION',
      'athlete',
      athleteId,
      JSON.stringify({ athletePosition })
    );
    res.json({ message: '位置/号位已保存。', athletePosition });
  });
  app.get('/api/athletes/:id/body-composition', requireAuth, (req, res) => {
    const user = req.authUser!;
    const athleteId = Number(req.params.id);
    if (!athleteId || !hasAthleteAccess(user, athleteId)) {
      return res.status(403).json({ message: '无权查看该运动员的身体成分数据。' });
    }
    const athlete = db
      .prepare('SELECT id FROM athletes WHERE id = ? AND active = 1')
      .get(athleteId);
    if (!athlete) return res.status(404).json({ message: '运动员不存在。' });
    const history = db
      .prepare(
        `
    SELECT measurement_date AS measurementDate,
      height_cm AS heightCm, weight_kg AS weightKg, body_fat_pct AS bodyFatPct,
      skeletal_muscle_kg AS skeletalMuscleKg, muscle_mass_kg AS muscleMassKg,
      upper_limb_muscle_kg AS upperLimbMuscleKg, lower_limb_muscle_kg AS lowerLimbMuscleKg,
      trunk_muscle_kg AS trunkMuscleKg, subcutaneous_fat_mm AS subcutaneousFatMm,
      triceps_skinfold_mm AS tricepsSkinfoldMm, abdominal_skinfold_mm AS abdominalSkinfoldMm,
      thigh_skinfold_mm AS thighSkinfoldMm, calf_skinfold_mm AS calfSkinfoldMm,
      visceral_fat_level AS visceralFatLevel, basal_metabolism_kcal AS basalMetabolismKcal,
      total_body_water_kg AS totalBodyWaterKg, ecw_tbw_ratio AS ecwTbwRatio,
      phase_angle_deg AS phaseAngleDeg, visceral_fat_area_cm2 AS visceralFatAreaCm2,
      left_arm_lean_kg AS leftArmLeanKg, right_arm_lean_kg AS rightArmLeanKg,
      trunk_lean_kg AS trunkLeanKg, left_leg_lean_kg AS leftLegLeanKg,
      right_leg_lean_kg AS rightLegLeanKg, COALESCE(note, '') AS note
    FROM athlete_body_measurements
    WHERE athlete_id = ?
    ORDER BY measurement_date DESC, id DESC
    LIMIT 24
  `
      )
      .all(athleteId);
    res.json({ history });
  });
  const bodyCompositionColumns = bodyCompositionFields.map(([, column]) => column);
  type StoredBodyMeasurement = Record<(typeof bodyCompositionColumns)[number], number | null> & {
    note: string;
    source: string;
    quality: string;
    isDemo: number;
  };
  const patchBodyCompositionSchema = z.strictObject({
    ...Object.fromEntries(
      bodyCompositionFields.map(([key, , min, max]) => [
        key,
        z.number().min(min).max(max).nullable().optional(),
      ])
    ),
    measurementDate: z.string().length(10).refine(isValidIsoDate),
    note: z.string().max(300).optional(),
  });
  const saveBodyComposition: RequestHandler = (req, res) => {
    const user = req.authUser!;
    const athleteId = Number(req.params.id);
    const patch = req.method === 'PATCH';
    try {
      db.exec('BEGIN IMMEDIATE');
      if (!Number.isSafeInteger(athleteId) || athleteId < 1 || !hasAthleteAccess(user, athleteId)) {
        return res.status(403).json({ message: '无权维护该运动员的身体成分数据。' });
      }
      const athlete = db.prepare('SELECT id FROM athletes WHERE id = ? AND active = 1').get(athleteId);
      if (!athlete) return res.status(404).json({ message: '运动员不存在。' });

      let body: Record<string, unknown> = req.body ?? {};
      if (patch) {
        const parsed = patchBodyCompositionSchema.safeParse(body);
        if (!parsed.success) {
          const key = parsed.error.issues[0]?.path[0];
          const field = bodyCompositionFields.find(([fieldKey]) => fieldKey === key);
          const message = field
            ? `${field[4]}请输入 ${field[2]}–${field[3]} 之间的数值。`
            : '请检查测量日期、备注及身体成分字段。';
          return res.status(400).json({ message });
        }
        if (Object.keys(parsed.data).length === 1) {
          return res.status(400).json({ message: '请修改至少一项身体成分指标或备注。' });
        }
        body = parsed.data;
      }
      const measurementDate = parseDate(body.measurementDate);
      if (!measurementDate || !isValidIsoDate(measurementDate))
        return res.status(400).json({ message: '测量日期格式无效。' });

      const existing = patch
        ? (db.prepare(`
            SELECT ${bodyCompositionColumns.join(', ')}, note, source, quality, is_demo AS isDemo
            FROM athlete_body_measurements WHERE athlete_id = ? AND measurement_date = ?
          `).get(athleteId, measurementDate) as StoredBodyMeasurement | undefined)
        : undefined;
      if (existing && !isOfficialBodyMeasurement(existing)) {
        return res.status(409).json({ message: '该日期已有未计入档案的测量记录，请核对原记录。' });
      }
      const values = bodyCompositionFields.map(([key, column]) =>
        patch && !Object.hasOwn(body, key) ? existing?.[column] ?? null : numberOrNull(body[key])
      );
      if (!patch) {
        const invalid = bodyCompositionFields.find(([, , min, max], index) => {
          const value = values[index];
          return value !== null && (value < min || value > max);
        });
        if (invalid) return res.status(400).json({ message: `${invalid[0]}超出合理范围。` });
      }
      if (values.every((value) => value === null)) {
        return res.status(400).json({ message: '请至少填写一项身体成分指标。' });
      }
      const note =
        patch && !Object.hasOwn(body, 'note')
          ? existing?.note ?? ''
          : cleanString(body.note).slice(0, 300);
      db.prepare(`
        INSERT INTO athlete_body_measurements (
          athlete_id, measurement_date, ${bodyCompositionColumns.join(', ')}, note, source, quality
        ) VALUES (?, ?, ${bodyCompositionColumns.map(() => '?').join(', ')}, ?, ?, ?)
        ON CONFLICT(athlete_id, measurement_date) DO UPDATE SET
          ${bodyCompositionColumns.map((column) => `${column} = excluded.${column}`).join(', ')},
          note = excluded.note, source = excluded.source, quality = excluded.quality
      `).run(
        athleteId, measurementDate, ...values, note, existing?.source ?? 'manual', existing?.quality ?? 'valid'
      );
      db.prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, detail) VALUES (?, ?, ?, ?, ?)'
      ).run(user.id, 'UPSERT_BODY_COMPOSITION', 'athlete', athleteId, JSON.stringify({ measurementDate }));
      db.exec('COMMIT');
      res.json({ message: '身体成分数据已保存。' });
    } catch {
      logger.error('body composition save failed');
      res.status(500).json({ message: '身体成分保存失败，请重试。' });
    } finally {
      if (db.isTransaction) db.exec('ROLLBACK');
    }
  };
  app
    .route('/api/athletes/:id/body-composition')
    .put(requireAuth, saveBodyComposition)
    .patch(requireAuth, saveBodyComposition);
  app.get('/api/athletes/:id/photo', requireAuth, (req, res) => {
    const user = req.authUser!;
    const athleteId = Number(req.params.id);
    if (!athleteId || !hasAthleteAccess(user, athleteId)) {
      return res.status(403).json({ message: '无权查看该运动员的证件照。' });
    }
    const row = db
      .prepare('SELECT photo_url AS photoUrl FROM athletes WHERE id = ? AND active = 1')
      .get(athleteId) as { photoUrl: string | null } | undefined;
    if (!row?.photoUrl) return res.status(404).json({ message: '该运动员尚未上传证件照。' });
    // 从存储的路径中提取文件名（兼容旧 /uploads/athlete-photos/xxx 和新纯文件名格式）
    const filename = row.photoUrl.split('/').pop() || '';
    if (!/^athlete-\d+-[0-9a-f-]+\.(jpg|png)$/i.test(filename)) {
      return res.status(404).json({ message: '证件照文件不存在。' });
    }
    const filePath = resolve(athletePhotoRoot, filename);
    if (!existsSync(filePath)) {
      return res.status(404).json({ message: '证件照文件不存在。' });
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'image/jpeg');
    res.sendFile(filePath);
  });
  app.post('/api/athletes/:id/photo', requireAuth, photoUpload.single('photo'), async (req, res) => {
    const user = req.authUser!;
    const athleteId = Number(req.params.id);
    if (!athleteId || !hasAthleteAccess(user, athleteId)) {
      return res.status(403).json({ message: '无权维护该运动员的证件照。' });
    }
    if (user.role === 'ATL' && user.athleteId !== athleteId) {
      return res.status(403).json({ message: '运动员只能上传本人的证件照。' });
    }
    const athlete = db
      .prepare('SELECT id, photo_url AS photoUrl FROM athletes WHERE id = ? AND active = 1')
      .get(athleteId) as { id: number; photoUrl: string } | undefined;
    if (!athlete) return res.status(404).json({ message: '运动员不存在。' });
    if (!req.file) return res.status(400).json({ message: '请选择一张证件照。' });
    let transcoded: Buffer;
    try {
      transcoded = await transcodeAthletePhoto(req.file.buffer);
    } catch {
      return res.status(400).json({ message: '证件照仅支持 JPG 或 PNG。' });
    }
    const filename = `athlete-${athleteId}-${randomUUID()}.jpg`;
    writeFileSync(resolve(athletePhotoRoot, filename), transcoded);
    const photoUrl = `/api/athletes/${athleteId}/photo`;
    try {
      db.exec('BEGIN');
      db.prepare('UPDATE athletes SET photo_url = ? WHERE id = ?').run(filename, athleteId);
      db.prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, detail) VALUES (?, ?, ?, ?, ?)'
      ).run(user.id, 'UPLOAD_ATHLETE_PHOTO', 'athlete', athleteId, JSON.stringify({ photoUrl }));
      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      removeAthletePhotoFile(filename);
      throw error;
    }
    removeAthletePhotoFile(athlete.photoUrl);
    res.json({ message: '证件照已保存，并已绑定到该运动员。', photoUrl });
  });
  // 疼痛趋势：按部位返回近 N 天每日疼痛评分；只读聚合，不做任何诊断结论。
  app.get('/api/athletes/:id/injuries/pain-trend', requireAuth, (req, res) => {
    const athleteId = Number(req.params.id || 0);
    if (!athleteId || !hasAthleteAccess(req.authUser!, athleteId)) {
      return res.status(403).json({ message: '无权查看该运动员的疼痛趋势。' });
    }
    const days = req.query.days === undefined ? 30 : Number(req.query.days);
    if (!Number.isInteger(days) || days < 7 || days > 90) {
      return res.status(400).json({ message: '趋势天数应为7至90的整数。' });
    }
    const now = new Date();
    const { startUtcText } = painTrendWindow(now, days);
    // 窗口函数按"部位 × 北京日"取最新一条；排序与未来记录过滤都用 datetime()，
    // 与教练待办口径一致（created_at 存在 UTC 文本与 ISO 两种格式，不能按字符串比）。
    const rows = db
      .prepare(
        `
    SELECT bodyPart, painScore, recordType, status, createdAt FROM (
      SELECT ir.body_part AS bodyPart, ir.pain_score AS painScore,
        ir.record_type AS recordType, ir.status, ir.created_at AS createdAt, ir.id,
        ROW_NUMBER() OVER (
          PARTITION BY ir.body_part, date(ir.created_at, '+8 hours')
          ORDER BY datetime(ir.created_at) DESC, ir.id DESC
        ) AS rn
      FROM injury_records ir
      WHERE ir.athlete_id = ? AND datetime(ir.created_at) >= datetime(?)
        AND datetime(ir.created_at) <= datetime(?)
    ) WHERE rn = 1
    ORDER BY bodyPart ASC, createdAt ASC
  `
      )
      .all(athleteId, startUtcText, now.toISOString()) as PainTrendRow[];
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildPainTrend({ athleteId, days, now, rows }));
  });

  app.get('/api/athletes/:id/injuries', requireAuth, (req, res) => {
    const athleteId = Number(req.params.id || 0);
    if (!athleteId || !hasAthleteAccess(req.authUser!, athleteId)) {
      return res.status(403).json({ message: '无权查看该运动员的伤病记录。' });
    }
    const records = db
      .prepare(
        `
    SELECT ir.id, ir.athlete_id AS athleteId, ir.record_type AS recordType,
      ir.injury_name AS injuryName, ir.body_part AS bodyPart, ir.side, ir.status,
      ir.pain_score AS painScore, ir.onset_date AS onsetDate,
      ir.restrictions, ir.rehab_plan AS rehabPlan, ir.review_date AS reviewDate,
      ir.note, u.display_name AS createdBy, u.role AS creatorRole, ir.created_at AS createdAt
    FROM injury_records ir
    JOIN users u ON u.id = ir.created_by
    WHERE ir.athlete_id = ?
    ORDER BY datetime(ir.created_at) DESC, ir.id DESC
    LIMIT 100
  `
      )
      .all(athleteId);
    res.json({ records });
  });
  const injuryFeedbackConfirmationSchema = z.strictObject({
    action: z.enum(['formal', 'no_restriction']),
    status: z.enum(['observation', 'restricted', 'rehab', 'suspended']).optional(),
    injuryName: z.string().trim().min(1).max(80).optional(),
    restrictions: z.string().trim().max(500),
    rehabPlan: z.string().trim().max(500),
    reviewDate: z.string().trim().max(10),
    note: z.string().trim().max(800),
  });
  const injuryRtpWorkflowSchema = z.strictObject({
    stage: z.enum(['initial', 'rehab', 'function', 'sport', 'rtp']),
    stageGoal: z.string().trim().max(300),
    painReviewed: z.boolean(),
    trainingRestrictionReviewed: z.boolean(),
    strengthTestReviewed: z.boolean(),
    specialTestReviewed: z.boolean(),
    rehabConfirmed: z.boolean(),
    conditioningConfirmed: z.boolean(),
    headCoachConfirmed: z.boolean(),
  });
  const readRtpWorkflow = (recordId: number) => {
    const row = db.prepare(`
      SELECT injury_record_id AS injuryRecordId, stage, stage_goal AS stageGoal,
        pain_reviewed AS painReviewed, training_restriction_reviewed AS trainingRestrictionReviewed,
        strength_test_reviewed AS strengthTestReviewed, special_test_reviewed AS specialTestReviewed,
        rehab_confirmed AS rehabConfirmed, conditioning_confirmed AS conditioningConfirmed,
        head_coach_confirmed AS headCoachConfirmed, u.display_name AS updatedBy, updated_at AS updatedAt
      FROM injury_rtp_workflows w LEFT JOIN users u ON u.id = w.updated_by
      WHERE injury_record_id = ?
    `).get(recordId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      ...row,
      painReviewed: Boolean(row.painReviewed),
      trainingRestrictionReviewed: Boolean(row.trainingRestrictionReviewed),
      strengthTestReviewed: Boolean(row.strengthTestReviewed),
      specialTestReviewed: Boolean(row.specialTestReviewed),
      rehabConfirmed: Boolean(row.rehabConfirmed),
      conditioningConfirmed: Boolean(row.conditioningConfirmed),
      headCoachConfirmed: Boolean(row.headCoachConfirmed),
    };
  };
  app.get('/api/athletes/:id/injuries/:recordId/rtp-workflow', requireAuth, (req, res) => {
    const athleteId = Number(req.params.id || 0);
    const recordId = Number(req.params.recordId || 0);
    if (!athleteId || !recordId || !hasAthleteAccess(req.authUser!, athleteId)) {
      return res.status(403).json({ message: '无权查看该运动员的复出评估。' });
    }
    const record = db.prepare('SELECT id, status FROM injury_records WHERE id = ? AND athlete_id = ?').get(recordId, athleteId) as { id: number; status: string } | undefined;
    if (!record) return res.status(404).json({ message: '伤病记录不存在。' });
    res.json({ workflow: readRtpWorkflow(recordId) });
  });
  app.put('/api/athletes/:id/injuries/:recordId/rtp-workflow', requireAuth, requireRole('SCC', 'REG', 'TD', 'DMD'), (req, res) => {
    const user = req.authUser!;
    const athleteId = Number(req.params.id || 0);
    const recordId = Number(req.params.recordId || 0);
    if (!athleteId || !recordId || !hasAthleteAccess(user, athleteId)) {
      return res.status(403).json({ message: '无权更新该运动员的复出评估。' });
    }
    const parsed = injuryRtpWorkflowSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: '复出评估信息格式不正确。' });
    const record = db.prepare(`
      SELECT id, status FROM injury_records WHERE id = ? AND athlete_id = ?
        AND record_type = 'formal' AND status IN ('restricted', 'rehab', 'suspended')
    `).get(recordId, athleteId) as { id: number; status: string } | undefined;
    if (!record) return res.status(400).json({ message: '只有有效的正式康复记录才能更新复出评估。' });
    const latest = db.prepare('SELECT id FROM injury_records WHERE athlete_id = ? ORDER BY datetime(created_at) DESC, id DESC LIMIT 1').get(athleteId) as { id: number } | undefined;
    if (!latest || latest.id !== recordId) return res.status(409).json({ message: '该记录已有更新，请刷新后重试。' });
    const value = parsed.data;
    db.prepare(`
      INSERT INTO injury_rtp_workflows (
        injury_record_id, stage, stage_goal, pain_reviewed, training_restriction_reviewed,
        strength_test_reviewed, special_test_reviewed, rehab_confirmed, conditioning_confirmed,
        head_coach_confirmed, updated_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(injury_record_id) DO UPDATE SET
        stage = excluded.stage, stage_goal = excluded.stage_goal,
        pain_reviewed = excluded.pain_reviewed, training_restriction_reviewed = excluded.training_restriction_reviewed,
        strength_test_reviewed = excluded.strength_test_reviewed, special_test_reviewed = excluded.special_test_reviewed,
        rehab_confirmed = excluded.rehab_confirmed, conditioning_confirmed = excluded.conditioning_confirmed,
        head_coach_confirmed = excluded.head_coach_confirmed, updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP
    `).run(recordId, value.stage, value.stageGoal, Number(value.painReviewed), Number(value.trainingRestrictionReviewed), Number(value.strengthTestReviewed), Number(value.specialTestReviewed), Number(value.rehabConfirmed), Number(value.conditioningConfirmed), Number(value.headCoachConfirmed), user.id);
    db.prepare('INSERT INTO audit_logs (user_id, action, entity_type, entity_id, detail) VALUES (?, ?, ?, ?, ?)').run(user.id, 'UPDATE_INJURY_RTP_WORKFLOW', 'injury_record', recordId, JSON.stringify(value));
    return res.json({ message: '复出评估已保存。', workflow: readRtpWorkflow(recordId) });
  });
  app.post(
    '/api/athletes/:id/injuries/:recordId/confirm',
    requireAuth,
    requireRole('SCC', 'REG', 'TD', 'DMD'),
    (req, res) => {
      const user = req.authUser!;
      const athleteId = Number(req.params.id || 0);
      const recordId = Number(req.params.recordId || 0);
      if (!athleteId || !recordId || !hasAthleteAccess(user, athleteId)) {
        return res.status(403).json({ message: '无权确认该运动员的疼痛反馈。' });
      }
      const parsed = injuryFeedbackConfirmationSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: '确认信息格式不正确。' });
      if (parsed.data.action === 'formal' && !parsed.data.status) {
        return res.status(400).json({ message: '请先选择正式伤病状态。' });
      }
      if (parsed.data.reviewDate && !/^\d{4}-\d{2}-\d{2}$/.test(parsed.data.reviewDate)) {
        return res.status(400).json({ message: '复查日期格式错误。' });
      }
      const source = db.prepare(`
        SELECT id, athlete_id AS athleteId, record_type AS recordType, injury_name AS injuryName,
          body_part AS bodyPart, side, pain_score AS painScore, onset_date AS onsetDate
        FROM injury_records WHERE id = ? AND athlete_id = ?
      `).get(recordId, athleteId) as {
        id: number; athleteId: number; recordType: string; injuryName: string; bodyPart: string;
        side: string; painScore: number | null; onsetDate: string;
      } | undefined;
      if (!source || source.recordType !== 'feedback') {
        return res.status(404).json({ message: '待确认的疼痛反馈不存在。' });
      }
      const latest = db.prepare(
        'SELECT id FROM injury_records WHERE athlete_id = ? ORDER BY datetime(created_at) DESC, id DESC LIMIT 1'
      ).get(athleteId) as { id: number } | undefined;
      if (!latest || latest.id !== source.id) {
        return res.status(409).json({ message: '该反馈已有更新记录，请刷新后再处理。' });
      }
      const status = parsed.data.action === 'no_restriction' ? 'healthy' : parsed.data.status!;
      const result = db.prepare(`
        INSERT INTO injury_records
          (athlete_id, record_type, injury_name, body_part, side, status, pain_score,
           onset_date, restrictions, rehab_plan, review_date, note, created_by)
        VALUES (?, 'formal', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        athleteId,
        parsed.data.injuryName || source.injuryName,
        source.bodyPart,
        source.side,
        status,
        source.painScore,
        source.onsetDate,
        parsed.data.restrictions,
        parsed.data.rehabPlan,
        parsed.data.reviewDate,
        parsed.data.note || `已确认运动员反馈 #${source.id}`,
        user.id
      );
      const formalId = Number(result.lastInsertRowid);
      db.prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, detail) VALUES (?, ?, ?, ?, ?)'
      ).run(
        user.id,
        parsed.data.action === 'no_restriction' ? 'RESOLVE_INJURY_FEEDBACK' : 'CONFIRM_INJURY_FEEDBACK',
        'injury_record',
        formalId,
        JSON.stringify({ athleteId, sourceFeedbackId: source.id, status })
      );
      db.prepare(`
        INSERT INTO injury_feedback_workflows (feedback_record_id, status, formal_record_id, processed_by, processed_at)
        VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(feedback_record_id) DO UPDATE SET status = excluded.status,
          formal_record_id = excluded.formal_record_id, processed_by = excluded.processed_by, processed_at = CURRENT_TIMESTAMP
      `).run(source.id, parsed.data.action === 'no_restriction' ? 'no_restriction' : 'confirmed', formalId, user.id);
      return res.status(201).json({ message: parsed.data.action === 'no_restriction' ? '反馈已处理为无需训练限制。' : '反馈已确认并建立正式伤病记录。', record: injuryRecordById(formalId) });
    }
  );
  const injuryResolveSchema = z.strictObject({ note: z.string().trim().min(1).max(800) });
  app.post(
    '/api/athletes/:id/injuries/:recordId/resolve',
    requireAuth,
    requireRole('SCC', 'REG', 'TD', 'DMD'),
    (req, res) => {
      const user = req.authUser!;
      const athleteId = Number(req.params.id || 0);
      const recordId = Number(req.params.recordId || 0);
      if (!athleteId || !recordId || !hasAthleteAccess(user, athleteId)) {
        return res.status(403).json({ message: '无权确认该运动员恢复训练。' });
      }
      const parsed = injuryResolveSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: '恢复训练说明格式不正确。' });
      const source = db.prepare(`
        SELECT id, record_type AS recordType, injury_name AS injuryName, body_part AS bodyPart,
          side, pain_score AS painScore, status
        FROM injury_records WHERE id = ? AND athlete_id = ?
      `).get(recordId, athleteId) as { id: number; recordType: string; injuryName: string; bodyPart: string; side: string; painScore: number | null; status: string } | undefined;
      if (!source || source.recordType !== 'formal' || !['restricted', 'rehab', 'suspended'].includes(source.status)) {
        return res.status(400).json({ message: '当前记录不能执行恢复训练确认。' });
      }
      const latest = db.prepare(
        'SELECT id FROM injury_records WHERE athlete_id = ? ORDER BY datetime(created_at) DESC, id DESC LIMIT 1'
      ).get(athleteId) as { id: number } | undefined;
      if (!latest || latest.id !== source.id) return res.status(409).json({ message: '该记录已有更新，请刷新后重试。' });
      const result = db.prepare(`
        INSERT INTO injury_records
          (athlete_id, record_type, injury_name, body_part, side, status, pain_score,
           onset_date, restrictions, rehab_plan, review_date, note, created_by)
        VALUES (?, 'formal', ?, ?, ?, 'healthy', ?, ?, '', '', '', ?, ?)
      `).run(
        athleteId,
        source.injuryName,
        source.bodyPart,
        source.side,
        null,
        beijingDate(new Date()),
        parsed.data.note || `确认恢复训练，结案自伤病记录 #${source.id}`,
        user.id
      );
      const resolvedId = Number(result.lastInsertRowid);
      db.prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, detail) VALUES (?, ?, ?, ?, ?)'
      ).run(user.id, 'RESOLVE_INJURY_RECORD', 'injury_record', resolvedId, JSON.stringify({ athleteId, sourceRecordId: source.id }));
      return res.status(201).json({ message: '已确认恢复训练。', record: injuryRecordById(resolvedId) });
    }
  );
  app.post('/api/athletes/:id/injuries', requireAuth, (req, res) => {
    const user = req.authUser!;
    const athleteId = Number(req.params.id || 0);
    if (!athleteId || !hasAthleteAccess(user, athleteId)) {
      return res.status(403).json({ message: '无权为该运动员新增伤病记录。' });
    }
    const isAthleteFeedback = user.role === 'ATL';
    if (isAthleteFeedback && user.athleteId !== athleteId) {
      return res.status(403).json({ message: '运动员只能提交本人的疼痛反馈。' });
    }
    const bodyPart = cleanString(req.body?.bodyPart);
    const injuryName = cleanString(req.body?.injuryName);
    const side = cleanString(req.body?.side) || 'unspecified';
    const requestedStatus = cleanString(req.body?.status);
    const painScore = Number(req.body?.painScore);
    const onsetDate = cleanString(req.body?.onsetDate);
    const reviewDate = cleanString(req.body?.reviewDate);
    const restrictions = isAthleteFeedback ? '' : cleanString(req.body?.restrictions);
    const rehabPlan = isAthleteFeedback ? '' : cleanString(req.body?.rehabPlan);
    const note = cleanString(req.body?.note);
    const status = isAthleteFeedback ? 'observation' : requestedStatus;
    const errors: string[] = [];
    if (!bodyPart || bodyPart.length > 30) errors.push('请选择或填写有效的伤病部位');
    if (!injuryName || injuryName.length > 80)
      errors.push(isAthleteFeedback ? '请填写不适情况' : '请填写问题名称或诊断');
    if (!injurySides.has(side)) errors.push('请选择有效的身体侧别');
    if (!injuryStatuses.has(status)) errors.push('请选择有效的健康状态');
    if (!Number.isInteger(painScore) || painScore < 0 || painScore > 10)
      errors.push('疼痛评分应为0至10的整数');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(onsetDate)) errors.push('请选择首次出现日期');
    if (reviewDate && !/^\d{4}-\d{2}-\d{2}$/.test(reviewDate)) errors.push('复查日期格式错误');
    if (restrictions.length > 500 || rehabPlan.length > 500 || note.length > 800)
      errors.push('文字内容过长');
    if (errors.length) return res.status(400).json({ message: errors.join('；') });

    const result = db
      .prepare(
        `
    INSERT INTO injury_records
      (athlete_id, record_type, injury_name, body_part, side, status, pain_score,
       onset_date, restrictions, rehab_plan, review_date, note, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `
      )
      .run(
        athleteId,
        isAthleteFeedback ? 'feedback' : 'formal',
        injuryName,
        bodyPart,
        side,
        status,
        painScore,
        onsetDate,
        restrictions,
        rehabPlan,
        reviewDate,
        note,
        user.id
      );
    const recordId = Number(result.lastInsertRowid);
    if (isAthleteFeedback) {
      db.prepare(`
        INSERT INTO injury_feedback_workflows (feedback_record_id, status)
        VALUES (?, 'pending') ON CONFLICT(feedback_record_id) DO NOTHING
      `).run(recordId);
    }
    db.prepare(
      'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, detail) VALUES (?, ?, ?, ?, ?)'
    ).run(
      user.id,
      isAthleteFeedback ? 'SUBMIT_INJURY_FEEDBACK' : 'CREATE_INJURY_RECORD',
      'injury_record',
      recordId,
      JSON.stringify({ athleteId, bodyPart, status, painScore })
    );
    res.status(201).json({
      message: isAthleteFeedback ? '疼痛反馈已提交，等待教练确认。' : '伤病与恢复记录已保存。',
      record: injuryRecordById(recordId),
    });
  });
}
