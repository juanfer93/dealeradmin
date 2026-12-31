import { describe, expect, it } from 'vitest';
import { buildWhatsAppMessage } from '../../domain/message-builder';
import { buildManualLeadMessage } from '../../domain/manual-message-builder';

describe('qualification message normalization', () => {
  it.each([
    ['en', 'Wants to talk with a salesperson'],
    ['es', 'Quiere hablar con un asesor'],
  ] as const)('localizes the advisor handoff in the conversation language %s', (language, expected) => {
    expect(buildWhatsAppMessage('Alex', '+15550001111', {
      language, vehicle_type: 'Quiere hablar con un asesor',
    })).toBe(`Alex +15550001111 ${expected}.`);
  });

  it('localizes a manual handoff summary inferred from English qualification', () => {
    const message = buildManualLeadMessage('Alex', '+15550001111', {
      vehicle_type: 'Quiere hablar con un asesor', purchase_timeline: 'today',
    });
    expect(message).toContain('Wants to talk with a salesperson');
    expect(message).not.toContain('Quiere hablar con un asesor');
  });
  it('does not infer English from a cash label or a buyer name', () => {
    expect(buildWhatsAppMessage('Ana', '+15550001111', {
      real_name: 'Cash Buyer', vehicle_type: 'SUV', down_payment: 'Pagara en cash / de contado',
    })).toContain('Pagara en cash / de contado');
  });
  it('adds the Spanish no-real-name note after the purchase timeline', () => {
    const message = buildWhatsAppMessage('(Lead sin nombre)', '+15550001111', {
      vehicle_type: 'SUV',
      purchase_timeline: 'este mes',
    });
    expect(message).toBe('(Lead sin nombre) +15550001111 SUV, quiere comprar este mes, no dijo su nombre real.');
  });

  it('adds the English no-real-name note after the purchase timeline', () => {
    const message = buildWhatsAppMessage('(Lead without name)', '+15550001111', {
      language: 'en',
      vehicle_type: 'SUV',
      purchase_timeline: 'this month',
    });
    expect(message).toBe("(Lead without name) +15550001111 SUV, wants to buy this month, didn't say their real name.");
  });

  it('rounds 999 and omits insufficient amounts from the advisor-facing copy', () => {
    expect(buildWhatsAppMessage('Lead', '+15550001111', { down_payment: '999' })).toContain('1000 de down');
    expect(buildWhatsAppMessage('Lead', '+15550001111', { down_payment: '850' })).not.toContain('850');
    expect(buildWhatsAppMessage('Lead', '+15550001111', { down_payment: '1200', dealer_name: 'Offlease Motors Stafford' })).toContain('1200 de down');
    expect(buildWhatsAppMessage('Lead', '+15550001111', { down_payment: '1200', dealer_name: 'Offlease Fredericksburg' })).not.toContain('1200');
    expect(buildWhatsAppMessage('Lead', '+15550001111', { down_payment: '1500', dealer_name: 'Offlease Fredericksburg' })).toContain('1500 de down');
  });

  it('renders affirmative document evidence as labels instead of yes values', () => {
    const message = buildWhatsAppMessage('Luis', '+19196497529', {
      vehicle_type: 'Toyota Tacoma',
      down_payment: 'cash',
      identification: 'yes',
      bank_account: 'yes',
      documents: 'identification: yes; proof of income: yes',
      purchase_timeline: 'hoy',
    });

    expect(message).toContain('ID');
    expect(message).toContain('cuenta bancaria');
    expect(message).toContain('comprobante de ingresos');
    expect(message).toContain('quiere comprar lo más pronto posible');
    expect(message).not.toMatch(/(?:ID|identification|cuenta bancaria|bank account|proof of income|prueba de ingresos|comprobante de ingresos):?\s+yes/i);
  });

  it('uses the requested English ASAP wording and keeps the language consistent', () => {
    const message = buildWhatsAppMessage('Jason', '+18045550123', {
      vehicle_type: 'Toyota Tacoma',
      down_payment: '2000',
      bank_account: 'yes',
      purchase_timeline: 'Wants to buy today',
    });

    expect(message).toContain('wants to buy asap');
    expect(message).toContain('bank account');
    expect(message).not.toContain('quiere comprar');
    expect(message).not.toContain('bank account yes');
  });

  it.each([
    ['Honda Civic', '1000', '1000 down'],
    ['Toyota Corolla', '$1,500', '$1,500 down'],
    ['Toyota Tacoma', '2000 dollars', '2000 dollars down'],
    ['SUV', '3000', '3000 down'],
    ['Ford F-150', '1000 + trade-in', '1000 + trade-in down'],
    ['Sedan', '4000', '4000 down'],
  ] as const)('uses the explicit normalized English language for %s', (vehicle_type, down_payment, expectedDown) => {
    const message = buildWhatsAppMessage('English Buyer', '+18045550123', {
      language: 'en',
      vehicle_type,
      down_payment,
    });

    expect(message).toContain(expectedDown);
    expect(message).not.toContain(' de down');
  });

  it('keeps the explicit normalized Spanish language for sparse normalized fields', () => {
    const message = buildWhatsAppMessage('Comprador', '+18045550124', {
      language: 'es',
      vehicle_type: 'Honda Civic',
      down_payment: '1000',
    });

    expect(message).toContain('1000 de down');
  });

  it('adds the prior-financing evidence beside a below-standard Offlease down payment', () => {
    const message = buildWhatsAppMessage('Leandro Bolzan', '+17257103809', {
      vehicle_type: 'SUV',
      down_payment: '1000',
      previous_financing: 'yes',
      required_down_payment: 2000,
      down_payment_amount: 1000,
    });

    expect(message).toContain('1000 de down, Ya ha financiado antes');
  });

  it('does not add prior-financing evidence when the amount already meets the regular minimum', () => {
    const message = buildWhatsAppMessage('Leandro Bolzan', '+17257103809', {
      vehicle_type: 'SUV',
      down_payment: '2000',
      previous_financing: 'yes',
      required_down_payment: 2000,
      down_payment_amount: 2000,
    });

    expect(message).not.toContain('Ya ha financiado antes');
  });

  it.each([
    ['exploring options', 'wants to see options'],
    ['wants to buy exploring options', 'wants to see options'],
    ['quiere comprar explorando opciones', 'Quiere ver opciones'],
    ['quiere comprar quiere ver opciones', 'Quiere ver opciones'],
  ])('renders only-looking intent without a purchase prefix: %s', (purchase_timeline, expected) => {
    const message = buildWhatsAppMessage('Lead', '+15550001111', { purchase_timeline });
    expect(message).toContain(expected);
    expect(message).not.toContain('wants to buy exploring options');
    expect(message).not.toContain('quiere comprar quiere ver opciones');
  });

  it.each([
    ['No tengo down payment', 'Lead +15550001111.'],
    ["I don't have a down payment", 'Lead +15550001111.'],
  ])('omits an explicit negative down payment from copied text: %s', (down_payment, expected) => {
    expect(buildWhatsAppMessage('Lead', '+15550001111', { down_payment })).toBe(expected);
  });

  it('omits trade-in text when the normalized trade-in value is absent', () => {
    const message = buildWhatsAppMessage('Jose Cabrera', '+13016460540', {
      vehicle_type: 'Toyota Tacoma',
      down_payment: null,
    });

    expect(message).toBe('Jose Cabrera +13016460540 Toyota Tacoma.');
    expect(message).not.toMatch(/trade[- ]?in/i);
    expect(message).not.toContain('trade-in down');
  });

  it('labels a seller in Spanish and does not describe the vehicle as a purchase interest', () => {
    const message = buildWhatsAppMessage('Carlos Inzunza', '+15550001111', {
      language: 'es',
      vehicle_type: 'Tacoma 2021',
      vehicle_intent: 'sell',
      down_payment: '5000',
      purchase_timeline: 'hoy',
    });

    expect(message).toBe('Carlos Inzunza +15550001111 Quiere vender su vehículo Tacoma 2021.');
    expect(message).not.toContain('quiere comprar');
    expect(message).not.toContain('5000 de down');
  });

  it('labels an English seller in the same language as their conversation', () => {
    expect(buildWhatsAppMessage('Carlos Inzunza', '+15550001111', {
      language: 'en',
      vehicle_type: 'Tacoma 2021',
      vehicle_intent: 'sell',
    })).toBe('Carlos Inzunza +15550001111 Wants to sell their vehicle Tacoma 2021.');
  });
});
