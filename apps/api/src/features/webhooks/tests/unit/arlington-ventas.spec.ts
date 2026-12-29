import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConversationWebhookService, GHL_SOURCE_CONFIG, RECONCILIATION_LOCATION_IDS } from '../../application/conversation-webhook.service';
import { GHL_GUARD_TOKEN_ENV_BY_SOURCE } from '../../application/ghl-guard.config';
import { sourceForLocation } from '../../application/functions/ghl-guard/ghl-guard.helpers';
import { queuedPauseWebhookEnvName } from '../../application/conversation-bot-pause';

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
});
