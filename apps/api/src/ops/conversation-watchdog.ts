import { Logger } from '@nestjs/common';

const WATCHDOG_INTERVAL_MS = 5 * 60 * 1000;
const WATCHDOG_START_DELAY_MS = 30 * 1000;
const WATCHDOG_TIMEOUT_MS = 270 * 1000;

type WatchdogResponse = {
  accepted?: boolean;
  healthBefore?: { overdueCount?: number; partialRecoveryDueCount?: number };
};

export function startOciConversationWatchdog(options: {
  port: number;
  deploymentTarget?: string;
  cronSecret?: string;
  fetchImpl?: typeof fetch;
  startDelayMs?: number;
  intervalMs?: number;
}): () => void {
  if (options.deploymentTarget !== 'oci') return () => {};

  const logger = new Logger('OciConversationWatchdog');
  if (!options.cronSecret?.trim()) {
    logger.error('CRON_SECRET is missing; the OCI conversation watchdog cannot start');
    return () => {};
  }

  const secret = options.cronSecret.trim();
  const endpoint = `http://127.0.0.1:${options.port}/api/webhooks/ghl/conversations/automatic-cycle`;
  const fetchImpl = options.fetchImpl ?? fetch;
  let running = false;
  let stopped = false;

  const tick = async (): Promise<void> => {
    if (running || stopped) return;
    running = true;
    try {
      const response = await fetchImpl(endpoint, {
        headers: { Authorization: `Bearer ${secret}` },
        signal: AbortSignal.timeout(WATCHDOG_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result = await response.json() as WatchdogResponse;
      if (result.accepted !== true) throw new Error('automatic-cycle was not accepted');
      logger.log(`Cycle completed: waiting_due=${result.healthBefore?.overdueCount ?? 0} partial_due=${result.healthBefore?.partialRecoveryDueCount ?? 0}`);
    } catch (error) {
      logger.error(`Cycle failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    } finally {
      running = false;
    }
  };

  const startTimer = setTimeout(() => { void tick(); }, options.startDelayMs ?? WATCHDOG_START_DELAY_MS);
  const intervalTimer = setInterval(() => { void tick(); }, options.intervalMs ?? WATCHDOG_INTERVAL_MS);
  startTimer.unref();
  intervalTimer.unref();

  return () => {
    stopped = true;
    clearTimeout(startTimer);
    clearInterval(intervalTimer);
  };
}
