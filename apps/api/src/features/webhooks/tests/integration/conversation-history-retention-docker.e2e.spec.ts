import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HistoryRetentionService } from '../../application/history-retention.service';
import { GhlGuardPersistenceFunctions } from '../../application/functions/ghl-guard/ghl-guard-persistence.functions';
import { ConversationWebhookService } from '../../application/conversation-webhook.service';
import { GhlConversationContextService } from '../../application/ghl-conversation-context.service';
import { ConversationQualificationFunctions } from '../../application/functions/conversations/conversation-qualification.functions';
import { ConversationQueueService } from '../../application/functions/conversations/conversation-queue.service';
import { ConversationReconciliationFunctions } from '../../application/functions/conversations/conversation-reconciliation.functions';
import { GHL_SOURCE_CONFIG } from '../../application/functions/conversations/conversation-webhook.config';
import { WebhooksController } from '../../presentation/webhooks.controller';
import { HmacSignatureGuard } from '../../presentation/hmac-signature.guard';
import { GhlContextSecretGuard } from '../../presentation/ghl-context-secret.guard';
import { WebhookService } from '../../application/webhook.service';
import { WebhookIngressAuditService } from '../../application/webhook-ingress-audit.service';
import { WebhookProcessingAuditService } from '../../application/webhook-processing-audit.service';
import { LeadsController } from '../../../leads/presentation/leads.controller';
import type { RetainedMessageClient } from '../../application/retained-webhook-timestamp';
import { HistoryRetentionJob, RETENTION_JOB_KEY } from '../../application/history-retention-job';
import { NEXT_RETENTION_FRIDAY_SQL } from '../../application/history-retention-schedule';
import cookieParser from 'cookie-parser';
import { MaintenanceController } from '../../../maintenance/maintenance.controller';
import { HistoryRetentionNoticeService } from '../../../maintenance/history-retention-notice.service';
import { AuthService } from '../../../auth/application/auth.service';

const databaseUrl=process.env.HISTORY_RETENTION_E2E_DATABASE_URL;
const local=databaseUrl&&/^postgres(?:ql)?:\/\/[^@]+@(127\.0\.0\.1|localhost):\d+\//.test(databaseUrl);
const suite=local?describe:describe.skip;

suite.sequential('History retention on isolated PostgreSQL and real webhook HTTP',()=>{
  let db:DataSource;
  let app:INestApplication;
  let url='';
  let dealerId='';
  let leadId='';
  let conversationId='';
  const createdLeads:string[]=[];
  const testRequests:string[]=[];
  const testLogIds:string[]=[];
  const prefix=`retention-${Date.now()}`;
  const contactId=`${prefix}-main`;
  const locationId=GHL_SOURCE_CONFIG.stafford.locationId;
  const oldDate=new Date(Date.now()-50*86400000).toISOString();
  const cutoff=new Date(Date.now()-31*86400000);
  let snapshot:Record<string,unknown>;
  let baseline:unknown;
  let documentId='';
  const webhook=(id:string,date:string|undefined,body='Hola, sigo interesado',thread=`${prefix}-thread`)=>({event_id:`${prefix}-event-${id}`,ghl_contact_id:contactId,ghl_location_id:locationId,ghl_conversation_id:thread,ghl_message_id:id,channel:'whatsapp',contact_name:'Carlos Retencion',contact_phone:'+17035550189',occurred_at:date,message_body:body});
  const facts=async()=> (await db.query(`SELECT to_jsonb(l) AS lead,to_jsonb(ld) AS dealer,c.qualification_snapshot,c.location_snapshot FROM leads l JOIN lead_dealers ld ON ld.lead_id=l.id JOIN conversations c ON c.lead_id=l.id WHERE c.id=$1`,[conversationId]))[0];
  async function fixture(suffix:string,status='sent',conversationStatus='queued') {
    const contact=`${prefix}-${suffix}`;
    const [lead]=await db.query(`INSERT INTO leads(first_name,last_name,canonical_phone,ghl_contact_id,ghl_location_id,source) VALUES('Carlos','Retencion',$1,$2,$3,'stafford') RETURNING id`,[suffix==='main'?'+17035550189':null,contact,locationId]);
    createdLeads.push(lead.id);
    await db.query(`INSERT INTO lead_dealers(lead_id,dealer_id,assigned_dealer_id,status,sent_at,vehicle_type,down_payment,purchase_timeline,documents,identification,bank_account,routing_status,message_text) VALUES($1,$2,$2,$3,CURRENT_TIMESTAMP,'Toyota Corolla 2021','3000','Este mes','Paystubs','Pasaporte','Cuenta bancaria','resolved','Ficha normalizada')`,[lead.id,dealerId,status]);
    const [conversation]=await db.query(`INSERT INTO conversations(lead_id,ghl_location_id,ghl_contact_id,ghl_conversation_id,channel,status,qualification_snapshot,location_snapshot,first_message_at,last_message_at,created_at,updated_at) VALUES($1,$2,$3,$4,'whatsapp',$5,$6::jsonb,'{"city":"Stafford","state":"VA","zip_code":"22554","easterns_zone":null}',$7,$7,$7,$7) RETURNING id`,[lead.id,locationId,contact,`${prefix}-${suffix==='main'?'thread':suffix}`,conversationStatus,JSON.stringify(snapshot),oldDate]);
    await db.query(`INSERT INTO conversation_messages(conversation_id,dedupe_key,ghl_message_id,direction,body,occurred_at,created_at,raw_payload) VALUES($1,$2,$2,'inbound','Mi nombre es Carlos Retencion. Busco Toyota Corolla 2021. Tengo 3000 de down.',$3,$3,$4::jsonb)`,[conversation.id,`${prefix}-${suffix}-old`,oldDate,JSON.stringify({channel:'whatsapp',body:'private historical transcript '.repeat(500),meta_ctwa_ad_id:'retained-ad',meta_ctwa_click_id:'retained-click'})]);
    return {leadId:lead.id,conversationId:conversation.id};
  }

  beforeAll(async()=>{
    process.env.NODE_ENV='test';
    process.env.GHL_PRIVATE_TOKEN_STAFFORD='retention-test-provider-token';
    process.env.GHL_GUARD_ENABLED='false';
    db=new DataSource({type:'postgres',url:databaseUrl,entities:[]});
    await db.initialize();
    [ {id:dealerId} ]=await db.query(`SELECT id FROM dealers WHERE ghl_location_id=$1 AND active=true ORDER BY created_at LIMIT 1`,[locationId]);
    snapshot={real_name:'Carlos Retencion',phone:'+17035550189',vehicle_type:'Toyota Corolla 2021',down_payment:'3000',purchase_timeline:'Este mes',documents:'Paystubs',identification:'Pasaporte',bank_account:'Cuenta bancaria',qualification_memory:'vehicle: Toyota Corolla 2021; down payment: 3000; timeline: Este mes; documents: Paystubs',qualification_complete:true,missing_qualification:[],message_count:2,assigned_dealer_id:dealerId,language:'es',vehicle_intent:'buy',manual_overrides:{down_payment:true},qualification_progress:{language:'es',step:'ready'}};
    ({leadId,conversationId}=await fixture('main'));
    const [doc]=await db.query(`INSERT INTO conversation_messages(conversation_id,dedupe_key,ghl_message_id,direction,body,occurred_at,created_at,raw_payload) VALUES($1,$2,$2,'inbound','Documento adjunto',$3,$3,'{}') RETURNING id`,[conversationId,`${prefix}-document`,oldDate]);
    documentId=doc.id;
    await db.query(`INSERT INTO conversation_attachments(conversation_id,conversation_message_id,ghl_location_id,ghl_conversation_id,ghl_message_id,source_url,media_kind,processing_status,extracted_text) VALUES($1,$2,$3,$4,$5,'https://example.test/document.png','image','done','Documento conservado')`,[conversationId,documentId,locationId,`${prefix}-thread`,`${prefix}-document`]);
    await fixture('pending','pending','partial');
    const work=await fixture('guard-work');
    await db.query(`INSERT INTO ghl_guard_logs(run_id,conversation_id,status,reconciled) VALUES(gen_random_uuid(),$1,'failed',false)`,[work.conversationId]);
    baseline=await facts();
    const context=new GhlConversationContextService(db);
    const module=await Test.createTestingModule({controllers:[WebhooksController,MaintenanceController],providers:[
      {provide:HistoryRetentionNoticeService,useValue:new HistoryRetentionNoticeService(db)},
      {provide:AuthService,useValue:{verifySession:(token:string)=>token==='retention-test-session'}},
      {provide:WebhookService,useValue:{}}, {provide:ConversationWebhookService,useValue:new ConversationWebhookService(db,undefined,undefined,undefined,{
        getMessage:async(_token,id)=>({ok:true,status:200,data:{message:{id,contactId,locationId,conversationId:`${prefix}-thread`,direction:'inbound',messageType:'TYPE_WHATSAPP',dateAdded:id.endsWith('unknown-date')?oldDate:new Date().toISOString()}}}),
        searchConversationByContact:async()=>({ok:true,status:200,data:{conversation:null,total:0}}),
        listMessages:async()=>({ok:true,status:200,data:{messages:[],pages:1,truncated:false,responsePayload:[]}}),
      } as RetainedMessageClient)},
      {provide:WebhookIngressAuditService,useValue:{markHandlerStarted:async()=>undefined,markError:async()=>undefined,markAuth:async()=>undefined}},
      {provide:WebhookProcessingAuditService,useValue:{recordFromPayload:async()=>undefined}},
      {provide:GhlConversationContextService,useValue:context},
    ]}).overrideGuard(HmacSignatureGuard).useValue({canActivate:()=>true}).overrideGuard(GhlContextSecretGuard).useValue({canActivate:()=>true}).compile();
    app=module.createNestApplication();app.use(cookieParser());app.setGlobalPrefix('api');await app.init();
    const server=await app.listen(0,'127.0.0.1');const address=server.address();
    if (!address||typeof address==='string') throw new Error('Expected local HTTP port');
    url=`http://127.0.0.1:${address.port}`;
  },30000);

  afterAll(async()=>{
    if(app)await app.close();
    if(!db?.isInitialized)return;
    await db.query(`DELETE FROM webhook_processing_attempts WHERE request_id=ANY($1::uuid[])`,[testRequests]);
    await db.query(`DELETE FROM webhook_ingress_logs WHERE request_id=ANY($1::uuid[])`,[testRequests]);
    await db.query(`DELETE FROM ghl_guard_logs WHERE id=ANY($1::uuid[]) OR conversation_id IN (SELECT id FROM conversations WHERE lead_id=ANY($2::uuid[]))`,[testLogIds,createdLeads]);
    await db.query(`DELETE FROM webhook_events WHERE event_id LIKE $1`,[`${prefix}%`]);
    await db.query(`DELETE FROM conversations WHERE lead_id=ANY($1::uuid[])`,[createdLeads]);
    await db.query(`DELETE FROM lead_dealers WHERE lead_id=ANY($1::uuid[])`,[createdLeads]);
    await db.query(`DELETE FROM leads WHERE id=ANY($1::uuid[])`,[createdLeads]);
    await db.destroy();
  });

  it('removes old content, preserves exact facts/documents/attribution, skips unfinished contacts and is idempotent',async()=>{
    const retention=new HistoryRetentionService(db);
    const preview=await retention.preview(cutoff);
    expect(preview.map(row=>row.id)).toEqual([conversationId]);
    const backups:unknown[]=[];
    expect(await retention.prune(cutoff,100,async(_,rows)=>{backups.push(...rows);})).toEqual({conversations:1,redactedMessages:1,preservedMediaMessages:0});
    expect(backups).toHaveLength(1);
    expect(await facts()).toEqual(baseline);
    const [redacted]=await db.query(`SELECT body,raw_payload,history_redacted_at FROM conversation_messages WHERE dedupe_key=$1`,[`${prefix}-main-old`]);
    expect(redacted).toMatchObject({body:'',raw_payload:{channel:'whatsapp',meta_ctwa_ad_id:'retained-ad',meta_ctwa_click_id:'retained-click'}});
    expect(redacted.history_redacted_at).toBeTruthy();
    expect((await db.query(`SELECT body,history_redacted_at FROM conversation_messages WHERE id=$1`,[documentId]))[0]).toEqual({body:'Documento adjunto',history_redacted_at:null});
    expect(await db.query(`SELECT id FROM conversation_attachments WHERE conversation_message_id=$1`,[documentId])).toHaveLength(1);
    expect(await retention.prune(cutoff,100,async()=>undefined)).toMatchObject({conversations:0,redactedMessages:0});
  },30000);

  it('blocks GHL old/new-ID messages, repairs and raw SQL rehydration while allowing genuinely new GHL messages',async()=>{
    const guard=new GhlGuardPersistenceFunctions(db);
    const nativeOld=`${prefix}-main-old`;
    const now=new Date().toISOString();
    const result=await guard.persistMessages({id:conversationId,ghl_location_id:locationId,ghl_contact_id:contactId,ghl_conversation_id:`${prefix}-thread`,status:'queued'},[
      {id:nativeOld,body:'must not reappear',direction:'inbound',dateAdded:now},
      {id:`${prefix}-unseen-old`,body:'must not reappear',direction:'inbound',dateAdded:oldDate},
      {id:`${prefix}-missing-date`,body:'unknown age',direction:'inbound'},
      {id:`${prefix}-new-guard`,body:'Nuevo mensaje desde GHL',direction:'inbound',dateAdded:now},
    ],true);
    expect(result).toMatchObject({inserted:1});
    expect((await db.query(`SELECT body FROM conversation_messages WHERE dedupe_key=$1`,[`${prefix}-new-guard`]))[0]).toEqual({body:'Nuevo mensaje desde GHL'});
    await db.query(`UPDATE conversation_messages SET body='SQL retry',raw_payload='{"body":"retry"}',history_redacted_at=NULL WHERE dedupe_key=$1`,[nativeOld]);
    expect((await db.query(`SELECT body,history_redacted_at FROM conversation_messages WHERE dedupe_key=$1`,[nativeOld]))[0]).toMatchObject({body:'',history_redacted_at:expect.any(Date)});
    expect(await db.query(`INSERT INTO conversation_messages(conversation_id,dedupe_key,body,occurred_at) VALUES($1,$2,'SQL old replay',$3) RETURNING id`,[conversationId,`${prefix}-sql-old`,oldDate])).toHaveLength(0);
    expect(await db.query(`SELECT body FROM conversation_messages WHERE dedupe_key=ANY($1::text[])`,[[`${prefix}-unseen-old`,`${prefix}-missing-date`]])).toHaveLength(0);
    expect((await facts()).lead).toEqual((baseline as {lead:unknown}).lead);
  },30000);

  it('ignores delayed HTTP webhooks without restoring transcripts, accepts a new message, and keeps context after targeted repair',async()=>{
    for (const payload of [webhook(`${prefix}-webhook-old`,oldDate),webhook(`${prefix}-main-old`,new Date().toISOString()),webhook(`${prefix}-unknown-date`,undefined)]) {
      const response=await fetch(`${url}/api/webhooks/ghl/customer-replied/stafford`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      expect(response.status).toBeLessThan(300);
      expect(await response.json()).toMatchObject({status:'duplicate_ignored'});
      expect(await db.query(`SELECT event_id FROM webhook_events WHERE event_id=$1`,[payload.event_id])).toHaveLength(0);
    }
    const current=webhook(`${prefix}-http-new`,new Date().toISOString());
    const response=await fetch(`${url}/api/webhooks/ghl/customer-replied/stafford`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(current)});
    expect(response.status).toBeLessThan(300);
    expect(await response.json()).toMatchObject({status:'sent_locked'});
    const noDate=webhook(`${prefix}-native-dated`,undefined);
    const resolved=await fetch(`${url}/api/webhooks/ghl/customer-replied/stafford`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(noDate)});
    expect(resolved.status).toBeLessThan(300);
    expect(await resolved.json()).toMatchObject({status:'sent_locked'});
    expect(await db.query(`SELECT id FROM conversation_messages WHERE ghl_message_id=$1`,[noDate.ghl_message_id])).toHaveLength(1);
    const q=new ConversationQualificationFunctions(undefined,GHL_SOURCE_CONFIG);
    const queue=new ConversationQueueService(db,undefined,GHL_SOURCE_CONFIG);
    await new ConversationReconciliationFunctions(db,q,queue,GHL_SOURCE_CONFIG).reconcileConversation(conversationId,new Date(),true,false,true,false,true);
    const [saved]=await db.query(`SELECT qualification_snapshot FROM conversations WHERE id=$1`,[conversationId]);
    for (const field of ['real_name','phone','vehicle_type','down_payment','purchase_timeline','documents','identification','bank_account','manual_overrides']) expect(saved.qualification_snapshot[field]).toEqual(snapshot[field]);
    const context=await fetch(`${url}/api/webhooks/ghl/conversation-context`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({locationId,contactId,conversationId:`${prefix}-thread`,channel:'whatsapp'})});
    expect(context.status).toBe(200);
    expect(await context.json()).toMatchObject({known:{customer_name:'Carlos Retencion',vehicle_type:'Toyota Corolla 2021',down_payment:'3000',documents:'Paystubs'}});
  },30000);

  it('inherits retained memory on a rotated GHL thread and excludes redacted placeholders from the operator history',async()=>{
    const runner=db.createQueryRunner();await runner.connect();await runner.startTransaction();
    let rotated='';
    try {
      const row=await new ConversationQualificationFunctions(undefined,GHL_SOURCE_CONFIG).upsertConversation(runner,{leadId,locationId,contactId,conversationId:`${prefix}-rotated`,channel:'whatsapp',occurredAt:new Date().toISOString()});
      rotated=row.id;expect(row.history_pruned_before).toBeTruthy();expect(row.qualification_snapshot.vehicle_type).toBe('Toyota Corolla 2021');
      await runner.commitTransaction();
    } catch(error){await runner.rollbackTransaction();throw error;} finally{await runner.release();}
    expect(await db.query(`INSERT INTO conversation_messages(conversation_id,dedupe_key,ghl_message_id,body,occurred_at) VALUES($1,$2,$2,'Replayed native ID with new timestamp',CURRENT_TIMESTAMP) RETURNING id`,[rotated,`${prefix}-main-old`])).toHaveLength(0);
    const controller=new LeadsController(db,{verifySession:()=>true} as never,{} as never,{} as never);
    const viewer=await controller.conversation({cookies:{dealeradmin_session:'local'}} as never,leadId,dealerId);
    expect(viewer.conversations[0].historyPrunedBefore).toBeTruthy();
    expect(viewer.conversations.flatMap(row=>row.messages).some(m=>m.body==='Documento adjunto')).toBe(true);
    expect(viewer.conversations.flatMap(row=>row.messages).some(m=>m.body==='')).toBe(false);
  },30000);

  it('rolls back a contact cleanup if its local backup cannot be written',async()=>{
    const row=await fixture('backup-failure');
    await expect(new HistoryRetentionService(db).prune(cutoff,100,async()=>{throw new Error('backup unavailable');})).rejects.toThrow('backup unavailable');
    expect((await db.query(`SELECT history_pruned_before FROM conversations WHERE id=$1`,[row.conversationId]))[0]).toEqual({history_pruned_before:null});
    expect((await db.query(`SELECT body,history_redacted_at FROM conversation_messages WHERE conversation_id=$1`,[row.conversationId]))[0]).toMatchObject({body:expect.stringContaining('Carlos Retencion'),history_redacted_at:null});
  },30000);

  it('schedules the next Friday noon Colombia, retries the same cutoff and only removes successful old logs',async()=>{
    const [savedState]=await db.query(`SELECT * FROM history_retention_schedule WHERE job_key=$1`,[RETENTION_JOB_KEY]);
    try {
      await db.query(`UPDATE history_retention_schedule SET next_run_at=CURRENT_TIMESTAMP-interval '1 day',pending_cutoff=NULL WHERE job_key=$1`,[RETENTION_JOB_KEY]);
      const [oldLog]=await db.query(`INSERT INTO ghl_guard_logs(run_id,status,reconciled,created_at,finished_at,attempt_count,conversation_id)
        VALUES(gen_random_uuid(),'succeeded',true,$1,$1,1,$2) RETURNING id`,[oldDate,conversationId]);
      const [keeper]=await db.query(`INSERT INTO ghl_guard_logs(run_id,status,reconciled,attempt_count,conversation_id)
        VALUES(gen_random_uuid(),'succeeded',true,2,$1) RETURNING id`,[conversationId]);
      const [failure]=await db.query(`INSERT INTO ghl_guard_logs(run_id,status,reconciled,created_at)
        VALUES(gen_random_uuid(),'failed',false,$1) RETURNING id`,[oldDate]);
      testLogIds.push(oldLog.id,keeper.id,failure.id);
      const eventId=`${prefix}-log-event`;
      await db.query(`INSERT INTO webhook_events(event_id,event_type,ghl_location_id,status,payload_hash,received_at,processed_at) VALUES($1,'customer.replied',$2,'processed','test-hash',$3,$3)`,[eventId,locationId,oldDate]);
      const [ingress]=await db.query(`INSERT INTO webhook_ingress_logs(request_id,method,path,payload_hash,raw_body,outcome,status_code,received_at,completed_at)
        VALUES(gen_random_uuid(),'POST','/test','test-hash','{}','accepted',200,$1,$1) RETURNING request_id`,[oldDate]);
      const [ingressFailure]=await db.query(`INSERT INTO webhook_ingress_logs(request_id,method,path,payload_hash,raw_body,outcome,status_code,received_at,completed_at)
        VALUES(gen_random_uuid(),'POST','/test','test-hash','{}','failed',500,$1,$1) RETURNING request_id`,[oldDate]);
      testRequests.push(ingress.request_id,ingressFailure.request_id);
      await db.query(`INSERT INTO webhook_processing_attempts(request_id,event_id,processing_status,persisted_at,completed_at) VALUES($1,$2,'processed',$3,$3)`,[ingress.request_id,eventId,oldDate]);
      const job=new HistoryRetentionJob(db);
      await expect(job.run(async()=>{throw new Error('backup unavailable');})).rejects.toThrow('backup unavailable');
      const [failed]=await db.query(`SELECT pending_cutoff,last_error_code,next_run_at FROM history_retention_schedule WHERE job_key=$1`,[RETENTION_JOB_KEY]);
      expect(failed.pending_cutoff).toBeTruthy();
      expect(failed.last_error_code).toBe('RETENTION_RUN_FAILED');
      expect(await db.query(`SELECT id FROM ghl_guard_logs WHERE id=$1`,[oldLog.id])).toHaveLength(1);
      const backedUp:string[]=[];
      const result=await job.run(async(name)=>{backedUp.push(name);});
      expect(result).toMatchObject({completed:true,ghlGuardLogs:1,ingressLogs:1,cutoff:new Date(failed.pending_cutoff).toISOString()});
      expect(backedUp.some(name=>name.startsWith('conversation-'))).toBe(true);
      const [succeeded]=await db.query(`SELECT pending_cutoff,next_run_at,last_succeeded_at FROM history_retention_schedule WHERE job_key=$1`,[RETENTION_JOB_KEY]);
      expect(succeeded.pending_cutoff).toBeNull();
      const next=new Date(succeeded.next_run_at);
      expect(next.getUTCDay()).toBe(5);
      expect(next.getUTCHours()).toBe(17);
      expect(next.getUTCMinutes()).toBe(0);
      expect(next.getTime()).toBeGreaterThan(new Date(succeeded.last_succeeded_at).getTime());
      expect(next.getTime()-new Date(succeeded.last_succeeded_at).getTime()).toBeLessThanOrEqual(7*86400000);
      expect(await job.run(async()=>{throw new Error('must not back up before due');})).toMatchObject({skipped:true,reason:'not_due'});
      expect(await db.query(`SELECT id FROM ghl_guard_logs WHERE id=ANY($1::uuid[])`,[[keeper.id,failure.id]])).toHaveLength(2);
      expect(await db.query(`SELECT request_id FROM webhook_ingress_logs WHERE request_id=$1`,[ingressFailure.request_id])).toHaveLength(1);
      expect(await db.query(`SELECT event_id FROM webhook_events WHERE event_id=$1`,[eventId])).toHaveLength(1);
      expect(await db.query(`SELECT attempt_id FROM webhook_processing_attempts WHERE request_id=$1`,[ingress.request_id])).toHaveLength(1);
      const lock=db.createQueryRunner();await lock.connect();
      try {
        await lock.query(`SELECT pg_advisory_lock(hashtextextended('dealeradmin.history-retention.v1',0))`);
        expect(await job.run(async()=>undefined)).toMatchObject({skipped:true,reason:'already_running'});
      } finally {await lock.query(`SELECT pg_advisory_unlock(hashtextextended('dealeradmin.history-retention.v1',0))`);await lock.release();}
    } finally {
      await db.query(`UPDATE history_retention_schedule SET next_run_at=$2,pending_cutoff=$3,last_started_at=$4,last_succeeded_at=$5,last_error_code=$6,last_result=$7::jsonb WHERE job_key=$1`,[RETENTION_JOB_KEY,savedState.next_run_at,savedState.pending_cutoff,savedState.last_started_at,savedState.last_succeeded_at,savedState.last_error_code,JSON.stringify(savedState.last_result)]);
    }
  },30000);

  it('requires a session, persists acknowledgement and makes the next completion or failure unread again',async()=>{
    const [saved]=await db.query(`SELECT * FROM history_retention_schedule WHERE job_key=$1`,[RETENTION_JOB_KEY]);
    const endpoint=`${url}/api/maintenance/history-retention`;
    const headers={Cookie:'dealeradmin_session=retention-test-session','Content-Type':'application/json'};
    try {
      await db.query(`UPDATE history_retention_schedule SET pending_cutoff=NULL,last_error_code=NULL,
        last_succeeded_at=CURRENT_TIMESTAMP,next_run_at=CURRENT_TIMESTAMP+interval '7 days',last_acknowledged_event_key=NULL,
        last_result='{"completed":true,"conversations":12,"redactedMessages":240,"ghlGuardLogs":20,"ingressLogs":30}' WHERE job_key=$1`,[RETENTION_JOB_KEY]);
      expect((await fetch(endpoint)).status).toBe(401);
      const first=await (await fetch(endpoint,{headers})).json();
      expect(first.notification).toMatchObject({unread:true,status:'completed',summary:{conversations:12,messages:240,logs:50}});
      expect((await fetch(`${endpoint}/acknowledge`,{method:'POST',headers,body:JSON.stringify({eventKey:'stale-event'})})).status).toBe(409);
      expect((await fetch(`${endpoint}/acknowledge`,{method:'POST',headers,body:JSON.stringify({eventKey:first.notification.eventKey})})).ok).toBe(true);
      expect((await (await fetch(endpoint,{headers})).json()).notification.unread).toBe(false);
      await db.query(`UPDATE history_retention_schedule SET last_succeeded_at=CURRENT_TIMESTAMP+interval '1 second' WHERE job_key=$1`,[RETENTION_JOB_KEY]);
      expect((await (await fetch(endpoint,{headers})).json()).notification.unread).toBe(true);
      await db.query(`UPDATE history_retention_schedule SET last_started_at=CURRENT_TIMESTAMP,last_error_code='RETENTION_RUN_FAILED' WHERE job_key=$1`,[RETENTION_JOB_KEY]);
      const failure=(await (await fetch(endpoint,{headers})).json()).notification;
      expect(failure).toMatchObject({unread:true,status:'failed',summary:null});
      await fetch(`${endpoint}/acknowledge`,{method:'POST',headers,body:JSON.stringify({eventKey:failure.eventKey})});
      await db.query(`UPDATE history_retention_schedule SET last_started_at=CURRENT_TIMESTAMP+interval '1 hour' WHERE job_key=$1`,[RETENTION_JOB_KEY]);
      expect((await (await fetch(endpoint,{headers})).json()).notification.unread).toBe(false);
      await db.query(`UPDATE history_retention_schedule SET next_run_at=CURRENT_TIMESTAMP-interval '8 days' WHERE job_key=$1`,[RETENTION_JOB_KEY]);
      expect((await (await fetch(endpoint,{headers})).json()).notification.unread).toBe(true);
    } finally {
      await db.query(`UPDATE history_retention_schedule SET next_run_at=$2,pending_cutoff=$3,last_started_at=$4,last_succeeded_at=$5,last_error_code=$6,last_result=$7::jsonb,last_acknowledged_event_key=$8 WHERE job_key=$1`,[RETENTION_JOB_KEY,saved.next_run_at,saved.pending_cutoff,saved.last_started_at,saved.last_succeeded_at,saved.last_error_code,JSON.stringify(saved.last_result),saved.last_acknowledged_event_key]);
    }
  },30000);

  it('keeps Friday 12:00 Colombia across year boundaries, retries, summer and a different server timezone',async()=>{
    const cases=[
      ['2026-12-30T15:00:00Z','2027-01-01T17:00:00.000Z'],
      ['2027-01-01T16:59:59Z','2027-01-01T17:00:00.000Z'],
      ['2027-01-01T17:00:00Z','2027-01-08T17:00:00.000Z'],
      ['2027-01-02T18:00:00Z','2027-01-08T17:00:00.000Z'],
      ['2027-07-02T18:00:00Z','2027-07-09T17:00:00.000Z'],
    ];
    const runner=db.createQueryRunner();await runner.connect();await runner.startTransaction();
    try {
      await runner.query(`SET LOCAL TIME ZONE 'Asia/Tokyo'`);
      for(const [now,expected] of cases){
        const [row]=await runner.query(`SELECT ${NEXT_RETENTION_FRIDAY_SQL.replace('CURRENT_TIMESTAMP','$1::timestamptz')} AS next_run`,[now]);
        expect(new Date(row.next_run).toISOString()).toBe(expected);
      }
    } finally {await runner.rollbackTransaction();await runner.release();}
  });
});
