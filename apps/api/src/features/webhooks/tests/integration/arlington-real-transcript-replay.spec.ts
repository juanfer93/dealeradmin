import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConversationWebhookService } from '../../application/conversation-webhook.service';

const databaseUrl = process.env.ARLINGTON_REAL_REPLAY_DATABASE_URL || process.env.DATABASE_URL;
const describeDatabase = databaseUrl && /(localhost|127\.0\.0\.1)/i.test(databaseUrl) ? describe : describe.skip;

describeDatabase('Arlington real GHL transcript replay', () => {
  let dataSource: DataSource;
  const suffix = `arlington-real-replay-${Date.now()}`;
  const cases = [
    {
      label: 'Alonzo Gerber / exact Arlington Messenger transcript with tacomo spelling',
      expectedRealName: 'Alonzo Gerber',
      contactName: 'Alonzo Gerber',
      phone: '+12402740544',
      messages: [
        'Hola',
        'Una tacomo manual de 4 puerta',
        '2402740544',
        'Con 5000',
        'Mandame la direccion para yegar ber los beiculos',
      ],
      phoneMessageIndex: 2,
      phoneMetadataIndex: 2,
      expectedVehicle: 'Tacoma',
      expectedPhone: '+12402740544',
      expectedIntent: '',
      shouldQueue: true,
    },
    {
      label: 'Paolitha Garcia / persisted GHL turns',
      expectedRealName: undefined,
      contactName: 'Paolitha Garcia',
      phone: '+15716161220',
      messages: [
        'Quiero financiar un auto',
        'Una troca',
        'Y si no tengo para el enganche',
      ],
      phoneMessageIndex: null,
      phoneMetadataIndex: 2,
      expectedVehicle: 'truck',
      expectedPhone: '',
      expectedIntent: '',
      shouldQueue: false,
    },
    {
      label: 'Steve de la Cruz / persisted GHL turns stay blocked without vehicle',
      expectedRealName: undefined,
      contactName: 'Steve de la Cruz',
      phone: '+15406766165',
      messages: [
        '¿Hay algún descuento o promoción actualmente disponible?',
        'Si dependiendo lo que me ofrezcan',
        'Tengo licencia de conducir, pasaporte, colillas de pago',
        'Sería para el mes de octubre si es buena la oferta y tasa de interés que trabajen',
        'Si',
      ],
      phoneMessageIndex: null,
      phoneMetadataIndex: 0,
      expectedVehicle: '',
      expectedPhone: '',
      expectedIntent: '',
      shouldQueue: false,
    },
    {
      label: 'Steve de la Cruz / complete GHL transcript',
      expectedRealName: undefined,
      contactName: 'Steve de la Cruz',
      phone: '+15406766165',
      messages: [
        'Page: Ventas de Autos de Arlington Motors. ¿Hay algún descuento o promoción actualmente disponible?',
        'Estoy buscando honda pilot del 2023 o 2024',
        'Pueden enviarme por correo: steve.delacruzn@gmail.com',
        'Por texto de preferencia, porque tengo bloqueo de números que no sean de mis contactos guardados: (540)676-6165',
        'Si dependiendo lo que me ofrezcan',
        'Tengo licencia de conducir, pasaporte, colillas de pago',
        'Sería para el mes de octubre si es buena la oferta y tasa de interés que trabajen',
        'Si',
      ],
      phoneMessageIndex: 3,
      phoneMetadataIndex: 0,
      expectedVehicle: 'Honda Pilot 2023 o 2024',
      expectedPhone: '+15406766165',
      expectedIntent: '',
      shouldQueue: true,
    },
    {
      label: 'Paolitha Garcia / complete GHL transcript',
      expectedRealName: undefined,
      contactName: 'Paolitha Garcia',
      phone: '+15716161220',
      messages: [
        'Quiero financiar un auto',
        'Una troca',
        '(571) 616-1220',
        'Y si no tengo para el enganche',
      ],
      phoneMessageIndex: 2,
      phoneMetadataIndex: 2,
      expectedVehicle: 'truck',
      expectedPhone: '+15716161220',
      expectedIntent: '',
      shouldQueue: true,
    },
    {
      label: 'Andrea / Messenger transcript with decorated profile name and payment answer',
      contactName: 'Andrea⚘️',
      phone: '+15715162438',
      messages: [
        'Quiero financiar un auto',
        'Ando en busca de honda oh un Toyota',
        'Un Sedan 🚘',
        '5715162438',
        '$2000',
        'Lo necesito lo más pronto Sería esta semana',
        'Me pagan cheque',
        'Licencia y pasaporte',
      ],
      phoneMessageIndex: 3,
      phoneMetadataIndex: 0,
      expectedRealName: 'Andrea⚘️',
      expectedVehicle: 'Sedan',
      expectedPhone: '+15715162438',
      expectedIntent: '',
      shouldQueue: true,
    },
    {
      label: 'Carlos Inzunza / explicit Arlington vehicle seller',
      expectedRealName: 'Carlos Inzunza QA',
      contactName: 'Carlos Inzunza QA',
      phone: '+15550100999',
      messages: [
        'I am selling a tacoma 2021 trd sport 4 doors 2 axles',
        'selling',
        'just sell it',
        '+15550100999',
      ],
      phoneMessageIndex: 3,
      phoneMetadataIndex: 0,
      expectedVehicle: 'Tacoma 2021',
      expectedPhone: '+15550100999',
      expectedIntent: 'sell',
      shouldQueue: true,
    },
  ] as const;

  const ids = cases.map((_, index) => ({
    contactId: `${suffix}-${index}-contact`,
    conversationId: `${suffix}-${index}-conversation`,
  }));

  beforeAll(async () => {
    if (!databaseUrl) throw new Error('ARLINGTON_REAL_REPLAY_DATABASE_URL or DATABASE_URL is required');
    dataSource = new DataSource({ type: 'postgres', url: databaseUrl, entities: [] });
    await dataSource.initialize();
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    for (const { contactId } of ids) {
      await dataSource.query('DELETE FROM conversation_bot_pause_events WHERE ghl_contact_id = $1', [contactId]);
      await dataSource.query('DELETE FROM lead_dealers WHERE lead_id IN (SELECT id FROM leads WHERE ghl_contact_id = $1)', [contactId]);
      await dataSource.query(
        `DELETE FROM conversations
         WHERE ghl_contact_id = $1
            OR lead_id IN (SELECT id FROM leads WHERE ghl_contact_id = $1)`,
        [contactId],
      );
      await dataSource.query('DELETE FROM leads WHERE ghl_contact_id = $1', [contactId]);
    }
    await dataSource.query('DELETE FROM webhook_events WHERE event_id LIKE $1', [`${suffix}-%`]);
    await dataSource.destroy();
  });

  it.each(cases.map((testCase, index) => ({ ...testCase, index })))('$label', async ({ contactName, phone, messages, phoneMessageIndex, phoneMetadataIndex, expectedRealName, expectedVehicle, expectedPhone, expectedIntent, shouldQueue, index }) => {
    const { contactId, conversationId } = ids[index];
    const replayNow = new Date('2026-09-25T14:50:00.000Z');
    const service = new ConversationWebhookService(dataSource);

    for (const [messageIndex, message] of messages.entries()) {
      const eventId = `${suffix}-${index}-${messageIndex}`;
      const occurredAt = new Date(replayNow.getTime() - (messages.length - messageIndex) * 60_000).toISOString();
      const typedPhone = phoneMessageIndex !== null && messageIndex >= phoneMessageIndex ? phone : '';
      const normalizedGhlPhone = messageIndex >= phoneMetadataIndex ? phone : '';
      await service.acceptCustomerReplied({
        event_id: eventId,
        ghl_message_id: `${eventId}-message`,
        ghl_contact_id: contactId,
        ghl_conversation_id: conversationId,
        channel: 'messenger',
        contact_name: contactName,
        contact_phone: typedPhone || normalizedGhlPhone,
        message_body: message,
        occurred_at: occurredAt,
      }, 'arlington', { contactId, conversationId, messageId: `${eventId}-message`, testNow: new Date(occurredAt) });
    }

    const conversationRows = await dataSource.query(
      'SELECT id FROM conversations WHERE ghl_contact_id = $1 AND ghl_conversation_id = $2',
      [contactId, conversationId],
    ) as Array<{ id: string }>;
    expect(conversationRows).toHaveLength(1);
    const rowsBeforeRelease = await dataSource.query(
      `SELECT c.status, c.qualification_snapshot, l.canonical_phone,
              (SELECT count(*) FROM lead_dealers ld WHERE ld.lead_id = l.id) AS dealer_relations
       FROM conversations c
       JOIN leads l ON l.id = c.lead_id
       WHERE c.ghl_contact_id = $1 AND c.ghl_conversation_id = $2`,
      [contactId, conversationId],
    ) as Array<{ status: string; qualification_snapshot: Record<string, unknown>; canonical_phone: string | null; dealer_relations: string }>;

    expect(rowsBeforeRelease[0].qualification_snapshot).toMatchObject({
      ...(expectedRealName ? { real_name: expectedRealName } : {}),
      phone: expectedPhone,
      vehicle_type: expectedVehicle,
      vehicle_intent: expectedIntent,
      qualification_complete: shouldQueue,
    });
    if (!shouldQueue) {
      expect(rowsBeforeRelease[0].status).toBe('partial');
      expect(Number(rowsBeforeRelease[0].dealer_relations)).toBe(0);
      return;
    }

    const releaseDueConversation = (service as unknown as {
      releaseDueConversation: (id: string, now: Date) => Promise<boolean>;
    }).releaseDueConversation.bind(service);
    let released = false;
    for (let cycle = 0; cycle < 6; cycle += 1) {
      released = await releaseDueConversation(conversationRows[0].id, new Date(replayNow.getTime() + 3 * 60 * 60_000 + cycle * 5 * 60_000)) || released;
    }
    expect(released).toBe(true);

    const rows = await dataSource.query(
      `SELECT c.status, c.qualification_snapshot, l.canonical_phone,
              (SELECT count(*) FROM lead_dealers ld WHERE ld.lead_id = l.id) AS dealer_relations
       FROM conversations c
       JOIN leads l ON l.id = c.lead_id
       WHERE c.ghl_contact_id = $1 AND c.ghl_conversation_id = $2`,
      [contactId, conversationId],
    ) as Array<{ status: string; qualification_snapshot: Record<string, unknown>; canonical_phone: string; dealer_relations: string }>;

    expect(rows[0].canonical_phone).toBe(phone);
    expect(Number(rows[0].dealer_relations)).toBe(1);
    expect(['queued', 'sent']).toContain(rows[0].status);
    if (expectedIntent === 'sell') {
      const copyRows = await dataSource.query(
        `SELECT ld.message_text
         FROM lead_dealers ld
         INNER JOIN leads l ON l.id = ld.lead_id
         WHERE l.ghl_contact_id = $1`,
        [contactId],
      ) as Array<{ message_text: string }>;
      expect(copyRows[0]?.message_text).toContain('Wants to sell their vehicle Tacoma 2021');
    }
  }, 30_000);
});
