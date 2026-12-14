import { describe, expect, it } from 'vitest';
import {
  hasCompleteHandoffDetails,
  nextWaitingWindowAttemptAt,
  waitingWindowCadence,
} from '../../application/functions/conversations/waiting-window-cadence';
import type { ConversationSnapshot } from '../../application/functions/conversations/conversation-webhook.types';

const base = {
  real_name: 'Ana Torres', phone: '+13015550123', vehicle_type: 'Honda Civic',
  down_payment: '2000', purchase_timeline: 'this month',
} as ConversationSnapshot;

describe('waiting-window cadence', () => {
  it('uses five five-minute checks for complete handoff details, with or without documents', () => {
    for (const documents of ['', 'identification: yes; proof of income: yes']) {
      const snapshot = { ...base, documents };
      expect(hasCompleteHandoffDetails(snapshot)).toBe(true);
      expect(waitingWindowCadence(snapshot)).toEqual({ intervalMs: 5 * 60_000, maxAttempts: 5 });
      expect(nextWaitingWindowAttemptAt(snapshot, new Date('2026-12-14T14:00:00.000Z')))
        .toBe('2026-12-14T14:05:00.000Z');
    }
  });

  it.each(['real_name', 'down_payment', 'purchase_timeline'] as const)(
    'uses four half-hour checks while %s is missing',
    (field) => {
      const snapshot = { ...base, [field]: '' };
      expect(hasCompleteHandoffDetails(snapshot)).toBe(false);
      expect(waitingWindowCadence(snapshot)).toEqual({ intervalMs: 30 * 60_000, maxAttempts: 4 });
      const start = '2026-12-14T14:00:00.000Z';
      for (const [minute, expected] of [[0, 30], [30, 60], [60, 90], [90, 120]] as const) {
        expect(nextWaitingWindowAttemptAt(snapshot, new Date(Date.parse(start) + minute * 60_000), start))
          .toBe(new Date(Date.parse(start) + expected * 60_000).toISOString());
      }
    },
  );
});
