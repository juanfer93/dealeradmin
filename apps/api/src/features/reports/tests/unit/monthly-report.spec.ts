import { DataSource } from 'typeorm';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import * as ExcelJS from 'exceljs';
import { parseMonthlyReportsConfig } from '@dealeradmin/config';
import { MonthlyReportService, monthlyReportPeriod, nextMonthlyReportRunAt, periodFromKey, sanitizeMonthlyReportError } from '../../application/monthly-report.service';
import type { ReportMail, ReportMailer } from '../../application/monthly-report.mailer';

describe('monthly lead reports', () => {
  beforeEach(() => {
    vi.stubEnv('MONTHLY_REPORTS_ENABLED', 'false');
    vi.stubEnv('MONTHLY_REPORTS_DRY_RUN', 'false');
  });

  afterEach(() => vi.unstubAllEnvs());

  it('defaults to disabled and does not require or inspect SMTP settings', () => {
    expect(parseMonthlyReportsConfig({})).toMatchObject({ enabled: false, timezone: 'America/Bogota', sendHour: 12, sendMinute: 0 });
    expect(parseMonthlyReportsConfig({ MONTHLY_REPORTS_ENABLED: 'TRUE' })).toMatchObject({ enabled: false });
  });

  it('requires the app password only after the exact true flag is enabled', () => {
    expect(() => parseMonthlyReportsConfig({ MONTHLY_REPORTS_ENABLED: 'true' })).toThrow('MONTHLY_REPORTS_SMTP_PASSWORD');
    expect(parseMonthlyReportsConfig({
      MONTHLY_REPORTS_ENABLED: 'true',
      MONTHLY_REPORTS_SMTP_PASSWORD: 'unit-test-placeholder',
      MONTHLY_REPORTS_CC: 'jfpi_0793@hotmail.com',
    })).toMatchObject({ enabled: true, from: 'jfpi_0793@icloud.com', to: 'pixelmediacolombia@gmail.com', cc: 'jfpi_0793@hotmail.com', smtpPort: 587 });
  });

  it('calculates the October 2026 period at noon in Bogota and labels the reported month', () => {
    const period = monthlyReportPeriod(new Date('2026-11-01T17:00:00.000Z'));
    expect(period.periodKey).toBe('2026-11');
    expect(period.start.toISOString()).toBe('2026-10-01T17:00:00.000Z');
    expect(period.end.toISOString()).toBe('2026-11-01T17:00:00.000Z');
    expect(period.label).toBe('Octubre 2026');
    expect(periodFromKey('2026-11').label).toBe('Octubre 2026');
  });

  it('shows the next calendar-month run after the current month schedule has passed', () => {
    expect(nextMonthlyReportRunAt(new Date('2026-10-01T17:01:00.000Z')).toISOString()).toBe('2026-11-01T17:00:00.000Z');
  });

  it('keeps today as the next run before the configured schedule time', () => {
    expect(nextMonthlyReportRunAt(new Date('2026-10-01T16:59:00.000Z')).toISOString()).toBe('2026-10-01T17:00:00.000Z');
  });

  it('builds the same summary and attachment contract passed to the mailer', async () => {
    vi.stubEnv('MONTHLY_REPORTS_ENABLED', 'true');
    vi.stubEnv('MONTHLY_REPORTS_SMTP_PASSWORD', 'unit-test-placeholder');
    vi.stubEnv('MONTHLY_REPORTS_CC', 'jfpi_0793@hotmail.com');
    const sent: ReportMail[] = [];
    const order: string[] = [];
    const query = vi.fn(async (sql: string, _params?: unknown[]) => {
      void _params;
      order.push(sql.includes('INSERT INTO monthly_report_deliveries') ? 'insert' : 'query');
      return [];
    });
    const dataSource = { query } as unknown as DataSource;
    const exportService = {
      generateMonthlyReport: vi.fn().mockResolvedValue({
        buffer: Buffer.from('xlsx-placeholder'),
        rowCount: 3,
        sheetCount: 2,
        dealerCounts: [
          { dealerId: '1', dealerName: 'Offlease Fredericksburg', count: 2 },
          { dealerId: '2', dealerName: 'Offlease Stafford', count: 1 },
        ],
      }),
    };
    const mailer: ReportMailer = { send: vi.fn(async (message) => { order.push('send'); sent.push(message); return { messageId: 'provider-1' }; }) };
    const service = new MonthlyReportService(dataSource, exportService as never, mailer);

    await expect(service.run(new Date('2026-11-01T17:00:00.000Z'))).resolves.toMatchObject({ status: 'sent', rowCount: 3, dealerCount: 2 });
    expect(exportService.generateMonthlyReport).toHaveBeenCalledWith(
      new Date('2026-10-01T17:00:00.000Z'),
      new Date('2026-11-01T17:00:00.000Z'),
      'Reporte leads (Octubre 2026).xlsx',
    );
    expect(sent[0]).toMatchObject({
      from: 'jfpi_0793@icloud.com',
      to: ['pixelmediacolombia@gmail.com'],
      cc: ['jfpi_0793@hotmail.com'],
      subject: 'Reporte leads (Octubre 2026)',
      attachment: { filename: 'Reporte leads (Octubre 2026).xlsx' },
    });
    expect(sent[0]?.text).toContain('Todos los leads: 3');
    expect(sent[0]?.text).toContain('Offlease Fredericksburg: 2');
    expect(sent[0]?.text).toContain('Offlease Stafford: 1');
    expect(sent[0]?.attachment.content).toEqual(Buffer.from('xlsx-placeholder'));
    const archiveQuery = query.mock.calls.find(([sql]) => String(sql).includes('queue_archived_at'));
    expect(archiveQuery?.[0]).toContain("UPDATE lead_dealers");
    expect(archiveQuery?.[0]).toContain("status = 'sent'");
    expect(archiveQuery?.[0]).toContain('sent_at < $1');
    expect(archiveQuery?.[1]).toEqual([
      new Date('2026-11-01T17:00:00.000Z'),
    ]);
    expect(order.indexOf('insert')).toBeGreaterThan(order.indexOf('send'));
  });

  it('does not query or generate when disabled', async () => {
    const query = vi.fn();
    const exportService = { generateMonthlyReport: vi.fn() };
    const mailer = { send: vi.fn() };
    const service = new MonthlyReportService({ query } as unknown as DataSource, exportService as never, mailer);

    await expect(service.run(new Date('2026-10-01T17:00:00.000Z'))).resolves.toMatchObject({ status: 'skipped_disabled' });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]?.[0]).not.toContain('lead_dealers');
    expect(exportService.generateMonthlyReport).not.toHaveBeenCalled();
    expect(mailer.send).not.toHaveBeenCalled();
  });

  it('reconciles a sent period without resending and allows one failed delivery retry', async () => {
    vi.stubEnv('MONTHLY_REPORTS_ENABLED', 'true');
    vi.stubEnv('MONTHLY_REPORTS_SMTP_PASSWORD', 'unit-test-placeholder');
    const exportService = { generateMonthlyReport: vi.fn().mockResolvedValue({ buffer: Buffer.from('xlsx'), rowCount: 0, sheetCount: 1, dealerCounts: [] }) };
    const mailer = { send: vi.fn().mockResolvedValue({ messageId: 'provider-2' }) };
    const query = vi.fn()
      .mockResolvedValueOnce([]).mockResolvedValueOnce([{ status: 'sent' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]).mockResolvedValueOnce([{ status: 'failed' }])
      .mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const service = new MonthlyReportService({ query } as unknown as DataSource, exportService as never, mailer);

    await expect(service.run(new Date('2026-10-01T17:00:00.000Z'))).resolves.toMatchObject({ status: 'skipped_duplicate' });
    await expect(service.run(new Date('2026-10-01T17:00:00.000Z'))).resolves.toMatchObject({ status: 'sent', rowCount: 0 });
    expect(mailer.send).toHaveBeenCalledTimes(1);
  });

  it.each(['processing', 'unknown'])('does not archive or resend an unconfirmed %s delivery', async (status) => {
    vi.stubEnv('MONTHLY_REPORTS_ENABLED', 'true');
    vi.stubEnv('MONTHLY_REPORTS_SMTP_PASSWORD', 'unit-test-placeholder');
    const query = vi.fn(async (sql: string) => sql.includes('SELECT status') ? [{ status }] : []);
    const exportService = { generateMonthlyReport: vi.fn() };
    const mailer = { send: vi.fn() };
    const service = new MonthlyReportService({ query } as unknown as DataSource, exportService as never, mailer);

    await expect(service.run(new Date('2027-01-02T18:00:00Z'))).resolves.toMatchObject({ status: 'skipped_duplicate' });
    expect(query.mock.calls.some(([sql]) => sql.includes('UPDATE lead_dealers'))).toBe(false);
    expect(exportService.generateMonthlyReport).not.toHaveBeenCalled();
    expect(mailer.send).not.toHaveBeenCalled();
  });

  it.each([undefined, 'sent'])('does not archive in dry-run mode with existing status %s', async (status) => {
    vi.stubEnv('MONTHLY_REPORTS_ENABLED', 'true');
    vi.stubEnv('MONTHLY_REPORTS_DRY_RUN', 'true');
    vi.stubEnv('MONTHLY_REPORTS_SMTP_PASSWORD', 'unit-test-placeholder');
    const query = vi.fn(async (sql: string) => sql.includes('SELECT status') && status ? [{ status }] : []);
    const exportService = { generateMonthlyReport: vi.fn().mockResolvedValue({ buffer: Buffer.from('xlsx'), rowCount: 0, dealerCounts: [] }) };
    const mailer = { send: vi.fn() };
    const service = new MonthlyReportService({ query } as unknown as DataSource, exportService as never, mailer);

    await service.run(new Date('2027-01-02T18:00:00Z'));
    expect(query.mock.calls.some(([sql]) => sql.includes('UPDATE lead_dealers'))).toBe(false);
    expect(mailer.send).not.toHaveBeenCalled();
  });

  it('uses the December-to-January noon boundaries across the year change', () => {
    const period = monthlyReportPeriod(new Date('2027-01-02T18:00:00Z'));
    expect(period).toMatchObject({ periodKey: '2027-01', label: 'Diciembre 2026' });
    expect(period.start.toISOString()).toBe('2026-12-01T17:00:00.000Z');
    expect(period.end.toISOString()).toBe('2027-01-01T17:00:00.000Z');
    expect(nextMonthlyReportRunAt(period.end).toISOString()).toBe('2027-02-01T17:00:00.000Z');
  });

  it('does not register a delivery when SMTP fails', async () => {
    vi.stubEnv('MONTHLY_REPORTS_ENABLED', 'true');
    vi.stubEnv('MONTHLY_REPORTS_SMTP_PASSWORD', 'unit-test-placeholder');
    const query = vi.fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const exportService = {
      generateMonthlyReport: vi.fn().mockResolvedValue({ buffer: Buffer.from('xlsx'), rowCount: 1, sheetCount: 1, dealerCounts: [] }),
    };
    const mailer: ReportMailer = { send: vi.fn().mockRejectedValue(new Error('SMTP Connection Timeout')) };
    const service = new MonthlyReportService({ query } as unknown as DataSource, exportService as never, mailer);
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(service.run(new Date('2026-10-01T17:00:00.000Z'))).rejects.toMatchObject({ code: 'SMTP_DELIVERY_FAILED' });
    expect(query.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO monthly_report_deliveries'))).toBe(false);
    expect(query.mock.calls.some(([sql]) => String(sql).includes('UPDATE lead_dealers'))).toBe(false);
    expect(log).toHaveBeenCalledWith('[Monthly Report Error]:', 'SMTP Connection Timeout');
    log.mockRestore();
  });

  it('forces a resend even when the period was already sent', async () => {
    vi.stubEnv('MONTHLY_REPORTS_ENABLED', 'true');
    vi.stubEnv('MONTHLY_REPORTS_SMTP_PASSWORD', 'unit-test-placeholder');
    const query = vi.fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ status: 'sent' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const exportService = {
      generateMonthlyReport: vi.fn().mockResolvedValue({ buffer: Buffer.from('xlsx'), rowCount: 1, sheetCount: 1, dealerCounts: [] }),
    };
    const mailer: ReportMailer = { send: vi.fn().mockResolvedValue({ messageId: 'forced-1' }) };
    const service = new MonthlyReportService({ query } as unknown as DataSource, exportService as never, mailer);

    await expect(service.run(new Date('2026-10-01T17:00:00.000Z'), undefined, true)).resolves.toMatchObject({ status: 'sent' });
    expect(mailer.send).toHaveBeenCalledOnce();
    expect(query.mock.calls.some(([sql]) => String(sql).includes('ON CONFLICT (period_key) DO UPDATE'))).toBe(true);
  });

  it('sanitizes credentials and addresses from delivery errors', () => {
    expect(sanitizeMonthlyReportError(new Error('AUTH password=supersecret user@domain.com'))).toBe('AUTH password=[redacted] [email-redacted]');
  });

  it('accepts a valid XLSX buffer returned by the existing generator contract', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('Sin leads').addRow(['Ref', 'Nombre', 'Número', 'Comentarios']);
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const loaded = new ExcelJS.Workbook();
    await loaded.xlsx.load(buffer as unknown as Parameters<typeof loaded.xlsx.load>[0]);
    expect(loaded.getWorksheet('Sin leads')?.getRow(1).getCell(1).value).toBe('Ref');
  });
});
