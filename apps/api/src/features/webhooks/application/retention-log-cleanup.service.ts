import type { DataSource } from 'typeorm';

export type RetentionLogTable = 'ghl_guard_logs' | 'webhook_ingress_logs';
export type LogBackupRow = { record: Record<string, unknown>; fingerprint: string };
const keys = { ghl_guard_logs: 'id', webhook_ingress_logs: 'request_id' } as const;
const predicates = {
  ghl_guard_logs: `g.created_at<$1 AND g.finished_at<$1 AND g.status='succeeded' AND g.reconciled
    AND (g.conversation_id IS NULL OR EXISTS(SELECT 1 FROM ghl_guard_logs newer WHERE newer.conversation_id=g.conversation_id AND (newer.created_at>g.created_at OR (newer.created_at=g.created_at AND newer.id>g.id))))
    AND (g.conversation_id IS NULL OR g.attempt_count IS NULL OR EXISTS(SELECT 1 FROM ghl_guard_logs newer WHERE newer.conversation_id=g.conversation_id AND newer.attempt_count>=g.attempt_count AND newer.id<>g.id))`,
  webhook_ingress_logs: `g.received_at<$1 AND g.completed_at<$1 AND g.outcome='accepted' AND g.status_code BETWEEN 200 AND 299
    AND EXISTS(SELECT 1 FROM webhook_processing_attempts a JOIN webhook_events e ON e.event_id=a.event_id
      WHERE a.request_id=g.request_id AND a.persisted_at IS NOT NULL AND a.completed_at IS NOT NULL
        AND a.processing_status IN ('processed','duplicate_ignored','stale_phone_ignored') AND e.status='processed' AND e.processed_at IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM webhook_processing_attempts a WHERE a.request_id=g.request_id
      AND a.processing_status NOT IN ('processed','duplicate_ignored','stale_phone_ignored','sent_locked','ignored_channel','suppressed'))`,
};

/** Only successful diagnostic records; operational event/attempt identities remain. */
export class RetentionLogCleanupService {
  constructor(private readonly db: DataSource) {}

  async prune(cutoff: Date, limit: number, backup: (table: RetentionLogTable, rows: LogBackupRow[]) => Promise<void>): Promise<Record<RetentionLogTable, number>> {
    if (!Number.isFinite(cutoff.getTime()) || cutoff.getTime()>Date.now()-30*86400000 || !Number.isInteger(limit) || limit<1 || limit>1000) throw new Error('Invalid log retention bounds');
    const result = { ghl_guard_logs: 0, webhook_ingress_logs: 0 };
    for (const table of Object.keys(keys) as RetentionLogTable[]) {
      const runner = this.db.createQueryRunner();
      await runner.connect();
      await runner.startTransaction();
      try {
        await runner.query("SET LOCAL lock_timeout='3s'");
        await runner.query("SET LOCAL statement_timeout='30s'");
        const rows = await runner.query(`SELECT to_jsonb(g) AS record,md5(to_jsonb(g)::text) AS fingerprint
          FROM ${table} g WHERE ${predicates[table]} ORDER BY ${table==='ghl_guard_logs'?'created_at':'received_at'},${keys[table]} LIMIT $2 FOR UPDATE OF g SKIP LOCKED`,[cutoff.toISOString(),limit]) as LogBackupRow[];
        if (rows.length) {
          await backup(table,rows);
          const deleted = await runner.query(`DELETE FROM ${table} g USING unnest($2::uuid[],$3::text[]) AS selected(id,fingerprint)
            WHERE g.${keys[table]}=selected.id AND md5(to_jsonb(g)::text)=selected.fingerprint AND ${predicates[table]}
            RETURNING g.${keys[table]}`,[cutoff.toISOString(),rows.map(r=>r.record[keys[table]]),rows.map(r=>r.fingerprint)],true);
          if(deleted.records.length!==rows.length) throw new Error('RETENTION_LOG_CANDIDATE_CHANGED');
          result[table] = deleted.records.length;
        }
        await runner.commitTransaction();
      } catch(error) {
        if(runner.isTransactionActive) await runner.rollbackTransaction();
        throw error;
      } finally { await runner.release(); }
    }
    return result;
  }
}
