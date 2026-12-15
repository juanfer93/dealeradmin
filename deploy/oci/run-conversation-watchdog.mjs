const secret = process.env.CRON_SECRET;
if (!secret) {
  throw new Error('CRON_SECRET is required for the conversation watchdog');
}

const baseUrl = process.env.DEALERADMIN_CRON_BASE_URL ?? 'http://127.0.0.1:3001';
const endpoint = new URL('/api/webhooks/ghl/conversations/automatic-cycle', baseUrl);
const response = await fetch(endpoint, {
  headers: { Authorization: `Bearer ${secret}` },
  signal: AbortSignal.timeout(270_000),
});

if (!response.ok) {
  throw new Error(`Conversation watchdog HTTP ${response.status}`);
}

const result = await response.json();
if (result.accepted !== true) {
  throw new Error(`Conversation watchdog did not finish: ${JSON.stringify({
    skipped: result.release?.skipped ?? 0,
    remainingDue: result.release?.remainingDue ?? 0,
    guardError: result.release?.guardError ?? null,
    queuedFailed: result.queuedBackup?.failed ?? 0,
  })}`);
}

console.log(JSON.stringify({
  accepted: true,
  triggered: result.triggered === true,
  waitingWindowOverdueBefore: result.healthBefore?.overdueCount ?? 0,
  partialRecoveryDueBefore: result.healthBefore?.partialRecoveryDueCount ?? 0,
  waitingWindowOverdueAfter: result.healthAfter?.overdueCount ?? 0,
  partialRecoveryDueAfter: result.healthAfter?.partialRecoveryDueCount ?? 0,
}));
