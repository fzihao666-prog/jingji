import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseEnv } from 'node:util';
import { $OpenApiUtil } from '@alicloud/openapi-core';
import { RetryOptions, RuntimeOptions } from '@darabonba/typescript';
import { z } from 'zod';

// 短信 SDK 以 CommonJS 暴露 default 类，显式加载以统一 Node 和测试环境的导出形态。
const Sms = createRequire(import.meta.url)(
  '@alicloud/dysmsapi20170525'
) as typeof import('@alicloud/dysmsapi20170525');

export type SmsSender = (phone: string, code: string) => Promise<void>;
export const validityMinutes = 5;

const credentials = z.object({
  ALIBABA_CLOUD_ACCESS_KEY_ID: z.string().trim().min(1).max(128),
  ALIBABA_CLOUD_ACCESS_KEY_SECRET: z.string().trim().min(1).max(256),
});

// 仅显式启用的后端环境或本项目独立配置可以发短信，避免误用机器上的其他云凭据。
function readConfig() {
  if (process.env.JINGJI_SMS_ENABLED === '1') return process.env;
  if (process.env.JINGJI_SMS_ENABLED === '0') return null;
  try {
    return parseEnv(readFileSync('.env.sms.local', 'utf8'));
  } catch {
    return null;
  }
}

export function aliyunSmsSender(config = readConfig()): SmsSender | null {
  const parsed = credentials.safeParse(config);
  if (!parsed.success) return null;
  const signName = process.env.JINGJI_SMS_SIGN_NAME?.trim() || '北京冠蒂本体育科技';
  const templateCode = process.env.JINGJI_SMS_TEMPLATE_CODE?.trim() || 'SMS_512810003';
  return async (phone, code) => {
    const client = new Sms.default(
      new $OpenApiUtil.Config({
        accessKeyId: parsed.data.ALIBABA_CLOUD_ACCESS_KEY_ID,
        accessKeySecret: parsed.data.ALIBABA_CLOUD_ACCESS_KEY_SECRET,
        endpoint: 'dysmsapi.aliyuncs.com',
        regionId: 'cn-hangzhou',
        retryOptions: new RetryOptions({ retryable: false }),
      })
    );
    const request = new Sms.SendSmsRequest({
      phoneNumbers: phone,
      signName,
      templateCode,
      templateParam: JSON.stringify({ code, time: String(validityMinutes) }),
    });
    const response = await client.sendSmsWithOptions(
      request,
      new RuntimeOptions({
        connectTimeout: 3000,
        readTimeout: 8000,
        autoretry: false,
        maxAttempts: 1,
      })
    );
    if (response.body?.code !== 'OK') throw new Error('短信服务未受理请求');
  };
}
