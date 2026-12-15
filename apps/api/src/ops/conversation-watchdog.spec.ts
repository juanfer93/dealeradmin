import { afterEach, describe, expect, it, vi } from 'vitest';
import { startOciConversationWatchdog } from './conversation-watchdog';

afterEach(() => {
  vi.useRealTimers();
});

describe('OCI conversation watchdog', () => {
  it('runs the due cycle on startup and every five minutes only on OCI', async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ accepted: true, healthBefore: { overdueCount: 1, partialRecoveryDueCount: 1 } }),
    });

    const stop = startOciConversationWatchdog({
      port: 3001,
      deploymentTarget: 'oci',
      cronSecret: 'test-secret',
      fetchImpl: fetchImpl as never,
    });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(
      'http://127.0.0.1:3001/api/webhooks/ghl/conversations/automatic-cycle',
      expect.objectContaining({ headers: { Authorization: 'Bearer test-secret' } }),
    );
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 30_000);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    stop();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('does not schedule the production cycle outside OCI', async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn();
    startOciConversationWatchdog({ port: 3001, deploymentTarget: 'local', cronSecret: 'test-secret', fetchImpl: fetchImpl as never });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
