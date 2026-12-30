import { BadRequestException } from '@nestjs/common';
import type { QueryRunner } from 'typeorm';
import { buildWhatsAppMessage } from '../../../../leads/domain/message-builder';
import { hasMinimumRoutingQualification, type CollectorLanguage } from '../../../../leads/domain/collector-normalizer';
import { visibleDownPayment } from '../../../../leads/domain/down-payment';
import { extractConversationLocation, extractLocationCandidates } from '../../conversation-location';
import type { GeoroutingService } from '../../../../routing/domain/services/georouting.service';
import {
  CONVERSATION_STABILIZATION_MS,
  GHL_SOURCE_CONFIG,
  STALE_PHONE_REENTRY_DAYS,
} from './conversation-webhook.config';
import { normalizeLeadName } from '../../../../leads/domain/lead-duplicate';
import { safePhone } from './conversation-webhook.helpers';
import { hasCompleteHandoffDetails, INCOMPLETE_WAITING_WINDOW_DURATION_MS, nextWaitingWindowAttemptAt, waitingWindowCadence } from './waiting-window-cadence';
import { UnresolvedLocationException } from './conversation-webhook.errors';
import type {
  ConversationRow,
  ConversationSnapshot,
  DealerRow,
  ExistingDealerLead,
  LeadRow,
  LocationSnapshot,
  SourceConfigMap,
  SourceKey,
} from './conversation-webhook.types';

function sameDealerLocationSql(conversationAlias: string): string {
  return `(
           ${conversationAlias}.ghl_location_id = $5
           OR EXISTS (
             SELECT 1
             FROM dealer_location_aliases current_location_alias
             INNER JOIN dealer_location_aliases historical_location_alias
               ON historical_location_alias.dealer_id = current_location_alias.dealer_id
             WHERE current_location_alias.ghl_location_id = $5
               AND current_location_alias.dealer_id = $2::uuid
               AND historical_location_alias.ghl_location_id = ${conversationAlias}.ghl_location_id
               AND historical_location_alias.dealer_id = $2::uuid
           )
         )`;
}

export type ReturningLead = LeadRow & {
  remembered_qualification?: Record<string, unknown>;
  remembered_location?: Record<string, unknown>;
  history_pruned_before?: string | Date | null;
  reengagement_due?: boolean;
  previous_status?: string;
};

export class ConversationQualificationFunctions {
  constructor(
    _georoutingService?: GeoroutingService,
    private readonly sourceConfig: SourceConfigMap = GHL_SOURCE_CONFIG,
  ) {}

  async findStalePhoneReentry(runner: QueryRunner, phone: string, dealerId: string, now: Date): Promise<{ sent_at: string } | null> {
    const cutoff = new Date(now.getTime() - STALE_PHONE_REENTRY_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const rows = await runner.query(
      `SELECT ld.sent_at
       FROM leads l
       INNER JOIN lead_dealers ld ON ld.lead_id = l.id
       WHERE l.canonical_phone = $1
         AND COALESCE(ld.assigned_dealer_id, ld.dealer_id) = $3::uuid
         AND ld.status = 'sent'
         AND ld.sent_at IS NOT NULL
         AND ld.sent_at <= $2::timestamptz
       ORDER BY ld.sent_at DESC
       LIMIT 1`,
      [phone, cutoff, dealerId],
    ) as Array<{ sent_at: string }>;
    return rows[0] ?? null;
  }

  async findExistingLeadReengagement(
    runner: QueryRunner, phone: string, dealerId: string,
    currentConversationId: string, currentConversationCreatedAt: string | Date,
    currentMessageOccurredAt: string | Date, locationId: string,
    name: string, currentLeadId: string,
  ): Promise<ReturningLead | null> {
    if (!phone || !normalizeLeadName(name)) return null;
    const rows = await runner.query(
      `SELECT l.id,l.canonical_phone,l.first_name,l.last_name,ld.status AS previous_status,
         memory.qualification_snapshot || jsonb_build_object(
           'vehicle_type',COALESCE(NULLIF(ld.vehicle_type,''),memory.qualification_snapshot->>'vehicle_type',''),
           'down_payment',COALESCE(NULLIF(ld.down_payment,''),memory.qualification_snapshot->>'down_payment',''),
           'purchase_timeline',COALESCE(NULLIF(ld.purchase_timeline,''),memory.qualification_snapshot->>'purchase_timeline',''),
           'documents',COALESCE(NULLIF(ld.documents,''),memory.qualification_snapshot->>'documents',''),
           'identification',COALESCE(NULLIF(ld.identification,''),memory.qualification_snapshot->>'identification',''),
           'bank_account',COALESCE(NULLIF(ld.bank_account,''),memory.qualification_snapshot->>'bank_account','')
         ) AS remembered_qualification,
         memory.location_snapshot AS remembered_location,
         memory.history_pruned_before,
         activity.last_message_at <= $6::timestamptz - INTERVAL '12 hours' AS reengagement_due
       FROM leads l
       INNER JOIN lead_dealers ld ON ld.lead_id=l.id
       INNER JOIN LATERAL (
         SELECT c.qualification_snapshot,c.location_snapshot,c.history_pruned_before,c.last_message_at
         FROM conversations c WHERE c.lead_id=l.id
           AND ${sameDealerLocationSql('c')}
           AND (c.status IN ('queued','sent') OR (ld.status='sent' AND c.id<>$4::uuid))
           AND (c.id<>$4::uuid OR l.id=$8::uuid)
         ORDER BY c.last_message_at DESC NULLS LAST,c.created_at DESC LIMIT 1
       ) memory ON true
       INNER JOIN LATERAL (
         SELECT max(contact_activity.last_message_at) AS last_message_at
         FROM conversations contact_activity WHERE contact_activity.lead_id=l.id
           AND ${sameDealerLocationSql('contact_activity')}
           AND (contact_activity.id<>$4::uuid OR contact_activity.last_message_at < $6::timestamptz)
       ) activity ON true
       WHERE $3::timestamptz IS NOT NULL AND ld.dealer_id=$2::uuid
         AND COALESCE(ld.assigned_dealer_id,ld.dealer_id)=$2::uuid
         AND l.owner_dealer_id=$2::uuid
         AND (l.canonical_phone=$1 OR EXISTS (
           SELECT 1 FROM conversations phone_evidence_conversation
           WHERE phone_evidence_conversation.lead_id=l.id
             AND phone_evidence_conversation.qualification_snapshot->>'phone'=$1
             AND ${sameDealerLocationSql('phone_evidence_conversation')}
         ))
         AND LOWER(REGEXP_REPLACE(TRIM(CONCAT_WS(' ',l.first_name,l.last_name)), '\\s+', ' ', 'g'))=$7
       ORDER BY ld.created_at,l.created_at,l.id LIMIT 1 FOR UPDATE OF l`,
      [phone,dealerId,currentConversationCreatedAt,currentConversationId,locationId,currentMessageOccurredAt,normalizeLeadName(name),currentLeadId],
    ) as ReturningLead[];
    const match=rows[0];
    // Select the canonical card before testing inactivity. Excluding a recent
    // canonical card in SQL could incorrectly merge it into a later duplicate.
    return match && (match.id!==currentLeadId || match.reengagement_due===true) ? match : null;
  }

  async reassignConversationToLead(
    runner: QueryRunner, conversationId: string, duplicateLeadId: string, existingLeadId: string,
  ): Promise<void> {
    // Keep each native GHL identity on its conversation. Future webhooks find
    // the canonical lead through that identity instead of replacing its IDs.
    await runner.query(
      `UPDATE conversations SET lead_id=$2,updated_at=CURRENT_TIMESTAMP
       WHERE lead_id=$1 AND ($3::uuid IS NOT NULL)`, [duplicateLeadId,existingLeadId,conversationId],
    );
    // A prior worker may already have queued the duplicate. Preserve its
    // snapshots and documents on the moved conversations, fill missing facts
    // on the original card, then remove only the redundant same-dealer card.
    await runner.query(`UPDATE lead_dealers original SET
      vehicle_type=COALESCE(NULLIF(original.vehicle_type,''),duplicate.vehicle_type),
      down_payment=COALESCE(NULLIF(original.down_payment,''),duplicate.down_payment),
      purchase_timeline=COALESCE(NULLIF(original.purchase_timeline,''),duplicate.purchase_timeline),
      documents=COALESCE(NULLIF(original.documents,''),duplicate.documents),
      identification=COALESCE(NULLIF(original.identification,''),duplicate.identification),
      bank_account=COALESCE(NULLIF(original.bank_account,''),duplicate.bank_account)
      FROM lead_dealers duplicate WHERE original.lead_id=$2 AND duplicate.lead_id=$1
        AND duplicate.dealer_id=original.dealer_id
        AND original.dealer_id=(SELECT owner_dealer_id FROM leads WHERE id=$2)`,[duplicateLeadId,existingLeadId]);
    await runner.query(`DELETE FROM lead_dealers WHERE lead_id=$1
      AND dealer_id=(SELECT owner_dealer_id FROM leads WHERE id=$2)`,[duplicateLeadId,existingLeadId]);
    await runner.query(
      `DELETE FROM leads WHERE id=$1
         AND NOT EXISTS (SELECT 1 FROM conversations WHERE lead_id=$1)
         AND NOT EXISTS (SELECT 1 FROM lead_dealers WHERE lead_id=$1)`, [duplicateLeadId],
    );
  }

  async findSourceDealer(runner: QueryRunner, locationId: string, source?: SourceKey, language?: CollectorLanguage, assignedDealerId?: string): Promise<DealerRow> {
    const rows = await runner.query(
      `SELECT d.id, d.code, d.name, d.timezone, d.routing_config
       FROM dealers d
       WHERE d.active = true AND (d.ghl_location_id = $1 OR EXISTS (SELECT 1 FROM dealer_location_aliases a WHERE a.ghl_location_id = $1 AND a.dealer_id = d.id))
       ORDER BY d.created_at, d.id`,
      [locationId],
    ) as DealerRow[];
    if (rows.length === 0) throw new UnresolvedLocationException(locationId);
    if (assignedDealerId) {
      const owner=rows.find(row=>row.id===assignedDealerId);
      if (owner) return owner;
      throw new BadRequestException('El dealer propietario de este contacto GHL no está disponible para esta ubicación');
    }
    if (source === 'action-cars') {
      const selectedLanguage = language ?? 'es';
      const dealer = rows.find((row) => row.routing_config?.language === selectedLanguage);
      if (!dealer) throw new BadRequestException(`No existe dealer Action Pre Owned Cars configurado para el idioma ${selectedLanguage}`);
      return dealer;
    }
    const alternatingGroup = source ? this.sourceConfig[source].alternatingGroup : undefined;
    if (alternatingGroup) {
      const candidates = rows
        .filter((row) => row.routing_config?.allocation_key === alternatingGroup)
        .sort((left, right) => (left.routing_config?.allocation_order ?? 0) - (right.routing_config?.allocation_order ?? 0));
      if (assignedDealerId) {
        const assigned = candidates.find((row) => row.id === assignedDealerId);
        if (assigned) return assigned;
      }
      // Keep the alternating group and its persisted history intact for a
      // future reactivation, but route directly while only one candidate is
      // active. This is the temporary White Marsh deactivation path.
      if (candidates.length === 1) return candidates[0];
      if (candidates.length < 2) throw new BadRequestException(`El grupo alternado ${alternatingGroup} requiere al menos dos dealers activos`);
      const lockRows = await runner.query(
        `SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired`,
        [alternatingGroup],
      ) as Array<{ acquired: boolean }>;
      // Dealer rotation is best effort. Never leave a waiting-window cycle
      // blocked behind another invocation; the first configured candidate is
      // the deterministic fallback when the rotation lock is busy.
      if (lockRows[0]?.acquired === false) return candidates[0];
      const lastAssignments = await runner.query(
        `SELECT COALESCE(ld.assigned_dealer_id, ld.dealer_id) AS dealer_id
         FROM lead_dealers ld
         INNER JOIN leads l ON l.id = ld.lead_id
         WHERE COALESCE(ld.assigned_dealer_id, ld.dealer_id) = ANY($1::uuid[])
         ORDER BY ld.created_at DESC, ld.updated_at DESC, l.created_at DESC, ld.lead_id DESC
         LIMIT 1`,
        [candidates.map((candidate) => candidate.id)],
      ) as Array<{ dealer_id: string }>;
      const lastDealerId = lastAssignments[0]?.dealer_id;
      const lastIndex = candidates.findIndex((candidate) => candidate.id === lastDealerId);
      const nextIndex = lastIndex < 0 ? 0 : (lastIndex + 1) % candidates.length;
      return candidates[nextIndex];
    }
    if (rows.length > 1) throw new BadRequestException(`El Location ID ${locationId} está vinculado a más de un dealer activo`);
    return rows[0];
  }

  async upsertLead(runner: QueryRunner, input: { locationId: string; contactId: string; phone: string | null; firstName: string; lastName: string }): Promise<LeadRow> {
    const canonicalPhone = safePhone(input.phone);
    const existing = await runner.query(
      `SELECT l.id,l.canonical_phone,l.first_name,l.last_name,l.owner_dealer_id FROM leads l
       WHERE EXISTS (SELECT 1 FROM conversations c WHERE c.lead_id=l.id AND c.ghl_location_id=$1 AND c.ghl_contact_id=$2)
          OR (l.ghl_location_id=$1 AND l.ghl_contact_id=$2)
       ORDER BY EXISTS (SELECT 1 FROM conversations c WHERE c.lead_id=l.id AND c.ghl_location_id=$1 AND c.ghl_contact_id=$2) DESC
       LIMIT 1 FOR UPDATE OF l`,
      [input.locationId, input.contactId],
    ) as LeadRow[];
    if (existing[0]) {
      const lead = existing[0];
      await runner.query(
        `UPDATE leads
         SET canonical_phone = COALESCE($1, canonical_phone),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [canonicalPhone, lead.id],
      );
      return {
        ...lead,
        canonical_phone: canonicalPhone || lead.canonical_phone,
      };
    }
    const inserted = await runner.query(
      `INSERT INTO leads (canonical_phone, first_name, last_name, ghl_contact_id, ghl_location_id, source)
       VALUES ($1, $2, $3, $4, $5, 'GHL Customer Replied') RETURNING id, canonical_phone, first_name, last_name, owner_dealer_id`,
      [canonicalPhone, input.firstName, input.lastName, input.contactId, input.locationId],
    ) as LeadRow[];
    return inserted[0];
  }

  async isLeadSent(runner: QueryRunner, leadId: string, dealerId?: string): Promise<boolean> {
    const rows = await runner.query(
      `SELECT 1
       FROM lead_dealers
       WHERE lead_id = $1 AND status = 'sent'
         AND ($2::uuid IS NULL OR (dealer_id=$2::uuid AND COALESCE(assigned_dealer_id,dealer_id)=$2::uuid))
       LIMIT 1`,
      [leadId, dealerId ?? null],
    ) as Array<Record<string, unknown>>;
    return rows.length > 0;
  }

  async upsertConversation(runner: QueryRunner, input: { leadId: string; locationId: string; contactId: string; conversationId: string; channel: string; occurredAt: string; dealerId?: string }): Promise<ConversationRow> {
    const existing = await runner.query(
      `SELECT id, status, ghl_conversation_id, qualification_snapshot, location_snapshot, ready_at,
              next_attempt_at, waiting_window_attempts, waiting_window_started_at,
              created_at, first_message_at,
              last_message_at, history_pruned_before,
              partial_recovery_attempts, partial_recovery_started_at, partial_recovery_next_attempt_at,
              EXISTS (
                SELECT 1
                FROM conversation_messages cm
                WHERE cm.conversation_id = conversations.id
              ) AS has_previous_message
       FROM conversations
       WHERE ghl_location_id = $1 AND ghl_contact_id = $2 AND ghl_conversation_id = $3 FOR UPDATE`,
      [input.locationId, input.contactId, input.conversationId],
    ) as ConversationRow[];

    // GHL can rotate the native conversation id while the contact stays in
    // the same dealer/channel. Consolidate only when the dealer is known;
    // alternating/split dealer locations remain protected by Guard rules.
    if (input.dealerId) {
      const siblingRows = await runner.query(
        `SELECT id, status, ghl_conversation_id, qualification_snapshot, location_snapshot, ready_at,
                next_attempt_at, waiting_window_attempts, waiting_window_started_at,
                created_at, first_message_at, last_message_at, history_pruned_before,
                partial_recovery_attempts, partial_recovery_started_at, partial_recovery_next_attempt_at
         FROM conversations
         WHERE ghl_location_id = $1
           AND ghl_contact_id = $2
           AND channel = $3
           AND status NOT IN ('sent', 'ignored_channel', 'stale_phone_ignored')
           AND COALESCE(NULLIF(qualification_snapshot->>'assigned_dealer_id', ''), $4::text) = $4::text
           AND ($5::uuid IS NULL OR id <> $5::uuid)
         ORDER BY
           CASE WHEN ghl_conversation_id LIKE 'contact:%' THEN 1 ELSE 0 END,
           CASE status WHEN 'waiting_window' THEN 0 WHEN 'partial' THEN 1 WHEN 'duplicate_ignored' THEN 2 ELSE 3 END,
           last_message_at DESC NULLS LAST,
           created_at ASC
         LIMIT 1
         FOR UPDATE`,
        [input.locationId, input.contactId, input.channel, input.dealerId, existing[0]?.id ?? null],
      ) as ConversationRow[];

      const sibling = siblingRows[0];
      if (sibling) {
        if (existing[0]) {
          const current = existing[0];
          const currentIsNative = Boolean(current.ghl_conversation_id && !current.ghl_conversation_id.startsWith('contact:'));
          const siblingIsNative = Boolean(sibling.ghl_conversation_id && !sibling.ghl_conversation_id.startsWith('contact:'));
          const canonical = currentIsNative && !siblingIsNative ? current : sibling;
          const duplicate = canonical.id === current.id ? sibling : current;
          await this.mergeConversationIntoCanonical(runner, duplicate.id, canonical.id);
          return { ...canonical, isExisting: true };
        }
        // The new native id has not been inserted yet. The next message is
        // written directly into the already canonical conversation.
        return { ...sibling, isExisting: true };
      }
    }

    if (existing[0]) return { ...existing[0], isExisting: true };
    const inserted = await runner.query(
      `INSERT INTO conversations (lead_id, ghl_location_id, ghl_contact_id, ghl_conversation_id, channel, first_message_at, last_message_at)
       VALUES ($1, $2, $3, $4, $5, $6, $6)
       ON CONFLICT (ghl_location_id, ghl_contact_id, ghl_conversation_id) DO NOTHING
       RETURNING id, status, ghl_conversation_id, qualification_snapshot, location_snapshot, ready_at, next_attempt_at, waiting_window_attempts, waiting_window_started_at, created_at, first_message_at, last_message_at,
                 partial_recovery_attempts, partial_recovery_started_at, partial_recovery_next_attempt_at`,
      [input.leadId, input.locationId, input.contactId, input.conversationId, input.channel, input.occurredAt],
    ) as ConversationRow[];
    if (inserted[0]) {
      // A rotated native ID must inherit the saved facts rather than try to
      // rebuild them from history that retention intentionally removed.
      const remembered = await runner.query(
        `SELECT qualification_snapshot, location_snapshot, history_pruned_before
         FROM conversations WHERE ghl_location_id = $1 AND ghl_contact_id = $2 AND channel = $3
           AND history_pruned_before IS NOT NULL
           AND ($4::text IS NULL OR qualification_snapshot->>'assigned_dealer_id' = $4)
         ORDER BY last_message_at DESC, created_at DESC LIMIT 1`,
        [input.locationId, input.contactId, input.channel, input.dealerId ?? null],
      ) as ConversationRow[];
      if (remembered[0]) {
        await runner.query(
          `UPDATE conversations SET qualification_snapshot = $2::jsonb, location_snapshot = $3::jsonb,
             history_pruned_before = $4::timestamptz WHERE id = $1`,
          [inserted[0].id, JSON.stringify(remembered[0].qualification_snapshot), JSON.stringify(remembered[0].location_snapshot), remembered[0].history_pruned_before],
        );
        return { ...inserted[0], qualification_snapshot: remembered[0].qualification_snapshot,
          location_snapshot: remembered[0].location_snapshot, history_pruned_before: remembered[0].history_pruned_before, isExisting: false };
      }
      return { ...inserted[0], isExisting: false };
    }

    // Another webhook won the same identity race. Read its committed row and
    // continue through the existing-conversation path without duplicating it.
    const concurrent = await runner.query(
      `SELECT id, status, ghl_conversation_id, qualification_snapshot, location_snapshot, ready_at,
              next_attempt_at, waiting_window_attempts, waiting_window_started_at,
              created_at, first_message_at,
              last_message_at, history_pruned_before,
              partial_recovery_attempts, partial_recovery_started_at, partial_recovery_next_attempt_at,
              EXISTS (
                SELECT 1
                FROM conversation_messages cm
                WHERE cm.conversation_id = conversations.id
              ) AS has_previous_message
       FROM conversations
       WHERE ghl_location_id = $1 AND ghl_contact_id = $2 AND ghl_conversation_id = $3 FOR UPDATE`,
      [input.locationId, input.contactId, input.conversationId],
    ) as ConversationRow[];
    if (concurrent[0]) return { ...concurrent[0], isExisting: true };
    throw new Error('Conversation insert conflict did not resolve to an existing row');
  }

  private async mergeConversationIntoCanonical(runner: QueryRunner, duplicateId: string, canonicalId: string): Promise<void> {
    if (duplicateId === canonicalId) return;
    await runner.query(
      `DELETE FROM conversation_messages duplicate_message
       WHERE duplicate_message.conversation_id = $1
         AND EXISTS (
           SELECT 1
           FROM conversation_messages canonical_message
           WHERE canonical_message.conversation_id = $2
             AND canonical_message.dedupe_key = duplicate_message.dedupe_key
         )`,
      [duplicateId, canonicalId],
    );
    await runner.query(
      `UPDATE conversation_messages
       SET conversation_id = $2
       WHERE conversation_id = $1`,
      [duplicateId, canonicalId],
    );
    await runner.query(
      `UPDATE conversations canonical
       SET history_pruned_before = GREATEST(canonical.history_pruned_before, duplicate.history_pruned_before),
           last_message_at = GREATEST(
             COALESCE(canonical.last_message_at, duplicate.last_message_at),
             COALESCE(duplicate.last_message_at, canonical.last_message_at)
           ),
           updated_at = CURRENT_TIMESTAMP
       FROM conversations duplicate
       WHERE canonical.id = $2 AND duplicate.id = $1`,
      [duplicateId, canonicalId],
    );
    await runner.query(
      `UPDATE conversations
       SET status = 'duplicate_ignored', next_attempt_at = NULL,
           waiting_window_attempts = 0, waiting_window_started_at = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
         AND status NOT IN ('sent', 'queued', 'duplicate_ignored', 'ignored_channel', 'stale_phone_ignored')`,
      [duplicateId],
    );
  }

  statusForConversation(
    snapshot: ConversationSnapshot,
    location: LocationSnapshot,
    dealer: DealerRow,
    source: SourceKey,
    now: Date,
    phase: 'capture' | 'due',
    windowStartedAt?: string | null,
    waitingWindowAttempts?: number | string | null,
  ): { status: 'partial' | 'ready' | 'waiting_window'; nextAttemptAt: string | null } {
    const isEasterns = source === 'easterns' && dealer.routing_config?.group === 'Easterns';
    const manualAssignment = dealer.routing_config?.assignment_mode === 'manual';
    const hasLocation = Boolean(location.city || location.state || location.easterns_zone || location.zip_code);
    const routingReady = Boolean(
      hasMinimumRoutingQualification({ real_name: snapshot.real_name, phone: snapshot.phone, vehicle_type: snapshot.vehicle_type, advisor_handoff_requested: snapshot.advisor_handoff_requested })
    );
    if (!routingReady) return { status: 'partial', nextAttemptAt: null };
    if (phase === 'capture') {
      return { status: 'waiting_window', nextAttemptAt: new Date(now.getTime() + CONVERSATION_STABILIZATION_MS).toISOString() };
    }
    const cadence = waitingWindowCadence(snapshot);
    const start = windowStartedAt ? new Date(windowStartedAt).getTime() : Number.NaN;
    const age = Number.isFinite(start) ? Math.max(0, now.getTime() - start) : 0;
    const attempts = waitingWindowAttempts == null ? 0 : Number(waitingWindowAttempts);
    const complete = hasCompleteHandoffDetails(snapshot);
    const terminal = complete
      ? attempts >= cadence.maxAttempts
      : age >= INCOMPLETE_WAITING_WINDOW_DURATION_MS;
    if (!terminal) {
      return { status: 'waiting_window', nextAttemptAt: nextWaitingWindowAttemptAt(snapshot, now, windowStartedAt) };
    }
    if (isEasterns && !manualAssignment && !hasLocation) return { status: 'partial', nextAttemptAt: null };
    return { status: 'ready', nextAttemptAt: null };
  }

  async resolveLocation(runner: QueryRunner, transcript: string): Promise<LocationSnapshot> {
    const hints = extractConversationLocation(transcript);
    let city = hints.city;
    let state = hints.state;
    const candidates = [...new Set([
      ...(city ? [city.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()] : []),
      ...extractLocationCandidates(transcript),
    ])];
    if (candidates.length === 0) return { city: city || null, state: state || null, zip_code: hints.zip_code, easterns_zone: hints.easterns_zone };
    const rows = await runner.query(
      `SELECT name, state_code
       FROM locations
       WHERE normalized_name = ANY($1::text[])
       ORDER BY CASE
         WHEN $2::varchar IS NOT NULL AND state_code = $2 THEN 0
         WHEN state_code = 'MD' THEN 1
         WHEN state_code = 'VA' THEN 2
         ELSE 3
       END, array_position($1::text[], normalized_name)
       LIMIT 1`,
      [candidates, state],
    ) as Array<{ name: string; state_code: string }>;
    if (rows[0]) {
      city = rows[0].name;
      state = state || rows[0].state_code;
    }
    return { city: city || null, state: state || null, zip_code: hints.zip_code, easterns_zone: hints.easterns_zone };
  }

  async syncLeadDealer(runner: QueryRunner, sourceDealer: DealerRow, leadId: string, snapshot: ConversationSnapshot, location: LocationSnapshot, source: SourceKey, reengagement = false): Promise<void> {
    const existing = await runner.query(
      `SELECT status, routing_status, assigned_dealer_id, routing_override, routing_reason, vehicle_type, down_payment,
              identification, bank_account, purchase_timeline, documents, has_unhandled_reengagement, reengagement_count
       FROM lead_dealers WHERE lead_id = $1 AND dealer_id = $2::uuid FOR UPDATE`,
      [leadId, sourceDealer.id],
    ) as ExistingDealerLead[];
    const current = existing[0];
    const manualAssignment = sourceDealer.routing_config?.assignment_mode === 'manual';
    const routing = { dealerId: sourceDealer.id, reason: `GHL ${source} source dealer` };
    const assignedDealerId = sourceDealer.id;
    const routingReason = routing.reason;
    const messageLanguage = snapshot.qualification_progress?.language ?? snapshot.language;
    const fallbackLeadName = messageLanguage === 'en' ? '(Lead without name)' : '(Lead sin nombre)';
    const messageText = buildWhatsAppMessage(snapshot.real_name || fallbackLeadName, snapshot.phone, {
      ...snapshot,
      language: messageLanguage,
      dealer_name: sourceDealer.name,
    });
    const hasUnhandledReengagement = reengagement || Boolean(current?.has_unhandled_reengagement);
    await runner.query(
      `INSERT INTO lead_dealers
        (lead_id, dealer_id, vehicle_type, down_payment, identification, bank_account, purchase_timeline, documents,
        easterns_zone, assigned_dealer_id, routing_override, routing_reason, routing_status, status, message_text, has_unhandled_reengagement, reengagement_count, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, CASE WHEN $18::boolean THEN 'manual_assignment' ELSE 'resolved' END, $13, $14, $15, $17::int, CURRENT_TIMESTAMP)
       ON CONFLICT (lead_id, dealer_id) DO UPDATE SET
         vehicle_type = COALESCE(NULLIF(EXCLUDED.vehicle_type, ''), lead_dealers.vehicle_type),
         down_payment = COALESCE(NULLIF(EXCLUDED.down_payment, ''), lead_dealers.down_payment),
         identification = COALESCE(NULLIF(EXCLUDED.identification, ''), lead_dealers.identification),
         bank_account = COALESCE(NULLIF(EXCLUDED.bank_account, ''), lead_dealers.bank_account),
         purchase_timeline = COALESCE(NULLIF(EXCLUDED.purchase_timeline, ''), lead_dealers.purchase_timeline),
         documents = COALESCE(NULLIF(EXCLUDED.documents, ''), lead_dealers.documents),
         easterns_zone = COALESCE(NULLIF(EXCLUDED.easterns_zone, ''), lead_dealers.easterns_zone),
         assigned_dealer_id = EXCLUDED.assigned_dealer_id,
         routing_status = CASE WHEN lead_dealers.status = 'sent' OR lead_dealers.routing_override THEN lead_dealers.routing_status ELSE EXCLUDED.routing_status END,
         routing_reason = CASE WHEN lead_dealers.status = 'sent' OR lead_dealers.routing_override THEN lead_dealers.routing_reason ELSE EXCLUDED.routing_reason END,
         status = CASE WHEN $16::boolean THEN 'pending' WHEN lead_dealers.status = 'sent' THEN 'sent' ELSE 'pending' END,
         message_text = EXCLUDED.message_text,
         has_unhandled_reengagement = CASE WHEN EXCLUDED.has_unhandled_reengagement THEN true ELSE lead_dealers.has_unhandled_reengagement END,
         reengagement_count = lead_dealers.reengagement_count + EXCLUDED.reengagement_count,
         updated_at = CURRENT_TIMESTAMP`,
      [
        leadId, sourceDealer.id, snapshot.vehicle_type, visibleDownPayment(snapshot.down_payment, sourceDealer.name || source), snapshot.identification,
        snapshot.bank_account, snapshot.purchase_timeline, snapshot.documents, location.easterns_zone || '', assignedDealerId,
        manualAssignment || Boolean(current?.routing_override), routingReason, reengagement || current?.status !== 'sent' ? 'pending' : 'sent', messageText, hasUnhandledReengagement, reengagement, reengagement ? 1 : 0, manualAssignment,
      ],
    );
  }
}
