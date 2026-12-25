import { once } from 'node:events';
import type { Server } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import bcrypt from 'bcryptjs';
import express from 'express';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { passwordPool } from '../core/password-pool.ts';
import { configureTrustedProxy } from '../core/trusted-proxy.ts';

const fixture = vi.hoisted(() => ({ db: null as DatabaseSync | null }));
vi.mock('../core/db.ts', () => ({
  upsertAthleteOrigin: vi.fn(),
  get db() {
    return fixture.db;
  },
}));

const phone = '13800000001';
const password = 'TestLogin932';
let server: Server;
let client = 0;

beforeAll(() => {
  vi.stubEnv('JWT_SECRET', 'sms-test-only-not-for-deployment');
});
afterEach(async () => {
  vi.useRealTimers();
  await new Promise<void>((done) => server.close(() => done()));
  fixture.db?.close();
});
afterAll(() => {
  vi.unstubAllEnvs();
});

async function setup({ linked = true, enabled = true } = {}) {
  const db = new DatabaseSync(':memory:');
  fixture.db = db;
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, password_hash TEXT,
      display_name TEXT, role TEXT, athlete_id INTEGER, active INTEGER DEFAULT 1,
      session_version INTEGER DEFAULT 1);
    CREATE TABLE login_phones (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      phone TEXT NOT NULL UNIQUE, verified_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE remembered_logins (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL
      REFERENCES users(id) ON DELETE CASCADE, session_version INTEGER NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE audit_logs (user_id INTEGER, action TEXT, entity_type TEXT, entity_id INTEGER, detail TEXT);
    CREATE TABLE coach_profiles (user_id INTEGER PRIMARY KEY, category TEXT);
    INSERT INTO coach_profiles VALUES (1, '体能教练');
  `);
  const addUser = db.prepare(
    'INSERT INTO users (id, username, password_hash, display_name, role) VALUES (?, ?, ?, ?, ?)'
  );
  const hash = bcrypt.hashSync(password, 4);
  addUser.run(1, 'test_coach', hash, '测试教练', 'SCC');
  // 另一个账号仅用手机号作为用户名，未验证也未绑定。
  addUser.run(2, '13800000002', hash, '测试运动员', 'ATL');
  if (linked) db.prepare('INSERT INTO login_phones(user_id, phone) VALUES (1, ?)').run(phone);

  const send = vi.fn<(phone: string, code: string) => Promise<void>>().mockResolvedValue(undefined);
  const { registerAuthRoutes } = await import('./auth-routes.ts');
  const app = express();
  configureTrustedProxy(app);
  app.use(express.json());
  registerAuthRoutes(app, passwordPool, enabled ? send : null);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('测试端口不可用');
  const origin = `http://127.0.0.1:${address.port}`;
  const ip = `192.0.2.${++client}`;

  async function request(
    path: string,
    body?: object,
    token?: string,
    method = body ? 'POST' : 'GET'
  ) {
    const response = await fetch(`${origin}/api/${path}`, {
      method,
      headers: {
        origin,
        'content-type': 'application/json',
        'x-forwarded-for': ip,
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }
  async function passwordToken(username = 'test_coach') {
    const result = await request('auth/login', { username, password });
    expect(result.status).toBe(200);
    return (result.body as { token: string }).token;
  }
  const login = (code: string) => request('auth/sms/login', { phone, code });
  const sendLogin = () => request('auth/sms/send', { phone, purpose: 'login' });
  async function issue(token?: string) {
    const purpose = token ? 'bind' : 'login';
    const result = await request('auth/sms/send', { phone, purpose }, token);
    expect(result.status).toBe(200);
    expect(send).toHaveBeenCalledWith(phone, expect.stringMatching(/^\d{6}$/));
    const code = send.mock.calls[0][1];
    expect(JSON.stringify(result.body)).not.toContain(code);
    return code;
  }
  return { db, request, passwordToken, send, sendLogin, issue, login };
}

describe('短信验证码登录', () => {
  it('拒绝跨站发码并校验手机号及用途，服务商收不到无效请求', async () => {
    const { send, request } = await setup();
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('缺少测试端口');
    const response = await fetch(`http://127.0.0.1:${address.port}/api/auth/sms/send`, {
      method: 'POST',
      headers: { origin: 'https://other.invalid', 'content-type': 'application/json' },
      body: JSON.stringify({ phone, purpose: 'login' }),
    });
    expect(response.status).toBe(403);
    expect((await request('auth/sms/send', { phone: '    ', purpose: 'login' })).status).toBe(400);
    expect((await request('auth/sms/send', { phone, purpose: 'other' })).status).toBe(400);
    expect(
      (await request('auth/sms/send', { phone, purpose: 'login', code: '123456' })).status
    ).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });

  it('发送异常不泄露请求内容，不接受该验证码，稍后可重新申请', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { send, sendLogin, login } = await setup();
    send.mockRejectedValueOnce(new Error('private-provider-error'));
    const failure = await sendLogin();
    expect(failure.status).toBe(503);
    expect(JSON.stringify(failure.body)).not.toContain('private-provider-error');
    expect((await login(send.mock.calls[0][1])).status).toBe(401);
    vi.setSystemTime(Date.now() + 61_000);
    expect((await sendLogin()).status).toBe(200);
    expect((await login(send.mock.calls[1][1])).status).toBe(200);
  });

  it('未配置短信时明确停用，原密码仍能登录', async () => {
    const { request, passwordToken, sendLogin, login } = await setup({ enabled: false });
    expect((await request('auth/sms/status')).body).toMatchObject({ enabled: false });
    expect((await sendLogin()).status).toBe(503);
    expect((await login('123456')).status).toBe(503);
    expect(await passwordToken()).toBeTruthy();
  });

  it('手机号形式的用户名不算已验证绑定，发码响应不披露绑定状态', async () => {
    const { request, sendLogin, send } = await setup();
    const unbound = await request('auth/sms/send', { phone: '13800000002', purpose: 'login' });
    expect(unbound.status).toBe(200);
    expect(send).not.toHaveBeenCalled();
    expect(await sendLogin()).toEqual(unbound);
    expect(send).toHaveBeenCalledOnce();
    const result = await request('auth/sms/login', { phone: '13800000002', code: '123456' });
    expect(result.status).toBe(401);
  });

  it('首次验证预设号码成功后才标记验证时间', async () => {
    const { db, issue, login } = await setup();
    db.exec('UPDATE login_phones SET verified_at=NULL');
    const code = await issue();
    expect((await login('000000')).status).toBe(401);
    const query = db.prepare('SELECT verified_at FROM login_phones WHERE user_id=1');
    expect(query.get()?.verified_at).toBeNull();
    expect((await login(code)).status).toBe(200);
    expect(query.get()?.verified_at).toEqual(expect.any(String));
  });

  it('验证码仅可兑换一次，签发的会话保留教练身份和权限', async () => {
    const { issue, login, request } = await setup();
    const code = await issue();
    const result = await login(code);
    expect(result.status).toBe(200);
    const { token } = result.body as { token: string };
    const me = await request('me', undefined, token);
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({
      user: { username: 'test_coach', role: 'SCC', coachCategories: ['体能教练'] },
    });
    expect((await login(code)).status).toBe(401);
  });

  it('限制一分钟内重复发送，五分钟后拒绝旧验证码', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { issue, sendLogin, login, send } = await setup();
    const code = await issue();
    expect((await sendLogin()).status).toBe(429);
    expect(send).toHaveBeenCalledOnce();
    vi.setSystemTime(Date.now() + 301_000);
    expect((await login(code)).status).toBe(401);
    expect((await sendLogin()).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('连续输错五次后，正确验证码也不能再次使用', async () => {
    const { issue, login } = await setup();
    const code = await issue();
    const wrong = code === '111111' ? '222222' : '111111';
    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await login(wrong)).status).toBe(401);
    }
    expect((await login(code)).status).toBe(401);
  });

  it.each([
    ['停用', 'UPDATE users SET active = 0 WHERE id = 1'],
    ['重置会话', 'UPDATE users SET session_version = session_version + 1 WHERE id = 1'],
    ['解除绑定', 'DELETE FROM login_phones'],
  ])('发送后%s不能再凭旧码登录', async (_, sql) => {
    const { db, issue, login } = await setup();
    const code = await issue();
    db.exec(sql);
    expect((await login(code)).status).toBe(401);
  });
});

describe('登录手机号绑定', () => {
  it('完整流程允许验证绑定、退出、验证码重新登录，解绑后不能再登录', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { request, issue, passwordToken, login, sendLogin, send } = await setup({
      linked: false,
    });
    const token = await passwordToken();
    const code = await issue(token);
    expect(
      (await request('auth/login-phone', { phone, code, currentPassword: password }, token)).status
    ).toBe(200);
    expect((await request('auth/logout', {}, token)).status).toBe(200);
    vi.setSystemTime(Date.now() + 61_000);
    expect((await sendLogin()).status).toBe(200);
    const loggedIn = await login(send.mock.calls[1][1]);
    expect(loggedIn.status).toBe(200);
    const next = (loggedIn.body as { token: string }).token;
    expect(
      (await request('auth/login-phone', { currentPassword: password }, next, 'DELETE')).status
    ).toBe(200);
    vi.setSystemTime(Date.now() + 61_000);
    expect((await sendLogin()).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('同一手机号不能覆盖另一账号的绑定关系', async () => {
    const { request, issue, passwordToken, db } = await setup();
    const other = await passwordToken('13800000002');
    const code = await issue(other);
    const result = await request(
      'auth/login-phone',
      { phone, code, currentPassword: password },
      other
    );
    expect(result.status).toBe(409);
    expect(db.prepare('SELECT user_id FROM login_phones WHERE phone=?').get(phone)).toEqual({
      user_id: 1,
    });
  });

  it('未登录不能发绑定码，密码不正确不能绑定', async () => {
    const { request, issue, send, passwordToken } = await setup({ linked: false });
    const anonymous = await request('auth/sms/send', { phone, purpose: 'bind' });
    expect(anonymous.status).toBe(401);
    expect(send).not.toHaveBeenCalled();
    const token = await passwordToken();
    const code = await issue(token);
    const wrong = await request(
      'auth/login-phone',
      { phone, code, currentPassword: 'wrong' },
      token
    );
    expect(wrong.status).toBe(401);
    expect((await request('auth/login-phone', undefined, token)).body).toMatchObject({
      maskedPhone: null,
    });
  });

  it('绑定码不能用于登录或转交其他账号绑定', async () => {
    const { request, issue, passwordToken, login } = await setup({ linked: false });
    const code = await issue(await passwordToken());
    expect((await login(code)).status).toBe(401);
    const other = await passwordToken('13800000002');
    const result = await request(
      'auth/login-phone',
      { phone, code, currentPassword: password },
      other
    );
    expect(result.status).toBe(401);
  });

  it('验证当前密码和绑定码后仅显示脱敏号码，解绑同样校验密码', async () => {
    const { request, issue, passwordToken } = await setup({ linked: false });
    const token = await passwordToken();
    const code = await issue(token);
    const bound = await request(
      'auth/login-phone',
      { phone, code, currentPassword: password },
      token
    );
    expect(bound.status).toBe(200);
    expect(bound.body).toMatchObject({ maskedPhone: '138****0001' });
    const status = await request('auth/login-phone', undefined, token);
    expect(status.body).toEqual({ enabled: true, maskedPhone: '138****0001' });
    const unbind = (currentPassword: string) =>
      request('auth/login-phone', { currentPassword }, token, 'DELETE');
    expect((await unbind('wrong')).status).toBe(401);
    expect((await unbind(password)).status).toBe(200);
    expect((await request('auth/login-phone', undefined, token)).body).toMatchObject({
      maskedPhone: null,
    });
  });
});
