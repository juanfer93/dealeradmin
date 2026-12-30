import { describe, expect, it } from 'vitest';
import { compactGuardResponse, historyMessageIsRetained, retainedMessageMetadata } from '../../application/conversation-history-retention';

describe('conversation history retention metadata', () => {
  it('keeps the exact boundary and newer messages, and rejects missing or invalid dates after pruning', () => {
    const cutoff='2026-11-30T00:00:00Z';
    expect(historyMessageIsRetained('2026-11-29T23:59:59Z',cutoff)).toBe(false);
    expect(historyMessageIsRetained(cutoff,cutoff)).toBe(true);
    expect(historyMessageIsRetained('2026-12-30T00:00:00Z',cutoff)).toBe(true);
    for (const date of [undefined,null,'invalid',{}]) expect(historyMessageIsRetained(date,cutoff)).toBe(false);
    expect(historyMessageIsRetained(undefined,null)).toBe(true);
  });

  it('preserves ad attribution without retaining a conversation, document URL or contact object', () => {
    expect(retainedMessageMetadata({body:'private text',contact:{name:'Private name'},message:{referral:{source_type:'ad',source_id:'ad-123',ctwa_clid:'click-456'}},attachments:['https://private.test/document']},'whatsapp')).toEqual({channel:'whatsapp',meta_ctwa_ad_id:'ad-123',meta_ctwa_click_id:'click-456'});
    expect(retainedMessageMetadata({body:'private'},'messenger')).toEqual({channel:'messenger'});
  });

  it('summarizes successful GHL history pages while retaining error diagnostics', () => {
    expect(compactGuardResponse([{messages:{messages:[{body:'old text'}]}}])).toEqual({history_payload_omitted:true,pages:1});
    expect(compactGuardResponse({messages:[{body:'old text'}]})).toEqual({history_payload_omitted:true});
    expect(compactGuardResponse({message:'Invalid token',statusCode:401})).toEqual({message:'Invalid token',statusCode:401});
  });
});
