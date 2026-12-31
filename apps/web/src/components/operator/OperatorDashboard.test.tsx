import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { dealerIdentity, formatLeadCopy, formatLeadListCopy, formatLeadMessage, formatPurchaseTimelineLabel, formatQualificationLabels, OriginBadge } from './OperatorDashboard';

describe('Meta ad click ID', () => {
  it('shows the original click ID in the lead view without adding it to dealer copy', () => {
    const lead = {
      id: 'lead-1', dealerId: 'dealer-1', dealerName: 'Dealer', name: 'Ana', phone: '+15550001111',
      vehicleType: 'SUV', downPayment: null, identification: null, bankAccount: null,
      documents: null, purchaseTimeline: null, status: 'pending' as const,
      messageText: 'Ana +15550001111 SUV.', createdAt: '2026-12-14T12:00:00.000Z',
      origin: 'meta_whatsapp_ad' as const, metaAdId: 'ad-123', metaClickId: 'click-456',
    };
    expect(renderToStaticMarkup(createElement(OriginBadge, { lead, language: 'es' }))).toContain('ID del clic del anuncio: click-456');
    expect(formatLeadCopy(lead)).not.toContain('click-456');
  });
});

describe('dealerIdentity', () => {
  it('shows Arlington sales as its own dealer identity', () => {
    expect(dealerIdentity('Arlington Woodbridge ventas')).toEqual({ group: 'Arlington Woodbridge ventas', location: 'Woodbridge' });
    expect(dealerIdentity('Arlington Motors of Woodbridge').group).toBe('Arlington Motors of Woodbridge');
  });
  it('keeps Koons dealer names out of the Offlease group', () => {
    expect(dealerIdentity('Koons de Fredericksburg')).toEqual({
      group: 'Koons de Fredericksburg',
      location: 'Fredericksburg',
    });
    expect(dealerIdentity('Koons Automotive of Fredericksburg')).toEqual({
      group: 'Koons Automotive of Fredericksburg',
      location: 'Fredericksburg',
    });
    expect(dealerIdentity('Koons Automotive of Culpeper')).toEqual({
      group: 'Koons Automotive of Culpeper',
      location: 'Culpeper',
    });
  });

  it('preserves the existing Offlease presentation', () => {
    expect(dealerIdentity('Offlease Motors Stafford')).toEqual({
      group: 'Offlease Motors',
      location: 'Stafford',
    });
  });
});

describe('formatQualificationLabels', () => {
  it('does not render proof of income when its normalized value is negative', () => {
    expect(formatQualificationLabels({ identification: 'yes', documents: 'identification: yes; proof of income: no' }, 'es')).toEqual({
      identification: 'ID',
      documents: '',
    });
  });

  it('combines positive identification and income evidence into one label', () => {
    expect(formatQualificationLabels({ identification: 'yes', documents: 'identification: yes; proof of income: yes' }, 'es')).toEqual({
      identification: '',
      documents: 'ID y prueba de ingresos',
    });
  });
});

describe('operator qualification message normalization', () => {
  it.each([
    ['en', 'Quiere hablar con un asesor', 'Wants to talk with a salesperson'],
    ['es', 'Wants to talk with a salesperson', 'Quiere hablar con un asesor'],
  ] as const)('localizes a saved advisor summary in %s for display and copy', (qualificationLanguage, stale, expected) => {
    const lead = {
      id: 'advisor', dealerId: 'd', dealerName: 'Dealer', name: 'Alex', phone: '+15550001111',
      vehicleType: 'Quiere hablar con un asesor', downPayment: null, identification: null,
      bankAccount: null, documents: null, purchaseTimeline: null, status: 'pending' as const,
      qualificationLanguage, messageText: `Alex +15550001111 ${stale}.`, createdAt: '2026-12-31T14:00:00Z',
    };
    expect(formatLeadMessage(lead)).toBe(`Alex +15550001111 ${expected}.`);
    expect(formatLeadCopy(lead)).toBe(`Alex +15550001111 ${expected}.`);
  });

  it('keeps a Spanish cash lead in Spanish for its label and copied message', () => {
    const lead = {
      id: 'cash-es', dealerId: 'd', dealerName: 'Dealer', name: 'Ana', phone: '+15550001111',
      vehicleType: 'SUV', downPayment: 'Pagara en cash / de contado', identification: null,
      bankAccount: null, documents: null, purchaseTimeline: null, status: 'pending' as const,
      messageText: 'Ana +15550001111 SUV, Pagara en cash / de contado.',
      createdAt: '2026-09-15T12:00:00.000Z',
    };
    expect(formatLeadMessage(lead)).toContain('Pagara en cash / de contado');
    expect(formatLeadCopy(lead)).toContain('Pagara en cash / de contado');
    expect(formatLeadMessage({ ...lead, qualificationLanguage: 'es', purchaseTimeline: 'today' })).toContain('Pagara en cash / de contado');
    expect(formatLeadMessage({ ...lead, qualificationLanguage: 'en' })).toContain('Pay in cash');
    expect(formatLeadMessage({ ...lead, qualificationLanguage: 'en', messageText: 'I want a truck. Voy a pagar de contado.' })).toContain('Pay in cash');
    expect(formatLeadMessage({ ...lead, messageText: 'I want a truck. Voy a pagar de contado.' })).toContain('Pay in cash');
    expect(formatLeadMessage({ ...lead, name: 'Truck Threshold Buyer', messageText: 'Truck Threshold Buyer +15550001111 Toyota Tacoma.' })).toContain('Pagara en cash / de contado');
  });

  it('rounds 999 and keeps a down payment visible when it meets the dealer threshold', () => {
    const base = {
      id: '1', dealerId: 'd', name: 'Lead', phone: '+15550001111', vehicleType: 'SUV',
      identification: null, bankAccount: null, documents: null, purchaseTimeline: null,
      status: 'pending' as const, messageText: '', createdAt: '2026-09-15T12:00:00.000Z',
    };
    expect(formatLeadMessage({ ...base, dealerName: 'Dealer', downPayment: '999' })).toContain('1000 de down');
    expect(formatLeadCopy({ ...base, dealerName: 'Dealer', downPayment: '1500', messageText: 'Lead +15550001111 SUV.' })).toContain('1500 de down');
    expect(formatLeadCopy({ ...base, dealerName: 'Dealer', vehicleType: 'Toyota Tacoma', downPayment: '2500', messageText: 'Lead +15550001111 Toyota Tacoma.' })).toContain('2500 de down');
    expect(formatLeadCopy({ ...base, dealerName: 'Offlease Fredericksburg', downPayment: '1499', messageText: 'Lead +15550001111 SUV, 1499 de down.' })).not.toContain('1499');
    expect(formatLeadCopy({ ...base, dealerName: 'Offlease Fredericksburg', vehicleType: 'Toyota Tacoma', downPayment: '1500', messageText: 'Lead +15550001111 Toyota Tacoma.' })).toContain('1500 de down');
  });

  it('adds the normalized down-payment range when the stored message does not include it', () => {
    expect(formatLeadCopy({
      id: '1', dealerId: 'd', dealerName: 'Offlease Fredericksburg', name: 'Gustavo Pineda', phone: '+15716359646',
      vehicleType: 'Tacoma', downPayment: '2000 - 3000', identification: null, bankAccount: null, documents: null,
      purchaseTimeline: 'explorando opciones', status: 'pending', messageText: 'Gustavo Pineda +15716359646 Tacoma, Quiere ver opciones.',
      createdAt: '2026-10-26T16:22:00.000Z',
    })).toContain('2000 - 3000 de down');
  });

  it.each([
    'Dependiendo de los Precios',
    'Me Puede Enviar Fotos',
    'Me Puede Mandar Fotos',
  ])('keeps an allowed down payment when replacing the stale stored prefix "%s"', (storedName) => {
    expect(formatLeadCopy({
      id: '1', dealerId: 'd', dealerName: 'Stafford', name: 'Edwin', phone: '+18572006717', vehicleType: 'suv',
      downPayment: '1000', identification: null, bankAccount: null, documents: null, purchaseTimeline: null,
      status: 'pending', messageText: `${storedName} +18572006717 suv, 1000 de down.`, createdAt: '2026-09-15T12:00:00.000Z',
    })).toBe('Edwin +18572006717 suv, 1000 de down.');
  });

  it('preserves the stored copy details after replacing only its stale name prefix', () => {
    expect(formatLeadCopy({
      id: '1', dealerId: 'd', dealerName: 'Stafford', name: 'Reyna Lizeth Rodriguez Ochoa', phone: '+15716913409', vehicleType: 'Nissan Altima',
      downPayment: '3500', identification: null, bankAccount: null, documents: null, purchaseTimeline: 'lo más pronto posible',
      status: 'pending', messageText: 'Me Puede Enviar Fotos +15716913409 Nissan Altima, 3500 de down, quiere comprar lo más pronto posible.', createdAt: '2026-09-15T12:00:00.000Z',
    })).toBe('Reyna Lizeth Rodriguez Ochoa +15716913409 Nissan Altima, 3500 de down, quiere comprar lo más pronto posible.');
  });

  it('hides affirmative yes values and localizes an urgent Spanish timeline', () => {
    const message = formatLeadMessage({
      id: '1', dealerId: 'd', dealerName: 'Stafford', name: 'Luis', phone: '+19196497529', vehicleType: 'Toyota Tacoma',
      downPayment: 'cash', identification: 'yes', bankAccount: 'yes', documents: 'identification: yes; proof of income: yes',
      purchaseTimeline: 'hoy', status: 'pending', messageText: '', createdAt: '2026-09-15T12:00:00.000Z',
    }, 'es');

    expect(message).toContain('cuenta bancaria');
    expect(message).toContain('quiere comprar lo más pronto posible');
    expect(message).not.toMatch(/(?:ID|cuenta bancaria|proof of income|prueba de ingresos|comprobante de ingresos):?\s+yes/i);
  });

  it('normalizes the advisor-facing timeline in the lead tags', () => {
    expect(formatPurchaseTimelineLabel('Wants to buy today', 'es')).toBe('wants to buy asap');
    expect(formatPurchaseTimelineLabel('hoy', 'es')).toBe('quiere comprar lo más pronto posible');
    expect(formatPurchaseTimelineLabel('quiere comprar explorando opciones', 'es')).toBe('Quiere ver opciones');
    expect(formatPurchaseTimelineLabel('Quiere ver opciones', 'en')).toBe('wants to see options');
  });

  it('omits an explicit negative down payment from advisor-facing copy', () => {
    expect(formatLeadMessage({
      id: '1', dealerId: 'd', dealerName: 'Stafford', name: 'Ana', phone: '+15550000000', vehicleType: 'SUV',
      downPayment: 'No down payment', identification: null, bankAccount: null, documents: null,
      purchaseTimeline: 'Quiere ver opciones', status: 'pending', messageText: '', createdAt: '2026-09-15T12:00:00.000Z',
    }, 'es')).toBe('Ana +15550000000 SUV, Quiere ver opciones.');
  });
});

describe('lead list copy formatting', () => {
  const lead = (id: string, name: string) => ({
    id, dealerId: 'd', dealerName: 'Dealer', name, phone: `+1555000${id}`,
    vehicleType: 'SUV', identification: null, bankAccount: null, documents: null,
    purchaseTimeline: null, status: 'pending' as const, messageText: `${name} ${id}.`,
    createdAt: '2026-09-15T12:00:00.000Z',
  });

  it('separates three leads with a blank line', () => {
    expect(formatLeadListCopy([lead('1', 'Ana'), lead('2', 'Luis'), lead('3', 'Marta')], (item) => item.messageText))
      .toBe('Ana 1.\n\nLuis 2.\n\nMarta 3.');
  });

  it('keeps a single lead without a trailing blank line', () => {
    expect(formatLeadListCopy([lead('1', 'Ana')], (item) => item.messageText)).toBe('Ana 1.');
  });

  it('returns an empty string for empty or null input', () => {
    expect(formatLeadListCopy([])).toBe('');
    expect(formatLeadListCopy(null)).toBe('');
  });
});
