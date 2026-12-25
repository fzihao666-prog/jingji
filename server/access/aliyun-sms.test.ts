import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { aliyunSmsSender } from './aliyun-sms.ts';

const Sms = createRequire(import.meta.url)(
  '@alicloud/dysmsapi20170525'
) as typeof import('@alicloud/dysmsapi20170525');

const config = {
  ALIBABA_CLOUD_ACCESS_KEY_ID: 'test-only-fake-id',
  ALIBABA_CLOUD_ACCESS_KEY_SECRET: 'test-only-fake-secret',
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('阿里云短信登录模板', () => {
  it('配置不完整时禁用，显式关闭时不使用系统的其他阿里云凭据', () => {
    expect(aliyunSmsSender({ ALIBABA_CLOUD_ACCESS_KEY_ID: 'test-only' })).toBeNull();
    vi.stubEnv('JINGJI_SMS_ENABLED', '0');
    expect(aliyunSmsSender()).toBeNull();
  });

  it('按登录模板传递 code、time，关闭自动重试', async () => {
    vi.stubEnv('JINGJI_SMS_SIGN_NAME', '');
    vi.stubEnv('JINGJI_SMS_TEMPLATE_CODE', '');
    const send = vi
      .spyOn(Sms.default.prototype, 'sendSmsWithOptions')
      .mockResolvedValue(new Sms.SendSmsResponse({ body: { code: 'OK' } }));
    await aliyunSmsSender(config)!('13800000001', '123456');
    expect(send).toHaveBeenCalledOnce();
    const [request, runtime] = send.mock.calls[0];
    expect(request).toMatchObject({
      phoneNumbers: '13800000001',
      signName: '北京冠蒂本体育科技',
      templateCode: 'SMS_512810003',
    });
    expect(JSON.parse(request.templateParam!)).toEqual({ code: '123456', time: '5' });
    expect(runtime).toMatchObject({ autoretry: false, maxAttempts: 1 });
  });

  it('业务拒绝不能当作发送成功，也不回显接口原文', async () => {
    vi.spyOn(Sms.default.prototype, 'sendSmsWithOptions').mockResolvedValue(
      new Sms.SendSmsResponse({ body: { code: 'DENIED', message: 'detail' } })
    );
    await expect(aliyunSmsSender(config)!('13800000001', '123456')).rejects.toThrow(
      '短信服务未受理请求'
    );
  });
});
