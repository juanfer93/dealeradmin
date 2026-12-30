import type { MigrationInterface, QueryRunner } from 'typeorm';

export class HistoryRetentionSchedule1710000065000 implements MigrationInterface {
  name = 'HistoryRetentionSchedule1710000065000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE history_retention_schedule (
      job_key TEXT PRIMARY KEY,
      next_run_at TIMESTAMPTZ NOT NULL,
      pending_cutoff TIMESTAMPTZ,
      last_started_at TIMESTAMPTZ,
      last_succeeded_at TIMESTAMPTZ,
      last_error_code TEXT,
      last_result JSONB NOT NULL DEFAULT '{}'::jsonb
    )`);
    await runner.query(`ALTER TABLE history_retention_schedule ENABLE ROW LEVEL SECURITY`);
    await runner.query(`INSERT INTO history_retention_schedule(job_key,next_run_at)
      SELECT 'conversation-history-v1',
        (CASE WHEN friday_noon>local_now THEN friday_noon ELSE friday_noon+interval '7 days' END) AT TIME ZONE 'America/Bogota'
      FROM (SELECT local_now,date_trunc('week',local_now)+interval '4 days 12 hours' AS friday_noon
        FROM (SELECT CURRENT_TIMESTAMP AT TIME ZONE 'America/Bogota' AS local_now) clock) calendar`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE history_retention_schedule');
  }
}
