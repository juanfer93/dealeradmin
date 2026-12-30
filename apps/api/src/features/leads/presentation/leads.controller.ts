import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  Optional,
} from '@nestjs/common';
import type { Request } from 'express';
import { DataSource } from 'typeorm';
import { InjectDataSource } from '@nestjs/typeorm';
import { UpdateLeadSchema, type UpdateLeadDto } from '@dealeradmin/contracts';
import { AuthService } from '../../auth/application/auth.service';
import { copyTestLead, deleteTestLead, getTestManualLeads, isTestLeadDeleted, testDealers, testLead, smartMergeTestLead, easternsTestLead, updateTestLeadStatus, reassignTestLead, updateTestLead } from '../application/test-lead-store';
import { CopyLeadService } from '../application/copy-lead.service';
import { ConversationWebhookService } from '../../webhooks/application/conversation-webhook.service';
import { buildManualLeadMessage } from '../domain/manual-message-builder';
import { normalizeDownPayment } from '../domain/down-payment';
import { normalizePhone } from '../domain/phone-normalizer';
import { mergeMemory } from '../domain/collector-normalizer/qualification-memory';
import { findDealerLeadDuplicate } from '../domain/lead-duplicate';
import { metaWhatsappAttribution } from '../domain/meta-whatsapp-attribution';
import { purgeLeadForDealer } from '../application/lead-deletion';
import {
  BulkDeleteRequestDto,
  CopyLeadRequestDto,
  LeadStatusRequestDto,
  ReassignLeadRequestDto,
  UpdateLeadRequestDto,
} from './lead-request.dto';

type LeadStatus = 'pending' | 'sent' | 'wrote_again';

function conversationChannelKey(value: unknown): string {
  const channel = String(value ?? 'unknown').trim();
  if (/whats.?app/i.test(channel)) return 'whatsapp';
  if (/messenger|facebook/i.test(channel)) return 'messenger';
  return channel.toLowerCase() || 'unknown';
}

function parseConversationTime(value: unknown): number | null {
  if (!value) return null;
  const timestamp = new Date(String(value)).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

type EditLeadBody = UpdateLeadDto & { dealerId?: unknown };
type BulkDeleteItem = { leadId?: unknown; dealerId?: unknown };

@Controller('leads')
export class LeadsController {
  constructor(
    @Optional() @InjectDataSource() private readonly dataSource: DataSource | undefined,
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(CopyLeadService) private readonly copyLeadService: CopyLeadService,
    @Inject(ConversationWebhookService) private readonly conversationWebhookService: ConversationWebhookService,
  ) {}

  @Get()
  async list(
    @Req() request: Request,
    @Query('status') statusQuery?: string,
    @Query('dealerId') dealerId?: string,
    @Query('dealerIds') dealerIdsQuery?: string,
  ) {
    this.requireSession(request);
    const status = this.parseStatus(statusQuery);

    if (process.env.NODE_ENV === 'test' && process.env.E2E_USE_DATABASE !== 'true') {
      const selectedDealerIds = dealerIdsQuery?.split(',').filter(Boolean) ?? (dealerId ? [dealerId] : undefined);
      const matchesDealer = (leadDealerId: string) => !selectedDealerIds || selectedDealerIds.includes(leadDealerId);
      const manualLeads = getTestManualLeads().filter((lead) =>
        !isTestLeadDeleted(lead.id)
        && (status === 'wrote_again' ? lead.hasUnhandledReengagement && lead.status === 'pending' : status === lead.status)
        && matchesDealer(lead.dealerId),
      );
      const fixedLeads = [testLead, smartMergeTestLead, easternsTestLead].filter((lead) =>
        !isTestLeadDeleted(lead.id)
        && (status === 'wrote_again' ? lead.hasUnhandledReengagement && lead.status === 'pending' : status === lead.status)
        && matchesDealer(lead.dealerId),
      );
      const leads = [...fixedLeads, ...manualLeads];
      return { dealers: testDealers, leads, wroteAgainCount: [testLead, smartMergeTestLead, easternsTestLead, ...getTestManualLeads()].filter((lead) => !isTestLeadDeleted(lead.id) && lead.status === 'pending' && lead.hasUnhandledReengagement && matchesDealer(lead.dealerId)).length };
    }

    if (!this.dataSource) {
      throw new UnauthorizedException('Lead data is unavailable');
    }

    const selectedDealerIds = dealerIdsQuery?.split(',').filter(Boolean) ?? (dealerId ? [dealerId] : undefined);
    const dealerFilter = selectedDealerIds?.length ? 'AND d.id = ANY($2::uuid[])' : '';
    const params = selectedDealerIds?.length ? [status, selectedDealerIds] : [status];
    const leads = await this.dataSource.query(
      `SELECT
         ld.lead_id AS id,
         d.id AS "dealerId",
         d.name AS "dealerName",
         d.routing_config->>'assignment_mode' = 'manual' AS "manualAssignment",
         CONCAT_WS(' ', l.first_name, l.last_name) AS name,
         COALESCE(NULLIF(l.canonical_phone, ''), (
           SELECT NULLIF(c_phone.qualification_snapshot->>'phone', '')
           FROM conversations c_phone
           WHERE c_phone.lead_id = l.id
             AND NULLIF(c_phone.qualification_snapshot->>'phone', '') IS NOT NULL
           ORDER BY c_phone.last_message_at DESC NULLS LAST, c_phone.created_at DESC
           LIMIT 1
         )) AS phone,
         ld.vehicle_type AS "vehicleType",
         COALESCE(NULLIF(ld.down_payment, ''), latest_conversation.qualification_snapshot->>'down_payment') AS "downPayment",
         ld.identification,
         ld.bank_account AS "bankAccount",
         ld.documents,
         ld.purchase_timeline AS "purchaseTimeline",
         latest_conversation.qualification_snapshot->>'vehicle_category' AS "vehicleCategory",
         CASE WHEN d.name ILIKE 'Offlease%' THEN NULLIF(latest_conversation.qualification_snapshot->>'required_down_payment', '')::int ELSE NULL END AS "requiredDownPayment",
         CASE WHEN d.name ILIKE 'Offlease%' THEN NULLIF(latest_conversation.qualification_snapshot->>'down_payment_amount', '')::numeric ELSE NULL END AS "downPaymentAmount",
         CASE WHEN d.name ILIKE 'Offlease%' THEN latest_conversation.qualification_snapshot->>'previous_financing' ELSE NULL END AS "previousFinancing",
         CASE WHEN d.name ILIKE 'Offlease%' THEN
           CASE latest_conversation.qualification_snapshot->>'down_payment_sufficient'
             WHEN 'true' THEN true
             WHEN 'false' THEN false
             ELSE NULL
           END
         ELSE NULL END AS "downPaymentSufficient",
         latest_conversation.qualification_snapshot->'qualification_progress'->>'step' AS "qualificationStep",
         latest_conversation.qualification_snapshot->'qualification_progress'->>'language' AS "qualificationLanguage",
         ld.status,
         ld.reengagement_count AS "reengagementCount",
         ld.message_text AS "messageText",
         ld.created_at AS "createdAt",
         ld.routing_override AS "routingOverride",
         ld.routing_reason AS "routingReason"
       FROM lead_dealers ld
       INNER JOIN leads l ON l.id = ld.lead_id
       INNER JOIN dealers d ON d.id = COALESCE(ld.assigned_dealer_id, ld.dealer_id)
       LEFT JOIN LATERAL (
         SELECT c.qualification_snapshot
         FROM conversations c
         WHERE c.lead_id = ld.lead_id
         ORDER BY c.last_message_at DESC NULLS LAST, c.created_at DESC
         LIMIT 1
       ) latest_conversation ON true
       WHERE (
           ($1 = 'pending' AND ld.status = 'pending' AND NOT COALESCE(ld.has_unhandled_reengagement, false))
           OR ($1 = 'wrote_again' AND ld.status = 'pending' AND COALESCE(ld.has_unhandled_reengagement, false))
           OR ($1 = 'sent' AND ld.status = 'sent')
         )
         AND ($1 <> 'sent' OR ld.queue_archived_at IS NULL)
         AND ($1 <> 'pending' OR COALESCE(ld.routing_status, 'resolved') <> 'not_qualified')
         ${dealerFilter}
       ORDER BY ld.created_at ASC`,
      params,
    );

    const dealers = await this.dataSource.query(
      `SELECT
         d.id,
         d.code,
         d.name,
         d.routing_config->>'assignment_mode' = 'manual' AS "manualAssignment",
         COUNT(ld.lead_id) FILTER (WHERE ld.status = 'pending' AND COALESCE(ld.routing_status, 'resolved') <> 'not_qualified' AND NOT COALESCE(ld.has_unhandled_reengagement, false))::int AS "pendingCount"
       FROM dealers d
       LEFT JOIN lead_dealers ld ON COALESCE(ld.assigned_dealer_id, ld.dealer_id) = d.id
       WHERE d.active = true
       GROUP BY d.id, d.code, d.name
       ORDER BY d.name ASC`,
    );

    const countParams = selectedDealerIds?.length ? [selectedDealerIds] : [];
    const wroteAgainCountRows = await this.dataSource.query(
      `SELECT COUNT(*)::int AS count
       FROM lead_dealers ld
       INNER JOIN dealers d ON d.id = COALESCE(ld.assigned_dealer_id, ld.dealer_id)
       WHERE ld.status = 'pending'
         AND COALESCE(ld.has_unhandled_reengagement, false)
         AND d.active = true
         ${selectedDealerIds?.length ? 'AND d.id = ANY($1::uuid[])' : ''}`,
      countParams,
    ) as Array<{ count: number }>;

    const attributionByLead = new Map<string, { adId: string | null; clickId: string | null }>();
    const leadIds = [...new Set(leads.map((lead: { id: string }) => lead.id))];
    if (leadIds.length > 0) {
      const attributionRows = await this.dataSource.query(
        `SELECT c.lead_id AS "leadId", cm.raw_payload AS "rawPayload"
         FROM conversations c
         JOIN LATERAL (
           SELECT raw_payload
           FROM conversation_messages
           WHERE conversation_id = c.id AND direction = 'inbound'
           ORDER BY occurred_at ASC
           LIMIT 12
         ) cm ON true
         WHERE c.lead_id = ANY($1::uuid[]) AND LOWER(c.channel) LIKE '%whatsapp%'`,
        [leadIds],
      ) as Array<{ leadId: string; rawPayload: unknown }>;
      for (const row of attributionRows) {
        const attribution = metaWhatsappAttribution(row.rawPayload);
        if (!attribution) continue;
        const prior = attributionByLead.get(row.leadId);
        attributionByLead.set(row.leadId, {
          adId: prior?.adId || attribution.adId,
          clickId: prior?.clickId || attribution.clickId,
        });
      }
    }
    return {
      dealers,
      leads: leads.map((lead: { id: string }) => ({
        ...lead,
        origin: attributionByLead.has(lead.id) ? 'meta_whatsapp_ad' : 'unconfirmed',
        metaAdId: attributionByLead.get(lead.id)?.adId ?? null,
        metaClickId: attributionByLead.get(lead.id)?.clickId ?? null,
      })),
      wroteAgainCount: Number(wroteAgainCountRows[0]?.count ?? 0),
    };
  }

  @Get(':id/conversation')
  async conversation(
    @Req() request: Request,
    @Param('id') leadId: string,
    @Query('dealerId') dealerId?: string,
  ) {
    this.requireSession(request);
    if (!dealerId) throw new BadRequestException('Dealer is required to view conversations');
    if (!this.dataSource) throw new UnauthorizedException('Conversation data is unavailable');

    const rows = await this.dataSource.query(
      `SELECT c.id AS "conversationId", c.channel, c.status AS "conversationStatus",
              c.first_message_at AS "firstMessageAt", c.last_message_at AS "lastMessageAt",
              c.history_pruned_before AS "historyPrunedBefore",
              m.id AS "messageId", m.direction, m.body, m.occurred_at AS "occurredAt",
              m.ghl_message_id AS "ghlMessageId",
              (m.raw_payload ? 'dealeradmin_guard') AS "fromGuard"
       FROM conversations c
       INNER JOIN lead_dealers ld ON ld.lead_id = c.lead_id
         AND COALESCE(ld.assigned_dealer_id, ld.dealer_id) = $2
       LEFT JOIN conversation_messages m ON m.conversation_id = c.id AND m.history_redacted_at IS NULL
       WHERE c.lead_id = $1
       ORDER BY c.last_message_at DESC NULLS LAST, c.created_at DESC,
                m.occurred_at ASC NULLS LAST, m.created_at ASC NULLS LAST`,
      [leadId, dealerId],
    ) as Array<Record<string, unknown>>;

    type TranscriptMessage = { id: string; ghlMessageId: string | null; direction: string; body: string; occurredAt: string | null; fromGuard: boolean };
    const conversations = new Map<string, {
      id: string; channel: string; status: string; firstMessageAt: string | null;
      lastMessageAt: string | null;
      messages: TranscriptMessage[];
      historyPrunedBefore: string | null;
      latestConversationAt: number;
    }>();
    for (const row of rows) {
      const channel = conversationChannelKey(row.channel);
      let conversation = conversations.get(channel);
      const rowLastMessageAt = row.lastMessageAt ? String(row.lastMessageAt) : null;
      const rowLastMessageTime = parseConversationTime(rowLastMessageAt) ?? 0;
      if (!conversation) {
        conversation = {
          id: channel, channel,
          status: String(row.conversationStatus ?? 'unknown'),
          firstMessageAt: row.firstMessageAt ? String(row.firstMessageAt) : null,
          lastMessageAt: rowLastMessageAt, messages: [], latestConversationAt: rowLastMessageTime,
          historyPrunedBefore: row.historyPrunedBefore ? String(row.historyPrunedBefore) : null,
        };
        conversations.set(channel, conversation);
      } else {
        if (row.historyPrunedBefore && (!conversation.historyPrunedBefore || new Date(String(row.historyPrunedBefore)).getTime()>new Date(conversation.historyPrunedBefore).getTime())) conversation.historyPrunedBefore=String(row.historyPrunedBefore);
        const rowFirstMessageAt = row.firstMessageAt ? String(row.firstMessageAt) : null;
        const currentFirstMessageTime = parseConversationTime(conversation.firstMessageAt) ?? Number.POSITIVE_INFINITY;
        const rowFirstMessageTime = parseConversationTime(rowFirstMessageAt) ?? Number.POSITIVE_INFINITY;
        if (rowFirstMessageTime < currentFirstMessageTime) conversation.firstMessageAt = rowFirstMessageAt;
        if (rowLastMessageTime > conversation.latestConversationAt) {
          conversation.latestConversationAt = rowLastMessageTime;
          conversation.lastMessageAt = rowLastMessageAt;
          conversation.status = String(row.conversationStatus ?? 'unknown');
        }
      }
      if (row.messageId) conversation.messages.push({
        id: String(row.messageId), ghlMessageId: row.ghlMessageId ? String(row.ghlMessageId) : null,
        direction: String(row.direction ?? 'inbound'),
        body: String(row.body ?? ''), occurredAt: row.occurredAt ? String(row.occurredAt) : null,
        fromGuard: Boolean(row.fromGuard),
      });
    }
    const result = [...conversations.values()].map((conversation) => {
      const seenGuardIds = new Set<string>();
      const guardMessages = conversation.messages.filter((message) => {
        if (!message.fromGuard || !message.ghlMessageId) return false;
        if (seenGuardIds.has(message.ghlMessageId)) return false;
        seenGuardIds.add(message.ghlMessageId);
        return message.direction === 'inbound' && Boolean(message.body.trim());
      });
      const uniqueMessages = conversation.messages.filter((message) => {
        if (!message.fromGuard || !message.ghlMessageId) return true;
        return conversation.messages.find((candidate) => candidate.fromGuard && candidate.ghlMessageId === message.ghlMessageId)?.id === message.id;
      });
      const messages = uniqueMessages
        .filter((message) => message.fromGuard || !guardMessages.some((guardMessage) => {
          if (message.direction !== 'inbound' || message.body.trim().toLocaleLowerCase() !== guardMessage.body.trim().toLocaleLowerCase()) return false;
          const messageTime = parseConversationTime(message.occurredAt);
          const guardTime = parseConversationTime(guardMessage.occurredAt);
          return messageTime !== null && guardTime !== null && Math.abs(messageTime - guardTime) <= 60_000;
        }))
        .sort((left, right) => (parseConversationTime(left.occurredAt) ?? 0) - (parseConversationTime(right.occurredAt) ?? 0))
        .map(({ id, direction, body, occurredAt }) => ({ id, direction, body, occurredAt }));
      return {
        id: conversation.id, channel: conversation.channel, status: conversation.status,
        firstMessageAt: conversation.firstMessageAt, lastMessageAt: conversation.lastMessageAt, messages,
        ...(conversation.historyPrunedBefore ? { historyPrunedBefore: conversation.historyPrunedBefore } : {}),
      };
    });
    return { conversations: result };
  }

  @Patch(':id/status')
  async updateStatus(
    @Req() request: Request,
    @Param('id') leadId: string,
    @Body() body: LeadStatusRequestDto,
  ) {
    this.requireSession(request);
    if (body.status !== 'sent') {
      throw new BadRequestException('Only the sent status is supported by the operator queue');
    }
    if (typeof body.dealerId !== 'string' || !body.dealerId) {
      throw new BadRequestException('Dealer is required to update the lead relationship');
    }

    if (process.env.NODE_ENV === 'test' && process.env.E2E_USE_DATABASE !== 'true') {
      updateTestLeadStatus(leadId, 'sent');
      return { success: true };
    }

    if (!this.dataSource) {
      throw new UnauthorizedException('Lead data is unavailable');
    }

    const result = await this.dataSource.query(
      `UPDATE lead_dealers
       SET status = 'sent', has_unhandled_reengagement = false, sent_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE lead_id = $1 AND COALESCE(assigned_dealer_id, dealer_id) = $2 AND status = 'pending'`,
      [leadId, body.dealerId],
    );
    if (result.length === 0) {
      throw new BadRequestException('Lead not found or already sent');
    }
    await this.conversationWebhookService.queueLeadForBotSilence(leadId);
    return { success: true };
  }

  @Patch(':id')
  async updateLead(
    @Req() request: Request,
    @Param('id') leadId: string,
    @Body() body: UpdateLeadRequestDto,
  ) {
    this.requireSession(request);
    const input = (typeof body === 'object' && body !== null ? body : {}) as Partial<EditLeadBody>;
    if (typeof input.dealerId !== 'string' || !input.dealerId) {
      throw new BadRequestException('Dealer is required to edit the lead');
    }
    const parsed = UpdateLeadSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ message: 'Datos del lead inválidos', issues: parsed.error.issues });
    }

    const name = parsed.data.name.trim();
    let canonicalPhone: string;
    try {
      canonicalPhone = normalizePhone(parsed.data.phone);
    } catch {
      throw new BadRequestException('El teléfono no tiene un formato válido');
    }
    const messageText = buildManualLeadMessage(name, canonicalPhone, parsed.data);

    if (process.env.NODE_ENV === 'test' && process.env.E2E_USE_DATABASE !== 'true') {
      const result = updateTestLead(leadId, input.dealerId, parsed.data);
      if (!result.ok) {
        if (result.reason === 'duplicate') {
          throw new ConflictException('No se puede guardar: ya existe un lead con el mismo nombre y teléfono en este dealer.');
        }
        throw new BadRequestException('Lead no encontrado en el dealer seleccionado');
      }
      return { success: true, lead: result.lead };
    }

    if (!this.dataSource) throw new UnauthorizedException('Lead data is unavailable');
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const duplicate = await findDealerLeadDuplicate(queryRunner, input.dealerId, name, canonicalPhone, leadId);
      if (duplicate) {
        throw new ConflictException('No se puede guardar: ya existe un lead con el mismo nombre y teléfono en este dealer.');
      }

      const names = name.split(/\s+/).filter(Boolean);
      const updatedLeads = await queryRunner.query(
        `UPDATE leads
         SET canonical_phone = $1,
             first_name = $2,
             last_name = $3,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $4
           AND EXISTS (
             SELECT 1 FROM lead_dealers
             WHERE lead_id = $4
               AND COALESCE(assigned_dealer_id, dealer_id) = $5
           )
         RETURNING id`,
        [canonicalPhone, names[0] ?? 'Lead', names.slice(1).join(' '), leadId, input.dealerId],
      ) as Array<{ id: string }>;
      if (updatedLeads.length === 0) throw new BadRequestException('Lead no encontrado en el dealer seleccionado');

      const updatedRelationships = await queryRunner.query(
        `UPDATE lead_dealers
         SET vehicle_type = $1,
             down_payment = $2,
             purchase_timeline = $3,
             documents = $4,
             identification = $5,
             bank_account = $6,
             message_text = $7,
             updated_at = CURRENT_TIMESTAMP
         WHERE lead_id = $8
           AND COALESCE(assigned_dealer_id, dealer_id) = $9
         RETURNING lead_id`,
        [
          parsed.data.vehicle_type.trim(),
          normalizeDownPayment(parsed.data.down_payment),
          parsed.data.purchase_timeline.trim(),
          parsed.data.documents.trim(),
          parsed.data.identification.trim(),
          parsed.data.bank_account.trim(),
          messageText,
          leadId,
          input.dealerId,
        ],
      ) as Array<{ lead_id: string }>;
      if (updatedRelationships.length === 0) throw new BadRequestException('Lead no encontrado en el dealer seleccionado');

      const manualOverrides = {
        real_name: true,
        phone: true,
        vehicle_type: true,
        down_payment: true,
        purchase_timeline: true,
        documents: true,
        identification: true,
        bank_account: true,
      } as const;
      const manualDownPayment = normalizeDownPayment(parsed.data.down_payment);
      const manualVehicleType = parsed.data.vehicle_type.trim();
      const manualTimeline = parsed.data.purchase_timeline.trim();
      const manualDocuments = parsed.data.documents.trim();
      const manualIdentification = parsed.data.identification.trim();
      const manualBankAccount = parsed.data.bank_account.trim();
      const manualMemory = mergeMemory('', {
        real_name: name,
        vehicle: manualVehicleType,
        'down payment': manualDownPayment,
        timeline: manualTimeline,
        documents: manualDocuments,
        identification: manualIdentification,
        bank_account: manualBankAccount,
      });
      await queryRunner.query(
        `UPDATE conversations
         SET qualification_snapshot = COALESCE(qualification_snapshot, '{}'::jsonb) || jsonb_build_object(
               'real_name', $2::text,
               'phone', $3::text,
               'vehicle_type', $4::text,
               'down_payment', $5::text,
               'purchase_timeline', $6::text,
               'documents', $7::text,
               'identification', $8::text,
               'bank_account', $9::text,
               'qualification_memory', $10::text,
               'manual_overrides', COALESCE(qualification_snapshot->'manual_overrides', '{}'::jsonb) || $11::jsonb
             ),
             updated_at = CURRENT_TIMESTAMP
         WHERE lead_id = $1`,
        [leadId, name, canonicalPhone, manualVehicleType, manualDownPayment, manualTimeline, manualDocuments, manualIdentification, manualBankAccount, manualMemory, JSON.stringify(manualOverrides)],
      );

      const rows = await queryRunner.query(
        `SELECT
           ld.lead_id AS id,
           d.id AS "dealerId",
           d.name AS "dealerName",
           CONCAT_WS(' ', l.first_name, l.last_name) AS name,
           COALESCE(NULLIF(l.canonical_phone, ''), (
             SELECT NULLIF(c_phone.qualification_snapshot->>'phone', '')
             FROM conversations c_phone
             WHERE c_phone.lead_id = l.id
               AND NULLIF(c_phone.qualification_snapshot->>'phone', '') IS NOT NULL
             ORDER BY c_phone.last_message_at DESC NULLS LAST, c_phone.created_at DESC
             LIMIT 1
           )) AS phone,
           ld.vehicle_type AS "vehicleType",
           ld.down_payment AS "downPayment",
           ld.identification,
           ld.bank_account AS "bankAccount",
           ld.documents,
           ld.purchase_timeline AS "purchaseTimeline",
           ld.status,
           ld.message_text AS "messageText",
           ld.created_at AS "createdAt",
           ld.routing_override AS "routingOverride",
           ld.routing_reason AS "routingReason"
         FROM lead_dealers ld
         INNER JOIN leads l ON l.id = ld.lead_id
         INNER JOIN dealers d ON d.id = COALESCE(ld.assigned_dealer_id, ld.dealer_id)
         WHERE ld.lead_id = $1
           AND COALESCE(ld.assigned_dealer_id, ld.dealer_id) = $2
         LIMIT 1`,
        [leadId, input.dealerId],
      );

      await queryRunner.commitTransaction();
      return { success: true, lead: rows[0] };
    } catch (error) {
      if (queryRunner.isTransactionActive) await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  @Delete('purge')
  async purgeSelected(
    @Req() request: Request,
    @Body() body: BulkDeleteRequestDto,
  ) {
    this.requireSession(request);
    if (!Array.isArray(body.items) || body.items.length === 0) {
      throw new BadRequestException('Selecciona al menos un lead para eliminar');
    }
    if (body.items.length > 500) {
      throw new BadRequestException('No se pueden eliminar más de 500 leads a la vez');
    }

    const items = body.items.map((item) => {
      const candidate = (item && typeof item === 'object' ? item : {}) as BulkDeleteItem;
      if (typeof candidate.leadId !== 'string' || !candidate.leadId.trim() || typeof candidate.dealerId !== 'string' || !candidate.dealerId.trim()) {
        throw new BadRequestException('Cada lead seleccionado debe incluir leadId y dealerId');
      }
      return { leadId: candidate.leadId.trim(), dealerId: candidate.dealerId.trim() };
    });
    const uniqueItems = Array.from(new Map(items.map((item) => [`${item.leadId}:${item.dealerId}`, item])).values());

    if (process.env.NODE_ENV === 'test' && process.env.E2E_USE_DATABASE !== 'true') {
      let deletedLeadCount = 0;
      let deletedRelationshipCount = 0;
      for (const item of uniqueItems) {
        const result = deleteTestLead(item.leadId, item.dealerId);
        if (!result.ok) throw new BadRequestException('Lead no encontrado o dealer inválido');
        if (result.deletedLead) deletedLeadCount += 1;
        if (result.deletedRelationship) deletedRelationshipCount += 1;
      }
      return { success: true, requestedCount: uniqueItems.length, deletedLeadCount, deletedRelationshipCount, deletedConversationCount: 0, suppressedCount: 0 };
    }

    if (!this.dataSource) throw new UnauthorizedException('Lead data is unavailable');

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      let deletedLeadCount = 0;
      let deletedRelationshipCount = 0;
      let deletedConversationCount = 0;
      let suppressedCount = 0;
      for (const item of uniqueItems) {
        const result = await purgeLeadForDealer(queryRunner, item.leadId, item.dealerId);
        if (result.deletedLead) deletedLeadCount += 1;
        if (result.deletedRelationship) deletedRelationshipCount += 1;
        deletedConversationCount += result.deletedConversationCount;
        if (result.suppressed) suppressedCount += 1;
      }
      await queryRunner.commitTransaction();
      return { success: true, requestedCount: uniqueItems.length, deletedLeadCount, deletedRelationshipCount, deletedConversationCount, suppressedCount };
    } catch (error) {
      if (queryRunner.isTransactionActive) await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  @Delete()
  async deleteSelected(
    @Req() request: Request,
    @Body() body: BulkDeleteRequestDto,
  ) {
    this.requireSession(request);
    if (!Array.isArray(body.items) || body.items.length === 0) {
      throw new BadRequestException('Selecciona al menos un lead para eliminar');
    }
    if (body.items.length > 500) {
      throw new BadRequestException('No se pueden eliminar más de 500 leads a la vez');
    }

    const items = body.items.map((item) => {
      const candidate = (item && typeof item === 'object' ? item : {}) as BulkDeleteItem;
      if (typeof candidate.leadId !== 'string' || !candidate.leadId.trim() || typeof candidate.dealerId !== 'string' || !candidate.dealerId.trim()) {
        throw new BadRequestException('Cada lead seleccionado debe incluir leadId y dealerId');
      }
      return { leadId: candidate.leadId.trim(), dealerId: candidate.dealerId.trim() };
    });
    const uniqueItems = Array.from(new Map(items.map((item) => [`${item.leadId}:${item.dealerId}`, item])).values());

    if (process.env.NODE_ENV === 'test' && process.env.E2E_USE_DATABASE !== 'true') {
      let deletedLeadCount = 0;
      let deletedRelationshipCount = 0;
      for (const item of uniqueItems) {
        const result = deleteTestLead(item.leadId, item.dealerId);
        if (!result.ok) throw new BadRequestException('Lead no encontrado o dealer inválido');
        if (result.deletedLead) deletedLeadCount += 1;
        if (result.deletedRelationship) deletedRelationshipCount += 1;
      }
      return { success: true, requestedCount: uniqueItems.length, deletedLeadCount, deletedRelationshipCount };
    }

    if (!this.dataSource) {
      throw new UnauthorizedException('Lead data is unavailable');
    }

    const leadIds = [...new Set(uniqueItems.map((item) => item.leadId))];
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      await queryRunner.query(
        `SELECT id
         FROM leads
         WHERE id = ANY($1::uuid[])
         FOR UPDATE`,
        [leadIds],
      );

      let deletedRelationshipCount = 0;
      for (const item of uniqueItems) {
        const deletedRelationships = await queryRunner.query(
          `DELETE FROM lead_dealers
           WHERE lead_id = $1
             AND COALESCE(assigned_dealer_id, dealer_id) = $2
           RETURNING lead_id`,
          [item.leadId, item.dealerId],
        ) as Array<{ lead_id: string }>;
        deletedRelationshipCount += deletedRelationships.length;
      }

      await queryRunner.commitTransaction();
      return {
        success: true,
        requestedCount: uniqueItems.length,
        // Removal is relationship-scoped. Keep the lead and its conversation
        // as durable audit history, but remove sent rows from the dashboard
        // when an administrator explicitly deletes them.
        deletedLeadCount: 0,
        deletedRelationshipCount,
      };
    } catch (error) {
      if (queryRunner.isTransactionActive) await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  @Delete(':id/purge')
  async purge(
    @Req() request: Request,
    @Param('id') leadId: string,
    @Query('dealerId') dealerIdQuery?: string,
  ) {
    this.requireSession(request);
    if (!dealerIdQuery) throw new BadRequestException('Dealer is required to permanently delete the lead');

    if (process.env.NODE_ENV === 'test' && process.env.E2E_USE_DATABASE !== 'true') {
      const result = deleteTestLead(leadId, dealerIdQuery);
      if (!result.ok) throw new BadRequestException('Lead not found or cannot be deleted');
      return { success: true, ...result, deletedConversationCount: 0, suppressed: false };
    }

    if (!this.dataSource) throw new UnauthorizedException('Lead data is unavailable');

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      const result = await purgeLeadForDealer(queryRunner, leadId, dealerIdQuery);
      await queryRunner.commitTransaction();
      return { success: true, ...result };
    } catch (error) {
      if (queryRunner.isTransactionActive) await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  @Delete(':id')
  async delete(
    @Req() request: Request,
    @Param('id') leadId: string,
    @Query('dealerId') dealerIdQuery?: string,
  ) {
    this.requireSession(request);
    if (!dealerIdQuery) {
      throw new BadRequestException('Dealer is required to delete the lead relationship');
    }

    if (process.env.NODE_ENV === 'test' && process.env.E2E_USE_DATABASE !== 'true') {
      const result = deleteTestLead(leadId, dealerIdQuery);
      if (!result.ok) {
        throw new BadRequestException('Lead not found or cannot be deleted');
      }
      return { success: true, ...result };
    }

    if (!this.dataSource) {
      throw new UnauthorizedException('Lead data is unavailable');
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const existingLeads = await queryRunner.query(
        `SELECT id
         FROM leads
         WHERE id = $1
         FOR UPDATE`,
        [leadId],
      ) as Array<{ id: string }>;
      if (existingLeads.length === 0) {
        await queryRunner.commitTransaction();
        return { success: true, deletedLead: false, deletedRelationship: false };
      }

      const deletedRelationships = await queryRunner.query(
        `DELETE FROM lead_dealers
         WHERE lead_id = $1
           AND COALESCE(assigned_dealer_id, dealer_id) = $2
         RETURNING lead_id`,
        [leadId, dealerIdQuery],
      ) as Array<{ lead_id: string }>;
      if (deletedRelationships.length === 0) {
        await queryRunner.commitTransaction();
        return { success: true, deletedLead: false, deletedRelationship: false };
      }
      await queryRunner.commitTransaction();
      // Removal is relationship-scoped. Never remove the lead or its
      // conversation: webhook evidence remains available for recovery.
      return { success: true, deletedLead: false, deletedRelationship: deletedRelationships.length > 0 };
    } catch (error) {
      if (queryRunner.isTransactionActive) await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  @Patch(':id/reassign')
  async reassign(
    @Req() request: Request,
    @Param('id') leadId: string,
    @Body() body: ReassignLeadRequestDto,
  ) {
    this.requireSession(request);
    if (typeof body.currentDealerId !== 'string' || typeof body.targetDealerId !== 'string' || !body.currentDealerId || !body.targetDealerId) {
      throw new BadRequestException('Current and target dealers are required');
    }
    if (body.currentDealerId === body.targetDealerId) {
      throw new BadRequestException('The target dealer must be different');
    }
    if (process.env.NODE_ENV === 'test' && process.env.E2E_USE_DATABASE !== 'true') {
      if (!reassignTestLead(leadId, body.currentDealerId, body.targetDealerId)) {
        throw new BadRequestException('Lead not found or cannot be reassigned');
      }
      return { success: true, message: 'Lead reasignado exitosamente.' };
    }

    if (!this.dataSource) throw new UnauthorizedException('Lead data is unavailable');
    const dealers = await this.dataSource.query(
      `SELECT id, name, routing_config->>'assignment_mode' AS assignment_mode
       FROM dealers
       WHERE id = ANY($1::uuid[]) AND active = true`,
      [[body.currentDealerId, body.targetDealerId]],
    ) as Array<{ id: string; name: string; assignment_mode: string | null }>;
    if (dealers.length !== 2) throw new BadRequestException('The source or target dealer is not available');
    const currentDealer = dealers.find((dealer) => dealer.id === body.currentDealerId)!;
    const targetDealer = dealers.find((dealer) => dealer.id === body.targetDealerId)!;
    if (currentDealer.assignment_mode !== 'manual') throw new BadRequestException('Only paused dealer leads can be reassigned from this queue');
    if (targetDealer.assignment_mode === 'manual') throw new BadRequestException('The target dealer is paused');
    const result = await this.dataSource.query(
      `UPDATE lead_dealers
       SET assigned_dealer_id = $1,
           routing_override = true,
           routing_reason = $2,
           routing_status = 'manual_override',
           updated_at = CURRENT_TIMESTAMP
       WHERE lead_id = $3
         AND COALESCE(assigned_dealer_id, dealer_id) = $4
         AND status = 'pending'
       RETURNING lead_id`,
      [body.targetDealerId, `Manual override: ${currentDealer.name} -> ${targetDealer.name}`, leadId, body.currentDealerId],
    );
    if (result.length === 0) throw new BadRequestException('Lead not found or cannot be reassigned');
    return { success: true, message: 'Lead reasignado exitosamente.' };
  }

  @Post(':id/copy')
  async copy(
    @Req() request: Request,
    @Param('id') leadId: string,
    @Body() body: CopyLeadRequestDto,
  ) {
    this.requireSession(request);
    if (typeof body.sourceDealerId !== 'string' || typeof body.targetDealerId !== 'string' || !body.sourceDealerId || !body.targetDealerId) {
      throw new BadRequestException('El dealer origen y el dealer destino son obligatorios');
    }
    if (body.sourceDealerId === body.targetDealerId) {
      throw new BadRequestException('El dealer destino debe ser diferente al dealer origen');
    }

    if (process.env.NODE_ENV === 'test' && process.env.E2E_USE_DATABASE !== 'true') {
      const result = copyTestLead(leadId, body.sourceDealerId, body.targetDealerId);
      if (!result.ok) {
        if (result.reason === 'duplicate') {
          throw new ConflictException('No se puede copiar: ya existe un lead con el mismo nombre y teléfono en el dealer destino.');
        }
        throw new BadRequestException('Lead origen no encontrado o dealer destino inválido');
      }
      return { success: true, leadId, sourceDealerId: body.sourceDealerId, targetDealerId: body.targetDealerId };
    }

    return this.copyLeadService.execute(leadId, {
      sourceDealerId: body.sourceDealerId,
      targetDealerId: body.targetDealerId,
    });
  }

  private parseStatus(status?: string): LeadStatus {
    if (!status || status === 'pending') return 'pending';
    if (status === 'sent') return 'sent';
    if (status === 'wrote_again') return 'wrote_again';
    throw new BadRequestException('Status must be pending, sent, or wrote_again');
  }

  private requireSession(request: Request): void {
    if (!this.authService.verifySession(request.cookies?.dealeradmin_session)) {
      throw new UnauthorizedException('Authentication required');
    }
  }
}
