import { ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import type { GhlCustomerRepliedDto } from '@dealeradmin/contracts';
import { GhlGuardClient, type GhlGuardMessage } from './ghl-guard.client';
import { GHL_GUARD_TOKEN_ENV_BY_SOURCE } from './ghl-guard.config';
import { historyMessageIsRetained } from './conversation-history-retention';
import { nativeMessageChannel } from './functions/conversations/conversation-webhook.helpers';
import type { SourceKey } from './functions/conversations/conversation-webhook.types';

export const RETENTION_GHL_CLIENT = Symbol('RETENTION_GHL_CLIENT');
export type RetainedMessageClient = Pick<GhlGuardClient,'getMessage'|'searchConversationByContact'|'listMessages'>;

/** Resolve missing workflow dates using the same per-location provider contract as media recovery. */
export async function resolveRetainedWebhookTimestamp(event:GhlCustomerRepliedDto,source:SourceKey,locationId:string,boundary:string,client:RetainedMessageClient=new GhlGuardClient()):Promise<GhlCustomerRepliedDto|null> {
  if(event.ghl_location_id && event.ghl_location_id!==locationId) throw new UnprocessableEntityException('GHL_RETENTION_LOCATION_MISMATCH');
  const token=process.env[GHL_GUARD_TOKEN_ENV_BY_SOURCE[source]]?.trim();
  if(!token || !event.ghl_contact_id) throw new ServiceUnavailableException('GHL_RETENTION_TIMESTAMP_UNAVAILABLE');
  const options={deadlineAt:Date.now()+10000,maxAttempts:1};
  let candidates:GhlGuardMessage[];
  if(event.ghl_message_id) {
    const result=await client.getMessage(token,event.ghl_message_id,options);
    if(!result.ok) throw new ServiceUnavailableException(result.errorCode||'GHL_RETENTION_TIMESTAMP_UNAVAILABLE');
    candidates=result.data?.message?[result.data.message]:[];
  } else {
    const lookup=await client.searchConversationByContact(token,locationId,event.ghl_contact_id,options);
    if(!lookup.ok || !lookup.data?.conversation) throw new ServiceUnavailableException('GHL_RETENTION_TIMESTAMP_UNAVAILABLE');
    const result=await client.listMessages(token,lookup.data.conversation.id,options);
    if(!result.ok) throw new ServiceUnavailableException(result.errorCode||'GHL_RETENTION_TIMESTAMP_UNAVAILABLE');
    candidates=result.data?.messages||[];
  }
  const text=(value:unknown)=>String(value??'').replace(/\r\n?/g,'\n').trim();
  const matches=candidates.filter(message=>{
    if(message.contactId!==event.ghl_contact_id || message.locationId!==locationId) return false;
    if(String(message.direction).toLowerCase()!=='inbound' || nativeMessageChannel({...message,type:message.type??message.messageType})!==event.channel) return false;
    if(typeof message.id!=='string' || typeof message.conversationId!=='string') return false;
    if(event.ghl_message_id && message.id!==event.ghl_message_id) return false;
    if(event.ghl_conversation_id && !event.ghl_conversation_id.startsWith('contact:') && message.conversationId!==event.ghl_conversation_id) return false;
    if(!event.ghl_message_id && (!text(event.message_body)||text(message.body)!==text(event.message_body))) return false;
    const time=typeof message.dateAdded==='string'?Date.parse(message.dateAdded):NaN;
    return Number.isFinite(time) && time<=Date.now()+5000;
  });
  if(!matches.length) throw new ServiceUnavailableException('GHL_RETENTION_TIMESTAMP_UNVERIFIED');
  const recent=matches.filter(message=>historyMessageIsRetained(message.dateAdded,boundary)).sort((a,b)=>Date.parse(String(b.dateAdded))-Date.parse(String(a.dateAdded)));
  if(!recent.length) return null;
  const native=recent[0];
  return {...event,message_body:typeof native.body==='string'?native.body:event.message_body,occurred_at:String(native.dateAdded),ghl_message_id:String(native.id),ghl_conversation_id:String(native.conversationId)};
}
