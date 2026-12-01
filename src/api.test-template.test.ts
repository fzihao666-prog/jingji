import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('模板读取和保存等待超时后返回可恢复的请求错误', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('localStorage', { getItem: () => 'synthetic-token' });
  vi.stubGlobal('fetch', (_url: string, options: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true });
    })
  );

  const controller = new AbortController();
  const read = expect(api.testTemplatePreview('ROWING', '虚构队伍', controller.signal))
    .rejects.toMatchObject({ timedOut: true });
  const save = expect(api.saveNamedTestTemplate('ROWING', '虚构队伍', '虚构模板', [{ code: 'squat_kg' }]))
    .rejects.toMatchObject({ timedOut: true });
  await vi.advanceTimersByTimeAsync(15_000);
  await Promise.all([read, save]);
  expect(controller.signal.aborted).toBe(false);
});
