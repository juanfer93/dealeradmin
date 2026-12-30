import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import {
  ConversationWebhookService,
  CONVERSATION_STABILIZATION_MS,
  GHL_SOURCE_CONFIG,
} from '../../application/conversation-webhook.service';
import { normalizeCollectorInput } from '../../../leads/domain/collector-normalizer';
import { getTestConversationEvents, resetTestConversationEvents } from '../../application/test-conversation-store';
import { extractNativeWhatsappPhone, isConfiguredWhatsApp, normalizeWebhookInput } from '../../application/functions/conversations/conversation-webhook.helpers';

describe('ConversationWebhookService', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    resetTestConversationEvents();
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  function evaluateStatus(
    snapshot: Record<string, unknown>,
    location: Record<string, unknown>,
    dealer: Record<string, unknown>,
    source: keyof typeof GHL_SOURCE_CONFIG,
    now: Date,
    phase: 'capture' | 'due',
    readyAt?: string,
    waitingWindowAttempts?: number,
  ) {
    const service = new ConversationWebhookService();
    const testSnapshot = { real_name: 'QA Customer', ...snapshot };
    return (service as unknown as {
      statusForConversation: (...args: unknown[]) => { status: string; nextAttemptAt: string | null };
    }).statusForConversation(testSnapshot, location, dealer, source, now, phase, readyAt, waitingWindowAttempts);
  }

  const completeSnapshot = { phone: '+13015550123', vehicle_type: 'SUV', down_payment: '2000', purchase_timeline: 'this month', qualification_complete: true };
  const incompleteSnapshot = { phone: '+13015550123', vehicle_type: 'SUV', qualification_complete: false };
  const staffordVehicleOnlySnapshot = { phone: '+13015550123', vehicle_type: 'SUV', down_payment: '', purchase_timeline: '', qualification_complete: false };
  const staffordWithDownSnapshot = { phone: '+13015550123', vehicle_type: 'SUV', down_payment: '2000', purchase_timeline: '', qualification_complete: false };
  const easternsLocation = { city: 'Laurel', state: 'MD', zip_code: null, easterns_zone: null };

  it('prefers the native Facebook/Instagram profile name over a conversational custom field', () => {
    expect(normalizeWebhookInput({
      channel: 'instagram',
      contact: { name: '🤷🏻‍♂️' },
      customData: { contact_name: 'In PA' },
      message: { body: 'I want an SUV' },
    }, 'messenger', {})).toMatchObject({
      contact_name: '🤷🏻‍♂️',
      channel: 'messenger',
    });
  });

  it('uses the native GHL WhatsApp message type over a stale Messenger custom field', () => {
    expect(normalizeWebhookInput({
      customData: {
        channel: 'messenger',
        contact_phone: '(571) 466-7847',
        message_body: 'Amilcar',
      },
      message: { type: 19, body: 'Amilcar' },
    }, 'whatsapp', {})).toMatchObject({
      contact_phone: '(571) 466-7847',
      message_body: 'Amilcar',
      channel: 'whatsapp',
    });
  });
  it('uses the native Instagram message type over a stale WhatsApp custom field', () => {
    expect(normalizeWebhookInput({
      customData: { channel: 'whatsapp' },
      message: { type: 18, body: 'Busco un SUV' },
    }, 'whatsapp', {})).toMatchObject({ channel: 'messenger' });
  });
  const easternsDealer = { timezone: 'America/New_York', routing_config: { group: 'Easterns' } };

  it('captures one inbound message using the native contact id header', async () => {
    const service = new ConversationWebhookService();
    const result = await service.acceptCustomerReplied(
      {
        message_body: 'I am looking for an SUV.',
        contact_phone: '+13015550123',
        contact_name: 'Ana Torres',
        channel: 'whatsapp',
      },
      'stafford',
      { contactId: 'ghl-contact-1', conversationId: 'ghl-conversation-1', messageId: 'ghl-message-1' },
      '{"message_body":"I am looking for an SUV."}',
    );

    expect(result).toMatchObject({ accepted: true, source: 'stafford', conversationId: 'ghl-conversation-1', status: 'processed' });
    expect(getTestConversationEvents()).toEqual([
      expect.objectContaining({ contactId: 'ghl-contact-1', conversationId: 'ghl-conversation-1', message: 'I am looking for an SUV.', channel: 'whatsapp' }),
    ]);
  });

  it.each([
    {
      name: 'Marvincito Rodríguez',
      source: 'fredericksburg' as const,
      contactId: 'n9FTmyvk1carfWu3SV36',
      phone: '+15407642648',
    },
    {
      name: 'Hector Rocha',
      source: 'easterns-millersville' as const,
      contactId: 'IxDrnd43sCwT9f547lvY',
      phone: '+18565346443',
    },
  ])('requests a contact-only guard reconciliation for the split-conversation regression: $name', async ({ name, source, contactId, phone }) => {
    const dataSource = { query: vi.fn().mockResolvedValue([{ '?column?': 1 }]) };
    const service = new ConversationWebhookService(dataSource as never);
    const eventFunctions = (service as unknown as { eventFunctions: { persistEvent: ReturnType<typeof vi.fn> } }).eventFunctions;
    eventFunctions.persistEvent = vi.fn().mockResolvedValue({
      accepted: true,
      eventId: `evt-${contactId}`,
      conversationId: `contact:${contactId}:messenger`,
      source,
      status: 'processed',
    });
    const guard = (service as unknown as { guard: { run: ReturnType<typeof vi.fn> } }).guard;
    guard.run = vi.fn().mockResolvedValue({ enabled: true, skipped: false, selected: 2, fetched: 2, inserted: 2, repaired: 0, failed: 0 });
    const testNow = new Date('2026-10-19T12:00:00.000Z');

    await service.acceptCustomerReplied(
      { message_body: 'Estoy buscando una camioneta', contact_name: name, contact_phone: phone, channel: 'messenger' },
      source,
      { contactId, testNow },
    );

    expect(dataSource.query).toHaveBeenCalledWith(expect.stringContaining("ghl_conversation_id NOT LIKE 'contact:%'"), [GHL_SOURCE_CONFIG[source].locationId, contactId, 'messenger', `contact:${contactId}:messenger`]);
    expect(eventFunctions.persistEvent).toHaveBeenCalledWith(expect.objectContaining({
      ghl_contact_id: contactId,
      ghl_conversation_id: `contact:${contactId}:messenger`,
    }), source, expect.any(String), testNow);
    expect(guard.run).toHaveBeenCalledWith(testNow, { contactIds: [contactId] });
  });

  it('requests contact reconciliation when GHL creates a second native conversation id', async () => {
    const source = 'action-cars' as const;
    const contactId = 'mike-ferry-contact';
    const nativeConversationId = 'ghl-phone-conversation';
    const dataSource = { query: vi.fn().mockResolvedValue([{ '?column?': 1 }]) };
    const service = new ConversationWebhookService(dataSource as never);
    const eventFunctions = (service as unknown as { eventFunctions: { persistEvent: ReturnType<typeof vi.fn> } }).eventFunctions;
    eventFunctions.persistEvent = vi.fn().mockResolvedValue({
      accepted: true,
      eventId: 'evt-mike-phone',
      conversationId: nativeConversationId,
      source,
      status: 'processed',
    });
    const guard = (service as unknown as { guard: { run: ReturnType<typeof vi.fn> } }).guard;
    guard.run = vi.fn().mockResolvedValue({ enabled: true, skipped: false, selected: 2, fetched: 2, inserted: 2, repaired: 0, failed: 0 });

    await service.acceptCustomerReplied(
      { message_body: '503 990 3482', contact_name: 'Mike Ferry', contact_phone: '+15039903482', channel: 'messenger' },
      source,
      { contactId, conversationId: nativeConversationId, testNow: new Date('2026-10-24T14:29:28.606Z') },
    );

    expect(dataSource.query).toHaveBeenCalledWith(expect.stringContaining("ghl_conversation_id <> $4"), [GHL_SOURCE_CONFIG[source].locationId, contactId, 'messenger', nativeConversationId]);
    expect(guard.run).toHaveBeenCalledWith(expect.any(Date), { contactIds: [contactId] });
  });

  it('does not launch the targeted guard when a synthetic conversation has no canonical sibling', async () => {
    const dataSource = { query: vi.fn().mockResolvedValue([]) };
    const service = new ConversationWebhookService(dataSource as never);
    const eventFunctions = (service as unknown as { eventFunctions: { persistEvent: ReturnType<typeof vi.fn> } }).eventFunctions;
    eventFunctions.persistEvent = vi.fn().mockResolvedValue({
      accepted: true,
      eventId: 'evt-single-conversation',
      conversationId: 'contact:single-contact:messenger',
      source: 'fredericksburg',
      status: 'processed',
    });
    const guard = (service as unknown as { guard: { run: ReturnType<typeof vi.fn> } }).guard;
    guard.run = vi.fn();

    await service.acceptCustomerReplied(
      { message_body: 'Solo una conversación', channel: 'messenger' },
      'fredericksburg',
      { contactId: 'single-contact' },
    );

    expect(guard.run).not.toHaveBeenCalled();
  });

  it('launches targeted recovery for a phone-shaped synthetic message without a canonical sibling', async () => {
    const dataSource = { query: vi.fn().mockResolvedValue([]) };
    const service = new ConversationWebhookService(dataSource as never);
    const eventFunctions = (service as unknown as { eventFunctions: { persistEvent: ReturnType<typeof vi.fn> } }).eventFunctions;
    eventFunctions.persistEvent = vi.fn().mockResolvedValue({
      accepted: true,
      eventId: 'evt-latent-phone',
      conversationId: 'contact:latent-phone:messenger',
      source: 'fredericksburg-2',
      status: 'processed',
    });
    const guard = (service as unknown as { guard: { run: ReturnType<typeof vi.fn> } }).guard;
    guard.run = vi.fn().mockResolvedValue({ enabled: true, skipped: false, selected: 1, fetched: 7, inserted: 1, repaired: 0, failed: 0 });

    await service.acceptCustomerReplied(
      { message_body: '704439601', channel: 'messenger' },
      'fredericksburg-2',
      { contactId: 'latent-phone' },
    );

    expect(guard.run).toHaveBeenCalledWith(expect.any(Date), { contactIds: ['latent-phone'] });
  });

  it('uses the current Messenger channel over stale WhatsApp attribution for Fredericksburg 2', async () => {
    const service = new ConversationWebhookService();
    const result = await service.acceptCustomerReplied(
      {
        contact: {
          id: 'ypXWEQgzejm3mvz3WJtk',
          attributionSource: { medium: 'whatsapp' },
          lastAttributionSource: { medium: 'whatsapp' },
        },
        customData: {
          channel: 'messenger',
          contact_name: 'Elmer Sanchez',
          contact_phone: '(804) 216-7319',
          message_body: '¡Hola! Quiero más información',
        },
        phone: '+18042167319',
        location: { id: GHL_SOURCE_CONFIG['fredericksburg-2'].locationId },
      },
      'fredericksburg-2',
      { conversationId: 'contact:ypXWEQgzejm3mvz3WJtk:messenger' },
    );

    expect(result).toMatchObject({
      accepted: true,
      source: 'fredericksburg-2',
      conversationId: 'contact:ypXWEQgzejm3mvz3WJtk:messenger',
      status: 'processed',
    });
    expect(getTestConversationEvents()).toEqual([
      expect.objectContaining({ source: 'fredericksburg-2', channel: 'messenger' }),
    ]);
  });

  it('normalizes Instagram into the Messenger channel for non-Stafford dealers', async () => {
    const service = new ConversationWebhookService();
    const result = await service.acceptCustomerReplied(
      { message_body: 'Busco un SUV.', channel: 'instagram' },
      'arlington',
      { contactId: 'ghl-instagram-contact', conversationId: 'ghl-instagram-conversation' },
    );

    expect(result).toMatchObject({ accepted: true, source: 'arlington', status: 'processed', conversationId: 'ghl-instagram-conversation' });
    expect(getTestConversationEvents()).toEqual([
      expect.objectContaining({ source: 'arlington', channel: 'messenger', conversationId: 'ghl-instagram-conversation' }),
    ]);
  });

  it('ignores Arlington Ventas de Autos social webhooks before creating a lead', async () => {
    const service = new ConversationWebhookService();
    for (const [type, meta] of [
      [11, { fb: { pageId: '115052938251843' } }],
      [18, { ig: { pageId: '17841464792560797' } }],
    ] as const) {
      const response = await service.acceptCustomerReplied(
        { message: { type, body: 'Busco un SUV', meta }, contact: { id: `ventas-${type}` } },
        'arlington', {},
      );
      expect(response.status).toBe('ignored_page');
    }
    expect(getTestConversationEvents()).toEqual([]);
  });

  it('accepts Arlington Woodbridge Facebook, Instagram, and WhatsApp', async () => {
    const service = new ConversationWebhookService();
    const inputs = [
      { message: { type: 11, body: 'Busco un SUV', meta: { fb: { pageId: '184742951566413' } } }, contact: { id: 'woodbridge-fb' } },
      { message: { type: 18, body: 'Busco un SUV', meta: { ig: { pageId: '17841403160954124' } } }, contact: { id: 'woodbridge-ig' }, customData: { channel: 'messenger' } },
      { message: { type: 19, body: 'Busco un SUV' }, contact: { id: 'woodbridge-wa' } },
    ];
    for (const input of inputs) {
      const response = await service.acceptCustomerReplied(input, 'arlington', {});
      expect(response.status).toBe('processed');
    }
    expect(getTestConversationEvents()).toHaveLength(3);
  });

  it.each(['stafford', 'fredericksburg'] as const)('uses configured WhatsApp contact.phone for %s when the buyer does not type the number', async (source) => {
    const transcript = [
      '¡Hola! 👋 Te saludamos de Off Lease Stafford. Para iniciar tu proceso, ¿cuál es tu nombre?',
      'Fidel Aparicio',
      '¡Un gusto, Fidel! 👍 ¿Qué tipo de vehículo estás buscando actualmente? ¿Un sedán, un SUV o una troca?',
      'Un SUV',
      'Perfecto 👍 Sabiendo esto, ¿con cuánto contarías aproximadamente para iniciar el trámite de tu SUV?',
      '2,000',
    ];
    const queryRunner = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      isTransactionActive: true,
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS reengagement_due')) return [];
        if (sql.includes('INSERT INTO webhook_events') && sql.includes('RETURNING')) return [{ event_id: `evt-${source}-whatsapp-phone` }];
        if (sql.includes('FROM dealers')) return [{ id: `dealer-${source}`, code: source.toUpperCase(), name: `Off Lease ${source}`, timezone: 'America/New_York', routing_config: {} }];
        if (sql.includes('SELECT l.id,l.canonical_phone,l.first_name,l.last_name,l.owner_dealer_id FROM leads l')) return [];
        if (sql.includes('INSERT INTO leads')) return [{ id: 'lead-stafford-whatsapp', canonical_phone: '+14438144460', first_name: 'Lead', last_name: '' }];
        if (sql.includes('FROM conversations c')) return [];
        if (sql.includes('FROM conversations')) return [];
        if (sql.includes('INSERT INTO conversations')) return [{ id: 'conversation-stafford-whatsapp', status: 'partial', qualification_snapshot: {}, location_snapshot: {} }];
        if (sql.includes('FROM conversation_messages')) {
          return transcript.map((body) => ({ body, direction: 'inbound', occurred_at: '2026-09-13T13:30:00.000Z' }));
        }
        return [];
      }),
    };
    const service = new ConversationWebhookService({ createQueryRunner: () => queryRunner, query: vi.fn(async () => []) } as never);

    await service.acceptCustomerReplied(
      { message_body: '2,000', contact_phone: '+1 (443) 814-4460', contact_name: 'Miguel Aparicio', channel: 'whatsapp' },
      source,
      { contactId: `ghl-${source}-buyer`, conversationId: `ghl-${source}-buyer-conversation`, testNow: new Date('2026-09-13T13:30:15.000Z') },
    );

    const leadInsert = queryRunner.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO leads')) as [string, unknown[]] | undefined;
    expect(leadInsert?.[1]?.[0]).toBe('+14438144460');
    const conversationUpdate = queryRunner.query.mock.calls.find(([sql]) => sql.includes('UPDATE conversations') && sql.includes('qualification_snapshot')) as [string, unknown[]] | undefined;
    expect(conversationUpdate?.[0]).toContain('GREATEST(COALESCE(last_message_at, $5::timestamptz), $5::timestamptz)');
    expect(JSON.parse(String(conversationUpdate?.[1]?.[2]))).toMatchObject({
      real_name: 'Fidel Aparicio',
      phone: '+14438144460',
      vehicle_type: 'SUV',
      down_payment: '2000',
      qualification_complete: true,
      missing_qualification: [],
    });
    expect(conversationUpdate?.[1]?.[1]).toBe('waiting_window');
  });

  it('uses only the configured channel list to enable native WhatsApp behavior', () => {
    expect(isConfiguredWhatsApp('fredericksburg', 'whatsapp', GHL_SOURCE_CONFIG)).toBe(true);
    expect(isConfiguredWhatsApp('fredericksburg-2', 'whatsapp', GHL_SOURCE_CONFIG)).toBe(false);
    expect(isConfiguredWhatsApp('fredericksburg-2', 'messenger', GHL_SOURCE_CONFIG)).toBe(false);
  });

  it('recovers a native WhatsApp contact phone from stored GHL payload history', () => {
    expect(extractNativeWhatsappPhone([{
      body: 'SUV',
      direction: 'inbound',
      occurred_at: '2026-11-12T22:22:32.000Z',
      raw_payload: { phone: '+1 (540) 555-0123' },
    }])).toBe('+15405550123');
  });

  it('keeps a below-minimum down payment additive and keeps the conversation in waiting_window', () => {
    const normalized = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      real_name: 'QA Customer',
      phone: '+15405550123',
      vehicle_type: 'Sedan',
      message: 'Tengo 1000\nSí sí podría',
      chat_history_log: 'Tengo 1000\nSí sí podría',
      previous_predicted_bot_question: 'Te comento que el mínimo para este vehículo es de $1500. ¿Crees que podrías conseguir un poco más?',
    });
    const status = evaluateStatus(
      { ...normalized, qualification_complete: false },
      { city: null, state: null, zip_code: null, easterns_zone: null },
      { timezone: 'America/New_York', routing_config: {} },
      'fredericksburg',
      new Date('2026-09-19T14:00:00.000Z'),
      'capture',
    );

    expect(normalized).toMatchObject({ down_payment: '', down_payment_sufficient: false });
    expect(status.status).toBe('waiting_window');
  });

  it('accepts an attachment-only inbound event without inventing a message body', async () => {
    const service = new ConversationWebhookService();
    const result = await service.acceptCustomerReplied(
      {
        message_attachments: [{ url: 'https://cdn.example.test/voice.ogg', content_type: 'audio/ogg' }],
        channel: 'whatsapp',
      },
      'stafford',
      { contactId: 'ghl-media-contact', conversationId: 'ghl-media-conversation', messageId: 'ghl-media-message' },
    );

    expect(result).toMatchObject({ accepted: true, conversationId: 'ghl-media-conversation', status: 'processed' });
    expect(getTestConversationEvents()[0]).toMatchObject({
      contactId: 'ghl-media-contact',
      message: '',
      attachments: [{ url: 'https://cdn.example.test/voice.ogg', content_type: 'audio/ogg' }],
    });
  });

  it('propagates media reconciliation failures so the worker can retry them', async () => {
    const queryRunner = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      isTransactionActive: true,
      query: vi.fn(async () => { throw new Error('media_reconciliation_db_failure'); }),
    };
    const service = new ConversationWebhookService({ createQueryRunner: () => queryRunner, query: vi.fn(async () => []) } as never);

    await expect(service.reconcileMediaConversation('conversation-media-retry')).rejects.toThrow('media_reconciliation_db_failure');
    expect(queryRunner.rollbackTransaction).toHaveBeenCalledOnce();
    expect(queryRunner.release).toHaveBeenCalledOnce();
  });

  it('treats an empty GHL attachment field as no attachment', async () => {
    const service = new ConversationWebhookService();
    const result = await service.acceptCustomerReplied(
      {
        message_body: 'Baltimore',
        message_attachments: '',
        channel: 'messenger',
      },
      'easterns',
      { contactId: 'ghl-empty-attachments-contact', conversationId: 'ghl-empty-attachments-conversation', messageId: 'ghl-empty-attachments-message' },
    );

    expect(result).toMatchObject({ accepted: true, conversationId: 'ghl-empty-attachments-conversation', status: 'processed' });
    expect(getTestConversationEvents()[0]).toMatchObject({
      contactId: 'ghl-empty-attachments-contact',
      message: 'Baltimore',
    });
    expect(getTestConversationEvents()[0].attachments).toBeUndefined();
  });

  it('captures a native nested image attachment and message body', async () => {
    const service = new ConversationWebhookService();
    const result = await service.acceptCustomerReplied(
      {
        message: {
          body: 'Como este modelo',
          attachments: [{ mediaUrl: 'https://cdn.example.test/equinox.jpg', mime: 'image/jpeg' }],
        },
        customData: { message_attachments: '' },
        contact: { id: 'ghl-native-contact' },
        channel: 'messenger',
      },
      'koons-culpeper',
      { conversationId: 'ghl-native-conversation', messageId: 'ghl-native-message' },
    );

    expect(result).toMatchObject({ accepted: true, conversationId: 'ghl-native-conversation', status: 'processed' });
    expect(getTestConversationEvents()[0]).toMatchObject({
      contactId: 'ghl-native-contact',
      message: 'Como este modelo',
      attachments: [{ mediaUrl: 'https://cdn.example.test/equinox.jpg', mime: 'image/jpeg' }],
    });
  });

  it('synchronizes an existing queued dealer row when a later Messenger message adds the make/model', async () => {
    const queryRunner = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS reengagement_due')) return [];
        if (sql.includes('FROM lead_dealers')) return [{
          status: 'pending', routing_status: 'resolved', assigned_dealer_id: 'dealer-fredericksburg',
          routing_override: false, routing_reason: 'GHL fredericksburg source dealer', vehicle_type: '',
          down_payment: '', identification: '', bank_account: '', purchase_timeline: '', documents: '',
        }];
        return [];
      }),
    };
    const service = new ConversationWebhookService(
      { createQueryRunner: () => queryRunner, query: vi.fn(async () => []) } as never,
      { resolveDealer: vi.fn() } as never,
    );

    await (service as unknown as {
      syncLeadDealer: (...args: unknown[]) => Promise<void>;
    }).syncLeadDealer(
      queryRunner,
      { id: 'dealer-fredericksburg', code: 'FREDERICKSBURG', name: 'Offlease Fredericksburg', timezone: 'America/New_York', routing_config: {} },
      'lead-sarah-saints',
      {
        real_name: 'Sarah Saints', phone: '+15716946924', vehicle_type: 'Honda Civic EX', down_payment: '',
        purchase_timeline: '', documents: '', identification: '', bank_account: '', qualification_memory: '',
        qualification_complete: false, missing_qualification: ['down_payment'], message_count: 4,
      },
      { city: null, state: null, zip_code: null, easterns_zone: null },
      'fredericksburg',
    );

    const leadDealerUpsert = queryRunner.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO lead_dealers')) as [string, unknown[]] | undefined;
    expect(leadDealerUpsert?.[1]?.[2]).toBe('Honda Civic EX');
    expect(leadDealerUpsert?.[1]?.[0]).toBe('lead-sarah-saints');
  });

  it('does not classify a queued conversation without previous messages as reengagement', async () => {
    const queryRunner = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      isTransactionActive: true,
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS reengagement_due')) return [];
        if (sql.includes('INSERT INTO webhook_events') && sql.includes('RETURNING')) return [{ event_id: 'evt-new-alex' }];
        if (sql.includes('FROM dealers')) return [{ id: 'dealer-stafford', code: 'STAFFORD', name: 'Offlease Motors Stafford', timezone: 'America/New_York', routing_config: {} }];
        if (sql.includes('SELECT l.id,l.canonical_phone,l.first_name,l.last_name,l.owner_dealer_id FROM leads l')) return [{ id: 'lead-alex', canonical_phone: '+17712024963', first_name: 'Alex', last_name: 'Rivas' }];
        if (sql.includes('EXISTS (') && sql.includes('FROM conversation_messages cm')) return [{
          id: 'conversation-alex', status: 'queued', qualification_snapshot: {}, location_snapshot: {}, has_previous_message: false,
        }];
        if (sql.includes('INSERT INTO conversation_messages')) return [{ id: 'message-alex' }];
        if (sql.includes('SELECT id FROM conversation_messages')) return [{ id: 'message-alex' }];
        if (sql.includes('FROM conversation_messages cm')) return [{ body: 'I am looking for an Explorer', direction: 'inbound', occurred_at: '2026-10-13T18:00:00.000Z' }];
        if (sql.includes('FROM conversations c')) return [];
        if (sql.includes('FROM lead_dealers')) return [];
        return [];
      }),
    };
    const service = new ConversationWebhookService({ createQueryRunner: () => queryRunner, query: vi.fn(async () => []) } as never);

    await service.acceptCustomerReplied(
      { message_body: 'I am looking for an Explorer', contact_phone: '+1 (771) 202-4963', contact_name: 'Alex Rivas', channel: 'whatsapp' },
      'stafford',
      { contactId: 'ghl-alex-rivas', conversationId: 'ghl-alex-rivas-conversation', testNow: new Date('2026-10-13T18:00:15.000Z') },
    );

    const normalUpdate = queryRunner.query.mock.calls.find(([sql]) => sql.includes('UPDATE conversations') && sql.includes('next_attempt_at = $6')) as [string, unknown[]] | undefined;
    expect(normalUpdate?.[1]?.[1]).toBe('waiting_window');
    expect(queryRunner.query.mock.calls.some(([sql]) => sql.includes("SET status = 'queued', qualification_snapshot"))).toBe(false);
    expect(queryRunner.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO lead_dealers'))).toBe(false);
  });

  it('reactiva automáticamente una relación rechazada cuando la conversación completa la calificación', async () => {
    const queryRunner = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS reengagement_due')) return [];
        if (sql.includes('FROM lead_dealers')) return [{
          status: 'rejected', routing_status: 'not_qualified', assigned_dealer_id: 'dealer-fredericksburg',
          routing_override: false, routing_reason: 'Manual audit: incomplete qualification', vehicle_type: 'Honda Civic',
          down_payment: '1500', identification: '', bank_account: '', purchase_timeline: '', documents: '',
        }];
        return [];
      }),
    };
    const service = new ConversationWebhookService(
      { createQueryRunner: () => queryRunner, query: vi.fn(async () => []) } as never,
      { resolveDealer: vi.fn() } as never,
    );

    await (service as unknown as {
      syncLeadDealer: (...args: unknown[]) => Promise<void>;
    }).syncLeadDealer(
      queryRunner,
      { id: 'dealer-fredericksburg', code: 'FREDERICKSBURG', name: 'Offlease Fredericksburg', timezone: 'America/New_York', routing_config: {} },
      'lead-recoverable',
      {
        real_name: 'Recoverable Lead', phone: '+15716946924', vehicle_type: 'Honda Civic', down_payment: '1500',
        purchase_timeline: 'Esta semana', documents: 'proof of income: yes', identification: 'yes', bank_account: 'yes',
        qualification_memory: '', qualification_complete: true, missing_qualification: [], message_count: 7,
      },
      { city: null, state: null, zip_code: null, easterns_zone: null },
      'fredericksburg',
    );

    const upsert = queryRunner.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO lead_dealers')) as [string, unknown[]] | undefined;
    expect(upsert?.[0]).toContain("routing_status = CASE WHEN lead_dealers.status = 'sent' OR lead_dealers.routing_override THEN lead_dealers.routing_status ELSE EXCLUDED.routing_status END");
    expect(upsert?.[0]).toContain("routing_reason = CASE WHEN lead_dealers.status = 'sent' OR lead_dealers.routing_override THEN lead_dealers.routing_reason ELSE EXCLUDED.routing_reason END");
    expect(upsert?.[1]?.[11]).toBe('GHL fredericksburg source dealer');
    expect(upsert?.[1]?.[12]).toBe('pending');
  });

  it('conserva el dealer de origen aunque georouting proponga otro dealer', async () => {
    const queryRunner = {
      query: vi.fn(async (sql: string) => sql.includes('FROM lead_dealers') ? [{
        status: 'pending', routing_status: 'resolved', assigned_dealer_id: 'd1111111-1111-1111-1111-111111111111',
        routing_override: false, routing_reason: 'Baltimore Overlap: Round-Robin (Previous: Laurel)', vehicle_type: 'SUV',
        down_payment: '', identification: '', bank_account: '', purchase_timeline: '', documents: '',
      }] : []),
    };
    const resolveDealer = vi.fn(async () => ({
      dealerId: 'd2222222-2222-2222-2222-222222222222',
      reason: 'Baltimore Overlap: Round-Robin (Previous: Rosedale)',
    }));
    const service = new ConversationWebhookService({} as never, { resolveDealer } as never);

    await (service as unknown as { syncLeadDealer: (...args: unknown[]) => Promise<void> }).syncLeadDealer(
      queryRunner,
      { id: 'd1111111-1111-1111-1111-111111111111', code: 'DLR-EAST-ROSE', name: 'Easterns Rosedale', timezone: 'America/New_York', routing_config: { group: 'Easterns' } },
      'lead-easterns-rotation',
      {
        real_name: 'Tony Goussen', phone: '+14435550123', vehicle_type: 'SUV', down_payment: '',
        purchase_timeline: '', documents: '', identification: '', bank_account: '', qualification_memory: '',
        qualification_complete: false, missing_qualification: [], message_count: 1,
      },
      { city: 'Baltimore', state: 'MD', zip_code: null, easterns_zone: 'baltimore' },
      'easterns',
    );

    const upsert = queryRunner.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO lead_dealers')) as [string, unknown[]] | undefined;
    expect(resolveDealer).not.toHaveBeenCalled();
    expect(upsert?.[1]?.[9]).toBe('d1111111-1111-1111-1111-111111111111');
  });

  it('impide que una reasignación heredada cambie el dealer de un contacto GHL', async () => {
    const queryRunner = {
      query: vi.fn(async (sql: string) => sql.includes('FROM lead_dealers') ? [{
        status: 'pending', routing_status: 'manual_override', assigned_dealer_id: 'd2222222-2222-2222-2222-222222222222',
        routing_override: true, routing_reason: 'Manual override: Easterns Rosedale -> Easterns Laurel', vehicle_type: 'SUV',
        down_payment: '', identification: '', bank_account: '', purchase_timeline: '', documents: '',
      }] : []),
    };
    const resolveDealer = vi.fn(async () => ({
      dealerId: 'd1111111-1111-1111-1111-111111111111',
      reason: 'Baltimore Overlap: Round-Robin (Previous: Laurel)',
    }));
    const service = new ConversationWebhookService({} as never, { resolveDealer } as never);

    await (service as unknown as { syncLeadDealer: (...args: unknown[]) => Promise<void> }).syncLeadDealer(
      queryRunner,
      { id: 'd1111111-1111-1111-1111-111111111111', code: 'DLR-EAST-ROSE', name: 'Easterns Rosedale', timezone: 'America/New_York', routing_config: { group: 'Easterns' } },
      'lead-easterns-manual',
      {
        real_name: 'Kenneth Lopez', phone: '+14435550124', vehicle_type: 'SUV', down_payment: '',
        purchase_timeline: '', documents: '', identification: '', bank_account: '', qualification_memory: '',
        qualification_complete: false, missing_qualification: [], message_count: 1,
      },
      { city: 'Baltimore', state: 'MD', zip_code: null, easterns_zone: 'baltimore' },
      'easterns',
    );

    const upsert = queryRunner.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO lead_dealers')) as [string, unknown[]] | undefined;
    expect(upsert?.[1]?.[9]).toBe('d1111111-1111-1111-1111-111111111111');
    expect(upsert?.[1]?.[10]).toBe(true);
  });

  it('rejects a message when the native contact id is absent', async () => {
    const service = new ConversationWebhookService();
    await expect(service.acceptCustomerReplied({ message_body: 'SUV' }, 'stafford', {})).rejects.toThrow('Contact ID');
  });

  it('accepts Stafford WhatsApp, Messenger, and Instagram DM using the Messenger channel', async () => {
    const service = new ConversationWebhookService();
    const whatsapp = await service.acceptCustomerReplied(
      { message_body: 'Busco una Tacoma.', channel: 'WhatsApp' },
      'stafford',
      { contactId: 'ghl-stafford-whatsapp-contact', conversationId: 'ghl-stafford-whatsapp-conversation' },
    );
    const messenger = await service.acceptCustomerReplied(
      { message_body: 'Busco un SUV.', channel: 'Facebook Messenger' },
      'stafford',
      { contactId: 'ghl-stafford-messenger-contact', conversationId: 'ghl-stafford-messenger-conversation' },
    );
    const instagram = await service.acceptCustomerReplied(
      { message_body: 'Busco una RAV4.', channel: 'Instagram DM' },
      'stafford',
      { contactId: 'ghl-stafford-instagram-contact', conversationId: 'ghl-stafford-instagram-conversation' },
    );

    expect(whatsapp).toMatchObject({ accepted: true, source: 'stafford', status: 'processed' });
    expect(messenger).toMatchObject({ accepted: true, source: 'stafford', status: 'processed' });
    expect(instagram).toMatchObject({ accepted: true, source: 'stafford', status: 'processed' });
    expect(getTestConversationEvents()).toEqual([
      expect.objectContaining({ source: 'stafford', channel: 'whatsapp' }),
      expect.objectContaining({ source: 'stafford', channel: 'messenger' }),
      expect.objectContaining({ source: 'stafford', channel: 'messenger' }),
    ]);
  });

  it('replays accepted ingress rows that never received an event id', async () => {
    const rows = [{
      request_id: 'request-accepted-without-event',
      source: 'fredericksburg-2',
      ghl_contact_id: 'contact-replay',
      ghl_conversation_id: null,
      raw_body: JSON.stringify({ message: { body: 'Busco una Tacoma' } }),
      payload: { message: { body: 'Busco una Tacoma' }, customData: { channel: 'messenger' } },
    }];
    const dataSource = { query: vi.fn().mockResolvedValueOnce(rows).mockResolvedValue([]) };
    const service = new ConversationWebhookService(dataSource as never);
    const acceptCustomerReplied = vi.fn().mockResolvedValue({
      accepted: true,
      eventId: 'ghl:fredericksburg-2:replayed',
      conversationId: 'contact:contact-replay:messenger',
      source: 'fredericksburg-2',
      status: 'processed',
    });
    (service as unknown as { acceptCustomerReplied: typeof acceptCustomerReplied }).acceptCustomerReplied = acceptCustomerReplied;

    await expect(service.replayFailedIngress({ since: new Date('2026-10-27T19:00:00.000Z') })).resolves.toMatchObject({
      accepted: true,
      selected: 1,
      processed: 1,
      failed: 0,
    });
    expect(dataSource.query.mock.calls[0]?.[0]).toContain("outcome = 'accepted'");
    expect(dataSource.query.mock.calls[0]?.[0]).toContain('event_id IS NULL');
    expect(dataSource.query.mock.calls.some(([sql, params]) => String(sql).includes('event_id = COALESCE') && Array.isArray(params) && params[0] === 'request-accepted-without-event')).toBe(true);
  });

  it('keeps the source mapping for Easterns independent of free-form dealer text', async () => {
    const service = new ConversationWebhookService();
    const result = await service.acceptCustomerReplied(
      { message_body: 'I live in Baltimore and need an SUV.', channel: 'messenger' },
      'easterns',
      { contactId: 'ghl-easterns-contact', conversationId: 'ghl-easterns-conversation' },
    );

    expect(result.source).toBe('easterns');
    expect(result.conversationId).toBe('ghl-easterns-conversation');
  });

  it('processes Messenger and WhatsApp for Arlington Woodbridge', async () => {
    expect(GHL_SOURCE_CONFIG.arlington).toEqual({
      locationId: '9v8zH9Y5eLiiJwZTZDci',
      defaultChannel: 'messenger',
      supportedChannels: ['messenger', 'whatsapp'],
    });

    const service = new ConversationWebhookService();
    const whatsapp = await service.acceptCustomerReplied(
      { message_body: 'Busco una SUV.', channel: 'whatsapp', ghl_location_id: '9v8zH9Y5eLiiJwZTZDci' },
      'arlington',
      { contactId: 'ghl-arlington-whatsapp-contact', conversationId: 'ghl-arlington-whatsapp-conversation' },
    );
    const messenger = await service.acceptCustomerReplied(
      { message_body: 'Busco una SUV.', channel: 'messenger', ghl_location_id: '9v8zH9Y5eLiiJwZTZDci' },
      'arlington',
      { contactId: 'ghl-arlington-messenger-contact', conversationId: 'ghl-arlington-messenger-conversation' },
    );

    expect(whatsapp).toMatchObject({ source: 'arlington', status: 'processed' });
    expect(messenger).toMatchObject({ source: 'arlington', status: 'processed' });
    expect(getTestConversationEvents()).toEqual([
      expect.objectContaining({ source: 'arlington', channel: 'whatsapp' }),
      expect.objectContaining({ source: 'arlington', channel: 'messenger' }),
    ]);
  });

  it('processes WhatsApp and Messenger for Fredericksburg 1 while Fredericksburg 2 stays Messenger-only', async () => {
    expect(GHL_SOURCE_CONFIG.fredericksburg).toEqual({
      locationId: 'MyxWNKacThim798E8KC6',
      defaultChannel: 'messenger',
      supportedChannels: ['whatsapp', 'messenger'],
    });
    expect(GHL_SOURCE_CONFIG['fredericksburg-2']).toEqual({
      locationId: 'bAuMEQeH48xAtu9tAMFf',
      defaultChannel: 'messenger',
      supportedChannels: ['messenger'],
    });

    const service = new ConversationWebhookService();
    const whatsapp = await service.acceptCustomerReplied(
      { message_body: 'Busco una SUV.', channel: 'whatsapp', ghl_location_id: 'MyxWNKacThim798E8KC6' },
      'fredericksburg',
      { contactId: 'ghl-fredericksburg-whatsapp-contact', conversationId: 'ghl-fredericksburg-whatsapp-conversation' },
    );
    const messenger = await service.acceptCustomerReplied(
      { message_body: 'Busco una SUV.', channel: 'messenger', ghl_location_id: 'MyxWNKacThim798E8KC6' },
      'fredericksburg',
      { contactId: 'ghl-fredericksburg-messenger-contact', conversationId: 'ghl-fredericksburg-messenger-conversation' },
    );
    const fred2Whatsapp = await service.acceptCustomerReplied(
      { message_body: 'Busco una SUV.', channel: 'whatsapp', ghl_location_id: 'bAuMEQeH48xAtu9tAMFf' },
      'fredericksburg-2',
      { contactId: 'ghl-fredericksburg-2-whatsapp-contact', conversationId: 'ghl-fredericksburg-2-whatsapp-conversation' },
    );

    expect(whatsapp).toMatchObject({ source: 'fredericksburg', status: 'processed' });
    expect(messenger).toMatchObject({ source: 'fredericksburg', status: 'processed' });
    expect(fred2Whatsapp).toMatchObject({ source: 'fredericksburg-2', status: 'ignored_channel' });
    expect(getTestConversationEvents()).toEqual([
      expect.objectContaining({ source: 'fredericksburg', channel: 'whatsapp' }),
      expect.objectContaining({ source: 'fredericksburg', channel: 'messenger' }),
    ]);
  });

  it('configures Country Club Cars as a WhatsApp-only source', async () => {
    expect(GHL_SOURCE_CONFIG.country).toEqual({
      locationId: 'k9DePpsNBu9qWT1C6pW0',
      defaultChannel: 'whatsapp',
      supportedChannels: ['whatsapp'],
    });

    const service = new ConversationWebhookService();
    const result = await service.acceptCustomerReplied(
      { message_body: 'Carlos', channel: 'whatsapp', ghl_location_id: 'k9DePpsNBu9qWT1C6pW0' },
      'country',
      { contactId: 'ghl-country-contact', conversationId: 'ghl-country-conversation' },
    );

    expect(result).toMatchObject({ source: 'country', conversationId: 'ghl-country-conversation' });
    await expect(service.acceptCustomerReplied(
      { message_body: 'Messenger should be ignored', channel: 'messenger', ghl_location_id: 'k9DePpsNBu9qWT1C6pW0' },
      'country',
      { contactId: 'ghl-country-messenger-contact', conversationId: 'ghl-country-messenger-conversation' },
    )).resolves.toMatchObject({ source: 'country', status: 'ignored_channel' });
    expect(getTestConversationEvents()).toEqual([
      expect.objectContaining({ source: 'country', channel: 'whatsapp' }),
    ]);
  });

  it('configures CarHub Stafford for WhatsApp and Messenger', async () => {
    expect(GHL_SOURCE_CONFIG.carhub).toEqual({
      locationId: 'fVyKDmI0Il432etqbODo',
      defaultChannel: 'whatsapp',
      supportedChannels: ['whatsapp', 'messenger'],
    });

    const service = new ConversationWebhookService();
    const whatsappResult = await service.acceptCustomerReplied(
      { message_body: 'I am looking for an SUV.', channel: 'whatsapp', contact_phone: '+13015550123', ghl_location_id: 'fVyKDmI0Il432etqbODo' },
      'carhub',
      { contactId: 'ghl-carhub-whatsapp-contact', conversationId: 'ghl-carhub-whatsapp-conversation' },
    );

    expect(whatsappResult).toMatchObject({ source: 'carhub', conversationId: 'ghl-carhub-whatsapp-conversation' });
    const messengerResult = await service.acceptCustomerReplied(
      { message_body: 'I am looking for an SUV.', channel: 'messenger', ghl_location_id: 'fVyKDmI0Il432etqbODo' },
      'carhub',
      { contactId: 'ghl-carhub-messenger-contact', conversationId: 'ghl-carhub-messenger-conversation' },
    );

    expect(messengerResult).toMatchObject({ source: 'carhub', conversationId: 'ghl-carhub-messenger-conversation' });
    expect(getTestConversationEvents()).toEqual([
      expect.objectContaining({ source: 'carhub', channel: 'whatsapp' }),
      expect.objectContaining({ source: 'carhub', channel: 'messenger' }),
    ]);
  });

  it('configures Alpha Motorsports for WhatsApp and Messenger', async () => {
    expect(GHL_SOURCE_CONFIG.alpha).toEqual({
      locationId: 'PoaMOa1VgcgtnqUBv3EP',
      defaultChannel: 'whatsapp',
      supportedChannels: ['whatsapp', 'messenger'],
    });

    const service = new ConversationWebhookService();
    const whatsappResult = await service.acceptCustomerReplied(
      { message_body: 'I am looking for an SUV.', channel: 'whatsapp', contact_phone: '+13015550123', contact_name: 'Alpha Buyer', ghl_location_id: 'PoaMOa1VgcgtnqUBv3EP' },
      'alpha',
      { contactId: 'ghl-alpha-whatsapp-contact', conversationId: 'ghl-alpha-whatsapp-conversation' },
    );

    expect(whatsappResult).toMatchObject({ source: 'alpha', conversationId: 'ghl-alpha-whatsapp-conversation' });
    const messengerResult = await service.acceptCustomerReplied(
      { message_body: 'I am looking for an SUV.', channel: 'messenger', ghl_location_id: 'PoaMOa1VgcgtnqUBv3EP' },
      'alpha',
      { contactId: 'ghl-alpha-messenger-contact', conversationId: 'ghl-alpha-messenger-conversation' },
    );

    expect(messengerResult).toMatchObject({ source: 'alpha', conversationId: 'ghl-alpha-messenger-conversation' });
    expect(getTestConversationEvents()).toEqual([
      expect.objectContaining({ source: 'alpha', channel: 'whatsapp' }),
      expect.objectContaining({ source: 'alpha', channel: 'messenger' }),
    ]);
  });

  it('configures Lucki Mazda as a WhatsApp-only source', async () => {
    expect(GHL_SOURCE_CONFIG.lucki).toEqual({
      locationId: 'cd9Slb2Fk2vNY3l4ukG9',
      defaultChannel: 'whatsapp',
      supportedChannels: ['whatsapp'],
    });

    const service = new ConversationWebhookService();
    const result = await service.acceptCustomerReplied(
      { message_body: 'Carlos', channel: 'whatsapp', ghl_location_id: 'cd9Slb2Fk2vNY3l4ukG9' },
      'lucki',
      { contactId: 'ghl-lucki-contact', conversationId: 'ghl-lucki-conversation' },
    );

    expect(result).toMatchObject({ source: 'lucki', conversationId: 'ghl-lucki-conversation' });
    await expect(service.acceptCustomerReplied(
      { message_body: 'Messenger should be ignored', channel: 'messenger', ghl_location_id: 'cd9Slb2Fk2vNY3l4ukG9' },
      'lucki',
      { contactId: 'ghl-lucki-messenger-contact', conversationId: 'ghl-lucki-messenger-conversation' },
    )).resolves.toMatchObject({ source: 'lucki', status: 'ignored_channel' });
    expect(getTestConversationEvents()).toEqual([
      expect.objectContaining({ source: 'lucki', channel: 'whatsapp' }),
    ]);
  });

  it('keeps the two Koons Fredericksburg dealers as separate Messenger sources', async () => {
    expect(GHL_SOURCE_CONFIG['koons-fred']).toEqual({
      locationId: 'xuHo0opTO2g5edIuPJRl',
      defaultChannel: 'messenger',
      supportedChannels: ['messenger'],
    });
    expect(GHL_SOURCE_CONFIG['koons-fred-eng']).toEqual({
      locationId: 'ozAIEblxTjrh0PfoaHge',
      defaultChannel: 'messenger',
      supportedChannels: ['messenger'],
    });

    const service = new ConversationWebhookService();
    const spanish = await service.acceptCustomerReplied(
      { message_body: 'Busco un SUV.', channel: 'messenger' },
      'koons-fred',
      { contactId: 'ghl-koons-es-contact', conversationId: 'ghl-koons-es-conversation' },
    );
    const english = await service.acceptCustomerReplied(
      { message_body: 'I am looking for an SUV.', channel: 'messenger' },
      'koons-fred-eng',
      { contactId: 'ghl-koons-en-contact', conversationId: 'ghl-koons-en-conversation' },
    );

    expect(spanish).toMatchObject({ source: 'koons-fred', conversationId: 'ghl-koons-es-conversation' });
    expect(english).toMatchObject({ source: 'koons-fred-eng', conversationId: 'ghl-koons-en-conversation' });
    expect(getTestConversationEvents()).toEqual([
      expect.objectContaining({ source: 'koons-fred', channel: 'messenger' }),
      expect.objectContaining({ source: 'koons-fred-eng', channel: 'messenger' }),
    ]);
  });

  it('configures Koons Automotive of Culpeper as a separate Messenger source', async () => {
    expect(GHL_SOURCE_CONFIG['koons-culpeper']).toEqual({
      locationId: 'bTNJHpNZ8FaS1PUHkuUq',
      defaultChannel: 'messenger',
      supportedChannels: ['messenger'],
    });

    const service = new ConversationWebhookService();
    const result = await service.acceptCustomerReplied(
      { message_body: 'I am looking for an SUV.', channel: 'messenger' },
      'koons-culpeper',
      { contactId: 'ghl-koons-culpeper-contact', conversationId: 'ghl-koons-culpeper-conversation' },
    );

    expect(result).toMatchObject({ source: 'koons-culpeper', conversationId: 'ghl-koons-culpeper-conversation' });
    expect(getTestConversationEvents()).toEqual([
      expect.objectContaining({ source: 'koons-culpeper', channel: 'messenger' }),
    ]);
  });

  it('keeps Action Pre Owned Cars on WhatsApp by default, retains Messenger, and splits Spanish/English queues', async () => {
    expect(GHL_SOURCE_CONFIG['action-cars']).toEqual({
      locationId: 'ZxadcudjvBz7KFCB1od4',
      defaultChannel: 'whatsapp',
      supportedChannels: ['whatsapp', 'messenger'],
      splitByLanguage: true,
    });

    const queryRunner = {
      query: vi.fn(async (sql: string) => sql.includes('FROM dealers') ? [
        { id: 'dealer-action-es', code: 'ACTION-CARS-ES', name: 'Action Pre Owned Cars Español', timezone: 'America/New_York', routing_config: { group: 'Action Pre Owned Cars', language: 'es' } },
        { id: 'dealer-action-en', code: 'ACTION-CARS-EN', name: 'Action Pre Owned Cars English', timezone: 'America/New_York', routing_config: { group: 'Action Pre Owned Cars', language: 'en' } },
      ] : []),
    };
    const service = new ConversationWebhookService();
    const findSourceDealer = (service as unknown as {
      findSourceDealer: (...args: unknown[]) => Promise<{ id: string; name: string }>;
    }).findSourceDealer;

    await expect(findSourceDealer.call(service, queryRunner, 'ZxadcudjvBz7KFCB1od4', 'action-cars', 'es')).resolves.toMatchObject({ id: 'dealer-action-es' });
    await expect(findSourceDealer.call(service, queryRunner, 'ZxadcudjvBz7KFCB1od4', 'action-cars', 'en')).resolves.toMatchObject({ id: 'dealer-action-en' });

    const whatsapp = await service.acceptCustomerReplied(
      { message_body: 'I am looking for an SUV.', channel: 'whatsapp', ghl_location_id: 'ZxadcudjvBz7KFCB1od4' },
      'action-cars',
      { contactId: 'ghl-action-whatsapp-contact', conversationId: 'ghl-action-whatsapp-conversation' },
    );
    const messenger = await service.acceptCustomerReplied(
      { message_body: 'Busco una SUV.', channel: 'messenger', ghl_location_id: 'ZxadcudjvBz7KFCB1od4' },
      'action-cars',
      { contactId: 'ghl-action-messenger-contact', conversationId: 'ghl-action-messenger-conversation' },
    );
    expect(whatsapp).toMatchObject({ source: 'action-cars', status: 'processed' });
    expect(messenger).toMatchObject({ source: 'action-cars', status: 'processed' });
    expect(getTestConversationEvents()).toEqual([
      expect.objectContaining({ source: 'action-cars', channel: 'whatsapp' }),
      expect.objectContaining({ source: 'action-cars', channel: 'messenger' }),
    ]);
  });

  it('alternates to White Marsh when the latest valid assignment is Millersville', async () => {
    expect(GHL_SOURCE_CONFIG['easterns-millersville']).toEqual({
      locationId: '113zMWQlhKKBUu5wOYtR',
      defaultChannel: 'messenger',
      supportedChannels: ['messenger'],
      alternatingGroup: 'easterns-millersville',
    });
    expect(GHL_SOURCE_CONFIG['easterns-frederick']).toEqual({
      locationId: 'MRHcOwdTqaN5cug3eSWW',
      defaultChannel: 'messenger',
      supportedChannels: ['messenger'],
    });

    const queryRunner = {
      query: vi.fn(async (sql: string, ...parameters: unknown[]) => {
        void parameters;
        if (sql.includes('FROM dealers')) return [
          { id: 'dealer-millersville', code: 'EAST-MILLERSVILLE', name: 'Easterns Millersville', timezone: 'America/New_York', routing_config: { group: 'Easterns Direct', allocation_key: 'easterns-millersville', allocation_order: 0 } },
          { id: 'dealer-white-marsh', code: 'EAST-WHITE-MARSH', name: 'Easterns Nissan of White Marsh', timezone: 'America/New_York', routing_config: { group: 'Easterns Direct', allocation_key: 'easterns-millersville', allocation_order: 1 } },
        ];
        if (sql.includes('FROM lead_dealers')) return [{ dealer_id: 'dealer-millersville' }];
        return [];
      }),
    };
    const service = new ConversationWebhookService();
    const findSourceDealer = (service as unknown as {
      findSourceDealer: (...args: unknown[]) => Promise<{ id: string; name: string }>;
    }).findSourceDealer;

    await expect(findSourceDealer.call(service, queryRunner, '113zMWQlhKKBUu5wOYtR', 'easterns-millersville')).resolves.toMatchObject({ id: 'dealer-white-marsh' });
    const historyQuery = queryRunner.query.mock.calls.find(([sql]) => sql.includes('FROM lead_dealers'));
    expect(historyQuery?.[0]).toContain('ORDER BY ld.created_at DESC');
    expect(historyQuery?.[0]).not.toContain('dealer_round_robin_state');
    expect(historyQuery?.[1]).toEqual([['dealer-millersville', 'dealer-white-marsh']]);
  });

  it('alternates to Millersville when the latest valid assignment is White Marsh', async () => {
    const queryRunner = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS reengagement_due')) return [];
        if (sql.includes('FROM dealers')) return [
          { id: 'dealer-millersville', code: 'EAST-MILLERSVILLE', name: 'Easterns Millersville', timezone: 'America/New_York', routing_config: { allocation_key: 'easterns-millersville', allocation_order: 0 } },
          { id: 'dealer-white-marsh', code: 'EAST-WHITE-MARSH', name: 'Easterns Nissan of White Marsh', timezone: 'America/New_York', routing_config: { allocation_key: 'easterns-millersville', allocation_order: 1 } },
        ];
        if (sql.includes('FROM lead_dealers')) return [{ dealer_id: 'dealer-white-marsh' }];
        return [];
      }),
    };
    const service = new ConversationWebhookService();
    const findSourceDealer = (service as unknown as {
      findSourceDealer: (...args: unknown[]) => Promise<{ id: string; name: string }>;
    }).findSourceDealer;

    await expect(findSourceDealer.call(service, queryRunner, '113zMWQlhKKBUu5wOYtR', 'easterns-millersville')).resolves.toMatchObject({ id: 'dealer-millersville' });
  });

  it('starts the cycle with Millersville when there is no valid assignment history', async () => {
    const queryRunner = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS reengagement_due')) return [];
        if (sql.includes('FROM dealers')) return [
          { id: 'dealer-millersville', code: 'EAST-MILLERSVILLE', name: 'Easterns Millersville', timezone: 'America/New_York', routing_config: { allocation_key: 'easterns-millersville', allocation_order: 0 } },
          { id: 'dealer-white-marsh', code: 'EAST-WHITE-MARSH', name: 'Easterns Nissan of White Marsh', timezone: 'America/New_York', routing_config: { allocation_key: 'easterns-millersville', allocation_order: 1 } },
        ];
        if (sql.includes('FROM lead_dealers')) return [];
        return [];
      }),
    };
    const service = new ConversationWebhookService();
    const findSourceDealer = (service as unknown as {
      findSourceDealer: (...args: unknown[]) => Promise<{ id: string; name: string }>;
    }).findSourceDealer;

    await expect(findSourceDealer.call(service, queryRunner, '113zMWQlhKKBUu5wOYtR', 'easterns-millersville')).resolves.toMatchObject({ id: 'dealer-millersville' });
  });

  it('does not replace an existing lead name with the GHL fallback when the reply has no name', async () => {
    const queryRunner = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      isTransactionActive: true,
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS reengagement_due')) return [];
        if (sql.includes('FROM invalid_real_names')) return [{ normalized_value: 'lead' }];
        if (sql.includes('INSERT INTO webhook_events') && sql.includes('RETURNING')) return [{ event_id: 'evt-existing-name' }];
        if (sql.includes('FROM dealers')) return [{ id: 'dealer-stafford', code: 'STAFFORD', name: 'Offlease Motors Stafford', timezone: 'America/New_York', routing_config: {} }];
        if (sql.includes('SELECT l.id,l.canonical_phone,l.first_name,l.last_name,l.owner_dealer_id FROM leads l')) return [{ id: 'lead-existing', canonical_phone: '+13015550123', first_name: 'Ana', last_name: 'Torres' }];
        if (sql.includes('FROM leads l')) return [];
        if (sql.includes('FROM conversations')) return [{ id: 'conversation-existing', status: 'partial', qualification_snapshot: {}, location_snapshot: {} }];
        if (sql.includes('FROM conversation_messages')) return [{ body: 'I am looking for an SUV.', direction: 'inbound', occurred_at: new Date().toISOString() }];
        return [];
      }),
    };
    const service = new ConversationWebhookService({ createQueryRunner: () => queryRunner, query: vi.fn(async () => []) } as never);

    await service.acceptCustomerReplied(
      { message_body: 'I am looking for an SUV.', contact_phone: '+13015550123', channel: 'whatsapp' },
      'stafford',
      { contactId: 'ghl-contact-existing', conversationId: 'ghl-conversation-existing' },
    );

    const leadUpdate = queryRunner.query.mock.calls.find(([sql]) => sql.includes('UPDATE leads')) as [string, unknown[]] | undefined;
    expect(leadUpdate?.[0]).not.toContain('first_name =');
    expect(leadUpdate?.[1]).toEqual(['+13015550123', 'lead-existing']);
    const conversationUpdate = queryRunner.query.mock.calls.find(([sql]) => sql.includes('UPDATE conversations') && sql.includes('qualification_snapshot')) as [string, unknown[]] | undefined;
    expect(JSON.parse(String(conversationUpdate?.[1]?.[2]))).toMatchObject({ real_name: '', phone: '+13015550123' });
  });

  it('keeps Messenger blocked when the recent inbound text omits the phone', async () => {
    const queryRunner = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      isTransactionActive: true,
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS reengagement_due')) return [];
        if (sql.includes('INSERT INTO webhook_events') && sql.includes('RETURNING')) return [{ event_id: 'evt-messenger-phone' }];
        if (sql.includes('FROM dealers')) return [{ id: 'dealer-fredericksburg', code: 'FREDERICKSBURG', name: 'Off Lease Fredericksburg', timezone: 'America/New_York', routing_config: {} }];
        if (sql.includes('SELECT l.id,l.canonical_phone,l.first_name,l.last_name,l.owner_dealer_id FROM leads l')) return [];
        if (sql.includes('INSERT INTO leads')) return [{ id: 'lead-messenger-phone', canonical_phone: null, first_name: 'Lead', last_name: '' }];
        if (sql.includes('FROM conversations c')) return [];
        if (sql.includes('FROM conversations')) return [];
        if (sql.includes('INSERT INTO conversations')) return [{ id: 'conversation-messenger-phone', status: 'partial', qualification_snapshot: {}, location_snapshot: {} }];
        if (sql.includes('FROM conversation_messages')) return [{ body: 'Un SUV', direction: 'inbound', occurred_at: '2026-09-13T13:30:00.000Z' }];
        return [];
      }),
    };
    const service = new ConversationWebhookService({ createQueryRunner: () => queryRunner, query: vi.fn(async () => []) } as never);

    await service.acceptCustomerReplied(
      { message_body: 'Un SUV', contact_phone: '+1 (443) 814-4460', contact_name: 'Miguel Aparicio', channel: 'messenger' },
      'fredericksburg',
      { contactId: 'ghl-messenger-phone', conversationId: 'ghl-messenger-phone-conversation', testNow: new Date('2026-09-13T13:30:15.000Z') },
    );

    const leadInsert = queryRunner.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO leads')) as [string, unknown[]] | undefined;
    expect(leadInsert?.[1]?.[0]).toBeNull();
    const conversationUpdate = queryRunner.query.mock.calls.find(([sql]) => sql.includes('UPDATE conversations') && sql.includes('qualification_snapshot')) as [string, unknown[]] | undefined;
    expect(conversationUpdate?.[1]?.[1]).toBe('partial');
    expect(JSON.parse(String(conversationUpdate?.[1]?.[2]))).toMatchObject({ phone: '', vehicle_type: 'SUV' });
  });

  it('requires the GHL-normalized Messenger phone to match recent inbound text', async () => {
    const queryRunner = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      isTransactionActive: true,
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS reengagement_due')) return [];
        if (sql.includes('INSERT INTO webhook_events') && sql.includes('RETURNING')) return [{ event_id: 'evt-messenger-phone-match' }];
        if (sql.includes('FROM dealers')) return [{ id: 'dealer-fredericksburg', code: 'FREDERICKSBURG', name: 'Off Lease Fredericksburg', timezone: 'America/New_York', routing_config: {} }];
        if (sql.includes('SELECT l.id,l.canonical_phone,l.first_name,l.last_name,l.owner_dealer_id FROM leads l')) return [];
        if (sql.includes('INSERT INTO leads')) return [{ id: 'lead-messenger-phone-match', canonical_phone: null, first_name: 'Lead', last_name: '' }];
        if (sql.includes('FROM conversations c')) return [];
        if (sql.includes('FROM conversations')) return [];
        if (sql.includes('INSERT INTO conversations')) return [{ id: 'conversation-messenger-phone-match', status: 'partial', qualification_snapshot: {}, location_snapshot: {} }];
        if (sql.includes('FROM conversation_messages')) return [{ body: 'Mi número es 443-814-4460 y busco un SUV', direction: 'inbound', occurred_at: '2026-09-13T13:30:00.000Z' }];
        return [];
      }),
    };
    const service = new ConversationWebhookService({ createQueryRunner: () => queryRunner, query: vi.fn(async () => []) } as never);

    await service.acceptCustomerReplied(
      { message_body: 'Mi número es 443-814-4460 y busco un SUV', contact_phone: '+1 (443) 814-4460', contact_name: 'Miguel Aparicio', channel: 'messenger' },
      'fredericksburg',
      { contactId: 'ghl-messenger-phone-match', conversationId: 'ghl-messenger-phone-match-conversation', testNow: new Date('2026-09-13T13:30:15.000Z') },
    );

    const webhookInsert = queryRunner.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO webhook_events')) as [string, unknown[]] | undefined;
    expect(webhookInsert?.[0]).toContain('CURRENT_TIMESTAMP');
    const conversationUpdate = queryRunner.query.mock.calls.find(([sql]) => sql.includes('UPDATE conversations') && sql.includes('qualification_snapshot')) as [string, unknown[]] | undefined;
    expect(conversationUpdate?.[1]?.[1]).toBe('waiting_window');
    expect(JSON.parse(String(conversationUpdate?.[1]?.[2]))).toMatchObject({ phone: '+14438144460', vehicle_type: 'SUV', qualification_complete: true });
  });

  it('scopes stale-phone reentry protection to the target dealer', async () => {
    const runner = { query: vi.fn(async () => []) };
    const service = new ConversationWebhookService();

    await (service as unknown as {
      findStalePhoneReentry: (runner: unknown, phone: string, dealerId: string, now: Date) => Promise<unknown>;
    }).findStalePhoneReentry(runner, '+19198840000', 'dealer-fredericksburg', new Date('2026-09-20T12:00:00.000Z'));

    const [sql, params] = runner.query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain("COALESCE(ld.assigned_dealer_id, ld.dealer_id) = $3");
    expect(sql).toContain('ORDER BY ld.sent_at DESC');
    expect(params).toEqual(['+19198840000', '2026-09-17T12:00:00.000Z', 'dealer-fredericksburg']);
  });

  it('fails closed when a source Location ID matches more than one active dealer', async () => {
    const queryRunner = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      isTransactionActive: true,
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS reengagement_due')) return [];
        if (sql.includes('INSERT INTO webhook_events') && sql.includes('RETURNING')) return [{ event_id: 'evt-ambiguous-conversation' }];
        if (sql.includes('FROM dealers')) return [
          { id: 'dealer-one', code: 'STAFFORD', name: 'Stafford', timezone: 'America/New_York', routing_config: {} },
          { id: 'dealer-two', code: 'FREDERICKSBURG', name: 'Fredericksburg', timezone: 'America/New_York', routing_config: {} },
        ];
        return [];
      }),
    };
    const dataSource = { createQueryRunner: () => queryRunner, query: vi.fn() } as never;
    const service = new ConversationWebhookService(dataSource);

    await expect(service.acceptCustomerReplied(
      { message_body: 'I need an SUV.', contact_phone: '+13015550123', channel: 'whatsapp' },
      'stafford',
      { contactId: 'ghl-ambiguous-contact', conversationId: 'ghl-ambiguous-conversation' },
    )).rejects.toThrow('más de un dealer activo');
    expect(queryRunner.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO leads'))).toBe(false);
  });

  it('casts the conversation status parameter in the persistence update', async () => {
    const queryRunner = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      isTransactionActive: true,
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS reengagement_due')) return [];
        if (sql.includes('INSERT INTO webhook_events') && sql.includes('RETURNING')) return [{ event_id: 'evt-status-cast' }];
        if (sql.includes('FROM dealers')) return [{ id: 'dealer-stafford', code: 'STAFFORD', name: 'Stafford', timezone: 'America/New_York', routing_config: {} }];
        if (sql.includes('SELECT l.id,l.canonical_phone,l.first_name,l.last_name,l.owner_dealer_id FROM leads l')) return [{ id: 'lead-status-cast', canonical_phone: '+13015550123', first_name: 'Ana', last_name: 'Torres' }];
        if (sql.includes('FROM leads l')) return [];
        if (sql.includes('FROM conversations')) return [{ id: 'conversation-status-cast', status: 'partial', qualification_snapshot: {}, location_snapshot: {} }];
        if (sql.includes('FROM conversation_messages')) return [{ body: 'I need an SUV.', direction: 'inbound', occurred_at: new Date().toISOString() }];
        return [];
      }),
    };
    const service = new ConversationWebhookService({ createQueryRunner: () => queryRunner, query: vi.fn(async () => []) } as never);

    await service.acceptCustomerReplied(
      { message_body: 'I need an SUV.', contact_phone: '+13015550123', channel: 'whatsapp' },
      'stafford',
      { contactId: 'ghl-status-cast-contact', conversationId: 'ghl-status-cast-conversation' },
    );

    const conversationUpdate = queryRunner.query.mock.calls.find(([sql]) => sql.includes('UPDATE conversations') && sql.includes('qualification_snapshot')) as [string, unknown[]] | undefined;
    expect(conversationUpdate?.[0]).toContain('status = $2::varchar');
    expect(conversationUpdate?.[0]).toContain('qualification_snapshot = $3::jsonb');
    expect(conversationUpdate?.[0]).toContain('next_attempt_at = NULL');
  });

  it('ignora la cola cuando el mismo nombre y teléfono ya tienen otra conversación queued', async () => {
    const queryRunner = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      isTransactionActive: true,
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS reengagement_due')) return [];
        if (sql.includes('INSERT INTO webhook_events') && sql.includes('RETURNING')) return [{ event_id: 'evt-queued-duplicate' }];
        if (sql.includes('FROM dealers')) return [{ id: 'dealer-stafford', code: 'STAFFORD', name: 'Stafford', timezone: 'America/New_York', routing_config: {} }];
        if (sql.includes('SELECT l.id,l.canonical_phone,l.first_name,l.last_name,l.owner_dealer_id FROM leads l')) return [];
        if (sql.includes('INSERT INTO leads')) return [{ id: 'lead-new', canonical_phone: '+13015550123', first_name: 'Ana', last_name: 'Torres' }];
        if (sql.includes('FROM conversations c\n')) return [{
          id: 'lead-queued',
          first_name: 'Ana',
          last_name: 'Torres',
          canonical_phone: '+13015550123',
          conversation_id: 'conversation-queued',
          conversation_status: 'queued',
          status: 'pending',
        }];
        if (sql.includes('FROM conversations')) return [];
        if (sql.includes('INSERT INTO conversations')) return [{ id: 'conversation-new', status: 'partial', qualification_snapshot: {}, location_snapshot: {} }];
        if (sql.includes('FROM conversation_messages')) return [{ body: 'I am looking for an SUV.\n+13015550123', direction: 'inbound', occurred_at: new Date().toISOString() }];
        return [];
      }),
    };
    const service = new ConversationWebhookService({ createQueryRunner: () => queryRunner, query: vi.fn(async () => []) } as never);

    const result = await service.acceptCustomerReplied(
      { message_body: 'I am looking for an SUV.', contact_phone: '+13015550123', contact_name: 'Ana Torres', channel: 'whatsapp' },
      'stafford',
      { contactId: 'ghl-new-contact', conversationId: 'ghl-new-conversation' },
    );

    expect(result).toMatchObject({ accepted: true, status: 'processed' });
    expect(queryRunner.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO lead_dealers'))).toBe(false);
    const duplicateUpdate = queryRunner.query.mock.calls.find(([sql]) => sql.includes('status = $2::varchar')) as [string, unknown[]] | undefined;
    expect(duplicateUpdate?.[1]).toEqual(['conversation-new', 'duplicate_ignored', expect.any(String), expect.any(String), expect.any(String)]);
    expect(queryRunner.commitTransaction).toHaveBeenCalled();
  });

  it('debounces a route-ready conversation for 15 seconds after capture', () => {
    const now = new Date('2026-09-11T14:00:00.000Z');
    const result = evaluateStatus(completeSnapshot, easternsLocation, easternsDealer, 'easterns', now, 'capture');

    expect(result.status).toBe('waiting_window');
    expect(result.nextAttemptAt).toBe(new Date(now.getTime() + CONVERSATION_STABILIZATION_MS).toISOString());
  });

  it('opens Stafford with only phone and vehicle because down is additive', () => {
    const now = new Date('2026-09-11T14:00:00.000Z');
    expect(evaluateStatus(staffordVehicleOnlySnapshot, easternsLocation, { timezone: 'America/New_York', routing_config: {} }, 'stafford', now, 'capture'))
      .toEqual({ status: 'waiting_window', nextAttemptAt: '2026-09-11T14:00:15.000Z' });
  });

  it('routes a Stafford WhatsApp lead with a hidden $500 down payment to waiting_window', () => {
    const normalized = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      phone: '+13015550123',
      message: 'Honda Civic\n500',
    });
    expect(normalized).toMatchObject({ vehicle_type: 'Honda Civic', down_payment: '' });

    const now = new Date('2026-09-11T14:00:00.000Z');
    expect(evaluateStatus(normalized, easternsLocation, { timezone: 'America/New_York', routing_config: {} }, 'stafford', now, 'capture'))
      .toEqual({ status: 'waiting_window', nextAttemptAt: '2026-09-11T14:00:15.000Z' });
  });

  it('opens a normal Action conversation with phone and vehicle without an Offlease down gate', () => {
    const now = new Date('2026-09-11T14:00:00.000Z');
    expect(evaluateStatus({ phone: '+13015550123', vehicle_type: 'Sedan', down_payment: '', qualification_complete: false }, easternsLocation, { timezone: 'America/New_York', routing_config: {} }, 'action-cars', now, 'capture'))
      .toEqual({ status: 'waiting_window', nextAttemptAt: '2026-09-11T14:00:15.000Z' });
  });

  it('keeps a normal Action conversation partial when the vehicle is missing', () => {
    const now = new Date('2026-09-11T14:00:00.000Z');
    expect(evaluateStatus({ phone: '+13015550123', vehicle_type: '', down_payment: '5000', qualification_complete: false }, easternsLocation, { timezone: 'America/New_York', routing_config: {} }, 'action-cars', now, 'capture'))
      .toEqual({ status: 'partial', nextAttemptAt: null });
  });

  it('does not block any configured dealer when phone and vehicle are present', () => {
    const now = new Date('2026-09-11T14:00:00.000Z');
    const allSources = Object.keys(GHL_SOURCE_CONFIG) as Array<keyof typeof GHL_SOURCE_CONFIG>;
    for (const source of allSources) {
      expect(evaluateStatus({ phone: '+13015550123', vehicle_type: 'Sedan', down_payment: '' }, easternsLocation, { timezone: 'America/New_York', routing_config: {} }, source, now, 'capture'))
        .toEqual({ status: 'waiting_window', nextAttemptAt: '2026-09-11T14:00:15.000Z' });
    }
  });

  it('schedules the first incomplete check 30 minutes after the window opens', () => {
    const now = new Date('2026-09-11T14:00:15.000Z');
    expect(evaluateStatus(staffordVehicleOnlySnapshot, easternsLocation, { timezone: 'America/New_York', routing_config: {} }, 'stafford', now, 'due', '2026-09-11T14:00:00.000Z'))
      .toEqual({ status: 'waiting_window', nextAttemptAt: '2026-09-11T14:30:00.000Z' });
  });

  it.each(['country', 'lucki'] as const)('moves %s through the waiting window after native WhatsApp qualification', (source) => {
    const now = new Date('2026-09-11T14:00:15.000Z');
    expect(evaluateStatus({ phone: '+13015550123', vehicle_type: 'SUV', down_payment: '', qualification_complete: false }, easternsLocation, { timezone: 'America/New_York', routing_config: {} }, source, now, 'due', '2026-09-11T14:00:00.000Z'))
      .toEqual({ status: 'waiting_window', nextAttemptAt: '2026-09-11T14:30:00.000Z' });
  });

  it('keeps the same 30-minute cadence overnight', () => {
    const now = new Date('2026-09-11T20:00:15.000Z');
    expect(evaluateStatus(staffordVehicleOnlySnapshot, easternsLocation, { timezone: 'America/New_York', routing_config: {} }, 'stafford', now, 'due', '2026-09-11T20:00:00.000Z'))
      .toEqual({ status: 'waiting_window', nextAttemptAt: '2026-09-11T20:30:00.000Z' });
  });

  it('keeps Stafford WhatsApp partial when the vehicle is missing', () => {
    const now = new Date('2026-09-11T14:00:00.000Z');
    expect(evaluateStatus({ ...staffordVehicleOnlySnapshot, vehicle_type: '' }, easternsLocation, { timezone: 'America/New_York', routing_config: {} }, 'stafford', now, 'capture'))
      .toEqual({ status: 'partial', nextAttemptAt: null });
  });

  it('opens Stafford wait when the SUV minimum down is present', () => {
    const now = new Date('2026-09-11T14:00:00.000Z');
    const result = evaluateStatus(staffordWithDownSnapshot, easternsLocation, { timezone: 'America/New_York', routing_config: {} }, 'stafford', now, 'capture');
    expect(result).toEqual({ status: 'waiting_window', nextAttemptAt: '2026-09-11T14:00:15.000Z' });
  });

  it.each([
    ['stafford', 'Honda Civic', '1499'],
    ['fredericksburg', 'Toyota Corolla', '1499'],
    ['fredericksburg-2', 'Toyota Tacoma', '2999'],
  ] as const)('does not block %s below the vehicle minimum (%s)', (source, vehicle, down) => {
    const now = new Date('2026-09-11T14:00:00.000Z');
    expect(evaluateStatus({ phone: '+13015550123', vehicle_type: vehicle, down_payment: down, qualification_complete: false }, easternsLocation, { timezone: 'America/New_York', routing_config: {} }, source, now, 'capture'))
      .toEqual({ status: 'waiting_window', nextAttemptAt: '2026-09-11T14:00:15.000Z' });
  });

  it('accepts an Offlease trade-in even when the cash amount is below the vehicle minimum', () => {
    const now = new Date('2026-09-11T14:00:00.000Z');
    expect(evaluateStatus({ phone: '+13015550123', vehicle_type: 'Toyota Tacoma', down_payment: '2000 + trade-in', qualification_complete: false }, easternsLocation, { timezone: 'America/New_York', routing_config: {} }, 'fredericksburg', now, 'capture'))
      .toEqual({ status: 'waiting_window', nextAttemptAt: '2026-09-11T14:00:15.000Z' });
  });

  it('accepts a trade-in-only Offlease down payment', () => {
    const now = new Date('2026-09-11T14:00:00.000Z');
    expect(evaluateStatus({ phone: '+13015550123', vehicle_type: 'Toyota Tacoma', down_payment: 'trade-in', qualification_complete: false }, easternsLocation, { timezone: 'America/New_York', routing_config: {} }, 'stafford', now, 'capture'))
      .toEqual({ status: 'waiting_window', nextAttemptAt: '2026-09-11T14:00:15.000Z' });
  });

  it.each([
    ['stafford', 'Honda Civic', '1500'],
    ['fredericksburg', 'Chevrolet Camaro', '2000'],
    ['fredericksburg-2', 'Toyota Tacoma', '3000'],
    ['fredericksburg', 'Toyota Tacoma', 'Cash'],
  ] as const)('opens %s when vehicle, phone and required down are present', (source, vehicle, down) => {
    const now = new Date('2026-09-11T14:00:00.000Z');
    expect(evaluateStatus({ phone: '+13015550123', vehicle_type: vehicle, down_payment: down, qualification_complete: false }, easternsLocation, { timezone: 'America/New_York', routing_config: {} }, source, now, 'capture'))
      .toEqual({ status: 'waiting_window', nextAttemptAt: '2026-09-11T14:00:15.000Z' });
  });

  it('starts the five-cycle recovery window after the stabilization window', () => {
    const now = new Date('2026-09-11T14:00:15.000Z');
    const result = evaluateStatus(completeSnapshot, easternsLocation, easternsDealer, 'easterns', now, 'due', '2026-09-11T14:00:00.000Z');

    expect(result).toEqual({ status: 'waiting_window', nextAttemptAt: '2026-09-11T14:05:15.000Z' });
  });

  it('keeps a routing-ready lead in waiting_window while recovery cycles remain', () => {
    const now = new Date('2026-09-11T14:00:00.000Z');
    const result = evaluateStatus(completeSnapshot, easternsLocation, easternsDealer, 'easterns', now, 'due', '2026-09-11T14:00:00.000Z', 0);

    expect(result).toEqual({ status: 'waiting_window', nextAttemptAt: '2026-09-11T14:05:00.000Z' });
  });

  it('keeps incomplete conversations until two hours have elapsed', () => {
    const now = new Date('2026-09-11T14:29:59.000Z');
    const result = evaluateStatus(incompleteSnapshot, easternsLocation, easternsDealer, 'easterns', now, 'due', '2026-09-11T14:00:00.000Z');

    expect(result.status).toBe('waiting_window');
    expect(result.nextAttemptAt).toBe('2026-09-11T14:30:00.000Z');
    expect(evaluateStatus(incompleteSnapshot, easternsLocation, easternsDealer, 'easterns', new Date('2026-09-11T16:00:00.000Z'), 'due', '2026-09-11T14:00:00.000Z', 3))
      .toEqual({ status: 'ready', nextAttemptAt: null });
  });

  it('uses two hours for incomplete conversations overnight', () => {
    const now = new Date('2026-09-11T20:00:00.000Z');
    const result = evaluateStatus(incompleteSnapshot, easternsLocation, easternsDealer, 'easterns', now, 'due', '2026-09-11T20:00:00.000Z');

    expect(result.status).toBe('waiting_window');
    expect(result.nextAttemptAt).toBe('2026-09-11T20:30:00.000Z');
  });

  it('uses the same 30-minute schedule regardless of dealer timezone', () => {
    const now = new Date('2026-09-11T19:30:00.000Z');
    const result = evaluateStatus(incompleteSnapshot, easternsLocation, { timezone: 'America/New_York', routing_config: {} }, 'easterns', now, 'due', now.toISOString());

    expect(result.nextAttemptAt).toBe('2026-09-11T20:00:00.000Z');
  });

  it('uses the fast schedule with or without documents once the handoff fields are complete', () => {
    const now = new Date('2026-09-11T14:00:00.000Z');
    for (const documents of ['', 'identification: yes, income proof: yes']) {
      expect(evaluateStatus({ ...completeSnapshot, documents }, easternsLocation, easternsDealer, 'easterns', now, 'due', now.toISOString(), 0))
        .toEqual({ status: 'waiting_window', nextAttemptAt: '2026-09-11T14:05:00.000Z' });
    }
  });

  it('promotes a corrected phone from the conversation to the existing lead', async () => {
    const queryRunner = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      isTransactionActive: true,
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS reengagement_due')) return [];
        if (sql.includes('INSERT INTO webhook_events') && sql.includes('RETURNING')) return [{ event_id: 'evt-phone-correction' }];
        if (sql.includes('FROM dealers')) return [{ id: 'dealer-stafford', code: 'STAFFORD', name: 'Stafford', timezone: 'America/New_York', routing_config: {} }];
        if (sql.includes('SELECT l.id,l.canonical_phone,l.first_name,l.last_name,l.owner_dealer_id FROM leads l')) return [{ id: 'lead-phone-correction', canonical_phone: '+13015550123', first_name: 'Ana', last_name: 'Torres' }];
        if (sql.includes('FROM conversations')) return [{ id: 'conversation-phone-correction', status: 'partial', qualification_snapshot: {}, location_snapshot: {} }];
        if (sql.includes('FROM conversation_messages')) return [{ body: 'Mi nuevo número es 804-309-2531', direction: 'inbound', occurred_at: new Date().toISOString() }];
        if (sql.includes('UPDATE leads') && sql.includes('canonical_phone = $2')) return [{ id: 'lead-phone-correction', canonical_phone: '+18043092531', first_name: 'Ana', last_name: 'Torres' }];
        return [];
      }),
    };
    const service = new ConversationWebhookService({ createQueryRunner: () => queryRunner, query: vi.fn(async () => []) } as never);

    await service.acceptCustomerReplied(
      { message_body: 'Mi nuevo número es 804-309-2531', contact_phone: '+13015550123', channel: 'whatsapp' },
      'stafford',
      { contactId: 'ghl-phone-correction-contact', conversationId: 'ghl-phone-correction-conversation' },
    );

    const phoneUpdate = queryRunner.query.mock.calls.find(([sql]) => sql.includes('UPDATE leads') && sql.includes('canonical_phone = $2')) as [string, unknown[]] | undefined;
    expect(phoneUpdate?.[1]).toEqual(['lead-phone-correction', '+18043092531']);
  });

  it('keeps an Easterns phone-and-vehicle capture visible during stabilization without georouting it', () => {
    const now = new Date('2026-09-11T14:00:00.000Z');
    const result = evaluateStatus({ phone: '+13015550123', vehicle_type: 'SUV', qualification_complete: false }, { city: null, state: null, zip_code: null, easterns_zone: null }, easternsDealer, 'easterns', now, 'capture');

    expect(result.status).toBe('waiting_window');
    expect(result.nextAttemptAt).toBe(new Date(now.getTime() + CONVERSATION_STABILIZATION_MS).toISOString());
  });

  it('does not release an Easterns phone-and-vehicle capture without a location after two hours', () => {
    const now = new Date('2026-09-11T16:00:00.000Z');
    const result = evaluateStatus({ phone: '+13015550123', vehicle_type: 'SUV' }, { city: null, state: null, zip_code: null, easterns_zone: null }, easternsDealer, 'easterns', now, 'due', '2026-09-11T14:00:00.000Z');

    expect(result).toEqual({ status: 'partial', nextAttemptAt: null });
  });

  it('assigns an immediate due time to manually waiting conversations without next_attempt_at', async () => {
    const dataSource = {
      query: vi.fn().mockResolvedValue([]),
    };
    const service = new ConversationWebhookService(dataSource as never);

    await service.processDueConversations(new Date('2026-09-11T14:00:00.000Z'));

    expect(dataSource.query).toHaveBeenCalledWith(expect.stringContaining("SET next_attempt_at = $1::timestamptz"), ['2026-09-11T14:00:00.000Z']);
    const repairCall = dataSource.query.mock.calls.find(([sql]) => String(sql).includes("WHERE status = 'waiting_window' AND next_attempt_at IS NULL"));
    expect(repairCall?.[0]).toContain("WHERE status = 'waiting_window' AND next_attempt_at IS NULL");
  });

  it('can skip the secondary active reconciliation for the external scheduler', async () => {
    const dataSource = {
      query: vi.fn().mockResolvedValue([]),
    };
    const service = new ConversationWebhookService(dataSource as never);

    await service.processDueConversations(new Date('2026-09-11T14:00:00.000Z'), { reconcileActive: false });

    expect(dataSource.query.mock.calls.some(([sql]) => String(sql).includes("status IN ('partial', 'waiting_window', 'stale_phone_ignored')"))).toBe(false);
  });

  it('keeps the internal due poll independent from slow reconciliation and Guard work', async () => {
    const service = new ConversationWebhookService();
    const processDue = vi.spyOn(service, 'processDueConversations').mockResolvedValue({
      accepted: true,
      processed: 0,
      advanced: 0,
      skipped: 0,
      remainingDue: 0,
      guardContactIds: [],
    });

    await (service as unknown as { pollDueConversations: () => Promise<void> }).pollDueConversations();

    expect(processDue).toHaveBeenCalledWith(undefined, {
      reconcileActive: false,
      runGuard: false,
      recentOnly: true,
    });
  });

  it('runs a separate targeted Guard poll for partial recoveries once their retry is due', async () => {
    const service = new ConversationWebhookService();
    vi.spyOn(service, 'getDueConversationHealth').mockResolvedValue({
      accepted: true,
      checkedAt: '2026-11-18T19:15:00.000Z',
      waitingWindowCount: 0,
      overdueCount: 0,
      missingNextAttemptCount: 0,
      oldestDueAt: null,
      partialRecoveryDueCount: 1,
      partialGuardContactIds: ['small-rv-contact'],
      guardRetryContactIds: [],
      overdueConversations: [],
    });
    const runGhlGuard = vi.spyOn(service, 'runGhlGuard').mockResolvedValue({
      enabled: true,
      skipped: false,
      selected: 1,
      fetched: 1,
      inserted: 0,
      repaired: 1,
      failed: 0,
    });

    await (service as unknown as { pollDuePartialRecoveries: () => Promise<void> }).pollDuePartialRecoveries();

    expect(runGhlGuard).toHaveBeenCalledWith(expect.any(Date), {
      contactIds: ['small-rv-contact'],
      force: true,
      recentOnly: true,
    });
  });

  it('reabre un webhook marcado como failed para que un reintento no se pierda como duplicado', async () => {
    const queryRunner = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      isTransactionActive: true,
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS reengagement_due')) return [];
        if (sql.includes('SET LOCAL lock_timeout')) return [];
        if (sql.includes('pg_advisory_xact_lock')) return [];
        if (sql.includes('FROM lead_deletion_suppressions')) return [];
        if (sql.includes('INSERT INTO webhook_events') && sql.includes('RETURNING')) return [{ event_id: 'evt-retry-failed' }];
        if (sql.includes('max(history_pruned_before)')) return [];
        throw new Error('simulated downstream latency');
      }),
    };
    const dataSource = {
      createQueryRunner: () => queryRunner,
      query: vi.fn(async () => []),
    };
    const service = new ConversationWebhookService(dataSource as never);

    await expect(service.acceptCustomerReplied(
      { message_body: 'Busco un SUV', channel: 'messenger' },
      'fredericksburg',
      { contactId: 'ghl-retry-contact', conversationId: 'ghl-retry-conversation' },
    )).rejects.toThrow('simulated downstream latency');

    const eventInsert = queryRunner.query.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO webhook_events')) as [string, unknown[]] | undefined;
    expect(eventInsert?.[0]).toContain("WHERE webhook_events.status = 'failed'");
    expect(queryRunner.rollbackTransaction).toHaveBeenCalled();
    expect(dataSource.query).toHaveBeenCalled();
  });

  it('suprime un webhook de un contacto purgado sin reconstruir el lead', async () => {
    const queryRunner = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      isTransactionActive: true,
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS reengagement_due')) return [];
        if (sql.includes('SET LOCAL lock_timeout')) return [];
        if (sql.includes('pg_advisory_xact_lock')) return [];
        if (sql.includes('INSERT INTO webhook_events') && sql.includes('RETURNING')) return [{ event_id: 'evt-suppressed' }];
        if (sql.includes('FROM lead_deletion_suppressions')) return [{ '?column?': 1 }];
        return [];
      }),
    };
    const service = new ConversationWebhookService({ createQueryRunner: () => queryRunner, query: vi.fn(async () => []) } as never);

    await expect(service.acceptCustomerReplied(
      { message_body: 'Todavía busco un SUV', channel: 'messenger' },
      'fredericksburg',
      { contactId: 'ghl-suppressed-contact', conversationId: 'ghl-suppressed-conversation' },
    )).resolves.toMatchObject({
      accepted: true,
      conversationId: 'ghl-suppressed-conversation',
      status: 'suppressed',
    });

    expect(queryRunner.query.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO leads'))).toBe(false);
    expect(queryRunner.query.mock.calls.some(([sql]) => String(sql).includes("status = 'suppressed'"))).toBe(true);
    expect(queryRunner.commitTransaction).toHaveBeenCalledOnce();
  });

  it('reconciles active conversations every due poll and starts the five-cycle window', async () => {
    const transcript = [
      'What vehicle are you looking for?',
      'Honda Civic',
      'What is your phone number?',
      '804-970-1204',
      'How much can you put down?',
      '2000',
      'When are you planning to buy?',
      'This month',
      'Do you have ID and proof of income?',
      'Yes, I have my passport and bank statements.',
    ].join('\n');
    const runner = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      isTransactionActive: true,
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS reengagement_due')) return [];
        if (sql.includes('SELECT c.id, c.channel')) return [{
          id: 'conversation-reconcile',
          channel: 'messenger',
          ghl_location_id: GHL_SOURCE_CONFIG.easterns.locationId,
          ghl_contact_id: 'contact-reconcile',
          status: 'stale_phone_ignored',
          qualification_snapshot: { real_name: '', profile_name: 'Emma Oertly', phone: '', vehicle_type: '', down_payment: '', purchase_timeline: '', documents: '', identification: '', bank_account: '', qualification_memory: '', qualification_complete: false, missing_qualification: [] },
          location_snapshot: { city: 'Laurel', state: 'MD', zip_code: null, easterns_zone: null },
          ready_at: null,
          lead_id: 'lead-reconcile',
          canonical_phone: null,
          first_name: 'Emma',
          last_name: 'Oertly',
        }];
        if (sql.includes('FROM conversation_messages cm')) return transcript.split('\n').map((body) => ({ body, direction: 'inbound', occurred_at: '2026-09-11T14:00:00.000Z' }));
        if (sql.includes('FROM dealers')) return [{ id: 'dealer-easterns', code: 'EAST', name: 'Easterns Automotive Group', timezone: 'America/New_York', routing_config: {} }];
        if (sql.includes('FROM lead_dealers')) return [];
        if (sql.includes('SELECT l.id, l.first_name, l.last_name, l.canonical_phone')) return [];
        return [];
      }),
    };
    const dataSource = {
      query: vi.fn(async (sql: string) => sql.includes('FROM conversations') && sql.includes("status IN ('partial', 'waiting_window', 'stale_phone_ignored')") ? [{ id: 'conversation-reconcile' }] : []),
      createQueryRunner: vi.fn(() => runner),
    };
    const service = new ConversationWebhookService(dataSource as never, {} as never);

    await service.processDueConversations(new Date('2026-09-11T14:00:30.000Z'));

    const snapshotUpdate = runner.query.mock.calls.find(([sql]) => sql.includes('qualification_snapshot = $3::jsonb')) as [string, unknown[]] | undefined;
    expect(JSON.parse(String(snapshotUpdate?.[1]?.[2]))).toMatchObject({
      real_name: 'Emma Oertly',
      phone: '+18049701204',
      vehicle_type: 'Honda Civic',
      down_payment: '2000',
      purchase_timeline: 'this month',
      qualification_complete: true,
    });
    expect((runner.query.mock.calls as unknown as Array<[string, unknown[]]>).some(([sql, params]) => sql.includes('qualification_snapshot = $3::jsonb') && params?.[1] === 'waiting_window')).toBe(true);
    expect(dataSource.query.mock.calls.some(([sql]) => String(sql).includes("status IN ('partial', 'waiting_window', 'stale_phone_ignored')"))).toBe(true);
    const reconciliationQuery = dataSource.query.mock.calls.find(([sql]) => String(sql).includes("status IN ('partial', 'waiting_window', 'stale_phone_ignored')"));
    expect(String(reconciliationQuery?.[0])).toContain('ORDER BY updated_at DESC');
    expect(String(reconciliationQuery?.[0])).toContain("status <> 'queued'");
    expect(String(reconciliationQuery?.[0])).toContain("queued_sibling.status = 'queued'");
  });

  it('puts Danilo\'s historical Fredericksburg-2 row into the five-cycle window after repairing Ford F--150', async () => {
    const now = new Date('2026-09-24T01:12:32.000Z');
    const transcript = [
      'informacion',
      'Ford f150 fx4',
      '571 379 6440',
      '3k',
      'Pero no kiero algo caro',
      'Estoy mirando aver si me interasa algo',
      'Si tienes algo que me interese si',
      'Si pero primero kiero ver los carros aver cual me interesa',
      'Muestrame las fotos',
      'Si porfavor',
      'Ok',
      'Manda las fotos',
    ].map((body) => ({ body, direction: 'inbound', occurred_at: '2026-09-23T23:05:53.446Z' }));
    const runner = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      isTransactionActive: true,
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS reengagement_due')) return [];
        if (sql.includes('SELECT c.id, c.channel')) return [{
          id: 'conversation-danilo',
          channel: 'messenger',
          ghl_location_id: GHL_SOURCE_CONFIG['fredericksburg-2'].locationId,
          ghl_contact_id: 'enQpn8BKK97PJLtjLH8w',
          ghl_conversation_id: 'contact:enQpn8BKK97PJLtjLH8w:messenger',
          status: 'partial',
          qualification_snapshot: {
            phone: '+15713796440',
            real_name: 'Danilo Rivera',
            down_payment: '3000',
            vehicle_type: 'Ford F--150',
            qualification_complete: false,
            missing_qualification: ['vehicle_type', 'down_payment_minimum'],
          },
          location_snapshot: { city: null, state: null, zip_code: null, easterns_zone: null },
          ready_at: null,
          next_attempt_at: null,
          last_message_at: '2026-09-23T23:05:53.446Z',
          lead_id: 'lead-danilo',
          canonical_phone: '+15713796440',
          first_name: 'Danilo',
          last_name: 'Rivera',
        }];
        if (sql.includes('FROM conversation_messages cm')) return transcript;
        if (sql.includes('FROM dealers')) return [{ id: 'c1e7db6d-d38d-43f7-a546-fbff7000b0c6', code: 'FRED-2', name: 'Off Lease Motors Fredericksburg 2', timezone: 'America/New_York', routing_config: {} }];
        if (sql.includes('FROM lead_dealers')) return [];
        if (sql.includes('MAX(transition_number)')) return [{ transition_number: 1 }];
        return [];
      }),
    };
    const dataSource = {
      query: vi.fn(async (sql: string) => sql.includes('FROM conversations') && sql.includes("status IN ('partial', 'waiting_window', 'stale_phone_ignored')")
        ? [{ id: 'conversation-danilo' }]
        : []),
      createQueryRunner: vi.fn(() => runner),
    };
    const service = new ConversationWebhookService(dataSource as never);

    await service.processDueConversations(now);

    const snapshotUpdate = runner.query.mock.calls.find(([sql]) => sql.includes('qualification_snapshot = $3::jsonb')) as [string, unknown[]] | undefined;
    expect(JSON.parse(String(snapshotUpdate?.[1]?.[2]))).toMatchObject({
      vehicle_type: 'Ford F-150',
      vehicle_category: 'truck',
      required_down_payment: 3000,
      down_payment_sufficient: true,
      qualification_complete: true,
      missing_qualification: [],
    });
    expect((runner.query.mock.calls as unknown as Array<[string, unknown[]]>).some(([sql, params]) => sql.includes('qualification_snapshot = $3::jsonb') && params?.[1] === 'waiting_window')).toBe(true);
    expect(runner.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO lead_dealers'))).toBe(false);
  });

  it('records an InvalidPhoneNumber processing attempt before propagating the failure', async () => {
    const processingAudit = { recordFromPayload: vi.fn().mockResolvedValue(undefined) };
    const service = new ConversationWebhookService(undefined, undefined, undefined, processingAudit as never);

    await expect(service.acceptCustomerReplied(
      { message_body: 'Busco una SUV', contact_phone: '555-019', contact_name: 'Invalid Phone', channel: 'messenger' },
      'arlington',
      { contactId: 'invalid-phone-contact', requestId: 'request-invalid-phone' },
    )).rejects.toMatchObject({ name: 'InvalidPhoneNumber' });

    expect(processingAudit.recordFromPayload).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'request-invalid-phone',
      status: 'InvalidPhoneNumber',
      errorCode: 'InvalidPhoneNumber',
      metadata: expect.objectContaining({ exception: 'InvalidPhoneNumber' }),
    }));
  });

  it('rejects another source location before persisting an event', async () => {
    const runner = {
      connect: vi.fn(),
      startTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn(),
      isTransactionActive: true,
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS reengagement_due')) return [];
        if (sql.includes('INSERT INTO webhook_events') && sql.includes('RETURNING')) return [{ event_id: 'unmapped-event' }];
        if (sql.includes('FROM dealers')) return [];
        return [];
      }),
    };
    const dataSource = {
      createQueryRunner: vi.fn(() => runner),
      query: vi.fn().mockResolvedValue([]),
    };
    const processingAudit = { recordFromPayload: vi.fn().mockResolvedValue(undefined) };
    const service = new ConversationWebhookService(dataSource as never, undefined, undefined, processingAudit as never);

    await expect(service.acceptCustomerReplied(
      {
        event_id: 'unmapped-event',
        locationId: 'unmapped_location_123',
        message_body: 'Busco una SUV',
        contact_phone: '+15405550123',
        contact_name: 'Unmapped Lead',
        channel: 'messenger',
      },
      'arlington',
      { contactId: 'unmapped-contact', requestId: 'request-unmapped-location' },
    )).rejects.toMatchObject({ name: 'UnprocessableEntityException' });

    expect(processingAudit.recordFromPayload).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'request-unmapped-location',
      status: 'failed',
      errorCode: 'UnprocessableEntityException',
    }));
    expect(runner.startTransaction).not.toHaveBeenCalled();
  });
});
