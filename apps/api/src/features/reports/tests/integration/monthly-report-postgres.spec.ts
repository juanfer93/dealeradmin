// @vitest-environment node
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import * as ExcelJS from 'exceljs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { InitialSchema1710000000000 } from '../../../../database/migrations/1710000000000-InitialSchema';
import { ReportExportHistory1710000005000 } from '../../../../database/migrations/1710000005000-ReportExportHistory';
import { MonthlyReportDeliveries1710000024000 } from '../../../../database/migrations/1710000024000-MonthlyReportDeliveries';
import { ExportReportService } from '../../application/export-report.service';
import { MonthlyReportService } from '../../application/monthly-report.service';
import type { ReportMail } from '../../application/monthly-report.mailer';

const databaseUrl = process.env.MONTHLY_REPORT_TEST_DATABASE_URL;
const schema = `monthly_report_qa_${randomUUID().replaceAll('-', '')}`;

describe.skipIf(!databaseUrl)('monthly report with the real PostgreSQL composite-key schema', () => {
  let db: DataSource;
  let admin: DataSource;
  const cutoff = new Date('2027-01-01T17:00:00Z');
  const now = new Date('2027-01-02T18:00:00Z');
  const dealerId = randomUUID();
  let messages: ReportMail[];
  let service: MonthlyReportService;

  beforeAll(async () => {
    // This opt-in integration must never connect to a real dealer database.
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(databaseUrl!).hostname)) {
      throw new Error('Monthly report integration requires an isolated local PostgreSQL database.');
    }
    admin = new DataSource({ type: 'postgres', url: databaseUrl, entities: [] });
    await admin.initialize();
    await admin.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    await admin.query(`CREATE SCHEMA ${schema}`);
    db = new DataSource({ type: 'postgres', url: databaseUrl, entities: [], extra: { options: `-c search_path=${schema},public` } });
    await db.initialize();
    const runner = db.createQueryRunner();
    try {
      await new InitialSchema1710000000000().up(runner);
      await new ReportExportHistory1710000005000().up(runner);
      await new MonthlyReportDeliveries1710000024000().up(runner);
      await runner.query('ALTER TABLE lead_dealers ADD COLUMN identification varchar, ADD COLUMN bank_account varchar, ADD COLUMN queue_archived_at timestamptz');
    } finally {
      await runner.release();
    }
    await db.query("INSERT INTO dealers(id,code,name,ghl_location_id) VALUES($1,'qa','QA Monthly Dealer','qa-monthly')", [dealerId]);
  }, 20000);

  afterAll(async () => {
    if (db?.isInitialized) await db.destroy();
    if (admin?.isInitialized) {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.destroy();
    }
  });

  beforeEach(async () => {
    vi.stubEnv('MONTHLY_REPORTS_ENABLED', 'true');
    vi.stubEnv('MONTHLY_REPORTS_DRY_RUN', 'false');
    vi.stubEnv('MONTHLY_REPORTS_SMTP_PASSWORD', 'local-test-only');
    await db.query('TRUNCATE lead_dealers, leads, monthly_report_deliveries, report_export_history CASCADE');
    messages = [];
    service = new MonthlyReportService(db, new ExportReportService(db), {
      send: async (message) => { messages.push(message); return { messageId: 'local-provider-1' }; },
    });
  });

  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  async function lead(name: string, createdAt: string, sentAt: string | null, status = 'sent') {
    const id = randomUUID();
    await db.query("INSERT INTO leads(id,first_name,canonical_phone,ghl_location_id,ghl_contact_id) VALUES($1,$2,$3,'qa-monthly',$4)", [id, name, `+1${Math.floor(Math.random() * 1e10).toString().padStart(10, '0')}`, id]);
    await db.query("INSERT INTO lead_dealers(lead_id,dealer_id,routing_status,status,created_at,sent_at) VALUES($1,$2,'resolved',$3,$4,$5)", [id, dealerId, status, createdAt, sentAt]);
    return id;
  }

  it('generates a valid Excel, resets only old sent leads, and preserves the noon boundary and pending leads', async () => {
    const beforeStart = await lead('Before start', '2026-12-01T16:59:59Z', '2026-12-02T18:00:00Z');
    const atStart = await lead('At start', '2026-12-01T17:00:00Z', '2026-12-02T18:00:00Z');
    const beforeEnd = await lead('Before end', '2027-01-01T16:59:59Z', '2027-01-01T16:59:59Z');
    const atEnd = await lead('At end', cutoff.toISOString(), cutoff.toISOString());
    const afterEnd = await lead('After end', '2027-01-01T17:00:01Z', '2027-01-01T17:00:01Z');
    const pending = await lead('Pending', '2026-12-05T18:00:00Z', null, 'pending');
    const oldCreatedNewSent = await lead('Old created new sent', '2026-12-15T18:00:00Z', '2027-01-02T18:00:00Z');

    await expect(service.run(now)).resolves.toMatchObject({ status: 'sent', periodKey: '2027-01', rowCount: 3 });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(messages[0].attachment.content as unknown as Parameters<typeof workbook.xlsx.load>[0]);
    const sheet = workbook.getWorksheet('QA Monthly Dealer')!;
    expect(sheet.rowCount).toBe(4);
    expect([2, 3, 4].map((row) => sheet.getRow(row).getCell(2).value)).toEqual(['At start', 'Old created new sent', 'Before end']);
    const rows = await db.query('SELECT lead_id, queue_archived_at FROM lead_dealers');
    expect(rows.filter((row: { queue_archived_at: Date | null }) => row.queue_archived_at).map((row: { lead_id: string }) => row.lead_id).sort()).toEqual([beforeStart, atStart, beforeEnd].sort());
    expect(rows.filter((row: { queue_archived_at: Date | null }) => !row.queue_archived_at).map((row: { lead_id: string }) => row.lead_id).sort()).toEqual([atEnd, afterEnd, pending, oldCreatedNewSent].sort());
    expect((await db.query('SELECT count(*)::int AS total FROM leads'))[0].total).toBe(7);
    expect((await db.query('SELECT status, row_count FROM report_export_history'))[0]).toMatchObject({ status: 'completed', row_count: 3 });
    expect((await db.query('SELECT status, attempt_count, provider_message_id FROM monthly_report_deliveries'))[0]).toMatchObject({ status: 'sent', attempt_count: 1, provider_message_id: 'local-provider-1' });

    await expect(service.run(now)).resolves.toMatchObject({ status: 'skipped_duplicate' });
    expect(messages).toHaveLength(1);
  });

  it('finishes an archive that failed after committed delivery without sending a second email', async () => {
    const id = await lead('Recover archive', '2026-12-10T18:00:00Z', '2026-12-11T18:00:00Z');
    const originalQuery = db.query.bind(db);
    let failArchive = true;
    vi.spyOn(db, 'query').mockImplementation(async (...args: Parameters<DataSource['query']>) => {
      if (failArchive && String(args[0]).includes('UPDATE lead_dealers')) {
        failArchive = false;
        throw new Error('Simulated archive outage after SMTP');
      }
      return originalQuery(...args);
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(service.run(now)).rejects.toThrow('Simulated archive outage');
    expect((await db.query('SELECT status FROM monthly_report_deliveries'))[0].status).toBe('sent');
    expect((await db.query('SELECT queue_archived_at FROM lead_dealers WHERE lead_id=$1', [id]))[0].queue_archived_at).toBeNull();

    await expect(service.run(now)).resolves.toMatchObject({ status: 'skipped_duplicate' });
    expect(messages).toHaveLength(1);
    expect((await db.query('SELECT queue_archived_at FROM lead_dealers WHERE lead_id=$1', [id]))[0].queue_archived_at).toBeInstanceOf(Date);
    expect((await db.query('SELECT attempt_count FROM monthly_report_deliveries'))[0].attempt_count).toBe(1);
  });
});
