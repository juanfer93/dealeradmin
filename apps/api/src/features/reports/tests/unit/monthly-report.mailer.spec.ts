// @vitest-environment node
import { EventEmitter } from 'node:events';
import * as tls from 'node:tls';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseMonthlyReportsConfig } from '@dealeradmin/config';
import { SmtpReportMailer } from '../../application/monthly-report.mailer';

vi.mock('node:tls', () => ({ connect: vi.fn() }));

describe('monthly report SMTP delivery confirmation', () => {
  afterEach(() => vi.resetAllMocks());

  it.each([250, 450, 550])('requires final DATA acceptance instead of treating SMTP %s as sent', async (code) => {
    const socket = new EventEmitter() as EventEmitter & {
      write: ReturnType<typeof vi.fn>;
      destroy: ReturnType<typeof vi.fn>;
      setTimeout: ReturnType<typeof vi.fn>;
    };
    const responses = ['250 hello', '334 username', '334 password', '235 authenticated', '250 sender', '250 recipient', '354 data', `${code} delivery result`, '221 goodbye'];
    socket.write = vi.fn(() => {
      const response = responses.shift();
      setImmediate(() => socket.emit('data', `${response}\r\n`));
    });
    socket.destroy = vi.fn();
    socket.setTimeout = vi.fn();
    vi.mocked(tls.connect).mockImplementation(() => {
      setImmediate(() => {
        socket.emit('secureConnect');
        setImmediate(() => socket.emit('data', '220 ready\r\n'));
      });
      return socket as unknown as tls.TLSSocket;
    });
    const config = parseMonthlyReportsConfig({
      MONTHLY_REPORTS_ENABLED: 'true',
      MONTHLY_REPORTS_SMTP_PASSWORD: 'local-test-only',
      MONTHLY_REPORTS_SMTP_SECURE: 'true',
      MONTHLY_REPORTS_CC: '',
    });
    const delivery = new SmtpReportMailer(config).send({
      from: 'sender@example.invalid', to: ['recipient@example.invalid'], subject: 'QA monthly report',
      text: 'Local test', attachment: { filename: 'test.xlsx', content: Buffer.from('test') },
    });
    if (code === 250) await expect(delivery).resolves.toHaveProperty('messageId');
    else await expect(delivery).rejects.toThrow(`SMTP server rejected command (${code}).`);
    expect(socket.destroy).toHaveBeenCalledOnce();
  });
});
