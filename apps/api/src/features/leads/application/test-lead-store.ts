import { randomUUID } from 'node:crypto';
import type { CreateManualLeadDto, LeadWebhookDto, UpdateLeadDto } from '@dealeradmin/contracts';
import { buildWhatsAppMessage, normalizePurchaseTimeline } from '../domain/message-builder';
import { buildManualLeadMessage } from '../domain/manual-message-builder';
import { normalizePhone } from '../domain/phone-normalizer';
import { normalizeLeadName } from '../domain/lead-duplicate';
import { normalizeDownPayment } from '../domain/down-payment';
import { EASTERN_DEALER_IDS } from '../../routing/domain/services/georouting.service';

export type TestDealer = {
  id: string;
  code: string;
  name: string;
  pendingCount: number;
  ghlLocationId?: string;
  manualAssignment?: boolean;
};

export type TestLead = {
  id: string;
  dealerId: string;
  dealerName: string;
  name: string;
  phone: string;
  vehicleType: string;
  downPayment: string;
  identification: string;
  bankAccount: string;
  documents: string;
  purchaseTimeline: string;
  status: 'pending' | 'sent';
  hasUnhandledReengagement?: boolean;
  manualAssignment?: boolean;
  messageText: string;
  createdAt: string;
};

export const OFFLEASE_FREDERICKSBURG_LOCATION_IDS = {
  primary: 'MyxWNKacThim798E8KC6',
  alias: 'bAuMEQeH48xAtu9tAMFf',
} as const;

export const ARLINGTON_WOODBRIDGE_LOCATION_ID = '9v8zH9Y5eLiiJwZTZDci';
export const ARLINGTON_VENTAS_LOCATION_ID = 'FYDadNYsyorrukI7BJNR';
export const KOONS_FREDERICKSBURG_LOCATION_ID = 'xuHo0opTO2g5edIuPJRl';
export const KOONS_FREDERICKSBURG_EN_LOCATION_ID = 'ozAIEblxTjrh0PfoaHge';
export const KOONS_CULPEPER_LOCATION_ID = 'bTNJHpNZ8FaS1PUHkuUq';
export const ACTION_CARS_LOCATION_ID = 'ZxadcudjvBz7KFCB1od4';
export const EASTERN_MILLERSVILLE_LOCATION_ID = '113zMWQlhKKBUu5wOYtR';
export const EASTERN_FREDERICK_LOCATION_ID = 'MRHcOwdTqaN5cug3eSWW';
export const COUNTRY_CLUB_LOCATION_ID = 'k9DePpsNBu9qWT1C6pW0';
export const LUCKI_MAZDA_LOCATION_ID = 'cd9Slb2Fk2vNY3l4ukG9';
export const CARHUB_STAFFORD_LOCATION_ID = 'fVyKDmI0Il432etqbODo';
export const ALPHA_MOTORSPORTS_LOCATION_ID = 'PoaMOa1VgcgtnqUBv3EP';

const TEST_DEALER_ALIASES: Record<string, string> = {
  'dealer-fredericksburg-2': 'dealer-fredericksburg',
};

export const testDealers: TestDealer[] = [
  { id: 'dealer-fredericksburg', code: 'FRED', name: 'Offlease Fredericksburg', pendingCount: 1, ghlLocationId: OFFLEASE_FREDERICKSBURG_LOCATION_IDS.primary },
  { id: 'dealer-stafford', code: 'STAFFORD', name: 'Offlease Motors Stafford', pendingCount: 1, ghlLocationId: 'loc_stafford_789' },
  { id: 'dealer-country-club', code: 'COUNTRY-CLUB', name: 'Country Club Cars Inc', pendingCount: 0, ghlLocationId: COUNTRY_CLUB_LOCATION_ID },
  { id: 'dealer-lucki-mazda', code: 'LUCKI-MAZDA', name: 'Lucki Mazda of Woodbridge', pendingCount: 0, ghlLocationId: LUCKI_MAZDA_LOCATION_ID },
  { id: 'dealer-carhub-stafford', code: 'CARHUB-STAFFORD', name: 'CarHub Stafford', pendingCount: 0, ghlLocationId: CARHUB_STAFFORD_LOCATION_ID },
  { id: 'dealer-alpha-motorsports', code: 'ALPHA-MOTORSPORTS', name: 'Alpha Motorsports of Manassas', pendingCount: 0, ghlLocationId: ALPHA_MOTORSPORTS_LOCATION_ID },
  { id: EASTERN_DEALER_IDS.rosedale, code: 'DLR-EAST-ROSE', name: 'Easterns Rosedale', pendingCount: 0, manualAssignment: true },
  { id: EASTERN_DEALER_IDS.laurel, code: 'DLR-EAST-LAUR', name: 'Easterns Laurel', pendingCount: 1, manualAssignment: true },
  { id: EASTERN_DEALER_IDS.sterling, code: 'DLR-EAST-STER', name: 'Easterns Sterling', pendingCount: 0, manualAssignment: true },
  { id: 'dealer-arlington-woodbridge', code: 'ARL-WOOD', name: 'Arlington Motors of Woodbridge', pendingCount: 0, ghlLocationId: ARLINGTON_WOODBRIDGE_LOCATION_ID },
  { id: 'dealer-arlington-ventas', code: 'ARL-VENTAS', name: 'Arlington Woodbridge ventas', pendingCount: 0, ghlLocationId: ARLINGTON_VENTAS_LOCATION_ID },
  { id: 'dealer-koons-fred', code: 'KOONS-FRED', name: 'Koons de Fredericksburg', pendingCount: 0, ghlLocationId: KOONS_FREDERICKSBURG_LOCATION_ID },
  { id: 'dealer-koons-fred-eng', code: 'KOONS-FRED-ENG', name: 'Koons Automotive of Fredericksburg', pendingCount: 0, ghlLocationId: KOONS_FREDERICKSBURG_EN_LOCATION_ID },
  { id: 'dealer-koons-culpeper', code: 'KOONS-CULPEPER', name: 'Koons Automotive of Culpeper', pendingCount: 0, ghlLocationId: KOONS_CULPEPER_LOCATION_ID },
  { id: 'dealer-easterns-millersville', code: 'EAST-MILLERSVILLE', name: 'Easterns Millersville', pendingCount: 0, ghlLocationId: EASTERN_MILLERSVILLE_LOCATION_ID, manualAssignment: true },
  { id: 'dealer-easterns-frederick', code: 'EAST-FREDERICK', name: 'Easterns Frederick', pendingCount: 0, ghlLocationId: EASTERN_FREDERICK_LOCATION_ID, manualAssignment: true },
];

export const testLead: TestLead = {
  id: 'lead-maria-lopez',
  dealerId: 'dealer-fredericksburg',
  dealerName: 'Offlease Fredericksburg',
  name: 'Maria Lopez',
  phone: '+15559876543',
  vehicleType: 'Sedan',
  downPayment: '',
  identification: '',
  bankAccount: '',
  documents: '',
  purchaseTimeline: '',
  status: 'pending',
  hasUnhandledReengagement: false,
  messageText: 'Maria Lopez +15559876543 Sedan.',
  createdAt: '2026-08-21T12:00:00.000Z',
};

export const smartMergeTestLead: TestLead = {
  id: 'lead-carlos-mendoza',
  dealerId: 'dealer-stafford',
  dealerName: 'Offlease Motors Stafford',
  name: 'Carlos Mendoza',
  phone: '+15551234567',
  vehicleType: 'Sedan',
  downPayment: '',
  identification: '',
  bankAccount: '',
  documents: '',
  purchaseTimeline: '',
  status: 'pending',
  hasUnhandledReengagement: false,
  messageText: 'Carlos Mendoza +15551234567 Sedan.',
  createdAt: '2026-08-21T12:05:00.000Z',
};

export const easternsTestLead: TestLead = {
  id: 'lead-easterns-andres',
  dealerId: EASTERN_DEALER_IDS.laurel,
  dealerName: 'Easterns Laurel',
  name: 'Andres Felipe',
  phone: '+15550001111',
  vehicleType: 'SUV',
  downPayment: 'Pagara en cash / de contado',
  identification: '',
  bankAccount: '',
  documents: '',
  purchaseTimeline: '',
  status: 'pending',
  manualAssignment: true,
  hasUnhandledReengagement: false,
  messageText: 'Andres Felipe +15550001111 SUV, Pagara en cash / de contado.',
  createdAt: '2026-08-24T15:00:00.000Z',
};

const manualTestLeads: TestLead[] = [];
const deletedTestLeadIds = new Set<string>();

const initialTestDealers = testDealers.map((dealer) => ({ ...dealer }));
const initialTestLeads = [testLead, smartMergeTestLead, easternsTestLead].map((lead) => ({ ...lead }));

export function resetTestLeadStore(): void {
  testDealers.forEach((dealer, index) => Object.assign(dealer, initialTestDealers[index]));
  [testLead, smartMergeTestLead, easternsTestLead].forEach((lead, index) => Object.assign(lead, initialTestLeads[index]));
  manualTestLeads.splice(0, manualTestLeads.length);
  deletedTestLeadIds.clear();
}

export function getTestDealer(dealerId: string): TestDealer | undefined {
  return testDealers.find((dealer) => dealer.id === (TEST_DEALER_ALIASES[dealerId] ?? dealerId));
}

export function getTestManualLeads(): TestLead[] {
  return [...manualTestLeads];
}

export function hasTestDealerLeadDuplicate(dealerId: string, name: string, phone: string): boolean {
  const canonicalDealerId = TEST_DEALER_ALIASES[dealerId] ?? dealerId;
  const normalizedName = normalizeLeadName(name);
  return [testLead, smartMergeTestLead, easternsTestLead, ...manualTestLeads].some(
    (lead) => !isTestLeadDeleted(lead.id)
      && lead.dealerId === canonicalDealerId
      && normalizeLeadName(lead.name) === normalizedName
      && lead.phone === phone,
  );
}

export function isTestLeadDeleted(leadId: string): boolean {
  return deletedTestLeadIds.has(leadId);
}

export function addTestManualLead(
  dealerId: string,
  dto: CreateManualLeadDto,
  phone: string,
  messageText: string,
): TestLead {
  const dealer = getTestDealer(dealerId);
  if (!dealer) throw new Error('TEST_DEALER_NOT_FOUND');

  const lead: TestLead = {
    id: `lead-manual-${randomUUID()}`,
    dealerId: dealer.id,
    dealerName: dealer.name,
    name: dto.name.trim(),
    phone,
    vehicleType: dto.vehicle_type.trim(),
    downPayment: normalizeDownPayment(dto.down_payment),
    identification: dto.identification.trim(),
    bankAccount: dto.bank_account.trim(),
    documents: dto.documents.trim(),
    purchaseTimeline: dto.purchase_timeline.trim(),
    status: 'pending',
    messageText,
    createdAt: new Date().toISOString(),
  };

  manualTestLeads.push(lead);
  return lead;
}

export function updateTestLeadStatus(leadId: string, status: 'sent'): boolean {
  const lead = [testLead, smartMergeTestLead, easternsTestLead, ...manualTestLeads].find((item) => item.id === leadId && !isTestLeadDeleted(item.id));
  if (!lead || lead.status === status) return false;
  lead.status = status;
  lead.hasUnhandledReengagement = false;
  const dealer = getTestDealer(lead.dealerId);
  if (dealer) dealer.pendingCount = Math.max(0, dealer.pendingCount - 1);
  return true;
}

export type TestUpdateLeadResult =
  | { ok: true; lead: TestLead }
  | { ok: false; reason: 'not_found' | 'duplicate' };

export function updateTestLead(leadId: string, dealerId: string, dto: UpdateLeadDto): TestUpdateLeadResult {
  const canonicalDealerId = TEST_DEALER_ALIASES[dealerId] ?? dealerId;
  const lead = [testLead, smartMergeTestLead, easternsTestLead, ...manualTestLeads].find(
    (item) => item.id === leadId && !isTestLeadDeleted(item.id) && item.dealerId === canonicalDealerId,
  );
  if (!lead) return { ok: false, reason: 'not_found' };

  let phone: string;
  try {
    phone = normalizePhone(dto.phone);
  } catch {
    return { ok: false, reason: 'not_found' };
  }

  const duplicate = [testLead, smartMergeTestLead, easternsTestLead, ...manualTestLeads].some(
    (item) => item.id !== lead.id
      && !isTestLeadDeleted(item.id)
      && item.dealerId === canonicalDealerId
      && normalizeLeadName(item.name) === normalizeLeadName(dto.name)
      && item.phone === phone,
  );
  if (duplicate) return { ok: false, reason: 'duplicate' };

  lead.name = dto.name.trim();
  lead.phone = phone;
  lead.vehicleType = dto.vehicle_type.trim();
  lead.downPayment = normalizeDownPayment(dto.down_payment);
  lead.identification = dto.identification.trim();
  lead.bankAccount = dto.bank_account.trim();
  lead.documents = dto.documents.trim();
  lead.purchaseTimeline = dto.purchase_timeline.trim();
  lead.messageText = buildManualLeadMessage(lead.name, phone, dto);
  return { ok: true, lead };
}

export type TestDeleteLeadResult =
  | { ok: true; deletedLead: boolean; deletedRelationship: boolean }
  | { ok: false; reason: 'wrong_dealer' };

export function deleteTestLead(leadId: string, dealerId: string): TestDeleteLeadResult {
  const canonicalDealerId = TEST_DEALER_ALIASES[dealerId] ?? dealerId;
  const lead = [testLead, smartMergeTestLead, easternsTestLead, ...manualTestLeads].find(
    (item) => item.id === leadId && !isTestLeadDeleted(item.id),
  );
  if (!lead) return { ok: true, deletedLead: false, deletedRelationship: false };
  if (lead.dealerId !== canonicalDealerId) return { ok: false, reason: 'wrong_dealer' };
  // The test store has no separate relationship table, so hide the queue row
  // while preserving the lead object as durable history just like production.
  deletedTestLeadIds.add(leadId);
  if (lead.status === 'pending') {
    const dealer = getTestDealer(canonicalDealerId);
    if (dealer) dealer.pendingCount = Math.max(0, dealer.pendingCount - 1);
  }
  return { ok: true, deletedLead: false, deletedRelationship: true };
}

export function reassignTestLead(leadId: string, currentDealerId: string, targetDealerId: string): boolean {
  const lead = [testLead, smartMergeTestLead, easternsTestLead, ...manualTestLeads].find((item) => item.id === leadId);
  const currentDealer = getTestDealer(currentDealerId);
  const targetDealer = getTestDealer(targetDealerId);
  if (!lead || lead.status !== 'pending' || lead.dealerId !== currentDealerId || !currentDealer?.manualAssignment || !targetDealer || targetDealer.manualAssignment || currentDealerId === targetDealerId) {
    return false;
  }
  currentDealer.pendingCount = Math.max(0, currentDealer.pendingCount - 1);
  targetDealer.pendingCount += 1;
  lead.dealerId = targetDealer.id;
  lead.dealerName = targetDealer.name;
  lead.manualAssignment = false;
  return true;
}

export type TestCopyLeadResult = { ok: true } | { ok: false; reason: 'not_found' | 'duplicate' };

export function copyTestLead(leadId: string, sourceDealerId: string, targetDealerId: string): TestCopyLeadResult {
  const source = [testLead, smartMergeTestLead, easternsTestLead, ...manualTestLeads].find(
    (item) => item.id === leadId && !isTestLeadDeleted(item.id) && item.dealerId === sourceDealerId,
  );
  const targetDealer = getTestDealer(targetDealerId);
  if (!source || !targetDealer || sourceDealerId === targetDealer.id) return { ok: false, reason: 'not_found' };

  const duplicate = [testLead, smartMergeTestLead, easternsTestLead, ...manualTestLeads].some(
    (item) => item.id !== source.id
      && !isTestLeadDeleted(item.id)
      && item.dealerId === targetDealer.id
      && item.name.trim().toLowerCase() === source.name.trim().toLowerCase()
      && item.phone === source.phone,
  );
  if (duplicate) return { ok: false, reason: 'duplicate' };

  const copiedLead: TestLead = {
    ...source,
    id: `${source.id}-copy-${targetDealer.id}`,
    dealerId: targetDealer.id,
    dealerName: targetDealer.name,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };
  manualTestLeads.push(copiedLead);
  targetDealer.pendingCount += 1;
  return { ok: true };
}

export function applyTestWebhookLead(payload: LeadWebhookDto): boolean {
  const dealer = testDealers.find(
    (item) => item.ghlLocationId === payload.ghl_location_id
      || (item.id === 'dealer-fredericksburg' && payload.ghl_location_id === OFFLEASE_FREDERICKSBURG_LOCATION_IDS.alias),
  );
  if (!dealer) return false;

  let canonicalPhone: string;
  try {
    canonicalPhone = normalizePhone(payload.lead.phone);
  } catch {
    return false;
  }

  const lead = [testLead, smartMergeTestLead, ...manualTestLeads].find(
    (item) => !isTestLeadDeleted(item.id)
      && item.dealerId === dealer.id
      && normalizeLeadName(item.name) === normalizeLeadName(payload.lead.name)
      && item.phone === canonicalPhone,
  );
  if (!lead) return false;

  const identification = payload.lead.identification ?? payload.lead.id_number ?? payload.lead.id ?? '';
  lead.name = payload.lead.name.trim();
  lead.phone = canonicalPhone;
  lead.vehicleType = payload.lead.vehicle_type?.trim() || '';
  lead.downPayment = normalizeDownPayment(payload.lead.down_payment);
  lead.identification = identification.trim();
  lead.bankAccount = payload.lead.bank_account?.trim() || '';
  lead.purchaseTimeline = normalizePurchaseTimeline(payload.lead.purchase_timeline) || '';
  lead.documents = payload.lead.documents?.trim() || '';
  lead.messageText = buildWhatsAppMessage(payload.lead.name, canonicalPhone, { ...payload.lead, identification });
  lead.hasUnhandledReengagement = true;
  return true;
}
