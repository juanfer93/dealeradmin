import { describe, expect, it, beforeEach } from 'vitest';
import {
  deleteTestLead,
  resetTestLeadStore,
  testLead,
  smartMergeTestLead,
  testDealers,
  updateTestLead,
} from '../../application/test-lead-store';

describe('Identidad de lead por dealer en fixtures', () => {
  beforeEach(() => resetTestLeadStore());

  it('oculta White Marsh de la lista visible sin reemplazar Millersville', () => {
    expect(testDealers.some((dealer) => dealer.name === 'Easterns Nissan of White Marsh')).toBe(false);
    expect(testDealers.some((dealer) => dealer.name === 'Easterns Millersville')).toBe(true);
  });

  it('expone Country Club Cars en la lista de dealers del frontend', () => {
    expect(testDealers).toContainEqual(expect.objectContaining({
      code: 'COUNTRY-CLUB',
      name: 'Country Club Cars Inc',
      ghlLocationId: 'k9DePpsNBu9qWT1C6pW0',
    }));
  });

  it('expone Lucki Mazda of Woodbridge en la lista de dealers del frontend', () => {
    expect(testDealers).toContainEqual(expect.objectContaining({
      code: 'LUCKI-MAZDA',
      name: 'Lucki Mazda of Woodbridge',
      ghlLocationId: 'cd9Slb2Fk2vNY3l4ukG9',
    }));
  });

  it('expone CarHub Stafford en la lista de dealers del frontend', () => {
    expect(testDealers).toContainEqual(expect.objectContaining({
      code: 'CARHUB-STAFFORD',
      name: 'CarHub Stafford',
      ghlLocationId: 'fVyKDmI0Il432etqbODo',
    }));
  });

  it('expone Alpha Motorsports of Manassas en la lista de dealers del frontend', () => {
    expect(testDealers).toContainEqual(expect.objectContaining({
      code: 'ALPHA-MOTORSPORTS',
      name: 'Alpha Motorsports of Manassas',
      ghlLocationId: 'PoaMOa1VgcgtnqUBv3EP',
    }));
  });



  it('permite repetir la eliminación de una cola ya vacía sin cruzar dealers', () => {
    expect(deleteTestLead(testLead.id, 'dealer-stafford')).toEqual({ ok: false, reason: 'wrong_dealer' });
    expect(deleteTestLead('missing-lead', 'dealer-fredericksburg')).toEqual({ ok: true, deletedLead: false, deletedRelationship: false });
    expect(deleteTestLead(testLead.id, 'dealer-fredericksburg')).toEqual({ ok: true, deletedLead: false, deletedRelationship: true });
    expect(deleteTestLead(testLead.id, 'dealer-fredericksburg')).toEqual({ ok: true, deletedLead: false, deletedRelationship: false });
  });

  it('edita los datos del lead dentro de su dealer y regenera el mensaje', () => {
    const result = updateTestLead(testLead.id, testLead.dealerId, {
      name: 'Maria Lopez Corregida',
      phone: '3011234567',
      vehicle_type: 'Honda Civic',
      down_payment: '$1,500',
      identification: 'yes',
      bank_account: 'yes',
      documents: 'proof of income',
      purchase_timeline: 'this week',
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.lead).toMatchObject({
        name: 'Maria Lopez Corregida',
        phone: '+13011234567',
        vehicleType: 'Honda Civic',
        downPayment: '$1,500',
      });
      expect(result.lead.messageText).toContain('Honda Civic');
      expect(result.lead.messageText).toContain('$1,500');
    }
  });

  it('no bloquea una edición por el mismo número existente en otro dealer', () => {
    const result = updateTestLead(testLead.id, testLead.dealerId, {
      name: 'Maria Lopez',
      phone: smartMergeTestLead.phone,
      vehicle_type: 'Sedan',
      down_payment: '',
      identification: '',
      bank_account: '',
      documents: '',
      purchase_timeline: '',
    });

    expect(result.ok).toBe(true);
  });
});
