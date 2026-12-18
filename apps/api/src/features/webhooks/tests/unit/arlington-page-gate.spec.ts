import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArlingtonPageGate, filterArlingtonGuardMessages } from '../../application/arlington-page-gate';

const pages = {
  woodbridgeFacebook: { messageType: 'TYPE_FACEBOOK', meta: { fb: { pageId: '184742951566413' } } },
  ventasFacebook: { messageType: 'TYPE_FACEBOOK', meta: { fb: { pageId: '115052938251843' } } },
  woodbridgeInstagram: { messageType: 'TYPE_INSTAGRAM', meta: { ig: { pageId: '17841403160954124' } } },
  ventasInstagram: { messageType: 'TYPE_INSTAGRAM', meta: { ig: { pageId: '17841464792560797' } } },
};

function client(messages: Record<string, unknown>[]) {
  return {
    searchConversationByContact: vi.fn().mockResolvedValue({ ok: true, data: { conversation: { id: 'thread-1' } } }),
    listMessages: vi.fn().mockResolvedValue({ ok: true, data: { messages } }),
  };
}

describe('Arlington page gate', () => {
  beforeEach(() => vi.stubEnv('GHL_PRIVATE_TOKEN_ARLINGTON', 'test-token'));
  afterEach(() => vi.unstubAllEnvs());
  it.each([
    [11, pages.woodbridgeFacebook, 'allowed'],
    [11, pages.ventasFacebook, 'blocked'],
    [18, pages.woodbridgeInstagram, 'allowed'],
    [18, pages.ventasInstagram, 'blocked'],
  ] as const)('uses the native page ID from a webhook for message type %s', async (type, page, decision) => {
    const native = client([]);
    const gate = new ArlingtonPageGate(native as never);
    expect(await gate.check({ message: { type, meta: page.meta } }, 'contact-1', undefined, 'Hola')).toMatchObject({ decision });
    expect(native.searchConversationByContact).not.toHaveBeenCalled();
  });

  it('matches a webhook without page metadata to the native inbound message', async () => {
    const native = client([
      { id: 'outbound', direction: 'outbound', contactId: 'contact-1', body: 'Hola', ...pages.ventasFacebook },
      { id: 'wrong-channel', direction: 'inbound', contactId: 'contact-1', body: 'Hola', ...pages.ventasInstagram },
      { id: 'correct', direction: 'inbound', contactId: 'contact-1', body: 'Hola', ...pages.woodbridgeFacebook },
    ]);
    const gate = new ArlingtonPageGate(native as never);
    expect(await gate.check({ message: { type: 11 } }, 'contact-1', undefined, 'Hola')).toMatchObject({
      decision: 'allowed', pageId: '184742951566413', conversationId: 'thread-1',
    });
    expect(native.searchConversationByContact).toHaveBeenCalledWith(expect.any(String), '9v8zH9Y5eLiiJwZTZDci', 'contact-1', expect.any(Object));
  });

  it('does not guess when the same inbound text came from both Facebook pages', async () => {
    const native = client([
      { id: 'one', direction: 'inbound', contactId: 'contact-1', body: 'Hola', ...pages.ventasFacebook },
      { id: 'two', direction: 'inbound', contactId: 'contact-1', body: 'Hola', ...pages.woodbridgeFacebook },
    ]);
    await expect(new ArlingtonPageGate(native as never).check({ message: { type: 11 } }, 'contact-1', undefined, 'Hola'))
      .rejects.toThrow('no unique matching page');
  });

  it('uses a message ID when supplied and fails closed on an unknown page', async () => {
    const native = client([
      { id: 'one', direction: 'inbound', contactId: 'contact-1', body: 'Hola', ...pages.ventasFacebook },
      { id: 'two', direction: 'inbound', contactId: 'contact-1', body: 'Hola', ...pages.woodbridgeFacebook },
    ]);
    const gate = new ArlingtonPageGate(native as never);
    expect(await gate.check({ message: { type: 11 } }, 'contact-1', 'one', 'Hola')).toMatchObject({ decision: 'blocked' });
    expect(await gate.check({ message: { type: 11, meta: { fb: { pageId: 'unknown' } } } }, 'contact-1', undefined, 'Hola')).toMatchObject({ decision: 'unverified' });
  });

  it('prevents Guard from importing blocked or unverified social messages and retains WhatsApp', () => {
    const messages = [
      { id: 'fb-ok', ...pages.woodbridgeFacebook },
      { id: 'fb-blocked', ...pages.ventasFacebook },
      { id: 'ig-ok', ...pages.woodbridgeInstagram },
      { id: 'ig-blocked', ...pages.ventasInstagram },
      { id: 'fb-unknown', messageType: 'TYPE_FACEBOOK' },
      { id: 'wa', messageType: 'TYPE_WHATSAPP' },
    ];
    expect(filterArlingtonGuardMessages(messages).map((message) => message.id)).toEqual(['fb-ok', 'ig-ok', 'wa']);
  });
});
