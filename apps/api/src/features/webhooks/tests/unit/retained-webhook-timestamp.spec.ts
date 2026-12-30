import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveRetainedWebhookTimestamp, type RetainedMessageClient } from '../../application/retained-webhook-timestamp';

describe('Native GHL timestamp for retained contacts',()=>{
  const previousToken=process.env.GHL_PRIVATE_TOKEN_STAFFORD;
  afterEach(()=>{if(previousToken===undefined)delete process.env.GHL_PRIVATE_TOKEN_STAFFORD;else process.env.GHL_PRIVATE_TOKEN_STAFFORD=previousToken;});
  const event={event_type:'customer.replied',ghl_location_id:'location',ghl_contact_id:'contact',channel:'whatsapp',message_body:'Hola',ghl_message_id:'native-id'};
  const native={id:'native-id',conversationId:'native-thread',contactId:'contact',locationId:'location',messageType:'TYPE_WHATSAPP',direction:'inbound',body:'Hola',dateAdded:new Date().toISOString()};
  const cutoff=new Date(Date.now()-31*86400000).toISOString();
  const client=(message:unknown)=>({getMessage:vi.fn(async()=>({ok:true,status:200,data:{message}}))} as unknown as RetainedMessageClient);

  it('uses a verified native ID and date when the workflow omits its timestamp',async()=>{
    process.env.GHL_PRIVATE_TOKEN_STAFFORD='provider-test-token';
    const api=client(native);
    await expect(resolveRetainedWebhookTimestamp(event,'stafford','location',cutoff,api)).resolves.toMatchObject({ghl_message_id:'native-id',ghl_conversation_id:'native-thread',occurred_at:native.dateAdded});
    expect(api.getMessage).toHaveBeenCalledWith('provider-test-token','native-id',expect.objectContaining({maxAttempts:1}));
    await expect(resolveRetainedWebhookTimestamp({...event,message_body:'stale workflow text'},'stafford','location',cutoff,api)).resolves.toMatchObject({message_body:'Hola'});
  });

  it('ignores a verified historical replay and rejects a foreign contact or missing provider date',async()=>{
    process.env.GHL_PRIVATE_TOKEN_STAFFORD='provider-test-token';
    await expect(resolveRetainedWebhookTimestamp(event,'stafford','location',cutoff,client({...native,dateAdded:'2020-01-01T00:00:00Z'}))).resolves.toBeNull();
    await expect(resolveRetainedWebhookTimestamp(event,'stafford','location',cutoff,client({...native,contactId:'another-contact'}))).rejects.toThrow('GHL_RETENTION_TIMESTAMP_UNVERIFIED');
    await expect(resolveRetainedWebhookTimestamp(event,'stafford','location',cutoff,client({...native,dateAdded:undefined}))).rejects.toThrow('GHL_RETENTION_TIMESTAMP_UNVERIFIED');
  });

  it('resolves workflows without a native ID by matching an actual inbound message in the contact conversation',async()=>{
    process.env.GHL_PRIVATE_TOKEN_STAFFORD='provider-test-token';
    const api={searchConversationByContact:vi.fn(async()=>({ok:true,status:200,data:{conversation:{id:'native-thread'}}})),listMessages:vi.fn(async()=>({ok:true,status:200,data:{messages:[native]}}))} as unknown as RetainedMessageClient;
    await expect(resolveRetainedWebhookTimestamp({...event,ghl_message_id:undefined},'stafford','location',cutoff,api)).resolves.toMatchObject({ghl_message_id:'native-id',occurred_at:native.dateAdded});
    expect(api.searchConversationByContact).toHaveBeenCalledWith('provider-test-token','location','contact',expect.anything());
  });

  it('keeps the request retryable if credentials are absent',async()=>{
    delete process.env.GHL_PRIVATE_TOKEN_STAFFORD;
    await expect(resolveRetainedWebhookTimestamp(event,'stafford','location',cutoff,client(native))).rejects.toThrow('GHL_RETENTION_TIMESTAMP_UNAVAILABLE');
  });
});
