// @vitest-environment node
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ArlingtonWoodbridgeVentasDealer1710000063000 } from '../../../../database/migrations/1710000063000-ArlingtonWoodbridgeVentasDealer';
import { SafeExceptionFilter } from '../../../../common/filters/safe-exception.filter';

const databaseUrl = process.env.ARLINGTON_VENTAS_DATABASE_URL;
const local = databaseUrl && /^postgres(?:ql)?:\/\/[^/]+@(127\.0\.0\.1|localhost):\d+\//.test(databaseUrl);
const runLocal = local ? describe : describe.skip;
const locationId = 'FYDadNYsyorrukI7BJNR';
const originalLocationId = '9v8zH9Y5eLiiJwZTZDci';
const prefix = `qa-ventas-${Date.now()}`;
const secret = 'local-arlington-ventas-webhook-secret';

runLocal('Arlington sales through HTTP and isolated PostgreSQL', () => {
  let app: INestApplication | undefined;
  let db: DataSource;
  let apiUrl: string;

  beforeAll(async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('E2E_USE_DATABASE', 'true');
    vi.stubEnv('DATABASE_URL', databaseUrl!);
    vi.stubEnv('JWT_SECRET', 'local-arlington-ventas-jwt-secret-000000');
    vi.stubEnv('GHL_WEBHOOK_SECRET', secret);
    vi.stubEnv('ADMIN_USERNAME', 'local-ventas-qa');
    vi.stubEnv('ADMIN_PASSWORD_HASH', '$argon2id$local-test-only');
    vi.stubEnv('GHL_GUARD_ENABLED', 'false');
    vi.stubEnv('MONTHLY_REPORTS_ENABLED', 'false');
    const { AppModule } = await import('../../../../app.module');
    app = await NestFactory.create(AppModule, { rawBody: true, logger: ['error', 'warn'], abortOnError: false });
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new SafeExceptionFilter());
    await app.listen(0, '127.0.0.1');
    apiUrl = await app.getUrl();
    db = app.get(DataSource);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  async function post(source: string, body: object, authenticated = true) {
    const response = await fetch(`${apiUrl}/api/webhooks/ghl/customer-replied/${source}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(authenticated ? { 'X-DealerADMIN-Webhook-Secret': secret } : {}) },
      body: JSON.stringify(body),
    });
    return { http: response.status, result: await response.json() };
  }

  function payload(suffix: string, location = locationId) {
    return {
      event_id: `${prefix}-${suffix}`, contact_id: `${prefix}-${suffix}-contact`,
      ghl_conversation_id: `${prefix}-${suffix}-conversation`, ghl_message_id: `${prefix}-${suffix}-message`,
      location: { id: location }, channel: 'messenger', contact_name: 'Cliente Ventas QA',
      message: { type: 11, body: 'Busco una SUV', meta: { fb: { pageId: '115052938251843' } } },
      customData: { message_body: 'Busco una SUV', channel: 'messenger' },
    };
  }

  it('reapplying the migration retains two distinct dealer rows and leaves the original unchanged', async () => {
    const [before] = await db.query('SELECT * FROM dealers WHERE ghl_location_id=$1', [originalLocationId]);
    const runner = db.createQueryRunner();
    await runner.connect();
    try { await new ArlingtonWoodbridgeVentasDealer1710000063000().up(runner); }
    finally { await runner.release(); }
    const [after] = await db.query('SELECT * FROM dealers WHERE ghl_location_id=$1', [originalLocationId]);
    expect(after).toEqual(before);
    const rows = await db.query('SELECT id,code,name,active FROM dealers WHERE ghl_location_id=$1', [locationId]);
    expect(rows).toEqual([{ id: 'a5555555-5555-4555-8555-555555555555', code: 'ARL-VENTAS', name: 'Arlington Woodbridge ventas', active: true }]);
    expect(rows[0].id).not.toBe(before.id);
  });

  it('stores the returning sales page only under the new dealer and deduplicates retries', async () => {
    const body = payload('capture');
    const first = await post('arlington-ventas', body);
    expect(first.http, JSON.stringify(first.result)).toBe(200);
    expect(first.result).toMatchObject({ accepted: true, source: 'arlington-ventas', status: 'processed' });
    const retry = await post('arlington-ventas', body);
    expect(retry.result.status).toBe('duplicate_ignored');
    const rows = await db.query(`SELECT c.ghl_location_id,d.code,count(m.id)::int AS messages
      FROM conversations c JOIN dealers d ON d.ghl_location_id=c.ghl_location_id
      JOIN conversation_messages m ON m.conversation_id=c.id
      WHERE c.ghl_contact_id=$1 GROUP BY c.ghl_location_id,d.code`, [body.contact_id]);
    expect(rows).toEqual([{ ghl_location_id: locationId, code: 'ARL-VENTAS', messages: 1 }]);
    const [snapshot] = await db.query("SELECT qualification_snapshot->>'assigned_dealer_id' AS dealer_id FROM conversations WHERE ghl_contact_id=$1", [body.contact_id]);
    expect(snapshot.dealer_id).toBe('a5555555-5555-4555-8555-555555555555');
    const assignments = await db.query('SELECT d.code FROM lead_dealers ld JOIN dealers d ON d.id=ld.dealer_id JOIN leads l ON l.id=ld.lead_id WHERE l.ghl_contact_id=$1', [body.contact_id]);
    expect(assignments.every((row: { code: string }) => row.code === 'ARL-VENTAS')).toBe(true);
  });

  it('rejects a cross-location payload and an unauthenticated capture without creating conversations', async () => {
    const wrong = payload('wrong', originalLocationId);
    expect((await post('arlington-ventas', wrong)).http).toBe(422);
    const unsigned = payload('unsigned');
    expect((await post('arlington-ventas', unsigned, false)).http).toBe(401);
    const [count] = await db.query('SELECT count(*)::int AS n FROM conversations WHERE ghl_contact_id=ANY($1::text[])', [[wrong.contact_id, unsigned.contact_id]]);
    expect(count.n).toBe(0);
  });
});
