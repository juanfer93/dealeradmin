import type { Lead } from './lead.types';

export type LeadOriginFilter = 'all' | 'meta_whatsapp_ad' | 'unconfirmed';

export function filterLeadsByOrigin(leads: Lead[], origin: LeadOriginFilter): Lead[] {
  return origin === 'all'
    ? leads
    : leads.filter((lead) => (lead.origin ?? 'unconfirmed') === origin);
}
