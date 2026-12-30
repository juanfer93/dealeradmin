import type { DataSource } from 'typeorm';
import { HistoryRetentionService, type HistoryBackupRow } from './history-retention.service';
import { RetentionLogCleanupService, type LogBackupRow, type RetentionLogTable } from './retention-log-cleanup.service';
import { NEXT_RETENTION_FRIDAY_SQL } from './history-retention-schedule';

export const RETENTION_JOB_KEY = 'conversation-history-v1';
export const RETENTION_INTERVAL_DAYS = 7;
const lockKey = 'dealeradmin.history-retention.v1';
type Backup = (name: string, rows: HistoryBackupRow[] | LogBackupRow[]) => Promise<void>;

export class HistoryRetentionJob {
  constructor(private readonly db: DataSource) {}

  async run(backup: Backup, options: { batchSize?: number; maxBatches?: number } = {}) {
    const batchSize = options.batchSize ?? 100;
    const maxBatches = options.maxBatches ?? 100;
    if(!Number.isInteger(batchSize)||batchSize<1||batchSize>1000||!Number.isInteger(maxBatches)||maxBatches<1||maxBatches>500) throw new Error('Invalid scheduled retention bounds');
    const runner = this.db.createQueryRunner();
    await runner.connect();
    let locked = false;
    try {
      locked = Boolean((await runner.query(`SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked`,[lockKey]))[0]?.locked);
      if(!locked) return { skipped: true, reason: 'already_running' };
      const state = (await runner.query(`SELECT next_run_at,pending_cutoff,next_run_at<=CURRENT_TIMESTAMP AS due FROM history_retention_schedule WHERE job_key=$1`,[RETENTION_JOB_KEY]))[0];
      if(!state) throw new Error('RETENTION_SCHEDULE_MISSING');
      if(!state.due) return { skipped: true, reason: 'not_due', nextRunAt: new Date(state.next_run_at).toISOString() };
      if(process.env.DEALERADMIN_DEPLOYMENT_TARGET==='oci') {
        const deployed=(await runner.query(`SELECT commit_sha FROM deployment_registry WHERE target='oci' ORDER BY started_at DESC,id DESC LIMIT 1`))[0];
        if(!process.env.DEALERADMIN_GIT_SHA || deployed?.commit_sha!==process.env.DEALERADMIN_GIT_SHA) throw new Error('RETENTION_DEPLOYMENT_MISMATCH');
      }
      const startedResult = await runner.query(`UPDATE history_retention_schedule SET last_started_at=CURRENT_TIMESTAMP,
        pending_cutoff=coalesce(pending_cutoff,CURRENT_TIMESTAMP-interval '30 days 1 minute'),last_error_code=NULL
        WHERE job_key=$1 RETURNING pending_cutoff`,[RETENTION_JOB_KEY],true);
      const started = startedResult.records[0];
      const cutoff = new Date(started.pending_cutoff);
      const result = { skipped: false, cutoff: cutoff.toISOString(), conversations: 0, redactedMessages: 0, preservedMediaMessages: 0, ghlGuardLogs: 0, ingressLogs: 0, batches: 0, completed: false };
      const history = new HistoryRetentionService(this.db);
      const logs = new RetentionLogCleanupService(this.db);
      for(let batch=0;batch<maxBatches;batch++) {
        const h=await history.prune(cutoff,batchSize,async(conversation,rows)=>backup(`conversation-${conversation.id}`,rows));
        const l=await logs.prune(cutoff,Math.min(batchSize*10,1000),async(table:RetentionLogTable,rows)=>backup(`${table}-${batch}`,rows));
        result.conversations+=h.conversations;
        result.redactedMessages+=h.redactedMessages;
        result.preservedMediaMessages+=h.preservedMediaMessages;
        result.ghlGuardLogs+=l.ghl_guard_logs;
        result.ingressLogs+=l.webhook_ingress_logs;
        result.batches++;
        if(h.conversations===0 && l.ghl_guard_logs===0 && l.webhook_ingress_logs===0) { result.completed=true;break; }
      }
      if(!result.completed) {
        await runner.query(`UPDATE history_retention_schedule SET last_result=$2::jsonb,last_error_code='RETENTION_BATCH_LIMIT' WHERE job_key=$1`,[RETENTION_JOB_KEY,JSON.stringify(result)]);
        return result;
      }
      // Ordinary vacuum reuses removed row versions; never rewrite/lock whole tables.
      for(const table of ['conversation_messages','ghl_guard_logs','webhook_ingress_logs']) await runner.query(`VACUUM (ANALYZE) ${table}`);
      const finishedResult = await runner.query(`UPDATE history_retention_schedule SET last_succeeded_at=CURRENT_TIMESTAMP,
        next_run_at=${NEXT_RETENTION_FRIDAY_SQL},pending_cutoff=NULL,last_error_code=NULL,last_result=$2::jsonb
        WHERE job_key=$1 RETURNING next_run_at`,[RETENTION_JOB_KEY,JSON.stringify(result)],true);
      const finished = finishedResult.records[0];
      return {...result,nextRunAt:new Date(finished.next_run_at).toISOString()};
    } catch(error) {
      if(locked) await runner.query(`UPDATE history_retention_schedule SET last_error_code=$2 WHERE job_key=$1`,[RETENTION_JOB_KEY,(error as {code?:string}).code||'RETENTION_RUN_FAILED']).catch(()=>undefined);
      throw error;
    } finally {
      if(locked) await runner.query(`SELECT pg_advisory_unlock(hashtextextended($1,0))`,[lockKey]).catch(()=>undefined);
      await runner.release();
    }
  }
}
