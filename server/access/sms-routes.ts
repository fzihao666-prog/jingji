import type { Express, NextFunction, Request, Response, RequestHandler } from 'express';
import { z } from 'zod';
import { consumeRateLimit, requireAuth } from '../core/auth.ts';
import { db } from '../core/db.ts';
import { logger } from '../core/logger.ts';
import type { passwordPool } from '../core/password-pool.ts';
import type { AuthUser } from '../core/shared-server.ts';
import { aliyunSmsSender, type SmsSender } from './aliyun-sms.ts';
import { rememberedUser, sameOrigin } from './remembered-login.ts';
import { SmsCodes, resendSeconds } from './sms-codes.ts';

const phoneSchema = z
  .string()
  .trim()
  .regex(/^1[3-9]\d{9}$/);
const codeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/);
const currentPassword = z.string().min(1).max(72);
const sendInput = z.strictObject({ phone: phoneSchema, purpose: z.enum(['login', 'bind']) });
const loginInput = z.strictObject({ phone: phoneSchema, code: codeSchema });
const bindInput = loginInput.extend({ currentPassword });
const unbindInput = z.strictObject({ currentPassword });

function loginUser(phone: string) {
  return db
    .prepare(
      `
    SELECT u.id, u.username, u.display_name AS displayName, u.role,
           u.athlete_id AS athleteId, u.session_version AS sessionVersion
    FROM login_phones p JOIN users u ON u.id = p.user_id
    WHERE p.phone = ? AND u.active = 1
  `
    )
    .get(phone) as AuthUser | undefined;
}

function boundPhone(userId: number) {
  return db.prepare('SELECT phone FROM login_phones WHERE user_id = ?').get(userId)?.phone as
    string | undefined;
}

function mask(phone: string) {
  return phone.slice(0, 3) + '****' + phone.slice(-4);
}

function unavailable(res: Response) {
  return res.status(503).json({ message: '短信服务暂未配置，请使用密码登录。' });
}

function invalidCode(res: Response) {
  return res.status(401).json({ message: '验证码错误或已失效，请重新获取。' });
}

function limited(res: Response, seconds: number) {
  res.setHeader('Retry-After', String(seconds));
  return res.status(429).json({ message: '操作过于频繁，请稍后重试。', retryAfter: seconds });
}

type LoginHandler = (req: Request, res: Response, user: AuthUser, remember?: boolean) => void;

export function registerSmsRoutes(
  app: Express,
  passwords: Pick<typeof passwordPool, 'compare'>,
  limitLogin: RequestHandler,
  finishLogin: LoginHandler,
  sender?: SmsSender | null
) {
  const codes = new SmsCodes();
  const getSender = () => (sender === undefined ? aliyunSmsSender() : sender);
  const paths = ['/api/auth/sms', '/api/auth/login-phone'];

  app.use(paths, (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET' && !sameOrigin(req)) {
      return res.status(403).json({ message: '请从竞迹页面发起请求。' });
    }
    next();
  });

  app.get('/api/auth/sms/status', (_req, res) => {
    res.json({ enabled: !!getSender() });
  });

  app.get('/api/auth/login-phone', requireAuth, (req, res) => {
    const phone = boundPhone(req.authUser!.id);
    res.json({ enabled: !!getSender(), maskedPhone: phone ? mask(phone) : null });
  });

  app.post(
    '/api/auth/sms/send',
    (req, res, next) => {
      if (req.body?.purpose === 'bind') return requireAuth(req, res, next);
      next();
    },
    async (req, res) => {
      const send = getSender();
      if (!send) return unavailable(res);
      const parsed = sendInput.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: '请填写正确的大陆手机号。' });
      const { phone, purpose } = parsed.data;
      if (consumeRateLimit(req, 'sms-send', 15, 15 * 60_000)) return limited(res, 900);
      if (purpose === 'bind' && boundPhone(req.authUser!.id)) {
        return res.status(409).json({ message: '请先解绑原登录手机号。' });
      }
      const wait = codes.reserve(phone);
      if (wait) return limited(res, wait);
      const user = purpose === 'bind' ? req.authUser : loginUser(phone);
      if (user) {
        try {
          await codes.issue(phone, purpose, user, send);
        } catch {
          logger.warn('登录短信发送失败');
          return res
            .status(503)
            .json({ message: '暂时无法发送验证码，请稍后重试或使用密码登录。' });
        }
      }
      res.json({
        message:
          purpose === 'bind'
            ? '验证码已发送，5 分钟内有效。'
            : '如手机号已绑定，请查收短信验证码。',
        retryAfter: resendSeconds,
      });
    }
  );

  app.post('/api/auth/sms/login', limitLogin, (req, res) => {
    if (!getSender()) return unavailable(res);
    const parsed = loginInput.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: '请填写手机号和 6 位验证码。' });
    const { phone, code } = parsed.data;
    const user = loginUser(phone);
    if (!user || !codes.consume(phone, 'login', user, code)) return invalidCode(res);
    // 管理员预设的登录号码在本人首次成功验证前没有验证时间。
    db.prepare(
      'UPDATE login_phones SET verified_at = CURRENT_TIMESTAMP WHERE user_id = ? AND phone = ? AND verified_at IS NULL'
    ).run(user.id, phone);
    // 短信登录不新建密码记忆。切换账号时撤销本浏览器上一个账号的快捷登录。
    const saved = rememberedUser(req);
    finishLogin(req, res, user, saved && saved.id !== user.id ? false : undefined);
  });

  async function checkPassword(req: Request, res: Response, password: string) {
    const user = req.authUser!;
    if (consumeRateLimit(req, 'login-phone-password', 8, 15 * 60_000)) {
      limited(res, 900);
      return false;
    }
    const lookup = db.prepare(
      'SELECT password_hash FROM users WHERE id=? AND active=1 AND session_version=?'
    );
    const hash = lookup.get(user.id, user.sessionVersion)?.password_hash;
    if (typeof hash !== 'string' || !(await passwords.compare(password, hash))) {
      res.status(401).json({ message: '当前密码不正确。' });
      return false;
    }
    if (lookup.get(user.id, user.sessionVersion)?.password_hash !== hash) {
      res.status(401).json({ message: '登录状态已失效，请重新登录。', code: 'SESSION_EXPIRED' });
      return false;
    }
    return true;
  }

  app.post('/api/auth/login-phone', requireAuth, async (req, res) => {
    if (!getSender()) return unavailable(res);
    const parsed = bindInput.safeParse(req.body);
    if (!parsed.success)
      return res.status(400).json({ message: '请填写手机号、6 位验证码和当前密码。' });
    const { phone, code, currentPassword } = parsed.data;
    if (!(await checkPassword(req, res, currentPassword))) return;
    const user = req.authUser!;
    if (!codes.consume(phone, 'bind', user, code)) return invalidCode(res);
    const result = db
      .prepare('INSERT INTO login_phones (user_id, phone) VALUES (?, ?) ON CONFLICT DO NOTHING')
      .run(user.id, phone);
    if (!result.changes)
      return res.status(409).json({ message: '账号或手机号已有绑定，请先解除原绑定。' });
    res.json({ message: '登录手机号已绑定。', maskedPhone: mask(phone) });
  });

  app.delete('/api/auth/login-phone', requireAuth, async (req, res) => {
    const parsed = unbindInput.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: '请输入当前密码。' });
    if (!(await checkPassword(req, res, parsed.data.currentPassword))) return;
    const row = db
      .prepare('DELETE FROM login_phones WHERE user_id = ? RETURNING phone')
      .get(req.authUser!.id);
    if (row) codes.revoke(String(row.phone));
    res.json({ message: '已解除手机号绑定。' });
  });

  app.use(paths, (error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error);
    if (error instanceof SyntaxError) return res.status(400).json({ message: '请求参数无效。' });
    logger.error('短信认证操作失败');
    res.status(503).json({ message: '暂时无法完成短信认证，请稍后重试。' });
  });
}
