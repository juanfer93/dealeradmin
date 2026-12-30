import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { afterAll,beforeAll,describe,expect,it,vi } from 'vitest';
import { ConversationEventFunctions } from '../../application/functions/conversations/conversation-event.functions';
import { ConversationQualificationFunctions } from '../../application/functions/conversations/conversation-qualification.functions';
import { ConversationWebhookService } from '../../application/conversation-webhook.service';
import { GHL_SOURCE_CONFIG } from '../../application/functions/conversations/conversation-webhook.config';
import { LeadsController } from '../../../leads/presentation/leads.controller';

const databaseUrl=process.env.DEALER_IDENTITY_E2E_DATABASE_URL;
const local=databaseUrl && /^postgres(?:ql)?:\/\/[^@]+@(127\.0\.0\.1|localhost):\d+\//.test(databaseUrl);
const suite=local?describe:describe.skip;

suite.sequential('Exclusive dealer identity on isolated PostgreSQL',()=>{
 let db:DataSource;
 const prefix=`identity-${Date.now()}`;
 const leadIds:string[]=[];
 const location=GHL_SOURCE_CONFIG.stafford.locationId;
 const otherLocation=GHL_SOURCE_CONFIG.arlington.locationId;
 let dealerId='';let otherDealerId='';
 const qualification=new ConversationQualificationFunctions();
 const notify=vi.fn();
 const queue={createQueuedPauseEvent:vi.fn(async()=>({eventId:'local-test'})),dispatchQueuedPauseEvent:notify};
 let events:ConversationEventFunctions;
 const base=new Date('2026-12-30T17:00:00Z');
 async function fixture(suffix:string,hours:number,status='sent',loc=location,phone='+17035550101',name='Pepe Perez'){
   const contact=`${prefix}-${suffix}`;
   const owner=loc===location?dealerId:otherDealerId;
   const at=new Date(base.getTime()-hours*3600000).toISOString();
   const [lead]=await db.query(`INSERT INTO leads(canonical_phone,first_name,last_name,ghl_contact_id,ghl_location_id,source)
     VALUES($1,$2,$3,$4,$5,'GHL Customer Replied') RETURNING id`,[phone,name.split(' ')[0],name.split(' ').slice(1).join(' '),contact,loc]);
   leadIds.push(lead.id);
   await db.query(`INSERT INTO lead_dealers(lead_id,dealer_id,assigned_dealer_id,status,sent_at,vehicle_type,down_payment,purchase_timeline,documents,identification,bank_account,message_text,routing_status)
     VALUES($1,$2,$2,$3::varchar,CASE WHEN $3::varchar='sent' THEN $4::timestamptz ELSE NULL END,'Toyota Corolla','3000','Este mes','Paystubs','Pasaporte','Cuenta bancaria','Ficha original','resolved')`,[lead.id,owner,status,at]);
   const [conversation]=await db.query(`INSERT INTO conversations(lead_id,ghl_location_id,ghl_contact_id,ghl_conversation_id,channel,status,qualification_snapshot,first_message_at,last_message_at,created_at)
     VALUES($1,$2,$3,$4,'whatsapp',$5,$6::jsonb,$7,$7,$7) RETURNING id`,[lead.id,loc,contact,`${contact}-old`,status==='sent'?'sent':'queued',JSON.stringify({real_name:name,phone,vehicle_type:'Toyota Corolla',down_payment:'3000',purchase_timeline:'Este mes',documents:'Paystubs',identification:'Pasaporte',bank_account:'Cuenta bancaria',assigned_dealer_id:owner,qualification_memory:'Memoria conservada',language:'es'}),at]);
   return {leadId:lead.id,conversationId:conversation.id,contactId:contact,owner,phone,name};
 }
 async function reply(record:Awaited<ReturnType<typeof fixture>>,suffix:string,contact=record.contactId,loc=location,at=base.toISOString()){
   const event={event_id:`${prefix}-${suffix}`,event_type:'customer.replied',ghl_location_id:loc,ghl_contact_id:contact,
     ghl_conversation_id:`${contact}-split-${suffix}`,ghl_message_id:`${prefix}-message-${suffix}`,channel:'whatsapp',
     contact_name:record.name,contact_phone:record.phone,message_body:'Hola, sigo interesado',occurred_at:at,raw_payload:{}};
   const result=await events.persistEvent(event,loc===location?'stafford':'arlington',JSON.stringify(event),new Date(at));
   return {result,event};
 }
 beforeAll(async()=>{
   db=new DataSource({type:'postgres',url:databaseUrl,entities:[]});await db.initialize();
   [{id:dealerId}]=await db.query(`SELECT id FROM dealers WHERE ghl_location_id=$1`,[location]);
   [{id:otherDealerId}]=await db.query(`SELECT id FROM dealers WHERE ghl_location_id=$1`,[otherLocation]);
   events=new ConversationEventFunctions(db,qualification,queue as never);
 },20000);
 afterAll(async()=>{
   if(!db?.isInitialized)return;
   await db.query(`DELETE FROM webhook_events WHERE event_id LIKE $1`,[`${prefix}%`]);
   await db.query(`DELETE FROM conversations WHERE lead_id=ANY($1::uuid[]) OR ghl_contact_id LIKE $2`,[leadIds,`${prefix}%`]);
   await db.query(`DELETE FROM lead_dealers WHERE lead_id=ANY($1::uuid[])`,[leadIds]);
   await db.query(`DELETE FROM leads WHERE id=ANY($1::uuid[]) OR ghl_contact_id LIKE $2`,[leadIds,`${prefix}%`]);
   await db.destroy();
 });

 it.each(['sent','pending'])('unifies a split %s lead after 12h, keeps qualification and generates the return notice',async status=>{
   const original=await fixture(`return-${status}`,13,status,location,status==='sent'?'+17035550101':'+17035550110');
   notify.mockClear();
   const {result,event}=await reply(original,`split-${status}`,`${original.contactId}-second-native-contact`);
   expect(result.status).toBe('processed');
   const [row]=await db.query(`SELECT c.lead_id,c.qualification_snapshot,ld.has_unhandled_reengagement,ld.reengagement_count,ld.documents,ld.vehicle_type,ld.down_payment
     FROM conversations c JOIN lead_dealers ld ON ld.lead_id=c.lead_id WHERE c.id=$1`,[result.conversationId]);
   expect(row).toMatchObject({lead_id:original.leadId,has_unhandled_reengagement:true,reengagement_count:1,documents:'Paystubs',vehicle_type:'Toyota Corolla',down_payment:'3000'});
   expect(row.qualification_snapshot).toMatchObject({real_name:'Pepe Perez',qualification_memory:'Memoria conservada',bank_account:'Cuenta bancaria'});
   expect(notify).toHaveBeenCalledOnce();
   const runner=db.createQueryRunner();
   try {
     expect((await qualification.upsertLead(runner,{locationId:location,contactId:event.ghl_contact_id,phone:original.phone,firstName:'Pepe',lastName:'Perez'})).id).toBe(original.leadId);
   } finally { await runner.release(); }
   const replay=await events.persistEvent(event,'stafford',JSON.stringify(event));
   expect(replay.status).toBe('duplicate_ignored');
   expect(notify).toHaveBeenCalledOnce();
 });

 it('unifies a split thread before 12h without generating a premature return notice',async()=>{
   const original=await fixture('under12',11,'sent',location,'+17035550102');notify.mockClear();
   const {result}=await reply(original,'under12-reply',`${original.contactId}-new-contact`);
   const [row]=await db.query(`SELECT c.lead_id,ld.status,ld.has_unhandled_reengagement,ld.reengagement_count FROM conversations c JOIN lead_dealers ld ON ld.lead_id=c.lead_id WHERE c.id=$1`,[result.conversationId]);
   expect(row).toMatchObject({lead_id:original.leadId,status:'sent',has_unhandled_reengagement:false,reengagement_count:0});
   expect(notify).not.toHaveBeenCalled();
   // A split partial thread is activity too: the clock must restart there.
   await reply(original,'under12-one-hour-later',`${original.contactId}-new-contact`,location,new Date(base.getTime()+3600000).toISOString());
   expect(notify).not.toHaveBeenCalled();
   await reply(original,'under12-twelve-hours-later',`${original.contactId}-new-contact`,location,new Date(base.getTime()+13*3600000).toISOString());
   expect(notify).toHaveBeenCalledOnce();
 });

 it('detects a return with the same native contact after 12h instead of stopping at sent_locked',async()=>{
   const original=await fixture('same-contact',12,'sent',location,'+17035550103');notify.mockClear();
   const {result}=await reply(original,'same-contact-reply');
   expect(result.status).toBe('processed');
   expect((await db.query(`SELECT lead_id FROM conversations WHERE id=$1`,[result.conversationId]))[0].lead_id).toBe(original.leadId);
   expect(notify).toHaveBeenCalledOnce();
 });

 it('keeps the same name and phone as independent leads when they contact two dealers',async()=>{
   const first=await fixture('first-dealer',13,'sent',location,'+17035550104');
   const second=await fixture('second-dealer',13,'sent',otherLocation,first.phone);
   const {result}=await reply(second,'other-dealer-reply',`${second.contactId}-split`,otherLocation);
   expect((await db.query(`SELECT lead_id FROM conversations WHERE id=$1`,[result.conversationId]))[0].lead_id).toBe(second.leadId);
   expect(first.leadId).not.toBe(second.leadId);
   expect((await db.query(`SELECT has_unhandled_reengagement FROM lead_dealers WHERE lead_id=$1`,[first.leadId]))[0].has_unhandled_reengagement).toBe(false);
 });

 it('unifies concurrent split replies into one lead with one return notice',async()=>{
   const original=await fixture('concurrent',13,'sent',location,'+17035550111');notify.mockClear();
   const replies=await Promise.all([
     reply(original,'concurrent-a',`${original.contactId}-a`),
     reply(original,'concurrent-b',`${original.contactId}-b`),
   ]);
   const saved=await db.query(`SELECT DISTINCT lead_id FROM conversations WHERE id=ANY($1::uuid[])`,[replies.map(r=>r.result.conversationId)]);
   expect(saved).toEqual([{lead_id:original.leadId}]);
   expect(notify).toHaveBeenCalledOnce();
   expect((await db.query(`SELECT reengagement_count FROM lead_dealers WHERE lead_id=$1`,[original.leadId]))[0].reengagement_count).toBe(1);
 });

 it('does not unify different names sharing a phone',async()=>{
   const first=await fixture('shared-phone-first',13,'sent',location,'+17035550105','Pepe Perez');
   const second=await fixture('shared-phone-second',13,'sent',location,first.phone,'Maria Perez');
   const runner=db.createQueryRunner();await runner.connect();await runner.startTransaction();
   try{
     const candidate=await qualification.findExistingLeadReengagement(runner,first.phone,dealerId,second.conversationId,base,base,location,'Maria Perez',second.leadId);
     expect(candidate?.id).toBe(second.leadId);
   }finally{await runner.rollbackTransaction();await runner.release();}
 });

 it('blocks copying, transferring, changing GHL location and moving conversations through raw SQL',async()=>{
   const original=await fixture('blocked',13,'sent',location,'+17035550106');
   await expect(db.query(`INSERT INTO lead_dealers(lead_id,dealer_id,assigned_dealer_id,status,message_text) VALUES($1,$2,$2,'pending','Copy')`,[original.leadId,otherDealerId])).rejects.toMatchObject({code:'23514'});
   await expect(db.query(`UPDATE lead_dealers SET assigned_dealer_id=$2 WHERE lead_id=$1`,[original.leadId,otherDealerId])).rejects.toMatchObject({code:'23514'});
   await expect(db.query(`UPDATE leads SET ghl_location_id=$2 WHERE id=$1`,[original.leadId,otherLocation])).rejects.toMatchObject({code:'23514'});
   const other=await fixture('blocked-other',13,'sent',otherLocation,'+17035550107');
   await expect(db.query(`UPDATE conversations SET lead_id=$2 WHERE id=$1`,[original.conversationId,other.leadId])).rejects.toMatchObject({code:'23514'});
 });

 it('rejects a webhook whose explicit GHL location belongs to a different source',async()=>{
   const service=new ConversationWebhookService(db);
   await expect(service.acceptCustomerReplied({ghl_contact_id:`${prefix}-wrong-source`,ghl_location_id:otherLocation,ghl_conversation_id:'split',channel:'whatsapp',message_body:'Hola',contact_phone:'+17035550108'},'stafford',{})).rejects.toThrow('no corresponde');
   expect(await db.query(`SELECT id FROM leads WHERE ghl_contact_id=$1`,[`${prefix}-wrong-source`])).toHaveLength(0);
 });

 it('presents split native threads together in the original lead conversation viewer',async()=>{
   const original=await fixture('viewer',13,'sent',location,'+17035550109');
   await reply(original,'viewer-reply',`${original.contactId}-split`);
   const controller=new LeadsController(db,{verifySession:()=>true} as never,{} as never);
   const history=await controller.conversation({cookies:{dealeradmin_session:'test'}} as never,original.leadId,dealerId);
   expect(history.conversations).toHaveLength(1);
   expect(history.conversations[0].messages.some(m=>m.body==='Hola, sigo interesado')).toBe(true);
 });
});
