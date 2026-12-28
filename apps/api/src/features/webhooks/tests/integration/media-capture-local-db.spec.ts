// @vitest-environment node
import 'reflect-metadata';
import { createServer, type Server } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { GhlGuardMessage } from '../../application/ghl-guard.client';
import { SafeExceptionFilter } from '../../../../common/filters/safe-exception.filter';

const databaseUrl = process.env.MEDIA_CAPTURE_DATABASE_URL;
const local = databaseUrl && /^postgres(?:ql)?:\/\/[^/]+@(127\.0\.0\.1|localhost):\d+\//.test(databaseUrl);
const runLocal = local ? describe : describe.skip;
const locationId = 'k9DePpsNBu9qWT1C6pW0';
const prefix = `qa-mp4-${Date.now()}`;
const secret = 'local-media-webhook-secret';

runLocal('Captionless MP4 through the real HTTP application and PostgreSQL', () => {
  let app: INestApplication | undefined;
  let provider: Server | undefined;
  let db: DataSource;
  let apiUrl = '';
  let providerUrl = '';
  let video: Buffer;
  const nativeMessages: GhlGuardMessage[] = [];
  const observations: unknown[] = [];

  beforeAll(async () => {
    video = readFileSync('apps/api/src/features/webhooks/tests/fixtures/silent-video.mp4');
    expect(video.subarray(4, 8).toString()).toBe('ftyp');
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('E2E_USE_DATABASE', 'true');
    vi.stubEnv('DATABASE_URL', databaseUrl!);
    vi.stubEnv('JWT_SECRET', 'local-media-capture-test-jwt-secret-000000');
    vi.stubEnv('GHL_WEBHOOK_SECRET', secret);
    vi.stubEnv('ADMIN_USERNAME', 'local-media-qa');
    vi.stubEnv('ADMIN_PASSWORD_HASH', '$argon2id$local-test-only');
    vi.stubEnv('GHL_PRIVATE_TOKEN_COUNTRY_CLUB', 'local-provider-test-token');
    vi.stubEnv('GHL_GUARD_ENABLED', 'false');
    vi.stubEnv('MONTHLY_REPORTS_ENABLED', 'false');
    provider = createServer((req, res) => {
      const url = new URL(req.url!, providerUrl);
      if (url.pathname === '/silent-video.mp4') {
        res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': video.length });
        res.end(video);
        return;
      }
      if (req.headers.authorization !== 'Bearer local-provider-test-token') { res.writeHead(401); res.end('{}'); return; }
      res.setHeader('Content-Type', 'application/json');
      if (url.pathname === '/conversations/search') {
        const message = nativeMessages.find((m) => m.contactId === url.searchParams.get('contactId'));
        res.end(JSON.stringify({ conversations: message ? [{ id: message.conversationId, locationId }] : [], total: message ? 1 : 0 }));
      } else if (url.pathname.startsWith('/conversations/messages/')) {
        res.end(JSON.stringify({ message: nativeMessages.find((m) => m.id === decodeURIComponent(url.pathname.split('/').at(-1)!)) }));
      } else {
        const conversationId = decodeURIComponent(url.pathname.split('/')[2] ?? '');
        res.end(JSON.stringify({ messages: { messages: nativeMessages.filter((m) => m.conversationId === conversationId), nextPage: false } }));
      }
    });
    await new Promise<void>((resolve) => provider!.listen(0, '127.0.0.1', resolve));
    providerUrl = `http://127.0.0.1:${(provider.address() as { port: number }).port}`;
    vi.stubEnv('GHL_API_BASE_URL', providerUrl);
    const { AppModule } = await import('../../../../app.module');
    app = await NestFactory.create(AppModule, { rawBody: true, logger: ['error', 'warn'], abortOnError: false });
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new SafeExceptionFilter());
    await app.listen(0, '127.0.0.1');
    apiUrl = await app.getUrl();
    db = app.get(DataSource);
  }, 120_000);

  afterAll(async () => {
    mkdirSync('output/qa', { recursive: true });
    writeFileSync('output/qa/captionless-mp4-local-validation.json', JSON.stringify({ environment: 'isolated local PostgreSQL; local HighLevel API fixture', video_bytes: video?.length, sha256: video ? createHash('sha256').update(video).digest('hex') : null, observations }, null, 2));
    await app?.close();
    if (provider) await new Promise<void>((resolve) => provider!.close(() => resolve()));
    vi.unstubAllEnvs();
  });

  function native(suffix: string) {
    const message = { id: `${prefix}-${suffix}-message`, conversationId: `${prefix}-${suffix}-conversation`, contactId: `${prefix}-${suffix}-contact`, locationId, dateAdded: new Date().toISOString(), body: '', direction: 'inbound', messageType: 'TYPE_WHATSAPP', attachments: [`${providerUrl}/silent-video.mp4`] };
    nativeMessages.push(message);
    return message;
  }
  async function capture(message: ReturnType<typeof native>, suffix: string, attachments: unknown, identity = false) {
    const body = { ...(suffix === 'synthetic' ? {} : { event_id: `${prefix}-${suffix}-event` }), contact_id: message.contactId, location: { id: locationId }, channel: 'whatsapp', contact_name: 'MP4 QA Fixture', ...(identity ? { ghl_message_id: message.id, ghl_conversation_id: message.conversationId } : {}), message: { type: 19, body: '' }, customData: { message_body: '', message_attachments: attachments }, occurred_at: new Date().toISOString() };
    const response = await fetch(`${apiUrl}/api/webhooks/ghl/customer-replied/country`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DealerADMIN-Webhook-Secret': secret }, body: JSON.stringify(body) });
    const result = await response.json();
    expect(response.status, JSON.stringify(result)).toBe(200);
    return result as { conversationId: string; status: string };
  }
  async function counts(id: string) {
    const [result] = await db.query(`SELECT (SELECT count(*)::int FROM conversation_messages WHERE conversation_id=$1) AS messages,(SELECT count(*)::int FROM conversation_attachments WHERE conversation_id=$1) AS attachments`, [id]);
    return result;
  }
  async function synchronize(message: ReturnType<typeof native>, conversationId: string) {
    vi.stubEnv('GHL_GUARD_ENABLED', 'true');
    try {
      const response = await fetch(`${apiUrl}/api/webhooks/ghl/conversations/run-guard?contact_ids=${encodeURIComponent(message.contactId)}`, { headers: { 'X-DealerADMIN-Webhook-Secret': secret } });
      const result = await response.json();
      expect(response.status, JSON.stringify(result)).toBe(200);
      expect(result.guard, JSON.stringify(result)).toMatchObject({ skipped: false, failed: 0 });
      expect(result.guard.fetched).toBeGreaterThanOrEqual(1);
      expect(await counts(conversationId)).toEqual({ messages: 1, attachments: 1 });
    } finally { vi.stubEnv('GHL_GUARD_ENABLED', 'false'); }
  }

  it('recovers an omitted MP4, accepts a retry, and keeps one copy after repeated synchronization', async () => {
    const message = native('recovered');
    const media = await fetch(`${providerUrl}/silent-video.mp4`);
    expect(media.headers.get('content-type')).toBe('video/mp4');
    expect(Buffer.from(await media.arrayBuffer())).toEqual(video);
    const first = await capture(message, 'recovered', '');
    expect(await counts(first.conversationId)).toEqual({ messages: 1, attachments: 1 });
    const before = await counts(first.conversationId);
    const retry = await capture(message, 'recovered', '');
    expect(retry.status).toBe('duplicate_ignored');
    await synchronize(message, first.conversationId);
    await synchronize(message, first.conversationId);
    const after = await counts(first.conversationId);
    expect(after).toEqual({ messages: 1, attachments: 1 });
    const [stored] = await db.query(`SELECT m.ghl_message_id,m.body,a.source_url,a.content_type FROM conversation_messages m JOIN conversation_attachments a ON a.conversation_message_id=m.id WHERE m.conversation_id=$1`, [first.conversationId]);
    expect(stored).toMatchObject({ ghl_message_id: message.id, body: '', source_url: `${providerUrl}/silent-video.mp4` });
    observations.push({ scenario: 'omitted attachment recovered by webhook', before, after, native_message_id: stored.ghl_message_id, http_status: 200, retry_status: retry.status });
  }, 30_000);

  it('saves an explicit video/mp4 with no text once and retains it after synchronization', async () => {
    const message = native('explicit');
    const first = await capture(message, 'explicit', [{ url: `${providerUrl}/silent-video.mp4`, content_type: 'video/mp4' }], true);
    const before = await counts(first.conversationId);
    await synchronize(message, first.conversationId);
    expect(await counts(first.conversationId)).toEqual({ messages: 1, attachments: 1 });
    observations.push({ scenario: 'explicit video/mp4, empty body', before, after: await counts(first.conversationId), http_status: 200 });
  }, 30_000);

  it('adopts a synthetic webhook identity when synchronization returns the native message', async () => {
    const message = native('synthetic');
    vi.stubEnv('GHL_PRIVATE_TOKEN_COUNTRY_CLUB', '');
    const first = await capture(message, 'synthetic', `${providerUrl}/silent-video.mp4`);
    vi.stubEnv('GHL_PRIVATE_TOKEN_COUNTRY_CLUB', 'local-provider-test-token');
    const before = await counts(first.conversationId);
    await synchronize(message, first.conversationId);
    await synchronize(message, first.conversationId);
    expect(await counts(first.conversationId)).toEqual({ messages: 1, attachments: 1 });
    const [stored] = await db.query('SELECT ghl_message_id FROM conversation_messages WHERE conversation_id=$1', [first.conversationId]);
    expect(stored.ghl_message_id).toBe(message.id);
    observations.push({ scenario: 'synthetic identity promoted during sync', before, after: await counts(first.conversationId), native_message_id: stored.ghl_message_id });
  }, 30_000);
});
