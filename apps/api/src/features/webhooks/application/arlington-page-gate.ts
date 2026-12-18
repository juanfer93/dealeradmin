import { ServiceUnavailableException } from '@nestjs/common';
import { GhlGuardClient, type GhlGuardMessage } from './ghl-guard.client';
import { GHL_SOURCE_CONFIG } from './functions/conversations/conversation-webhook.config';

export const ARLINGTON_WOODBRIDGE_FACEBOOK_PAGE_ID = '184742951566413';
export const ARLINGTON_WOODBRIDGE_INSTAGRAM_PAGE_ID = '17841403160954124';
export const ARLINGTON_VENTAS_FACEBOOK_PAGE_ID = '115052938251843';
export const ARLINGTON_VENTAS_INSTAGRAM_PAGE_ID = '17841464792560797';

type NativeMessageClient = Pick<GhlGuardClient, 'searchConversationByContact' | 'listMessages'>;
type PageDecision = 'allowed' | 'blocked' | 'unverified';
type PageResult = { decision: PageDecision; pageId: string | null; conversationId?: string };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function pageIdentity(value: unknown): { kind: 'facebook' | 'instagram'; id: string } | null {
  const message = record(value);
  const meta = record(message.meta);
  const fbId = text(record(meta.fb).pageId);
  const igId = text(record(meta.ig).pageId);
  if (fbId && !igId) return { kind: 'facebook', id: fbId };
  if (igId && !fbId) return { kind: 'instagram', id: igId };
  return null;
}

export function hasArlingtonPageIdentity(value: unknown): boolean {
  const payload = record(value);
  return Boolean(pageIdentity(payload) || pageIdentity(payload.message));
}

function pageDecision(identity: ReturnType<typeof pageIdentity>): PageDecision {
  if (!identity) return 'unverified';
  if (identity.kind === 'facebook') {
    if (identity.id === ARLINGTON_WOODBRIDGE_FACEBOOK_PAGE_ID) return 'allowed';
    if (identity.id === ARLINGTON_VENTAS_FACEBOOK_PAGE_ID) return 'blocked';
  } else {
    if (identity.id === ARLINGTON_WOODBRIDGE_INSTAGRAM_PAGE_ID) return 'allowed';
    if (identity.id === ARLINGTON_VENTAS_INSTAGRAM_PAGE_ID) return 'blocked';
  }
  return 'unverified';
}

function messageKind(value: unknown): 'facebook' | 'instagram' | null {
  const message = record(value);
  const type = String(message.messageType ?? message.type ?? '').toUpperCase();
  if (type === '11' || type === 'TYPE_FACEBOOK') return 'facebook';
  if (type === '18' || type === 'TYPE_INSTAGRAM') return 'instagram';
  return null;
}

export function arlingtonNativeMessageDecision(message: unknown): PageDecision {
  const kind = messageKind(message);
  const identity = pageIdentity(message);
  if (!kind || !identity || kind !== identity.kind) return 'unverified';
  return pageDecision(identity);
}

export function filterArlingtonGuardMessages(messages: GhlGuardMessage[]): GhlGuardMessage[] {
  return messages.filter((message) => {
    const kind = messageKind(message);
    return !kind || arlingtonNativeMessageDecision(message) === 'allowed';
  });
}

export class ArlingtonPageGate {
  constructor(private readonly client: NativeMessageClient = new GhlGuardClient()) {}

  async check(input: unknown, contactId: string, messageId: string | undefined, body: string): Promise<PageResult> {
    const payload = record(input);
    const webhookMessage = record(payload.message);
    const direct = pageIdentity(webhookMessage) ?? pageIdentity(payload);
    if (direct) return {
      decision: arlingtonNativeMessageDecision({ ...webhookMessage, meta: webhookMessage.meta ?? payload.meta }),
      pageId: direct.id,
    };

    const token = process.env.GHL_PRIVATE_TOKEN_ARLINGTON?.trim();
    if (!token) throw new ServiceUnavailableException('Arlington page identity cannot be verified: GHL token missing');
    const locationId = GHL_SOURCE_CONFIG.arlington.locationId;
    const deadlineAt = Date.now() + 20_000;
    const lookup = await this.client.searchConversationByContact(token, locationId, contactId, { deadlineAt });
    if (!lookup.ok || !lookup.data?.conversation?.id) {
      throw new ServiceUnavailableException('Arlington page identity cannot be verified: conversation lookup failed');
    }
    const result = await this.client.listMessages(token, lookup.data.conversation.id, { deadlineAt });
    if (!result.ok || !result.data) {
      throw new ServiceUnavailableException('Arlington page identity cannot be verified: message lookup failed');
    }
    const webhookKind = messageKind(webhookMessage);
    const candidates = result.data.messages.filter((message) => {
      if (String(message.direction ?? '').toLowerCase() !== 'inbound') return false;
      if (text(message.contactId) && text(message.contactId) !== contactId) return false;
      if (webhookKind && messageKind(message) !== webhookKind) return false;
      if (messageId) return message.id === messageId || message.altId === messageId;
      return text(message.body).replace(/\s+/g, ' ') === body.trim().replace(/\s+/g, ' ');
    });
    const decisions = new Set(candidates.map(arlingtonNativeMessageDecision));
    const ids = new Set(candidates.map((candidate) => pageIdentity(candidate)?.id).filter(Boolean));
    if (decisions.size === 1 && !decisions.has('unverified') && ids.size === 1) {
      return { decision: [...decisions][0], pageId: [...ids][0]!, conversationId: lookup.data.conversation.id };
    }
    throw new ServiceUnavailableException('Arlington page identity cannot be verified: no unique matching page');
  }
}
