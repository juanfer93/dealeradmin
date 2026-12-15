import { describe, expect, it } from 'vitest';
import {
  hasCompleteHandoffDetails,
  nextWaitingWindowAttemptAt,
  waitingWindowCadence,
} from '../../application/functions/conversations/waiting-window-cadence';
import type { ConversationSnapshot } from '../../application/functions/conversations/conversation-webhook.types';
import { hasInboundStatedName } from '../../application/functions/conversations/conversation-webhook.helpers';
import type { ConversationMessageRow } from '../../application/functions/conversations/conversation-webhook.types';

const base = {
  real_name: 'Ana Torres', phone: '+13015550123', vehicle_type: 'Honda Civic',
  down_payment: '2000', purchase_timeline: 'this month',
} as ConversationSnapshot;

describe('waiting-window cadence', () => {
  it('uses six five-minute checks for complete handoff details, with or without documents', () => {
    for (const documents of ['', 'identification: yes; proof of income: yes']) {
      const snapshot = { ...base, documents };
      expect(hasCompleteHandoffDetails(snapshot)).toBe(true);
      expect(waitingWindowCadence(snapshot)).toEqual({ intervalMs: 5 * 60_000, maxAttempts: 6 });
      expect(nextWaitingWindowAttemptAt(snapshot, new Date('2026-12-14T14:00:00.000Z')))
        .toBe('2026-12-14T14:05:00.000Z');
      expect(new Date(Date.parse('2026-12-14T14:00:00.000Z') + waitingWindowCadence(snapshot).intervalMs * waitingWindowCadence(snapshot).maxAttempts).toISOString())
        .toBe('2026-12-14T14:30:00.000Z');
    }
  });

  it.each(['real_name', 'phone', 'vehicle_type', 'down_payment', 'purchase_timeline'] as const)(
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

  it('keeps WhatsApp on the long cycle until the buyer states a name', () => {
    const profileOnly = { ...base, whatsapp_name_stated: false };
    expect(waitingWindowCadence(profileOnly)).toEqual({ intervalMs: 30 * 60_000, maxAttempts: 4 });
    expect(waitingWindowCadence({ ...profileOnly, whatsapp_name_stated: true })).toEqual({ intervalMs: 5 * 60_000, maxAttempts: 6 });
    expect(waitingWindowCadence(base)).toEqual({ intervalMs: 5 * 60_000, maxAttempts: 6 });
  });

  it('requires inbound WhatsApp name evidence rather than the displayed profile', () => {
    const messages = (direction: 'inbound' | 'outbound', body: string) => [{ direction, body }] as ConversationMessageRow[];
    expect(hasInboundStatedName(messages('outbound', 'Jeckson'), 'Jeckson')).toBe(false);
    expect(hasInboundStatedName(messages('inbound', 'Suv'), 'Jeckson')).toBe(false);
    expect(hasInboundStatedName(messages('inbound', 'Jeckson'), 'Jeckson')).toBe(true);
    expect(hasInboundStatedName(messages('inbound', 'Mi nombre es Jeckson'), 'Jeckson')).toBe(true);
  });
});
