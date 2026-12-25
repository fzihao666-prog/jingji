import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { AuthUser } from '../core/shared-server.ts';
import { validityMinutes, type SmsSender } from './aliyun-sms.ts';

type Purpose = 'login' | 'bind';
export const resendSeconds = 60;
const hour = 3600_000;

type Challenge = {
  digest: Buffer;
  expiresAt: number;
  attemptsLeft: number;
  ready: boolean;
};

// 竞迹本地服务为单进程。验证码仅在内存中保存带随机密钥的摘要，重启即失效。
export class SmsCodes {
  private readonly secret = randomBytes(32);
  private readonly challenges = new Map<string, Challenge>();
  private readonly sends = new Map<string, number[]>();

  private digest(key: string, user: AuthUser, code: string) {
    return createHmac('sha256', this.secret)
      .update(`${key}:${user.id}:${user.sessionVersion}:${code}`)
      .digest();
  }

  // 在调用短信服务之前占用名额。对未绑定号码也执行同一频控，避免通过倒计时探测账号。
  reserve(phone: string) {
    const now = Date.now();
    for (const [key, challenge] of this.challenges) {
      if (challenge.expiresAt <= now) this.challenges.delete(key);
    }
    for (const [key, visits] of this.sends) {
      if (visits[visits.length - 1] + hour <= now) this.sends.delete(key);
    }
    const recent = (this.sends.get(phone) ?? []).filter((time) => now - time < hour);
    const waitUntil = Math.max(
      recent.length ? recent[recent.length - 1] + resendSeconds * 1000 : 0,
      recent.length >= 5 ? recent[0] + hour : 0
    );
    if (waitUntil > now) return Math.ceil((waitUntil - now) / 1000);
    this.sends.set(phone, [...recent, now]);
    return 0;
  }

  async issue(phone: string, purpose: Purpose, user: AuthUser, send: SmsSender) {
    const key = `${purpose}:${phone}`;
    const code = String(randomInt(100000, 1000000));
    const challenge = {
      digest: this.digest(key, user, code),
      expiresAt: Date.now() + validityMinutes * 60_000,
      attemptsLeft: 5,
      ready: false,
    };
    this.challenges.set(key, challenge);
    try {
      await send(phone, code);
      challenge.ready = true;
    } catch {
      if (this.challenges.get(key) === challenge) this.challenges.delete(key);
      // SDK 异常可能携带完整请求参数，禁止向客户端或日志透传。
      throw new Error('短信发送失败');
    }
  }

  consume(phone: string, purpose: Purpose, user: AuthUser, code: string) {
    const key = `${purpose}:${phone}`;
    const item = this.challenges.get(key);
    if (!item?.ready || item.expiresAt <= Date.now()) return false;
    const valid = timingSafeEqual(item.digest, this.digest(key, user, code));
    item.attemptsLeft--;
    if (valid || item.attemptsLeft <= 0) this.challenges.delete(key);
    return valid;
  }

  revoke(phone: string) {
    this.challenges.delete(`bind:${phone}`);
    this.challenges.delete(`login:${phone}`);
  }
}
