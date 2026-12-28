import { ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import type { GhlCustomerRepliedDto } from '@dealeradmin/contracts';
import { normalizeGhlAttachments } from '../domain/ghl-attachment-normalizer';
import { GhlGuardClient, type GhlGuardMessage } from './ghl-guard.client';
import { GHL_GUARD_TOKEN_ENV_BY_SOURCE } from './ghl-guard.config';
import { normalizedChannel } from './functions/conversations/conversation-webhook.helpers';
import type { SourceKey } from './functions/conversations/conversation-webhook.types';

const CAPTURE_WINDOW_MS = 60_000;

/** Recover media omitted by a GHL workflow without guessing between messages. */
export async function recoverGhlAttachmentCapture(
  event: GhlCustomerRepliedDto,
  source: SourceKey,
  configuredLocationId: string,
  now = new Date(),
  client = new GhlGuardClient(),
): Promise<GhlCustomerRepliedDto> {
  if (String(event.message_body ?? '').trim()) return event;
  const supplied = normalizeGhlAttachments(event.message_attachments, event.ghl_message_id ?? '');
  const hasAttachment = supplied.some((attachment) => attachment.sourceUrl);
  if (hasAttachment && event.ghl_message_id) return event;
  const token = process.env[GHL_GUARD_TOKEN_ENV_BY_SOURCE[source]]?.trim();
  if (!token || !event.ghl_contact_id) return event;
  // Credentials belong to the configured source, never to a payload-selected tenant.
  if (event.ghl_location_id && event.ghl_location_id !== configuredLocationId) {
    throw new UnprocessableEntityException('GHL_MEDIA_LOCATION_MISMATCH');
  }
  const options = { deadlineAt: Date.now() + 10_000, maxAttempts: 1 };
  let candidates: GhlGuardMessage[];
  if (event.ghl_message_id) {
    const result = await client.getMessage(token, event.ghl_message_id, options);
    if (!result.ok) throw new ServiceUnavailableException(result.errorCode ?? 'GHL_MEDIA_LOOKUP_FAILED');
    candidates = result.data?.message ? [result.data.message] : [];
  } else {
    const found = await client.searchConversationByContact(token, configuredLocationId, event.ghl_contact_id, options);
    if (!found.ok) throw new ServiceUnavailableException(found.errorCode ?? 'GHL_MEDIA_LOOKUP_FAILED');
    if (!found.data?.conversation) return event;
    const result = await client.listMessages(token, found.data.conversation.id, options);
    if (!result.ok) throw new ServiceUnavailableException(result.errorCode ?? 'GHL_MEDIA_LOOKUP_FAILED');
    candidates = result.data?.messages ?? [];
  }
  const occurredMs = event.occurred_at ? Date.parse(event.occurred_at) : now.getTime();
  const matches = candidates.filter((message) => {
    if (message.contactId !== event.ghl_contact_id || message.locationId !== configuredLocationId) return false;
    if (String(message.direction).toLowerCase() !== 'inbound') return false;
    if (normalizedChannel(String(message.messageType ?? '')) !== event.channel) return false;
    if (event.ghl_message_id && message.id !== event.ghl_message_id) return false;
    if (event.ghl_conversation_id && message.conversationId !== event.ghl_conversation_id) return false;
    if (typeof message.id !== 'string' || typeof message.conversationId !== 'string') return false;
    const attachments = normalizeGhlAttachments(message.attachments, message.id);
    if (!attachments.some((attachment) => attachment.sourceUrl)) return false;
    if (!event.ghl_message_id) {
      const messageMs = Date.parse(String(message.dateAdded ?? ''));
      if (!Number.isFinite(occurredMs) || messageMs > occurredMs + 5_000 || messageMs < occurredMs - CAPTURE_WINDOW_MS) return false;
    }
    if (hasAttachment) {
      return supplied.every((attachment) => attachments.some((native) => native.sourceUrl === attachment.sourceUrl));
    }
    if (event.ghl_message_id) return true;
    return !String(message.body ?? '').trim();
  });
  if (matches.length === 0) return event;
  if (matches.length !== 1) throw new UnprocessableEntityException('GHL_MEDIA_MESSAGE_AMBIGUOUS');
  const message = matches[0];
  return {
    ...event,
    ghl_location_id: configuredLocationId,
    ghl_message_id: String(message.id),
    ghl_conversation_id: String(message.conversationId),
    message_body: typeof message.body === 'string' ? message.body : event.message_body,
    message_attachments: message.attachments as GhlCustomerRepliedDto['message_attachments'],
    occurred_at: typeof message.dateAdded === 'string' ? message.dateAdded : event.occurred_at,
    raw_payload: { ...event.raw_payload, dealeradmin_media_capture: { native_message_id: message.id, recovered_attachments: true } },
  };
}
