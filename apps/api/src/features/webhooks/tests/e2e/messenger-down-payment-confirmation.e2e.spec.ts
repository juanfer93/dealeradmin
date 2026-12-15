import { describe, expect, it } from 'vitest';
import { normalizeCollectorInput } from '../../../leads/domain/collector-normalizer';
import { ConversationQualificationFunctions } from '../../application/functions/conversations/conversation-qualification.functions';

describe('Messenger down-payment confirmation E2E', () => {
  it('waits two hours after Messenger provides only phone and vehicle, and stays partial without phone', () => {
    const qualification = new ConversationQualificationFunctions();
    const location = { city: null, state: null, zip_code: null, easterns_zone: null };
    const dealer = { id: 'dealer-action-cars', routing_config: {} } as never;
    const started = '2026-12-14T14:00:00.000Z';
    const vehicleOnly = { real_name: '', phone: '+15405227779', vehicle_type: 'Chevrolet', down_payment: '', purchase_timeline: '' };

    expect(qualification.statusForConversation(vehicleOnly as never, location, dealer, 'action-cars', new Date(started), 'due', started, 0))
      .toEqual({ status: 'waiting_window', nextAttemptAt: '2026-12-14T14:30:00.000Z' });
    expect(qualification.statusForConversation(vehicleOnly as never, location, dealer, 'action-cars', new Date('2026-12-14T16:00:00.000Z'), 'due', started, 3))
      .toEqual({ status: 'ready', nextAttemptAt: null });
    expect(qualification.statusForConversation({ ...vehicleOnly, phone: '' } as never, location, dealer, 'action-cars', new Date('2026-12-14T16:00:00.000Z'), 'due', started, 3))
      .toEqual({ status: 'partial', nextAttemptAt: null });
  });

  it('normalizes the volunteered amount and keeps the lead routable', () => {
    const transcript = [
      'Que tipo de camiones tienen',
      'Que tipo de camiones tienen',
      'Employee action log created',
      '¡Sí, contamos con opciones de Troca y camiones disponibles! ¿Cuál es el mejor número de teléfono para contactarte y enviarte los detalles?',
      '540-522-7779',
      '540-522-7779',
      'De $3,000 sería perfecto',
      'Si tuvieran trocas de dump eso me interesa',
      'Y que sea Chevrolet',
      'Este mes o al mes de diciembre',
    ].join('\n');
    const normalized = normalizeCollectorInput({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'Federico Choc Maaz',
      phone: '+15405227779',
      vehicle_type: 'Chevrolet',
      message: 'Este mes o al mes de diciembre',
      chat_history_log: transcript,
    });
    const route = new ConversationQualificationFunctions().statusForConversation(
      normalized as never,
      { city: null, state: null, zip_code: null, easterns_zone: null },
      { id: 'dealer-action-cars', routing_config: {} } as never,
      'action-cars',
      new Date('2026-11-18T20:00:00.000Z'),
      'capture',
    );

    expect(normalized).toMatchObject({
      real_name: 'Federico Choc Maaz',
      phone: '+15405227779',
      vehicle_type: 'Chevrolet',
      down_payment: '3000',
      down_payment_amount: 3000,
      purchase_timeline: 'este mes',
      qualification_complete: true,
    });
    expect(route.status).toBe('waiting_window');
    expect(route.nextAttemptAt).toBeTruthy();
    expect(new ConversationQualificationFunctions().statusForConversation(
      normalized as never,
      { city: null, state: null, zip_code: null, easterns_zone: null },
      { id: 'dealer-action-cars', routing_config: {} } as never,
      'action-cars',
      new Date('2026-11-18T20:00:00.000Z'),
      'due',
      '2026-11-18T20:00:00.000Z',
      0,
    )).toEqual({ status: 'waiting_window', nextAttemptAt: '2026-11-18T20:05:00.000Z' });
  });

  it('finishes complete Messenger and stated-name WhatsApp windows at 30 minutes', () => {
    const qualification = new ConversationQualificationFunctions();
    const location = { city: null, state: null, zip_code: null, easterns_zone: null };
    const dealer = { id: 'dealer-action-cars', routing_config: {} } as never;
    const started = '2026-12-15T14:00:00.000Z';
    const complete = { real_name: 'Ana Torres', phone: '+13015550123', vehicle_type: 'SUV', down_payment: '2000', purchase_timeline: 'this month' };
    for (const snapshot of [complete, { ...complete, whatsapp_name_stated: true }]) {
      expect(qualification.statusForConversation(snapshot as never, location, dealer, 'action-cars', new Date('2026-12-15T14:25:00.000Z'), 'due', started, 5))
        .toEqual({ status: 'waiting_window', nextAttemptAt: '2026-12-15T14:30:00.000Z' });
      expect(qualification.statusForConversation(snapshot as never, location, dealer, 'action-cars', new Date('2026-12-15T14:30:00.000Z'), 'due', started, 6))
        .toEqual({ status: 'ready', nextAttemptAt: null });
    }
    expect(qualification.statusForConversation({ ...complete, whatsapp_name_stated: false } as never, location, dealer, 'action-cars', new Date('2026-12-15T14:30:00.000Z'), 'due', started, 1))
      .toEqual({ status: 'waiting_window', nextAttemptAt: '2026-12-15T15:00:00.000Z' });
  });
});
