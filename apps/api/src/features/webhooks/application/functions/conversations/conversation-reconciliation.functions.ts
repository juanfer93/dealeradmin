import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { detectLeadLanguage, extractDeclaredRealNameFromText, extractRealNameFromText, extractRecentMessagePhone, isAdvisorHandoffVehicle, isInvalidRealName, isQualificationComplete, isStaffordWhatsAppVehicleLabel, normalizeCollectorInput, normalizeRealName, profileDisplayNameFromInput, whatsappProfileNameFallback } from '../../../../leads/domain/collector-normalizer';
import { evaluateDownPayment, normalizeDownPayment } from '../../../../leads/domain/down-payment';
import { mergeMemory } from '../../../../leads/domain/collector-normalizer/qualification-memory';
import { findQueuedConversationDuplicate } from '../../../../leads/domain/lead-duplicate';
import { ConversationQueueService, type QueuedPauseDispatch } from './conversation-queue.service';
import { ConversationQualificationFunctions } from './conversation-qualification.functions';
import { hasCompleteHandoffDetails, nextWaitingWindowAttemptAt, waitingWindowCadence } from './waiting-window-cadence';
import { ACTIVE_RECONCILIATION_BATCH_SIZE, GHL_SOURCE_CONFIG, PARTIAL_RECOVERY_INTERVAL_MS, PARTIAL_RECOVERY_MAX_ATTEMPTS, RECONCILIATION_LOCATION_IDS, CONVERSATION_STABILIZATION_MS } from './conversation-webhook.config';
import { addProcessedImageEvidence, asRecord, clean, declaredNameFromInboundTranscript, extractNativeProfileName, extractNativeWhatsappPhone, hasInboundStatedName, inputIndicatesWhatsApp, isActionCarsSpanishNameFlow, isAttachmentEvidenceMessage, isConfiguredWhatsApp, nativeMessageChannel, safePhone, splitName } from './conversation-webhook.helpers';
import type { ConversationMessageRow, ConversationSnapshot, LocationSnapshot, MediaReconciliationResponse, SourceConfigMap, SourceKey } from './conversation-webhook.types';
import { configureWebhookTransactionSafety } from '../../transaction-safety';
import { readHistoryBoundary } from '../../conversation-history-retention';
import { isEmptyMarker } from '../../../../leads/domain/collector-normalizer/text-cleaner';
import { queuedSiblingExclusionSql } from './queued-sibling.sql';
import { extractDeclaredMessengerName, learnInvalidMessengerNames, learnInvalidWhatsAppNames, loadInvalidRealNames } from './whatsapp-invalid-name-memory';

const DOWN_PAYMENT_PROMPT = /\b(?:down|payment|enganche|pago\s+inicial|pago\s+de\s+entrada|inicial)\b/i;
const DOWN_PAYMENT_QUESTION = /\b(?:cu[aá]nto|con\s+cu[aá]nto|how\s+much|approximately|aproximadamente|disponible|available|contar[ií]as|tendr[ií]as)\b/i;
const NAME_PROMPT = /(?:what(?:'s| is)?\s+(?:your|the)\s+name|what\s+should\s+i\s+call|how\s+do\s+you\s+(?:call|go by)|c[oó]mo\s+te\s+llamas|cu[aá]l\s+es\s+tu\s+nombre|dime\s+tu\s+nombre|con\s+qui[eé]n\s+tengo\s+el\s+gusto)/i;
const MESSENGER_NAME_PROMPT = /(?:what(?:'s| is)?\s+(?:your|the)\s+name|full\s+name|what\s+should\s+i\s+call|how\s+do\s+you\s+(?:call|go by)|c[oó]mo\s+te\s+llamas|cu[aá]l\s+es\s+tu\s+nombre|dime\s+tu\s+nombre|con\s+qui[eé]n\s+tengo\s+el\s+gusto)/i;

function isDownPaymentPrompt(value: unknown): boolean {
  const prompt = clean(value);
  return Boolean(prompt && DOWN_PAYMENT_PROMPT.test(prompt) && DOWN_PAYMENT_QUESTION.test(prompt));
}

function nativeChannelFromPayload(rawPayload: unknown): string {
  const payload = asRecord(rawPayload);
  return nativeMessageChannel(asRecord(payload.message)) || nativeMessageChannel(payload);
}

export class ConversationReconciliationFunctions {
  constructor(
    private readonly dataSource: DataSource | undefined,
    private readonly qualification: ConversationQualificationFunctions,
    private readonly queueService: ConversationQueueService,
    private readonly sourceConfig: SourceConfigMap = GHL_SOURCE_CONFIG,
  ) {}

  async reconcileMediaConversation(id: string, now: Date): Promise<MediaReconciliationResponse> {
    if (!this.dataSource) throw new ServiceUnavailableException('Base de datos no disponible');
    await this.reconcileConversation(id, now, true);
    const rows = await this.dataSource.query(
      `SELECT status, qualification_snapshot FROM conversations WHERE id = $1`,
      [id],
    ) as Array<{ status: string; qualification_snapshot: ConversationSnapshot | null }>;
    if (!rows[0]) throw new BadRequestException('Conversación no encontrada');
    return { accepted: true, conversationId: id, status: rows[0].status, qualificationSnapshot: rows[0].qualification_snapshot };
  }

  async reconcileActiveConversations(now: Date): Promise<void> {
    if (!this.dataSource) return;
    const rows = await this.dataSource.query(
      `SELECT id
       FROM conversations
       WHERE (
         status IN ('partial', 'waiting_window', 'stale_phone_ignored')
          OR (
            status <> 'queued'
            AND (
              ghl_location_id = ANY($2::text[])
              AND NOT EXISTS (SELECT 1 FROM lead_dealers orphan_ld WHERE orphan_ld.lead_id = conversations.lead_id)
            )
          )
       )
         AND NOT EXISTS (
           SELECT 1 FROM lead_dealers sent_ld
           WHERE sent_ld.lead_id = conversations.lead_id AND sent_ld.status = 'sent'
         )
       ${queuedSiblingExclusionSql()}
       ORDER BY updated_at DESC
       LIMIT $1`,
      [ACTIVE_RECONCILIATION_BATCH_SIZE, RECONCILIATION_LOCATION_IDS],
    ) as Array<{ id: string }>;
    for (const row of rows) await this.reconcileConversation(row.id, now);
  }

  async reconcileConversation(id: string, now: Date, propagateErrors = false, additiveOnly = false, targeted = false, countWaitingWindowAttempt = false, allowSentRepair = false): Promise<void> {
    const runner = this.dataSource!.createQueryRunner();
    let queuedPauseEvent: QueuedPauseDispatch | null = null;
    await runner.connect();
    await runner.startTransaction();
    try {
      await configureWebhookTransactionSafety(runner);
      const rows = await runner.query(
        `SELECT c.id, c.channel, c.ghl_location_id, c.ghl_contact_id, c.ghl_conversation_id, c.status,
        c.qualification_snapshot, c.location_snapshot, c.ready_at, c.next_attempt_at, c.last_message_at,
        c.waiting_window_attempts, c.waiting_window_started_at,
        c.partial_recovery_attempts, c.partial_recovery_started_at, c.partial_recovery_next_attempt_at,
                l.id AS lead_id, l.canonical_phone, l.first_name, l.last_name
         FROM conversations c
         JOIN leads l ON l.id = c.lead_id
         WHERE c.id = $1
           AND ($4::boolean OR NOT EXISTS (
             SELECT 1 FROM lead_dealers sent_ld
             WHERE sent_ld.lead_id = c.lead_id AND sent_ld.status = 'sent'
           ))
           AND (c.status IN ('partial', 'waiting_window', 'stale_phone_ignored')
           OR ($3::boolean AND c.status IN ('queued', 'duplicate_ignored'))
           OR (c.status <> 'queued' AND c.ghl_location_id = ANY($2::text[])
               AND NOT EXISTS (SELECT 1 FROM lead_dealers orphan_ld WHERE orphan_ld.lead_id = c.lead_id)))
           ${queuedSiblingExclusionSql('c')}
         FOR UPDATE`,
        [id, RECONCILIATION_LOCATION_IDS, targeted, allowSentRepair],
      ) as Array<{
        id: string;
        channel: string;
        ghl_location_id: string;
        ghl_contact_id: string;
        ghl_conversation_id: string;
        status: string;
        qualification_snapshot: ConversationSnapshot;
        location_snapshot: LocationSnapshot;
        ready_at: string | null;
        next_attempt_at: string | null;
        last_message_at: string | null;
        waiting_window_attempts: number | string | null;
        waiting_window_started_at: string | null;
        partial_recovery_attempts: number | string | null;
        partial_recovery_started_at: string | null;
        partial_recovery_next_attempt_at: string | null;
        lead_id: string;
        canonical_phone: string | null;
        first_name: string | null;
        last_name: string | null;
      }>;
      if (!rows[0]) {
        await runner.rollbackTransaction();
        return;
      }
      const row = rows[0];
      const configured = Object.entries(this.sourceConfig).find(([, config]) => config.locationId === row.ghl_location_id);
      if (!configured) {
        await runner.rollbackTransaction();
        return;
      }
      const source = configured[0] as SourceKey;
      const current = row.qualification_snapshot ?? {} as ConversationSnapshot;
      const historyBoundary = await readHistoryBoundary(runner, row.ghl_location_id, row.ghl_contact_id, row.channel);
      // A repair cannot reconstruct fields from a deliberately incomplete
      // transcript. Retention turns repairs into additive memory updates.
      const replayFromScratch = targeted && !historyBoundary;
      if (historyBoundary) additiveOnly = true;
      const manualOverrides = current.manual_overrides ?? {};
      const assignedDealerId = clean(current.assigned_dealer_id);
      // GHL can create more than one native conversation for the same contact
      // (for example when an Action campaign changes language). Qualification
      // evidence belongs to the contact/location/channel, not to whichever
      // native id happened to receive the latest message.
      const siblingDealerPredicate = assignedDealerId
        ? `AND (sibling.qualification_snapshot->>'assigned_dealer_id' IS NULL
             OR sibling.qualification_snapshot->>'assigned_dealer_id' = $4::text)`
        : '';
      const messages = await runner.query(
        `SELECT cm.body, cm.direction, cm.occurred_at, cm.raw_payload,
                ca.extracted_text AS attachment_extracted_text
         FROM conversation_messages cm
         INNER JOIN conversations sibling
           ON sibling.id = cm.conversation_id
         LEFT JOIN conversation_attachments ca
           ON ca.conversation_message_id = cm.id
          AND ca.processing_status = 'done'
          AND ca.media_kind = 'image'
          AND ca.extracted_text IS NOT NULL
         WHERE sibling.ghl_location_id = $1
           AND cm.history_redacted_at IS NULL
           AND sibling.ghl_contact_id = $2
           AND sibling.channel = $3
           ${siblingDealerPredicate}
         ORDER BY cm.occurred_at ASC, cm.created_at ASC`,
        assignedDealerId
          ? [row.ghl_location_id, row.ghl_contact_id, row.channel, assignedDealerId]
          : [row.ghl_location_id, row.ghl_contact_id, row.channel],
      ) as ConversationMessageRow[];
      const nativeChannel = [...messages]
        .reverse()
        .map((message) => nativeChannelFromPayload(message.raw_payload))
        .find(Boolean) || '';
      const configuredChannels = this.sourceConfig[source].supportedChannels ?? [this.sourceConfig[source].defaultChannel];
      const supportedNativeChannel = nativeChannel === 'whatsapp' || nativeChannel === 'messenger' ? nativeChannel : '';
      const channel = supportedNativeChannel && configuredChannels.includes(supportedNativeChannel)
        ? supportedNativeChannel
        : configuredChannels.length === 1
        ? this.sourceConfig[source].defaultChannel
        : row.channel;
      if (channel !== row.channel) {
        await runner.query(
          `UPDATE conversations SET channel = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [id, channel],
        );
      }
      if (source === 'fredericksburg-2' && messages.some((message) => inputIndicatesWhatsApp(message.raw_payload, channel))) {
        await runner.query(`UPDATE conversations SET status = 'ignored_channel', next_attempt_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [id]);
        await runner.commitTransaction();
        return;
      }
      const evidenceMessages = addProcessedImageEvidence(messages);
      let previousOutbound = '';
      const transcriptLines: string[] = [];
      for (const item of evidenceMessages) {
        if (item.direction === 'outbound') {
          previousOutbound = clean(item.body);
          if (NAME_PROMPT.test(previousOutbound)) transcriptLines.push('__NAME_PROMPT__');
          continue;
        }
        const body = clean(item.body);
        if (!body) continue;
        // Keep only a typed context marker instead of the outbound text. This
        // lets an answer such as "Quizás 1500" be understood as down payment
        // without allowing the dealer's suggested $2000-$2500 range to become
        // the customer's amount.
        if (isDownPaymentPrompt(previousOutbound)) transcriptLines.push('__DOWN_PROMPT__');
        transcriptLines.push(body);
      }
      const transcript = transcriptLines.join('\n');
      const messengerNameMemoryTranscript = evidenceMessages.map((item) => {
        const body = clean(item.body);
        if (!body) return '';
        if (item.direction === 'outbound') return MESSENGER_NAME_PROMPT.test(body) ? '__NAME_PROMPT__' : '__OUTBOUND__';
        return `__INBOUND__ ${body}`;
      }).filter(Boolean).join('\n');
      if (!transcript) {
        await runner.rollbackTransaction();
        return;
      }
      const whatsappChannel = /(?:^|[^a-z])whats?app(?:$|[^a-z])/i.test(channel);
      const isSocialProfileChannel = /(?:^|[^a-z])(?:messenger|facebook|instagram)(?:$|[^a-z])/i.test(channel);
      const storedInvalidRealNames = await loadInvalidRealNames(runner, whatsappChannel ? 'whatsapp' : isSocialProfileChannel ? 'messenger' : 'all');
      const invalidRealNames = storedInvalidRealNames;
      const contactName = clean(`${row.first_name || ''} ${row.last_name || ''}`) || 'Lead';
      const profileCandidate = clean(current.profile_name) || extractNativeProfileName(messages, channel);
      const profileName = isSocialProfileChannel
        ? profileDisplayNameFromInput({ channel, contact_name: profileCandidate })
        : '';
      const language = additiveOnly
        ? current.language || (this.sourceConfig[source].splitByLanguage ? detectLeadLanguage(transcript) : undefined)
        : this.sourceConfig[source].splitByLanguage ? detectLeadLanguage(transcript) : current.language;
      const actionCarsSpanishNameFlow = isActionCarsSpanishNameFlow(source, channel, language);
      const recentPhone = safePhone(extractRecentMessagePhone(evidenceMessages.map((message) => ({ ...message, is_attachment_evidence: isAttachmentEvidenceMessage(message) })), now));
      const nativeWhatsapp = isConfiguredWhatsApp(source, channel, this.sourceConfig);
      const nativeWhatsappPhone = nativeWhatsapp
        ? safePhone(row.canonical_phone) || extractNativeWhatsappPhone(messages)
        : null;
      const existingPhone = safePhone(current.phone) || safePhone(row.canonical_phone);
      const candidatePhone = recentPhone || nativeWhatsappPhone || '';
      // A Messenger transcript often contains no phone because GHL already
      // provides it on the lead. Never erase that persisted phone during an
      // active reconciliation just because the latest messages omit it.
      const effectivePhone = manualOverrides.phone || additiveOnly ? safePhone(current.phone) || existingPhone || candidatePhone || '' : candidatePhone || existingPhone || '';
      const normalized = normalizeCollectorInput({
        source,
        channel,
        message: transcript,
        chat_history_log: transcript,
        phone: effectivePhone,
        // A targeted repair with complete history is an explicit transcript replay. Do not feed the
        // contaminated name/down-payment fields back into the normalizer or
        // they can win over the newer evidence in the conversation.
        real_name: replayFromScratch ? '' : clean(current.real_name),
        contact_name: isSocialProfileChannel ? profileName : contactName,
        profile: { name: isSocialProfileChannel ? profileName : profileCandidate },
        invalid_real_names: invalidRealNames,
        vehicle_type: replayFromScratch ? '' : clean(current.vehicle_type),
        down_payment: replayFromScratch ? '' : clean(current.down_payment),
        purchase_timeline: replayFromScratch ? '' : clean(current.purchase_timeline),
        documents: replayFromScratch ? '' : clean(current.documents),
        identification: replayFromScratch ? '' : clean(current.identification),
        bank_account: replayFromScratch ? '' : clean(current.bank_account),
        qualification_memory: replayFromScratch ? '' : clean(current.qualification_memory),
        customer_location: clean(current.customer_location),
        previous_predicted_bot_question: clean(current.qualification_progress?.predicted_bot_question),
      });
      const preserveOrNormalize = (existing: unknown, incoming: unknown): string => {
        const existingValue = clean(existing);
        const incomingValue = clean(incoming);
        const meaningfulExisting = isEmptyMarker(existingValue) ? '' : existingValue;
        const meaningfulIncoming = isEmptyMarker(incomingValue) ? '' : incomingValue;
        return additiveOnly ? meaningfulExisting || meaningfulIncoming : meaningfulIncoming || meaningfulExisting;
      };
      // Never preserve a stale conversational reply as a real name. The
      // periodic watchdog uses a non-targeted reconciliation, so sanitize the
      // existing snapshot before applying the additive merge as well.
      const currentRealName = isSocialProfileChannel ? '' : normalizeRealName(clean(current.real_name), invalidRealNames);
      const authoritativeCurrentRealName = nativeWhatsapp && currentRealName && !isStaffordWhatsAppVehicleLabel(currentRealName, source, channel)
        ? currentRealName
        : '';
      const contactRealName = isStaffordWhatsAppVehicleLabel(contactName, source, channel)
        || isInvalidRealName(contactName, invalidRealNames)
        ? ''
        : isSocialProfileChannel ? profileName : profileDisplayNameFromInput({ channel, contact_name: contactName }, invalidRealNames) || normalizeRealName(contactName, invalidRealNames);
      const normalizedSocialProfileName = isSocialProfileChannel ? normalizeRealName(profileName) : '';
      const explicitTranscriptName = nativeWhatsapp
        ? extractDeclaredRealNameFromText(transcript, invalidRealNames)
        : '';
      const transcriptDeclaredCandidate = nativeWhatsapp
        ? explicitTranscriptName || declaredNameFromInboundTranscript(transcript, clean(current.qualification_progress?.predicted_bot_question), invalidRealNames)
        : '';
      const transcriptDeclaredRealName = isInvalidRealName(transcriptDeclaredCandidate, invalidRealNames) ? '' : transcriptDeclaredCandidate;
      const messengerDeclaredName = isSocialProfileChannel ? extractDeclaredMessengerName(messengerNameMemoryTranscript, invalidRealNames) : '';
      const inferredTranscriptName = nativeWhatsapp && !authoritativeCurrentRealName && !contactRealName
        ? extractRealNameFromText(transcript, { invalidRealNames })
        : '';
      const normalizedRealName = nativeWhatsapp
        ? transcriptDeclaredRealName || (isStaffordWhatsAppVehicleLabel(inferredTranscriptName, source, channel) ? '' : inferredTranscriptName) || authoritativeCurrentRealName || clean(normalized.real_name) || contactRealName
        : isSocialProfileChannel
        ? clean(normalized.form_context?.full_name) || messengerDeclaredName || normalizedSocialProfileName || clean(normalized.real_name) || contactRealName
        : replayFromScratch
        ? actionCarsSpanishNameFlow
          ? clean(normalized.real_name) || normalizedSocialProfileName || contactRealName
          : source === 'carhub' || source === 'alpha'
            ? clean(normalized.real_name) || normalizedSocialProfileName || contactRealName
          : normalizedSocialProfileName || clean(normalized.real_name) || contactRealName
        : actionCarsSpanishNameFlow
          ? clean(normalized.real_name) || normalizedSocialProfileName || preserveOrNormalize(currentRealName, normalized.real_name) || contactRealName
          : source === 'carhub' || source === 'alpha'
            ? clean(normalized.real_name) || normalizedSocialProfileName || preserveOrNormalize(currentRealName, normalized.real_name) || contactRealName
          : normalizedSocialProfileName || preserveOrNormalize(currentRealName, normalized.real_name) || contactRealName;
      const realName = manualOverrides.real_name || (historyBoundary && clean(current.real_name)) ? clean(current.real_name) : normalizedRealName;
      if (nativeWhatsapp) {
        await learnInvalidWhatsAppNames(runner, transcript, invalidRealNames, realName);
      } else if (isSocialProfileChannel) {
        await learnInvalidMessengerNames(runner, messengerNameMemoryTranscript, invalidRealNames, realName);
      }
      const invalidatedOwnedVehicle = !historyBoundary && normalized.vehicle_owned_without_purchase_intent
        && (!clean(normalized.vehicle_type) || isAdvisorHandoffVehicle(normalized.vehicle_type));
      const normalizedVehicle = clean(normalized.vehicle_type);
      const currentVehicle = clean(current.vehicle_type);
      const preserveCurrentVehicle = replayFromScratch
        && Boolean(currentVehicle)
        && !isAdvisorHandoffVehicle(currentVehicle)
        && (!normalizedVehicle || isAdvisorHandoffVehicle(normalizedVehicle))
        && !normalized.advisor_handoff_requested;
      const vehicle = manualOverrides.vehicle_type
        ? currentVehicle
        : invalidatedOwnedVehicle
        ? ''
        : replayFromScratch
          ? preserveCurrentVehicle ? currentVehicle : normalizedVehicle
          : preserveOrNormalize(current.vehicle_type, normalized.vehicle_type);
      const vehicleIntent = normalized.vehicle_intent || current.vehicle_intent || '';
      const advisorHandoffRequested = Boolean(normalized.advisor_handoff_requested || current.advisor_handoff_requested);
      const vehicleYear = invalidatedOwnedVehicle
        ? null
        : replayFromScratch
        ? normalized.vehicle_year
        : additiveOnly && typeof current.vehicle_year === 'number'
        ? current.vehicle_year
        : normalized.vehicle_year ?? (typeof current.vehicle_year === 'number' ? current.vehicle_year : null);
      const downPayment = normalizeDownPayment(manualOverrides.down_payment ? current.down_payment : replayFromScratch ? normalized.down_payment : preserveOrNormalize(current.down_payment, normalized.down_payment));
      const replayFromScratchOrExisting = (field: 'purchase_timeline' | 'documents' | 'identification' | 'bank_account', existing: unknown, incoming: unknown): string => {
        const incomingValue = clean(incoming);
        if (manualOverrides[field]) return clean(existing);
        return replayFromScratch ? incomingValue || clean(existing) : preserveOrNormalize(existing, incomingValue);
      };
      const purchaseTimeline = replayFromScratchOrExisting('purchase_timeline', current.purchase_timeline, normalized.purchase_timeline);
      const documents = replayFromScratchOrExisting('documents', current.documents, normalized.documents);
      const identification = replayFromScratchOrExisting('identification', current.identification, normalized.identification);
      const bankAccount = replayFromScratchOrExisting('bank_account', current.bank_account, normalized.bank_account);
      const qualificationMemoryBase = invalidatedOwnedVehicle
        ? clean(normalized.qualification_memory)
        : preserveCurrentVehicle
        ? mergeMemory(normalized.qualification_memory, { vehicle })
        : replayFromScratch
        ? clean(normalized.qualification_memory) || clean(current.qualification_memory)
        : preserveOrNormalize(current.qualification_memory, normalized.qualification_memory);
      const manualMemoryValues: Record<string, string> = {};
      if (manualOverrides.real_name) manualMemoryValues.real_name = realName;
      if (manualOverrides.vehicle_type) manualMemoryValues.vehicle = vehicle;
      if (manualOverrides.down_payment) manualMemoryValues['down payment'] = downPayment;
      if (manualOverrides.purchase_timeline) manualMemoryValues.timeline = purchaseTimeline;
      if (manualOverrides.documents) manualMemoryValues.documents = documents;
      if (manualOverrides.identification) manualMemoryValues.identification = identification;
      if (manualOverrides.bank_account) manualMemoryValues.bank_account = bankAccount;
      const effectiveQualificationMemory = Object.keys(manualMemoryValues).length
        ? mergeMemory(qualificationMemoryBase, manualMemoryValues)
        : qualificationMemoryBase;
      const qualificationMemory = isSocialProfileChannel
        ? mergeMemory(effectiveQualificationMemory, { real_name: realName })
        : effectiveQualificationMemory;
      const previousFinancing = replayFromScratch
        ? normalized.previous_financing === 'yes' || normalized.previous_financing === 'no'
          ? normalized.previous_financing
          : current.previous_financing === 'yes' || current.previous_financing === 'no' ? current.previous_financing : ''
        : normalized.previous_financing || (current.previous_financing === 'yes' || current.previous_financing === 'no' ? current.previous_financing : '');
      const downPaymentRule = evaluateDownPayment(vehicle, downPayment);
      const qualificationComplete = invalidatedOwnedVehicle ? false : Boolean(current.qualification_complete) || isQualificationComplete({
        real_name: realName,
        phone: effectivePhone,
        vehicle_type: vehicle,
        advisor_handoff_requested: advisorHandoffRequested,
        down_payment: downPayment,
        purchase_timeline: purchaseTimeline,
        has_identification: identification,
        has_income_proof: documents,
        bank_account: bankAccount,
      });
      const missingQualification = [!realName ? 'real_name' : '', !effectivePhone ? 'phone' : '', !vehicle || (isAdvisorHandoffVehicle(vehicle) && !advisorHandoffRequested) ? 'vehicle_type' : ''].filter(Boolean);
      const resolvedLocation = await this.qualification.resolveLocation(runner, transcript);
      const hasResolvedLocation = Boolean(resolvedLocation.city || resolvedLocation.state || resolvedLocation.zip_code || resolvedLocation.easterns_zone);
      const existingLocation = row.location_snapshot ?? { city: null, state: null, zip_code: null, easterns_zone: null };
      const location = additiveOnly
        ? {
          city: existingLocation.city || resolvedLocation.city || null,
          state: existingLocation.state || resolvedLocation.state || null,
          zip_code: existingLocation.zip_code || resolvedLocation.zip_code || null,
          easterns_zone: existingLocation.easterns_zone || resolvedLocation.easterns_zone || null,
        }
        : hasResolvedLocation ? resolvedLocation : existingLocation;
      const qualificationProgress = additiveOnly
        ? { ...normalized.qualification_progress, ...current.qualification_progress }
        : normalized.qualification_progress;
      const snapshot: ConversationSnapshot = {
        manual_overrides: current.manual_overrides,
        real_name: realName,
        profile_name: /(?:^|[^a-z])whats?app(?:$|[^a-z])/i.test(channel)
          ? whatsappProfileNameFallback(profileCandidate, invalidRealNames) || whatsappProfileNameFallback(current.profile_name, invalidRealNames)
          : profileName || current.profile_name,
        phone: effectivePhone,
        vehicle_type: vehicle,
        vehicle_intent: vehicleIntent,
        advisor_handoff_requested: advisorHandoffRequested,
        vehicle_year: vehicleYear,
        customer_location: preserveOrNormalize(current.customer_location, normalized.customer_location),
        vehicle_category: downPaymentRule.category,
        required_down_payment: downPaymentRule.minimum,
        down_payment_amount: downPaymentRule.amount,
        down_payment_sufficient: downPaymentRule.meetsMinimum,
        down_payment: downPayment,
        previous_financing: additiveOnly && (current.previous_financing === 'yes' || current.previous_financing === 'no')
          ? current.previous_financing
          : previousFinancing,
        purchase_timeline: purchaseTimeline,
        whatsapp_name_stated: whatsappChannel ? Boolean(historyBoundary && current.whatsapp_name_stated) || hasInboundStatedName(messages, realName) : undefined,
        documents,
        identification,
        bank_account: bankAccount,
        qualification_memory: qualificationMemory,
        form_context: normalized.form_context ?? current.form_context ?? null,
        qualification_complete: qualificationComplete,
        missing_qualification: missingQualification,
        message_count: additiveOnly ? Math.max(Number(current.message_count || 0), messages.filter((message) => message.direction === 'inbound').length) : messages.filter((message) => message.direction === 'inbound').length,
        language,
        qualification_progress: qualificationProgress,
        assigned_dealer_id: clean(current.assigned_dealer_id) || undefined,
      };
      const dealer = await this.qualification.findSourceDealer(runner, row.ghl_location_id, source, language, clean(current.assigned_dealer_id) || undefined);
      snapshot.assigned_dealer_id = dealer.id;
      if (snapshot.real_name) {
        const { firstName, lastName } = splitName(snapshot.real_name);
        await runner.query(`UPDATE leads SET first_name = $2, last_name = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [row.lead_id, firstName, lastName]);
      } else if (isStaffordWhatsAppVehicleLabel(contactName, source, channel)) {
        // A Stafford WhatsApp vehicle/offer label can be stored in the lead
        // name before the transcript replay. Clear that operational label,
        // while preserving Messenger/Instagram profile labels for display;
        // those labels are never copied into qualification real_name.
        await runner.query(`UPDATE leads SET first_name = '', last_name = '', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [row.lead_id]);
      } else {
        const fallbackLeadName = language === 'en' ? '(Lead without name)' : '(Lead sin nombre)';
        const { firstName, lastName } = splitName(fallbackLeadName);
        await runner.query(`UPDATE leads SET first_name = $2, last_name = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [row.lead_id, firstName, lastName]);
      }
      if (effectivePhone && effectivePhone !== row.canonical_phone) {
        await runner.query(
          `UPDATE leads SET canonical_phone = $2, updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [row.lead_id, effectivePhone],
        );
      }
      const lastMessageAt = row.last_message_at ? new Date(row.last_message_at).getTime() : Number.NaN;
      const recentlyCaptured = Number.isFinite(lastMessageAt) && now.getTime() - lastMessageAt < CONVERSATION_STABILIZATION_MS;
      const phase = row.status === 'partial' && snapshot.qualification_complete && recentlyCaptured ? 'capture' : 'due';
      const activeWindow = row.status === 'waiting_window' && row.next_attempt_at && new Date(row.next_attempt_at).getTime() > now.getTime();
      const waitingWindowGrace = row.status === 'waiting_window'
        && (activeWindow || Number(row.waiting_window_attempts ?? 0) < waitingWindowCadence(snapshot).maxAttempts);
      const preserveTargetedStatus = targeted
        && (row.status === 'duplicate_ignored' || row.status === 'queued' && snapshot.qualification_complete);
      const status = preserveTargetedStatus
        ? { status: row.status as 'queued' | 'duplicate_ignored', nextAttemptAt: null }
        : waitingWindowGrace
        ? { status: 'waiting_window' as const, nextAttemptAt: row.next_attempt_at || nextWaitingWindowAttemptAt(snapshot, now, row.waiting_window_started_at || row.ready_at) }
        : this.qualification.statusForConversation(snapshot, location, dealer, source, now, phase, row.waiting_window_started_at || row.ready_at || row.last_message_at, row.waiting_window_attempts);
      const currentWaitingWindowAttempts = Number(row.waiting_window_attempts ?? 0);
      const promotedToFast = row.status === 'waiting_window'
        && !hasCompleteHandoffDetails(current)
        && hasCompleteHandoffDetails(snapshot);
      const shouldCountWaitingWindowAttempt = countWaitingWindowAttempt
        && row.status === 'waiting_window'
        && (!row.next_attempt_at || new Date(row.next_attempt_at).getTime() <= now.getTime())
        && status.status === 'waiting_window'
        && currentWaitingWindowAttempts < waitingWindowCadence(snapshot).maxAttempts
        && !promotedToFast;
      const enteringWaitingWindow = status.status === 'waiting_window' && row.status !== 'waiting_window';
      const restartWaitingWindow = enteringWaitingWindow || promotedToFast;
      const windowStart = restartWaitingWindow ? now.toISOString() : row.waiting_window_started_at || row.ready_at || now.toISOString();
      const nextAttemptAt = shouldCountWaitingWindowAttempt
        ? nextWaitingWindowAttemptAt(snapshot, now, windowStart)
        : status.status === 'waiting_window'
          ? restartWaitingWindow
            ? nextWaitingWindowAttemptAt(snapshot, now, windowStart)
            : !hasCompleteHandoffDetails(snapshot) && row.next_attempt_at && new Date(row.next_attempt_at).getTime() > now.getTime()
              ? nextWaitingWindowAttemptAt(snapshot, now, windowStart)
              : row.next_attempt_at ?? status.nextAttemptAt ?? nextWaitingWindowAttemptAt(snapshot, now, windowStart)
          : status.nextAttemptAt;
      const nextWaitingWindowAttempts = status.status === 'waiting_window'
        ? restartWaitingWindow
          ? 0
          : hasCompleteHandoffDetails(snapshot)
            ? shouldCountWaitingWindowAttempt ? currentWaitingWindowAttempts + 1 : currentWaitingWindowAttempts
            : Math.min(Math.floor(Math.max(0, now.getTime() - new Date(windowStart).getTime()) / waitingWindowCadence(snapshot).intervalMs), waitingWindowCadence(snapshot).maxAttempts)
        : 0;
      const partialRecoveryAttempts = status.status === 'partial'
        ? Math.min(Number(row.partial_recovery_attempts ?? 0), PARTIAL_RECOVERY_MAX_ATTEMPTS)
        : 0;
      const partialRecoveryStartedAt = status.status === 'partial'
        ? row.partial_recovery_started_at ?? now.toISOString()
        : null;
      const partialRecoveryNextAttemptAt = status.status === 'partial' && partialRecoveryAttempts < PARTIAL_RECOVERY_MAX_ATTEMPTS
        ? row.partial_recovery_next_attempt_at ?? new Date(now.getTime() + PARTIAL_RECOVERY_INTERVAL_MS).toISOString()
        : null;
      const partialRecoveryEnabled = status.status === 'partial' && partialRecoveryAttempts < PARTIAL_RECOVERY_MAX_ATTEMPTS;
      await runner.query(
        `UPDATE conversations
         SET status = $2::varchar, qualification_snapshot = $3::jsonb, location_snapshot = $4::jsonb,
             next_attempt_at = $5,
             ready_at = CASE WHEN $2::varchar IN ('ready', 'waiting_window', 'queued') THEN COALESCE(ready_at, $6::timestamptz) ELSE ready_at END,
             waiting_window_attempts = CASE
               WHEN $2::varchar = 'waiting_window' THEN $7
               WHEN $2::varchar IN ('ready', 'queued') THEN waiting_window_attempts
               ELSE 0
             END,
             waiting_window_started_at = CASE
               WHEN $2::varchar = 'waiting_window' THEN CASE WHEN $12::boolean THEN $6::timestamptz ELSE COALESCE(waiting_window_started_at, $6::timestamptz) END
               WHEN $2::varchar = 'queued' THEN waiting_window_started_at
               ELSE NULL
             END,
             partial_recovery_attempts = CASE WHEN $2::varchar = 'partial' THEN $8 ELSE 0 END,
             partial_recovery_started_at = CASE WHEN $2::varchar = 'partial' THEN $9::timestamptz ELSE NULL END,
             partial_recovery_next_attempt_at = CASE WHEN $2::varchar = 'partial' THEN $10::timestamptz ELSE NULL END,
             partial_recovery_enabled = $11::boolean,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [id, status.status, JSON.stringify(snapshot), JSON.stringify(location), nextAttemptAt, now.toISOString(), nextWaitingWindowAttempts, partialRecoveryAttempts, partialRecoveryStartedAt, partialRecoveryNextAttemptAt, partialRecoveryEnabled, restartWaitingWindow],
      );
      // A targeted Guard replay can keep a queued row queued while it repairs
      // the qualification snapshot from the complete GHL history. Persist
      // the same repaired fields to lead_dealers too; otherwise the UI and
      // copy flow continue reading the stale pre-Guard values.
      if (preserveTargetedStatus) {
        await this.qualification.syncLeadDealer(runner, dealer, row.lead_id, snapshot, location, source);
      } else if (status.status === 'ready') {
        const duplicate = await findQueuedConversationDuplicate(runner, dealer.id, snapshot.real_name || contactName, snapshot.phone, id);
        if (!duplicate) {
          await this.qualification.syncLeadDealer(runner, dealer, row.lead_id, snapshot, location, source);
          await runner.query(`UPDATE conversations SET status = 'queued', next_attempt_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [id]);
          queuedPauseEvent = await this.queueService.createQueuedPauseEvent(runner, row.status, 'queued', {
            conversationId: row.id,
            ghlConversationId: row.ghl_conversation_id,
            contactId: row.ghl_contact_id,
            locationId: row.ghl_location_id,
            leadId: row.lead_id,
            source,
            emittedAt: now,
          });
        } else {
          await runner.query(`UPDATE conversations SET status = 'duplicate_ignored', next_attempt_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [id]);
        }
      }
      await runner.commitTransaction();
      if (queuedPauseEvent) await this.queueService.dispatchQueuedPauseEvent(queuedPauseEvent);
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      if (propagateErrors) throw error;
    } finally {
      await runner.release();
    }
  }

}
