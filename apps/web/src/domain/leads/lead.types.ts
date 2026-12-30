export type LeadStatus = 'pending' | 'wrote_again' | 'sent';

export type Dealer = {
  id: string;
  code: string;
  name: string;
  pendingCount: number;
  manualAssignment?: boolean;
};

export type Lead = {
  id: string;
  dealerId: string;
  dealerName: string;
  name: string;
  phone: string;
  vehicleType: string | null;
  downPayment: string | null;
  vehicleCategory?: string | null;
  requiredDownPayment?: number | null;
  downPaymentAmount?: number | null;
  previousFinancing?: 'yes' | 'no' | '' | null;
  downPaymentSufficient?: boolean | null;
  qualificationStep?: string | null;
  qualificationLanguage?: 'es' | 'en' | null;
  identification: string | null;
  bankAccount: string | null;
  documents: string | null;
  purchaseTimeline: string | null;
  reengagementCount?: number | null;
  status: LeadStatus;
  manualAssignment?: boolean;
  origin?: 'meta_whatsapp_ad' | 'unconfirmed';
  metaAdId?: string | null;
  metaClickId?: string | null;
  messageText: string;
  createdAt: string;
};

export type LeadResponse = {
  dealers: Dealer[];
  leads: Lead[];
  wroteAgainCount?: number;
};

export type ConversationMessage = { id: string; direction: string; body: string; occurredAt: string | null };
export type LeadConversation = {
  id: string; channel: string; status: string; firstMessageAt: string | null;
  lastMessageAt: string | null; messages: ConversationMessage[];
  historyPrunedBefore?: string | null;
};
