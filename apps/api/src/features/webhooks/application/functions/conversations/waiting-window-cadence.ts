import type { ConversationSnapshot } from './conversation-webhook.types';
import { WAITING_WINDOW_MAX_ATTEMPTS, WAITING_WINDOW_RETRY_INTERVAL_MS } from './conversation-webhook.config';

export const INCOMPLETE_WAITING_WINDOW_INTERVAL_MS = 30 * 60 * 1000;
export const INCOMPLETE_WAITING_WINDOW_MAX_ATTEMPTS = 4;
export const INCOMPLETE_WAITING_WINDOW_DURATION_MS = INCOMPLETE_WAITING_WINDOW_INTERVAL_MS * INCOMPLETE_WAITING_WINDOW_MAX_ATTEMPTS;

const hasText = (value: unknown): boolean => typeof value === 'string' && value.trim().length > 0;

/** Documents and banking evidence can arrive later; they do not slow a fully qualified handoff. */
export function hasCompleteHandoffDetails(snapshot: ConversationSnapshot): boolean {
  return hasText(snapshot.real_name)
    && snapshot.whatsapp_name_stated !== false
    && hasText(snapshot.phone)
    && hasText(snapshot.vehicle_type)
    && hasText(snapshot.down_payment)
    && hasText(snapshot.purchase_timeline);
}

export function waitingWindowCadence(snapshot: ConversationSnapshot): { intervalMs: number; maxAttempts: number } {
  return hasCompleteHandoffDetails(snapshot)
    ? { intervalMs: WAITING_WINDOW_RETRY_INTERVAL_MS, maxAttempts: WAITING_WINDOW_MAX_ATTEMPTS }
    : { intervalMs: INCOMPLETE_WAITING_WINDOW_INTERVAL_MS, maxAttempts: INCOMPLETE_WAITING_WINDOW_MAX_ATTEMPTS };
}

export function nextWaitingWindowAttemptAt(snapshot: ConversationSnapshot, now: Date, startedAt?: string | Date | null): string {
  const cadence = waitingWindowCadence(snapshot);
  if (hasCompleteHandoffDetails(snapshot)) return new Date(now.getTime() + cadence.intervalMs).toISOString();
  const parsedStart = startedAt ? new Date(startedAt).getTime() : Number.NaN;
  const start = Number.isFinite(parsedStart) ? parsedStart : now.getTime();
  const elapsed = Math.max(0, now.getTime() - start);
  const slot = Math.min(Math.floor(elapsed / cadence.intervalMs) + 1, cadence.maxAttempts);
  return new Date(start + slot * cadence.intervalMs).toISOString();
}
