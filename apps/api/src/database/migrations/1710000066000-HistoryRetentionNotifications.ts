import type { MigrationInterface, QueryRunner } from 'typeorm';

export class HistoryRetentionNotifications1710000066000 implements MigrationInterface {
  name = 'HistoryRetentionNotifications1710000066000';
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE history_retention_schedule ADD COLUMN last_acknowledged_event_key TEXT`);
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE history_retention_schedule DROP COLUMN last_acknowledged_event_key`);
  }
}
