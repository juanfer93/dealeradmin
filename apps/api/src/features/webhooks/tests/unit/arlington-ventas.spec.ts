import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConversationWebhookService, GHL_SOURCE_CONFIG, RECONCILIATION_LOCATION_IDS } from '../../application/conversation-webhook.service';
import { GHL_GUARD_TOKEN_ENV_BY_SOURCE } from '../../application/ghl-guard.config';
import { sourceForLocation } from '../../application/functions/ghl-guard/ghl-guard.helpers';
import { queuedPauseWebhookEnvName } from '../../application/conversation-bot-pause';
import { ConversationQualificationFunctions } from '../../application/functions/conversations/conversation-qualification.functions';
import { ConversationQueueService } from '../../application/functions/conversations/conversation-queue.service';
import type { ConversationSnapshot, SourceKey } from '../../application/functions/conversations/conversation-webhook.types';

afterEach(() => vi.unstubAllEnvs());

describe('Arlington Woodbridge ventas location isolation', () => {
  it('resolves the two locations to distinct sources and credentials', () => {
    expect(sourceForLocation(GHL_SOURCE_CONFIG, 'FYDadNYsyorrukI7BJNR')).toBe('arlington-ventas');
    expect(sourceForLocation(GHL_SOURCE_CONFIG, '9v8zH9Y5eLiiJwZTZDci')).toBe('arlington');
    expect(RECONCILIATION_LOCATION_IDS).toContain('FYDadNYsyorrukI7BJNR');
    expect(GHL_GUARD_TOKEN_ENV_BY_SOURCE['arlington-ventas']).toBe('GHL_PRIVATE_TOKEN_ARLINGTON_VENTAS');
    expect(GHL_GUARD_TOKEN_ENV_BY_SOURCE.arlington).toBe('GHL_PRIVATE_TOKEN_ARLINGTON');
    expect(queuedPauseWebhookEnvName('arlington-ventas')).toBe('GHL_QUEUED_PAUSE_WEBHOOK_URL_ARLINGTON_VENTAS');
  });

  it.each(['messenger', 'instagram', 'whatsapp'])('accepts %s for the new location, including the returning sales page', async (channel) => {
    vi.stubEnv('NODE_ENV', 'test');
    const service = new ConversationWebhookService();
    const response = await service.acceptCustomerReplied({
      ghl_location_id: 'FYDadNYsyorrukI7BJNR',
      channel,
      message_body: 'Busco una SUV',
      message: { body: 'Busco una SUV', type: channel === 'whatsapp' ? 19 : channel === 'instagram' ? 18 : 11,
        meta: channel === 'instagram' ? { ig: { pageId: '17841464792560797' } } : { fb: { pageId: '115052938251843' } } },
    }, 'arlington-ventas', { contactId: `ventas-${channel}`, messageId: `ventas-${channel}` });
    expect(response).toMatchObject({ accepted: true, source: 'arlington-ventas', status: 'processed' });
  });

  it('rejects a webhook carrying the original location on the new sales endpoint', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    await expect(new ConversationWebhookService().acceptCustomerReplied({
      ghl_location_id: '9v8zH9Y5eLiiJwZTZDci', channel: 'messenger', message_body: 'Busco una SUV',
    }, 'arlington-ventas', { contactId: 'wrong-location' })).rejects.toThrow('La ubicación GHL no corresponde');
  });

  it.each([
    { label: 'vehicle before phone', phone: '', vehicle: 'SUV', complete: false, phase: 'capture', now: '2026-12-29T14:00:00Z', attempts: 0, expected: { status: 'partial', nextAttemptAt: null } },
    { label: 'phone before vehicle', phone: '+12025550147', vehicle: '', complete: false, phase: 'capture', now: '2026-12-29T14:00:00Z', attempts: 0, expected: { status: 'partial', nextAttemptAt: null } },
    { label: 'phone and vehicle start stabilization', phone: '+12025550147', vehicle: 'SUV', complete: false, phase: 'capture', now: '2026-12-29T14:00:00Z', attempts: 0, expected: { status: 'waiting_window', nextAttemptAt: '2026-12-29T14:00:15.000Z' } },
    { label: 'incomplete details use half-hour cycles', phone: '+12025550147', vehicle: 'SUV', complete: false, phase: 'due', now: '2026-12-29T14:00:15Z', attempts: 0, expected: { status: 'waiting_window', nextAttemptAt: '2026-12-29T14:30:00.000Z' } },
    { label: 'complete details use five-minute cycles', phone: '+12025550147', vehicle: 'SUV', complete: true, phase: 'due', now: '2026-12-29T14:00:15Z', attempts: 0, expected: { status: 'waiting_window', nextAttemptAt: '2026-12-29T14:05:15.000Z' } },
    { label: 'complete details finish after six cycles', phone: '+12025550147', vehicle: 'SUV', complete: true, phase: 'due', now: '2026-12-29T14:30:00Z', attempts: 6, expected: { status: 'ready', nextAttemptAt: null } },
    { label: 'incomplete details finish the two-hour window', phone: '+12025550147', vehicle: 'SUV', complete: false, phase: 'due', now: '2026-12-29T16:00:00Z', attempts: 4, expected: { status: 'ready', nextAttemptAt: null } },
  ])('uses the existing dealers cycle contract: $label', (scenario) => {
    const snapshot = { real_name: 'Cliente QA', phone: scenario.phone, vehicle_type: scenario.vehicle,
      down_payment: scenario.complete ? '2000' : '', purchase_timeline: scenario.complete ? 'this week' : '',
    } as ConversationSnapshot;
    const qualification = new ConversationQualificationFunctions();
    for (const source of ['arlington-ventas', 'arlington', 'stafford', 'fredericksburg'] as SourceKey[]) {
      expect(qualification.statusForConversation(snapshot,
        { city: null, state: null, zip_code: null, easterns_zone: null },
        { id: 'qa-dealer', code: 'QA', name: 'QA', timezone: 'America/New_York', routing_config: {} },
        source, new Date(scenario.now), scenario.phase as 'capture' | 'due', '2026-12-29T14:00:00Z', scenario.attempts,
      )).toEqual(scenario.expected);
    }
  });

  it('emits the new locations 24-hour bot pause only on transition into queued', async () => {
    const runner = { query: vi.fn().mockResolvedValue([{ transition_number: 1 }]) };
    const queue = new ConversationQueueService(undefined, undefined, GHL_SOURCE_CONFIG);
    const input = { conversationId: 'qa-db-conversation', ghlConversationId: 'qa-ghl-conversation', contactId: 'qa-contact',
      locationId: GHL_SOURCE_CONFIG['arlington-ventas'].locationId, leadId: 'qa-lead', source: 'arlington-ventas', emittedAt: new Date('2026-12-29T14:00:00Z') };
    expect(await queue.createQueuedPauseEvent(runner as never, 'partial', 'waiting_window', input)).toBeNull();
    expect(await queue.createQueuedPauseEvent(runner as never, 'queued', 'queued', input)).toBeNull();
    expect(runner.query).not.toHaveBeenCalled();
    expect(await queue.createQueuedPauseEvent(runner as never, 'waiting_window', 'queued', input)).toMatchObject({
      source: 'arlington-ventas', payload: { event: 'dealeradmin.conversation_queued', queued: true, status: 'queued',
        locationId: 'FYDadNYsyorrukI7BJNR', contactId: 'qa-contact', conversationId: 'qa-ghl-conversation', pauseHours: 24 },
    });
  });
});
