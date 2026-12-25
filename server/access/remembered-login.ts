import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../core/db.ts';
import type { AuthUser } from '../core/shared-server.ts';

const cookieName = 'jingji_remember';
const cookieOptions = {
  path: '/api/auth',
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
} as const;
const lifetime = 30 * 24 * 60 * 60 * 1000;
const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

// 仅同源网页可使用持久凭据。普通密码登录和小程序仍走原有认证流程。
export function sameOrigin(req: Request) {
  return req.get('origin') === `${req.protocol}://${req.get('host')}`;
}

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function cookieHash(req: Request) {
  const pair = req.headers.cookie
    ?.split(';')
    .find((item) => item.trimStart().startsWith(`${cookieName}=`));
  if (!pair) return null;
  const token = tokenSchema.safeParse(pair.trim().slice(cookieName.length + 1));
  return token.success ? digest(token.data) : null;
}

export function rememberedUser(req: Request) {
  const hash = cookieHash(req);
  if (!hash) return null;
  return db
    .prepare(
      `
    SELECT u.id, u.username, u.display_name AS displayName, u.role,
           u.athlete_id AS athleteId, u.session_version AS sessionVersion
    FROM remembered_logins AS r JOIN users AS u ON u.id = r.user_id
    WHERE r.token_hash = ? AND r.expires_at > ? AND u.active = 1
      AND r.session_version = u.session_version
  `
    )
    .get(hash, Date.now()) as AuthUser | undefined;
}

export function forgetLogin(req: Request, res: Response) {
  const hash = cookieHash(req);
  if (hash) db.prepare('DELETE FROM remembered_logins WHERE token_hash = ?').run(hash);
  res.clearCookie(cookieName, cookieOptions);
}

export function saveLogin(req: Request, res: Response, user: AuthUser) {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare('DELETE FROM remembered_logins WHERE token_hash = ? OR expires_at <= ?').run(
    cookieHash(req),
    now
  );
  db.prepare(
    `
    INSERT INTO remembered_logins (token_hash, user_id, session_version, expires_at)
    VALUES (?, ?, ?, ?)
  `
  ).run(digest(token), user.id, user.sessionVersion, now + lifetime);
  res.cookie(cookieName, token, { ...cookieOptions, maxAge: lifetime });
}

// 快捷登录与主动退出均轮换凭据，不延长首次保存的有效期。只有本次退出的
// 同一浏览器、同一账号和旧会话版本能跟随版本更新，改密、重置或停用不会续期。
export function rotateLogin(
  req: Request,
  res: Response,
  user: AuthUser,
  nextVersion = user.sessionVersion
) {
  const hash = cookieHash(req);
  if (!hash) return false;
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const row = db
    .prepare(
      `
    UPDATE remembered_logins SET token_hash = ?, session_version = ?
    WHERE token_hash = ? AND user_id = ? AND session_version = ? AND expires_at > ?
      AND EXISTS (SELECT 1 FROM users WHERE id = ? AND active = 1 AND session_version = ?)
    RETURNING expires_at
  `
    )
    .get(digest(token), nextVersion, hash, user.id, user.sessionVersion, now, user.id, nextVersion);
  if (!row) return false;
  res.cookie(cookieName, token, { ...cookieOptions, maxAge: Number(row.expires_at) - now });
  return true;
}
