import { MigrationInterface, QueryRunner } from 'typeorm';

/** Sales returns in its own GHL location, without changing the original dealer. */
export class ArlingtonWoodbridgeVentasDealer1710000063000 implements MigrationInterface {
  name = 'ArlingtonWoodbridgeVentasDealer1710000063000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO dealers (id, code, name, ghl_location_id, timezone, active, routing_config)
      VALUES (
        'a5555555-5555-4555-8555-555555555555',
        'ARL-VENTAS',
        'Arlington Woodbridge ventas',
        'FYDadNYsyorrukI7BJNR',
        'America/New_York',
        true,
        '{"channels":["messenger","whatsapp"]}'::jsonb
      )
      ON CONFLICT (id) DO UPDATE SET
        code = EXCLUDED.code,
        name = EXCLUDED.name,
        ghl_location_id = EXCLUDED.ghl_location_id,
        timezone = EXCLUDED.timezone,
        active = EXCLUDED.active,
        routing_config = EXCLUDED.routing_config,
        updated_at = CURRENT_TIMESTAMP
    `);
    await queryRunner.query(`
      INSERT INTO dealer_location_aliases (ghl_location_id, dealer_id)
      VALUES ('FYDadNYsyorrukI7BJNR', 'a5555555-5555-4555-8555-555555555555')
      ON CONFLICT (ghl_location_id) DO UPDATE SET dealer_id = EXCLUDED.dealer_id
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM dealer_location_aliases
      WHERE ghl_location_id = 'FYDadNYsyorrukI7BJNR'
        AND dealer_id = 'a5555555-5555-4555-8555-555555555555'
    `);
    await queryRunner.query(`
      DELETE FROM dealers WHERE id = 'a5555555-5555-4555-8555-555555555555'
    `);
  }
}
