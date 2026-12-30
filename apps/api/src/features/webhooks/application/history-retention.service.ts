import type { DataSource } from 'typeorm';
import { acquireLeadSuppressionLock } from '../../leads/application/lead-deletion';
import { normalizeGhlAttachments } from '../domain/ghl-attachment-normalizer';
import { normalizeWebhookInput } from './functions/conversations/conversation-webhook.helpers';
import { retainedMessageMetadata } from './conversation-history-retention';

type Candidate = { id: string; ghl_location_id: string; ghl_contact_id: string; channel: string };
export type HistoryBackupRow = { record: Record<string, unknown> & { id: string; raw_payload: unknown } };

// Completed contact records only. Idle partial contacts with unfinished
// qualification, delivery or media work retain all of their evidence.
const eligible = `c.last_message_at < $1::timestamptz
  AND c.qualification_snapshot <> '{}'::jsonb
  AND c.status IN ('queued','sent','duplicate_ignored')
  AND (c.history_pruned_before IS NULL OR c.history_pruned_before < $1::timestamptz)
  AND EXISTS (SELECT 1 FROM lead_dealers ld WHERE ld.lead_id=c.lead_id AND ld.status='sent')
  AND NOT EXISTS (SELECT 1 FROM lead_dealers ld WHERE ld.lead_id=c.lead_id
    AND (ld.status<>'sent' OR coalesce(ld.has_unhandled_reengagement,false)))
  AND NOT EXISTS (SELECT 1 FROM conversations sibling WHERE sibling.ghl_location_id=c.ghl_location_id
    AND sibling.ghl_contact_id=c.ghl_contact_id AND sibling.channel=c.channel
    AND (sibling.last_message_at >= $1::timestamptz OR sibling.status IN ('partial','waiting_window')
      OR EXISTS(SELECT 1 FROM lead_dealers ld WHERE ld.lead_id=sibling.lead_id AND ld.status<>'sent')))
  AND NOT EXISTS(SELECT 1 FROM ghl_guard_logs g JOIN conversations sibling ON sibling.id=g.conversation_id
    WHERE sibling.ghl_location_id=c.ghl_location_id AND sibling.ghl_contact_id=c.ghl_contact_id
      AND sibling.channel=c.channel AND g.status IN ('pending','running','failed'))
  AND NOT EXISTS(SELECT 1 FROM conversation_attachments a JOIN conversations sibling ON sibling.id=a.conversation_id
    WHERE sibling.ghl_location_id=c.ghl_location_id AND sibling.ghl_contact_id=c.ghl_contact_id
      AND sibling.channel=c.channel AND a.processing_status IN ('pending','processing','failed'))
  AND NOT EXISTS(SELECT 1 FROM conversation_bot_pause_events p JOIN conversations sibling ON sibling.id=p.conversation_id
    WHERE sibling.ghl_location_id=c.ghl_location_id AND sibling.ghl_contact_id=c.ghl_contact_id
      AND sibling.channel=c.channel AND p.status<>'sent')`;

export class HistoryRetentionService {
  constructor(private readonly dataSource: DataSource) {}

  async preview(cutoff: Date, limit = 100): Promise<Candidate[]> {
    this.validate(cutoff, limit);
    return this.dataSource.query(`SELECT c.id,c.ghl_location_id,c.ghl_contact_id,c.channel FROM conversations c
      WHERE ${eligible} ORDER BY c.last_message_at,c.id LIMIT $2`, [cutoff.toISOString(), limit]);
  }

  async prune(cutoff: Date, limit: number, backup: (conversation: Candidate, rows: HistoryBackupRow[]) => Promise<void>): Promise<{ conversations: number; redactedMessages: number; preservedMediaMessages: number }> {
    const candidates = await this.preview(cutoff, limit);
    const result = { conversations: 0, redactedMessages: 0, preservedMediaMessages: 0 };
    for (const candidate of candidates) {
      const runner = this.dataSource.createQueryRunner();
      await runner.connect();
      await runner.startTransaction();
      try {
        await runner.query("SET LOCAL lock_timeout='3s'");
        await runner.query("SET LOCAL statement_timeout='30s'");
        // Match webhook locking order; Guard already locks its conversation.
        await acquireLeadSuppressionLock(runner, candidate.ghl_location_id, candidate.ghl_contact_id);
        await runner.query(`SELECT id FROM conversations WHERE ghl_location_id=$1 AND ghl_contact_id=$2 AND channel=$3 ORDER BY id FOR UPDATE`, [candidate.ghl_location_id,candidate.ghl_contact_id,candidate.channel]);
        const stillEligible = await runner.query(`SELECT c.id FROM conversations c WHERE c.id=$2 AND ${eligible}`, [cutoff.toISOString(),candidate.id]);
        if (!stillEligible.length) { await runner.rollbackTransaction(); continue; }
        const rows = await runner.query(`SELECT to_jsonb(m) AS record FROM conversation_messages m
          WHERE m.conversation_id=$1 AND m.occurred_at<$2 AND m.created_at<$2 AND m.history_redacted_at IS NULL
            AND NOT EXISTS(SELECT 1 FROM conversation_attachments a WHERE a.conversation_message_id=m.id)
          ORDER BY m.id FOR UPDATE OF m`, [candidate.id,cutoff.toISOString()]) as HistoryBackupRow[];
        const redactable = rows.filter(({record}) => !normalizeGhlAttachments(normalizeWebhookInput(record.raw_payload,candidate.channel,{}).message_attachments,'').length);
        await backup(candidate, redactable);
        if (redactable.length) {
          const compact = redactable.map(({record})=>({ id:record.id, payload:retainedMessageMetadata(record.raw_payload,candidate.channel) }));
          await runner.query(`UPDATE conversation_messages m SET body='',raw_payload=compact.payload,history_redacted_at=CURRENT_TIMESTAMP
            FROM jsonb_to_recordset($1::jsonb) AS compact(id uuid,payload jsonb) WHERE m.id=compact.id`, [JSON.stringify(compact)]);
        }
        // Fact snapshots, routing, status, dates and all contact fields are untouched.
        await runner.query(`UPDATE conversations SET history_pruned_before=GREATEST(history_pruned_before,$2::timestamptz) WHERE id=$1`, [candidate.id,cutoff.toISOString()]);
        await runner.commitTransaction();
        result.conversations += 1;
        result.redactedMessages += redactable.length;
        result.preservedMediaMessages += rows.length-redactable.length;
      } catch (error) {
        if (runner.isTransactionActive) await runner.rollbackTransaction();
        throw error;
      } finally { await runner.release(); }
    }
    return result;
  }

  private validate(cutoff: Date, limit: number): void {
    if (!Number.isFinite(cutoff.getTime()) || cutoff.getTime()>Date.now()-30*86400000) throw new Error('History cutoff must preserve at least 30 days');
    if (!Number.isInteger(limit) || limit<1 || limit>1000) throw new Error('History batch limit must be between 1 and 1000');
  }
}
