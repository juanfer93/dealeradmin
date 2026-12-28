// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recoverGhlAttachmentCapture } from '../../application/ghl-attachment-capture';
import type { GhlGuardClient } from '../../application/ghl-guard.client';

const now = new Date('2026-12-28T17:00:05.000Z');
const event = { event_type: 'customer.replied', channel: 'whatsapp', ghl_contact_id: 'qa-contact', message_body: '', message_attachments: '' };
const native = { id: 'qa-native', contactId: 'qa-contact', locationId: 'qa-location', conversationId: 'qa-conversation', direction: 'inbound', messageType: 'TYPE_WHATSAPP', body: '', dateAdded: '2026-12-28T17:00:01.000Z', attachments: ['https://example.invalid/video.mp4'] };
function client(messages = [native]) {
  return {
    searchConversationByContact: vi.fn().mockResolvedValue({ ok: true, data: { conversation: { id: 'qa-conversation' } } }),
    listMessages: vi.fn().mockResolvedValue({ ok: true, data: { messages } }),
    getMessage: vi.fn().mockResolvedValue({ ok: true, data: { message: messages[0] } }),
  };
}
afterEach(() => { vi.unstubAllEnvs(); });
describe('GHL attachment capture recovery', () => {
  it('recovers an omitted MP4 and preserves the native identity for synchronization', async () => {
    vi.stubEnv('GHL_PRIVATE_TOKEN_COUNTRY_CLUB', 'qa-token');
    const api = client();
    const result = await recoverGhlAttachmentCapture(event, 'country', 'qa-location', now, api as unknown as GhlGuardClient);
    expect(result).toMatchObject({ ghl_message_id: native.id, ghl_conversation_id: native.conversationId, message_body: '', message_attachments: native.attachments, occurred_at: native.dateAdded });
    expect(api.searchConversationByContact).toHaveBeenCalledWith('qa-token', 'qa-location', 'qa-contact', expect.any(Object));
  });
  it('uses an exact message ID for delayed delivery rather than a newer message', async () => {
    vi.stubEnv('GHL_PRIVATE_TOKEN_COUNTRY_CLUB', 'qa-token');
    const api = client();
    const result = await recoverGhlAttachmentCapture({ ...event, ghl_message_id: native.id }, 'country', 'qa-location', new Date('2027-01-01'), api as unknown as GhlGuardClient);
    expect(result.ghl_message_id).toBe(native.id);
    expect(api.searchConversationByContact).not.toHaveBeenCalled();
  });
  it.each([
    ['outbound', { direction: 'outbound' }],
    ['another contact', { contactId: 'other-contact' }],
    ['another tenant', { locationId: 'other-location' }],
    ['another channel', { messageType: 'TYPE_FACEBOOK' }],
    ['an old media message', { dateAdded: '2026-12-27T17:00:01.000Z' }],
    ['an advertisement reference without an attachment', { attachments: [] }],
  ])('does not replace an empty webhook with %s', async (_label, replacement) => {
    vi.stubEnv('GHL_PRIVATE_TOKEN_COUNTRY_CLUB', 'qa-token');
    const api = client([{ ...native, ...replacement }]);
    expect(await recoverGhlAttachmentCapture(event, 'country', 'qa-location', now, api as unknown as GhlGuardClient)).toBe(event);
  });
  it('rejects ambiguous media rather than attributing the wrong message', async () => {
    vi.stubEnv('GHL_PRIVATE_TOKEN_COUNTRY_CLUB', 'qa-token');
    const api = client([native, { ...native, id: 'second-native' }]);
    await expect(recoverGhlAttachmentCapture(event, 'country', 'qa-location', now, api as unknown as GhlGuardClient)).rejects.toThrow('GHL_MEDIA_MESSAGE_AMBIGUOUS');
  });
  it('reports an upstream failure as retryable', async () => {
    vi.stubEnv('GHL_PRIVATE_TOKEN_COUNTRY_CLUB', 'qa-token');
    const api = client();
    api.listMessages.mockResolvedValue({ ok: false, errorCode: 'GHL_TIMEOUT' });
    await expect(recoverGhlAttachmentCapture(event, 'country', 'qa-location', now, api as unknown as GhlGuardClient)).rejects.toThrow('GHL_TIMEOUT');
  });
  it('does not require a provider lookup for a complete native media event or text', async () => {
    const api = client();
    const complete = { ...event, ghl_message_id: native.id, message_attachments: native.attachments };
    expect(await recoverGhlAttachmentCapture(complete, 'country', 'qa-location', now, api as unknown as GhlGuardClient)).toBe(complete);
    const text = { ...event, message_body: 'QA text' };
    expect(await recoverGhlAttachmentCapture(text, 'country', 'qa-location', now, api as unknown as GhlGuardClient)).toBe(text);
    expect(api.listMessages).not.toHaveBeenCalled();
  });
});
