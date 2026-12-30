import { ConflictException, Injectable, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { RETENTION_JOB_KEY, RETENTION_INTERVAL_DAYS } from '../webhooks/application/history-retention-job';

type ScheduleRow = {
  next_run_at: Date | string; last_succeeded_at: Date | string | null; last_started_at: Date | string | null;
  pending_cutoff: Date | string | null; last_error_code: string | null; last_acknowledged_event_key: string | null;
  last_result: { completed?: boolean; conversations?: number; redactedMessages?: number; ghlGuardLogs?: number; ingressLogs?: number };
};
const iso = (value: Date | string | null) => value ? new Date(value).toISOString() : null;

@Injectable()
export class HistoryRetentionNoticeService {
  constructor(@Optional() @InjectDataSource() private readonly db?: DataSource) {}

  private notification(row: ScheduleRow) {
    const failed = Boolean(row.last_error_code);
    const completed = !failed && !row.pending_cutoff && row.last_succeeded_at && row.last_result.completed;
    if(!failed && !completed) return null;
    const occurredAt = iso(failed ? row.last_started_at : row.last_succeeded_at);
    const reminder = Math.max(0,Math.floor((Date.now()-new Date(row.next_run_at).getTime())/(RETENTION_INTERVAL_DAYS*86400000)));
    const eventKey = failed
      ? `failed:${iso(row.pending_cutoff)||iso(row.last_succeeded_at)||'initial'}:${row.last_error_code}:${reminder}`
      : `completed:${occurredAt}`;
    return {
      eventKey, unread: row.last_acknowledged_event_key!==eventKey,
      status: failed ? 'failed' as const : 'completed' as const, occurredAt,
      nextRunAt: iso(row.next_run_at),
      summary: failed ? null : {
        conversations: Number(row.last_result.conversations||0),
        messages: Number(row.last_result.redactedMessages||0),
        logs: Number(row.last_result.ghlGuardLogs||0)+Number(row.last_result.ingressLogs||0),
      },
    };
  }

  async getStatus() {
    if(!this.db) return { configured:false,notification:null };
    const [row] = await this.db.query(`SELECT * FROM history_retention_schedule WHERE job_key=$1`,[RETENTION_JOB_KEY]) as ScheduleRow[];
    return { configured:Boolean(row), intervalDays:RETENTION_INTERVAL_DAYS, retainedDays:30, schedule:'friday_noon',timeZone:'America/Bogota',notification:row?this.notification(row):null };
  }

  async acknowledge(eventKey: string) {
    if(!this.db) throw new ConflictException('No maintenance notification is available');
    const runner=this.db.createQueryRunner();await runner.connect();await runner.startTransaction();
    try {
      const [row]=await runner.query(`SELECT * FROM history_retention_schedule WHERE job_key=$1 FOR UPDATE`,[RETENTION_JOB_KEY]) as ScheduleRow[];
      if(!row || this.notification(row)?.eventKey!==eventKey) throw new ConflictException('The maintenance notification has changed');
      await runner.query(`UPDATE history_retention_schedule SET last_acknowledged_event_key=$2 WHERE job_key=$1`,[RETENTION_JOB_KEY,eventKey]);
      await runner.commitTransaction();
      return { acknowledged:true };
    } catch(error) {if(runner.isTransactionActive)await runner.rollbackTransaction();throw error;}
    finally {await runner.release();}
  }
}
