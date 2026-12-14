import { describe, expect, it } from 'vitest';
import { filterLeadsByOrigin } from '../../apps/web/src/domain/leads/lead-origin';
import type { Lead } from '../../apps/web/src/domain/leads/lead.types';

describe('lead origin filter', () => {
  it('keeps all dealers visible and treats missing attribution as unconfirmed', () => {
    const leads = [
      { id: 'lead-a', dealerId: 'dealer-a', origin: 'meta_whatsapp_ad' },
      { id: 'lead-b', dealerId: 'dealer-b', origin: 'unconfirmed' },
      { id: 'lead-c', dealerId: 'dealer-c' },
    ] as Lead[];

    expect(filterLeadsByOrigin(leads, 'all')).toBe(leads);
    expect(filterLeadsByOrigin(leads, 'meta_whatsapp_ad').map((lead) => lead.id)).toEqual(['lead-a']);
    expect(filterLeadsByOrigin(leads, 'unconfirmed').map((lead) => lead.id)).toEqual(['lead-b', 'lead-c']);
  });
});
