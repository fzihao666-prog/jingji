import { readTeamCoaches } from '../core/coach-team-responsibility.ts';
import { isCoachCategory } from '../../shared/coach-categories.ts';
import { z } from 'zod';
import { validateRegistrationDemographics } from '../../shared/registration-demographics.ts';
import { beijingDate } from '../core/coach-daily-todos.ts';
import { passwordPool, PasswordPoolError } from '../core/password-pool.ts';
import type { Express, NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import {
  clearRateLimit,
  consumeRateLimit,
  jwtSecret,
  requireAuth,
  requireRole,
} from '../core/auth.ts';
import {
  accessibleTeams,
  accountPermissions,
  canManageAccount,
  initializeAccountScope,
  permissionsAllowProjectTeam,
  replaceAccountScope,
  teamFilterProjects,
  teamsWithAthleteCounts,
} from '../core/permissions.ts';
import { cleanString, userById, validatePersonName } from '../core/utils.ts';
import { db } from '../core/db.ts';
import { logger } from '../core/logger.ts';
import { PROVINCE_CITIES } from '../../shared/regions.ts';
import { isProject, PROJECTS } from '../../shared/projects.ts';
import { LOGIN_ERROR_MESSAGES } from '../../shared/login-errors.ts';
import type { SmsSender } from './aliyun-sms.ts';
import { registerSmsRoutes } from './sms-routes.ts';
import {
  forgetLogin,
  rememberedUser,
  rotateLogin,
  sameOrigin,
  saveLogin,
} from './remembered-login.ts';

import type { AuthUser, Project } from '../core/shared-server.ts';
import type { Role } from '../../shared/access.ts';
import {
  registrationApprovalEnabled,
  activateRegistrationRequest,
} from './registration-service.ts';

function withCoachCategories(user: AuthUser) {
  if (user.role !== 'SCC') return user;
  const categories = db.prepare('SELECT category FROM coach_profiles WHERE user_id = ? ORDER BY category')
    .all(user.id).map((row) => row.category).filter(isCoachCategory);
  return { ...user, coachCategories: categories };
}

// 仅显式启用的本机开发进程可暂停密码登录限流，短信验证仍使用原限制。
function limitPasswordLogin(req: Request, res: Response, next: NextFunction) {
  if (
    process.env.NODE_ENV === 'development' &&
    process.env.JINGJI_LOCAL_UNLIMITED_PASSWORD_LOGIN === '1' &&
    (process.env.HOST || '127.0.0.1') === '127.0.0.1' &&
    req.socket.remoteAddress === '127.0.0.1' &&
    req.ip === '127.0.0.1' &&
    ['127.0.0.1', 'localhost'].includes(req.hostname) &&
    !req.get('forwarded') && !req.get('x-forwarded-for')
  ) {
    res.setHeader('Cache-Control', 'no-store');
    return next();
  }
  return limitLogin(req, res, next);
}

function limitLogin(req: Request, res: Response, next: NextFunction) {
  res.setHeader('Cache-Control', 'no-store');
  if (consumeRateLimit(req, 'login', 12, 15 * 60 * 1000)) {
    return res.status(429).json({
      message: LOGIN_ERROR_MESSAGES.RATE_LIMITED,
      code: 'RATE_LIMITED',
    });
  }
  next();
}

function finishLogin(
  req: Request,
  res: Response,
  user: AuthUser,
  remember?: boolean | 'reuse'
) {
  const profile = withCoachCategories(user);
  if (remember === 'reuse') {
    if (!rotateLogin(req, res, user)) return savedLoginExpired(res);
  } else if (remember) {
    saveLogin(req, res, user);
  } else if (remember === false && sameOrigin(req)) {
    forgetLogin(req, res);
  }
  const token = jwt.sign(user, jwtSecret, { expiresIn: '12h' });
  clearRateLimit(req, 'login');
  res.json({ token, user: profile });
}

function savedLoginExpired(res: Response) {
  return res.status(401).json({ message: '请重新输入密码。', code: 'REMEMBERED_LOGIN_INVALID' });
}

const rememberedInput = z.strictObject({ username: z.string().trim().min(1).max(128).toLowerCase() });
const rememberOption = z.boolean().optional();

export function registerAuthRoutes(
  app: Express,
  passwords: Pick<typeof passwordPool, 'hash' | 'compare'> = passwordPool,
  smsSender?: SmsSender | null
) {
  registerSmsRoutes(app, passwords, limitLogin, finishLogin, smsSender);

  app.get('/api/observer/teams', requireAuth, (req, res) => {
    const teams = accessibleTeams(req.authUser!)
      .map((team) => ({ ...team, coaches: readTeamCoaches(db, team.project, team.name) }));
    res.json({ teams });
  });

  app.get('/api/registration/teams', (_req, res) => {
    const teams = db.prepare('SELECT id, project, name FROM project_teams WHERE active = 1 ORDER BY project, name').all();
    res.json({ teams });
  });

  app.get('/api/teams', requireAuth, (req, res) => {
    res.json({ teams: teamsWithAthleteCounts(req.authUser!) });
  });

  app.get(
    '/api/admin/teams',
    requireAuth,
    requireRole('SCC', 'REG', 'TD', 'DMD'),
    (req, res) => {
      const currentUser = req.authUser!;
      const permissions = accountPermissions(currentUser.id);
      const teams = teamsWithAthleteCounts(currentUser).map((team) => ({
        ...team,
        canRename: currentUser.role === 'TD' || currentUser.role === 'DMD',
        canDelete: currentUser.role !== 'SCC',
      }));
      const canCreateProjects =
        currentUser.role === 'SCC'
          ? []
          : PROJECTS.filter(
              (project) =>
                (permissions.projects.includes('*') || permissions.projects.includes(project)) &&
                permissions.teams.some(
                  (item) => (item.project === '*' || item.project === project) && item.team === '*'
                )
            );
      res.json({ teams, canCreateProjects, canViewInactive: currentUser.role !== 'SCC' });
    }
  );

  app.get('/api/admin/teams/inactive', requireAuth, requireRole('REG', 'TD', 'DMD'), (req, res) => {
    const permissions = accountPermissions(req.authUser!.id);
    const teams = db.prepare(`
      SELECT t.id, t.project, t.name,
        (SELECT COUNT(*) FROM training_plans p WHERE p.team_id = t.id AND p.model = 'team') AS planCount,
        (SELECT title FROM training_plans p WHERE p.team_id = t.id AND p.model = 'team' AND p.published_at IS NOT NULL
          ORDER BY p.published_at DESC, p.id DESC LIMIT 1) AS latestPublishedPlan
      FROM project_teams t WHERE t.active = 0 ORDER BY t.project, t.name
    `).all() as Array<{ id: number; project: string; name: string; planCount: number; latestPublishedPlan: string | null }>;
    res.json({ teams: teams.filter(t => permissionsAllowProjectTeam(permissions, t.project, t.name)) });
  });

  app.post(
    '/api/admin/teams',
    requireAuth,
    requireRole('SCC', 'REG', 'TD', 'DMD'),
    (req, res) => {
      const project = cleanString(req.body?.project);
      const name = cleanString(req.body?.name);
      if (!isProject(project)) return res.status(400).json({ message: '请选择有效项目。' });
      if (name.length < 2 || name.length > 30)
        return res.status(400).json({ message: '队伍名称须为2—30个字符。' });
      const permissions = accountPermissions(req.authUser!.id);
      const canCreate =
        req.authUser!.role !== 'SCC' &&
        (permissions.projects.includes('*') || permissions.projects.includes(project)) &&
        permissions.teams.some(
          (item) => (item.project === '*' || item.project === project) && item.team === '*'
        );
      if (!canCreate) return res.status(403).json({ message: '无权在该项目下新增队伍。' });
      const existing = db
        .prepare('SELECT id, active FROM project_teams WHERE project = ? AND name = ?')
        .get(project, name) as { id: number; active: number } | undefined;
      if (existing?.active) return res.status(409).json({ message: '该项目下已存在同名队伍。' });
      if (existing) {
        if (req.body?.restore !== true)
          return res.status(409).json({ code: 'TEAM_INACTIVE', message: '该项目下有已停用的同名队伍。' });
        db.prepare('UPDATE project_teams SET active = 1 WHERE id = ?').run(existing.id);
        return res.status(201).json({ message: '队伍已恢复。', id: existing.id });
      }
      if (req.body?.restore === true)
        return res.status(409).json({ message: '原队伍已变更，请重新操作。' });
      const result = db
        .prepare('INSERT INTO project_teams (project, name) VALUES (?, ?)')
        .run(project, name);
      res.status(201).json({ message: '队伍已添加。', id: Number(result.lastInsertRowid) });
    }
  );

  app.patch(
    '/api/admin/teams/:id',
    requireAuth,
    requireRole('TD', 'DMD'),
    (req, res) => {
      const id = Number(req.params.id);
      const input = z.object({ name: z.string().trim().min(2).max(30), merge: z.boolean().optional() }).strict().safeParse(req.body);
      if (!Number.isSafeInteger(id) || id < 1 || !input.success || input.data.name === '*')
        return res.status(400).json({ message: '请提供有效队伍和2—30个字符的队伍名称。' });
      const { name } = input.data;
      db.exec('BEGIN IMMEDIATE');
      try {
        const team = db.prepare('SELECT project, name FROM project_teams WHERE id = ? AND active = 1')
          .get(id) as { project: Project; name: string } | undefined;
        if (!team) return res.status(404).json({ message: '队伍不存在。' });
        const permissions = accountPermissions(req.authUser!.id);
        if (!permissionsAllowProjectTeam(permissions, team.project, team.name))
          return res.status(403).json({ message: '无权修改该队伍。' });
        if (name === team.name) return res.json({ message: '队伍名称未变化。' });
        const existing = db.prepare('SELECT id, active FROM project_teams WHERE project = ? AND name = ?')
          .get(team.project, name) as { id: number; active: number } | undefined;
        if (existing && !input.data.merge) {
          return res.status(409).json({
            code: 'TEAM_MERGE_REQUIRED',
            message: '该项目下存在同名队伍，可确认将当前队伍合并到该队伍。',
          });
        }
        if (existing && !permissionsAllowProjectTeam(permissions, team.project, name))
          return res.status(403).json({ message: '无权合并到目标队伍。' });
        if (!existing && db.prepare("SELECT 1 FROM user_team_permissions WHERE project IN (?, '*') AND team = ?")
          .get(team.project, name))
          return res.status(409).json({ message: '该名称存在队伍授权冲突，请换一个名称。' });

        if (existing) {
          db.prepare('UPDATE project_teams SET active = 1 WHERE id = ?').run(existing.id);
          db.prepare('UPDATE athletes SET team = ?, team_id = ? WHERE team_id = ?').run(name, existing.id, id);
          db.prepare('UPDATE training_plans SET team_id = ? WHERE team_id = ?').run(existing.id, id);
          db.prepare('UPDATE project_teams SET active = 0 WHERE id = ?').run(id);
        } else {
          db.prepare('UPDATE project_teams SET name = ? WHERE id = ?').run(name, id);
          db.prepare('UPDATE athletes SET team = ? WHERE team_id = ?').run(name, id);
        }
        const copyPermissions = db.prepare(`
          INSERT INTO user_team_permissions (user_id, project, team, granted_by, created_at)
          SELECT user_id, ?, ?, granted_by, created_at FROM user_team_permissions
          WHERE project = ? AND team = ? ON CONFLICT(user_id, project, team) DO NOTHING
        `);
        copyPermissions.run(team.project, name, team.project, team.name);
        for (const project of PROJECTS) {
          copyPermissions.run(project, project === team.project ? name : team.name, '*', team.name);
        }
        db.prepare("DELETE FROM user_team_permissions WHERE project IN (?, '*') AND team = ?")
          .run(team.project, team.name);
        db.prepare("UPDATE registration_requests SET team = ? WHERE project = ? AND team = ? AND status = 'pending'")
          .run(name, team.project, team.name);
        db.prepare(`
          UPDATE data_import_athlete_candidates SET team = ? WHERE project = ? AND team = ?
          AND batch_id IN (SELECT id FROM data_import_batches WHERE status = 'reviewing')
        `).run(name, team.project, team.name);
        if (existing) {
          db.prepare(`
            INSERT INTO audit_logs (user_id, action, entity_type, entity_id, detail)
            VALUES (?, 'MERGE_TEAM', 'project_team', ?, ?)
          `).run(req.authUser!.id, id, JSON.stringify({ project: team.project, sourceName: team.name, targetId: existing.id, targetName: name }));
        }
        db.exec('COMMIT');
        return res.json({ message: existing ? '队伍已合并。' : '队伍名称已更新。' });
      } finally {
        if (db.isTransaction) db.exec('ROLLBACK');
      }
    }
  );

  app.delete(
    '/api/admin/teams/:id',
    requireAuth,
    requireRole('SCC', 'REG', 'TD', 'DMD'),
    (req, res) => {
      const id = Number(req.params.id);
      const team = db
        .prepare('SELECT id, project, name FROM project_teams WHERE id = ? AND active = 1')
        .get(id) as { id: number; project: string; name: string } | undefined;
      if (!team) return res.status(404).json({ message: '队伍不存在。' });
      if (
        req.authUser!.role === 'SCC' ||
        !permissionsAllowProjectTeam(accountPermissions(req.authUser!.id), team.project, team.name)
      ) {
        return res.status(403).json({ message: '无权删除该队伍。' });
      }
      const athleteCount = (
        db
          .prepare('SELECT COUNT(*) AS count FROM athletes WHERE team_id = ? AND active = 1')
          .get(team.id) as { count: number }
      ).count;
      const pendingCount = (
        db
          .prepare(
            "SELECT COUNT(*) AS count FROM registration_requests WHERE project = ? AND team = ? AND status = 'pending'"
          )
          .get(team.project, team.name) as { count: number }
      ).count;
      if (athleteCount || pendingCount)
        return res.status(409).json({ message: '该队伍仍有启用的运动员或待审核申请，不能停用。' });
      db.prepare('UPDATE project_teams SET active = 0 WHERE id = ?').run(id);
      res.json({ message: '队伍已停用。' });
    }
  );

  app.post('/api/auth/register', async (req, res) => {
    try {
      if (consumeRateLimit(req, 'register', 30, 15 * 60 * 1000)) {
        return res.status(429).json({ message: '申请次数过多，请稍后再试。' });
      }
      const username = cleanString(req.body?.username).toLowerCase();
      const password = cleanString(req.body?.password);
      const displayName = cleanString(req.body?.displayName);
      const coachCategory = req.body?.coachCategory ?? null;
      const requestedRoleInput = cleanString(req.body?.role);
      const requestedRole =
        requestedRoleInput === 'athlete'
          ? 'ATL'
          : requestedRoleInput === 'coach'
            ? 'SCC'
            : requestedRoleInput;
      const project = cleanString(req.body?.project);
      const team = cleanString(req.body?.team);
      const createTeamInput = z.boolean().optional().safeParse(req.body?.createTeam);
      if (!createTeamInput.success) {
        return res.status(400).json({ message: '新增队伍参数无效。' });
      }
      const createTeam = createTeamInput.data === true;
      const newTeamName = z.string().trim().min(2).max(30).safeParse(req.body?.team);
      if (createTeam && (requestedRole !== 'SCC' || !newTeamName.success)) {
        return res.status(400).json({ message: '仅教练可新增队伍，队伍名称须为2—30个字符。' });
      }
      if (
        Object.hasOwn(req.body || {}, 'identityNumber') ||
        Object.hasOwn(req.body || {}, 'identity_number')
      ) {
        return res.status(400).json({ message: '注册申请包含不支持的字段。' });
      }
      const demographicInput = z
        .object({ gender: z.string().max(1), birthDate: z.string().max(10) })
        .safeParse(req.body);
      const fieldErrors = validateRegistrationDemographics(
        { gender: req.body?.gender, birthDate: req.body?.birthDate },
        beijingDate(new Date())
      );
      if (!demographicInput.success || Object.keys(fieldErrors).length) {
        return res
          .status(400)
          .json({
            message: Object.values(fieldErrors).join('；') || '请填写有效性别和出生日期',
            fieldErrors,
          });
      }
      const { gender, birthDate } = demographicInput.data;
      const nativePlace = cleanString(req.body?.nativePlace);
      const phone = cleanString(req.body?.phone).replace(/[\s-]/g, '');
      const errors: string[] = [];
      const [nativePlaceProvince = '', nativePlaceCity = '', ...nativePlaceRest] =
        nativePlace.split('/');

      if (!/^[a-z0-9_]{4,24}$/.test(username)) errors.push('账号须为4—24位字母、数字或下划线');
      if (
        password.length < 8 ||
        password.length > 72 ||
        !/[A-Za-z]/.test(password) ||
        !/\d/.test(password)
      ) {
        errors.push('密码须为8—72位，并同时包含字母和数字');
      }
      if (displayName.length < 2 || displayName.length > 20) errors.push('姓名须为2—20个字符');
      if (coachCategory !== null && (requestedRole !== 'SCC' || !isCoachCategory(coachCategory))) {
        errors.push('请选择有效的教练角色');
      }
      if (requestedRole !== 'ATL' && requestedRole !== 'SCC') errors.push('仅支持注册运动员或教练');
      if (!isProject(project)) errors.push('请选择有效的运动项目');
      const validTeam = db
        .prepare('SELECT id FROM project_teams WHERE project = ? AND name = ? AND active = 1')
        .get(project, team);
      if (!validTeam && !createTeam) errors.push('请选择该项目下的有效队伍');
      if (requestedRole === 'ATL') {
        if (
          nativePlaceRest.length ||
          !PROVINCE_CITIES[nativePlaceProvince]?.includes(nativePlaceCity)
        ) {
          errors.push('请选择有效且对应的籍贯省市');
        }
      }
      if (!/^1[3-9]\d{9}$/.test(phone)) errors.push('手机号须为11位大陆手机号');
      if (errors.length) return res.status(400).json({ message: errors.join('；') });

      // 已存在账号和已提交申请直接返回，避免重复请求占用密码计算容量。
      if (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) {
        return res.status(409).json({ message: '该账号已存在。' });
      }
      const initialRequest = db
        .prepare('SELECT status FROM registration_requests WHERE username = ?')
        .get(username) as { status: string } | undefined;
      if (initialRequest?.status === 'pending') {
        return res.status(409).json({ message: '该账号正在审核中。' });
      }
      if (initialRequest?.status === 'approved') {
        return res.status(409).json({ message: '该账号已通过审核，请直接登录。' });
      }
      const passwordHash = await passwords.hash(password);
      // 密码计算让出主线程后，重新检查账号、申请和队伍，避免并发申请覆盖已提交状态。
      if (
        !createTeam && !db
          .prepare('SELECT id FROM project_teams WHERE project = ? AND name = ? AND active = 1')
          .get(project, team)
      ) {
        return res.status(400).json({ message: '请选择该项目下的有效队伍。' });
      }
      if (createTeam && db.prepare(
        'SELECT id FROM project_teams WHERE project = ? AND name = ? AND active = 0'
      ).get(project, team)) {
        return res.status(400).json({ message: '该队伍已停用，请联系管理员。' });
      }
      const existingUser = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
      if (existingUser) return res.status(409).json({ message: '该账号已存在。' });
      const existingRequest = db
        .prepare('SELECT id, status FROM registration_requests WHERE username = ?')
        .get(username) as { id: number; status: string } | undefined;
      if (existingRequest?.status === 'pending')
        return res.status(409).json({ message: '该账号正在审核中。' });
      if (existingRequest?.status === 'approved')
        return res.status(409).json({ message: '该账号已通过审核，请直接登录。' });

      let registrationId: number;
      if (existingRequest?.status === 'rejected') {
        db.prepare(
          `
        UPDATE registration_requests SET password_hash = ?, display_name = ?, requested_role = ?, coach_category = ?,
          project = ?, team = ?, create_team = ?, gender = ?, birth_date = ?, native_place = ?, phone = ?, region = NULL, city = NULL, county = NULL, status = 'pending', reviewed_by = NULL,
          reviewed_at = NULL, created_at = CURRENT_TIMESTAMP WHERE id = ?
      `
        ).run(
          passwordHash,
          displayName,
          requestedRole,
          coachCategory,
          project,
          team,
          createTeam ? 1 : 0,
          gender,
          birthDate,
          nativePlace,
          phone,
          existingRequest.id
        );
        registrationId = existingRequest.id;
      } else {
        const insertResult = db
          .prepare(
            `
        INSERT INTO registration_requests (
          username, password_hash, display_name, requested_role, coach_category, project, team, create_team, gender, birth_date, native_place, phone
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
          )
          .run(
            username,
            passwordHash,
            displayName,
            requestedRole,
            coachCategory,
            project,
            team,
            createTeam ? 1 : 0,
            gender,
            birthDate,
            nativePlace,
            phone
          );
        registrationId = Number(insertResult.lastInsertRowid);
      }

      if (!registrationApprovalEnabled()) {
        const activation = activateRegistrationRequest(registrationId, null);
        if (activation.ok) {
          return res.status(201).json({
            message: requestedRole === 'ATL' ? '注册成功，可登录；入队归属待管理员核实。' : '注册成功，可登录。',
            status: 'approved',
          });
        }
        return res
          .status(activation.status)
          .json({ message: activation.message, status: 'pending' });
      }
      res.status(201).json({ message: '申请已提交，审核通过后即可登录。', status: 'pending' });
    } catch (error) {
      if (error instanceof PasswordPoolError) {
        res.setHeader('Retry-After', '1');
        return res.status(503).json({ message: '服务繁忙，请稍后重试。', code: 'SERVICE_BUSY' });
      }
      if (
        error instanceof Error &&
        'code' in error &&
        typeof error.code === 'string' &&
        error.code.startsWith('SQLITE_CONSTRAINT')
      ) {
        return res.status(409).json({ message: '该账号已存在或正在审核中。' });
      }
      logger.error('registration failed');
      return res.status(500).json({ message: '注册暂时不可用，请稍后重试。' });
    }
  });

  app.get('/api/auth/remembered', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const site = req.get('sec-fetch-site');
    if ((req.get('origin') && !sameOrigin(req)) || (site && site !== 'same-origin')) {
      return res.sendStatus(403);
    }
    res.json({ username: rememberedUser(req)?.username ?? null });
  });

  app.delete('/api/auth/remembered', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!sameOrigin(req)) return res.sendStatus(403);
    forgetLogin(req, res);
    res.json({ username: null });
  });

  app.post('/api/auth/remembered', limitPasswordLogin, (req, res) => {
    if (!sameOrigin(req)) return res.sendStatus(403);
    const input = rememberedInput.safeParse(req.body);
    const user = rememberedUser(req);
    if (!input.success || !user || input.data.username !== user.username) {
      return savedLoginExpired(res);
    }
    finishLogin(req, res, user, 'reuse');
  });

  app.use('/api/auth/remembered', (error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error);
    if (error instanceof SyntaxError) return res.status(400).json({ message: '登录参数无效。' });
    logger.error('remembered login failed');
    res.status(500).json({ message: LOGIN_ERROR_MESSAGES.SERVER_ERROR, code: 'SERVER_ERROR' });
  });

  app.post('/api/auth/login', limitPasswordLogin, async (req, res) => {
    try {
      const remember = rememberOption.safeParse(req.body?.rememberPassword);
      if (!remember.success) return res.status(400).json({ message: '记住密码选项无效。' });
      if (remember.data && !sameOrigin(req)) {
        return res.status(403).json({ message: '无法在当前页面记住密码，请取消勾选后登录。' });
      }
      const username = cleanString(req.body?.username).toLowerCase();
      const password = cleanString(req.body?.password);
      if (!username || !password) {
        return res.status(400).json({
          message: LOGIN_ERROR_MESSAGES.MISSING_CREDENTIALS,
          code: 'MISSING_CREDENTIALS',
        });
      }
      let row = db
        .prepare(
          'SELECT id, username, password_hash, display_name, role, athlete_id, session_version, active FROM users WHERE username = ?'
        )
        .get(username) as
        | {
            id: number;
            username: string;
            password_hash: string;
            display_name: string;
            role: Role;
            athlete_id: number | null;
            session_version: number;
            active: number;
          }
        | undefined;

      if (!row) {
        const request = db
          .prepare('SELECT status FROM registration_requests WHERE username = ?')
          .get(username) as { status: string } | undefined;
        if (request?.status === 'pending')
          return res.status(403).json({
            message: LOGIN_ERROR_MESSAGES.ACCOUNT_PENDING,
            code: 'ACCOUNT_PENDING',
          });
        if (request?.status === 'rejected')
          return res.status(403).json({
            message: LOGIN_ERROR_MESSAGES.ACCOUNT_REJECTED,
            code: 'ACCOUNT_REJECTED',
          });
      }
      if (row && typeof row.password_hash !== 'string') throw new Error('账户凭据无效');
      // 账号不存在与密码错误统一提示，避免泄露账号是否存在；停用状态只在密码校验通过后返回。
      if (!row || password.length > 72 || !(await passwords.compare(password, row.password_hash))) {
        return res.status(401).json({
          message: LOGIN_ERROR_MESSAGES.INVALID_CREDENTIALS,
          code: 'INVALID_CREDENTIALS',
        });
      }
      // 计算期间可能发生停用、改密或注销，签发前必须使用最新账号状态。
      const current = db
        .prepare(
          'SELECT id, username, password_hash, display_name, role, athlete_id, session_version, active FROM users WHERE id = ?'
        )
        .get(row.id) as typeof row | undefined;
      if (
        !current ||
        current.password_hash !== row.password_hash ||
        current.session_version !== row.session_version
      ) {
        return res
          .status(401)
          .json({ message: LOGIN_ERROR_MESSAGES.INVALID_CREDENTIALS, code: 'INVALID_CREDENTIALS' });
      }
      row = current;
      if (!row.active) {
        return res.status(403).json({
          message: LOGIN_ERROR_MESSAGES.ACCOUNT_DISABLED,
          code: 'ACCOUNT_DISABLED',
        });
      }

      const user: AuthUser = {
        id: row.id,
        username: row.username,
        displayName: row.display_name,
        role: row.role,
        athleteId: row.athlete_id,
        sessionVersion: row.session_version,
      };
      finishLogin(req, res, user, remember.data);
    } catch (error) {
      if (error instanceof PasswordPoolError) {
        res.setHeader('Retry-After', '1');
        return res.status(503).json({ message: '服务繁忙，请稍后重试。', code: 'SERVICE_BUSY' });
      }
      // 只记录固定诊断信息，避免异常携带密码或个人信息。
      logger.error('login failed');
      return res.status(500).json({
        message: LOGIN_ERROR_MESSAGES.SERVER_ERROR,
        code: 'SERVER_ERROR',
      });
    }
  });

  app.get('/api/me', requireAuth, (req, res) => {
    const user = userById(req.authUser!.id);
    if (!user) return res.status(404).json({ message: '账户不存在。' });
    res.json({ user: withCoachCategories(user) });
  });

  app.post('/api/auth/logout', requireAuth, (req, res) => {
    const userId = req.authUser!.id;
    db.prepare('UPDATE users SET session_version = session_version + 1 WHERE id = ?').run(userId);
    if (sameOrigin(req)) rotateLogin(req, res, req.authUser!, req.authUser!.sessionVersion + 1);
    db.prepare(
      'INSERT INTO audit_logs (user_id, action, entity_type, entity_id) VALUES (?, ?, ?, ?)'
    ).run(userId, 'LOGOUT', 'user', userId);
    res.json({ message: '已退出登录。' });
  });

  app.get('/api/preferences/current-project', requireAuth, (req, res) => {
    const projects = teamFilterProjects(req.authUser!);
    const row = db
      .prepare(
        `
      SELECT layout_json AS value FROM user_dashboard_preferences
      WHERE user_id = ? AND dashboard = 'app-context' AND project = '*' AND scope = 'current-project'
    `
      )
      .get(req.authUser!.id) as { value: string } | undefined;
    let project: Project | null = null;
    try {
      const saved = JSON.parse(row?.value || '{}') as { project?: unknown };
      if (isProject(saved.project) && projects.includes(saved.project))
        project = saved.project;
    } catch {
      /* 损坏偏好不影响进入系统 */
    }
    res.json({ project, projects });
  });

  app.put('/api/preferences/current-project', requireAuth, (req, res) => {
    const project = cleanString(req.body?.project);
    const projects = teamFilterProjects(req.authUser!);
    if (!isProject(project)) return res.status(400).json({ message: '项目参数无效。' });
    if (!projects.includes(project)) return res.status(403).json({ message: '无权选择该项目。' });
    db.prepare(
      `
      INSERT INTO user_dashboard_preferences (user_id, dashboard, project, scope, layout_json, updated_at)
      VALUES (?, 'app-context', '*', 'current-project', ?, CURRENT_TIMESTAMP)
      ON CONFLICT(user_id, dashboard, project, scope) DO UPDATE SET layout_json = excluded.layout_json, updated_at = CURRENT_TIMESTAMP
    `
    ).run(req.authUser!.id, JSON.stringify({ project }));
    res.json({ project });
  });

  app.put('/api/profile/name', requireAuth, (req, res) => {
    const { name, error } = validatePersonName(req.body?.name);
    if (error) return res.status(400).json({ message: error });
    const current = userById(req.authUser!.id);
    if (!current) return res.status(404).json({ message: '账户不存在。' });

    db.exec('BEGIN');
    try {
      db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(name, current.id);
      if (current.role === 'ATL' && current.athleteId) {
        db.prepare('UPDATE athletes SET name = ? WHERE id = ?').run(name, current.athleteId);
      }
      db.prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, detail) VALUES (?, ?, ?, ?, ?)'
      ).run(
        current.id,
        'UPDATE_OWN_NAME',
        'user',
        current.id,
        JSON.stringify({ from: current.displayName, to: name })
      );
      db.exec('COMMIT');
      res.json({ message: '姓名已修改。', user: { ...current, displayName: name } });
    } catch (renameError) {
      db.exec('ROLLBACK');
      const message =
        renameError instanceof Error && renameError.message.includes('UNIQUE')
          ? '该姓名已被其他运动员使用。'
          : '姓名修改失败。';
      res.status(409).json({ message });
    }
  });

  app.put('/api/users/:id/name', requireAuth, (req, res) => {
    const targetId = Number(req.params.id);
    const target = userById(targetId);
    if (!target) return res.status(404).json({ message: '账户不存在。' });
    const requester = req.authUser!;
    const canRename = canManageAccount(requester, target);
    if (!canRename) return res.status(403).json({ message: '当前账户没有修改该姓名的权限。' });
    const { name, error } = validatePersonName(req.body?.name);
    if (error) return res.status(400).json({ message: error });

    db.exec('BEGIN');
    try {
      db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(name, target.id);
      if (target.role === 'ATL' && target.athleteId) {
        db.prepare('UPDATE athletes SET name = ? WHERE id = ?').run(name, target.athleteId);
      }
      db.prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, detail) VALUES (?, ?, ?, ?, ?)'
      ).run(
        requester.id,
        'UPDATE_USER_NAME',
        'user',
        target.id,
        JSON.stringify({ from: target.displayName, to: name })
      );
      db.exec('COMMIT');
      res.json({ message: '姓名已修改。', displayName: name });
    } catch (renameError) {
      db.exec('ROLLBACK');
      const message =
        renameError instanceof Error && renameError.message.includes('UNIQUE')
          ? '该姓名已被其他运动员使用。'
          : '姓名修改失败。';
      res.status(409).json({ message });
    }
  });
}
