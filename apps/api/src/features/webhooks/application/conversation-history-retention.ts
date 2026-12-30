import { metaWhatsappAttribution } from '../../leads/domain/meta-whatsapp-attribution';

type HistoryReader = { query(sql: string, parameters?: unknown[]): Promise<unknown> };

export async function readHistoryBoundary(reader: HistoryReader, locationId: string, contactId: string, channel: string): Promise<string | null> {
  const rows = await reader.query(
    `SELECT max(history_pruned_before)::text AS history_pruned_before
     FROM conversations WHERE ghl_location_id = $1 AND ghl_contact_id = $2 AND channel = $3`,
    [locationId, contactId, channel],
  ) as Array<{ history_pruned_before: string | null }>;
  return rows?.[0]?.history_pruned_before || null;
}

export async function readRedactedMessageIds(reader: HistoryReader, locationId: string, contactId: string, channel: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await reader.query(
    `SELECT m.dedupe_key,m.ghl_message_id FROM conversation_messages m JOIN conversations c ON c.id=m.conversation_id
     WHERE c.ghl_location_id=$1 AND c.ghl_contact_id=$2 AND c.channel=$3 AND m.history_redacted_at IS NOT NULL
       AND (m.dedupe_key=ANY($4::text[]) OR m.ghl_message_id=ANY($4::text[]))`,
    [locationId,contactId,channel,ids],
  ) as Array<{dedupe_key:string;ghl_message_id:string|null}>;
  return new Set(rows.flatMap(row=>[row.dedupe_key,...(row.ghl_message_id?[row.ghl_message_id]:[])]));
}

/** Missing/invalid native timestamps must not bypass a known retention cut. */
export function historyMessageIsRetained(occurredAt: unknown, boundary: string | Date | null | undefined): boolean {
  if (!boundary) return true;
  const time = typeof occurredAt === 'string' || occurredAt instanceof Date ? new Date(occurredAt).getTime() : NaN;
  return Number.isFinite(time) && time >= new Date(boundary).getTime();
}

/** Keep only attribution and channel; no body, transcript, contact object or media URL. */
export function retainedMessageMetadata(payload: unknown, channel: string): Record<string, unknown> {
  const attribution = metaWhatsappAttribution(payload);
  return {
    channel,
    ...(attribution?.adId ? { meta_ctwa_ad_id: attribution.adId } : {}),
    ...(attribution?.clickId ? { meta_ctwa_click_id: attribution.clickId } : {}),
  };
}

/** GHL message pages are diagnostic copies of history already persisted elsewhere. */
export function compactGuardResponse(payload: unknown): unknown {
  if (Array.isArray(payload)) return { history_payload_omitted: true, pages: payload.length };
  if (payload && typeof payload === 'object' && ('messages' in payload || 'conversation' in payload)) return { history_payload_omitted: true };
  return payload;
}
