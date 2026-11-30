import { MigrationInterface, QueryRunner } from 'typeorm';

/** Hold new Easterns leads for manual assignment and retire both Action queues. */
export class PauseEasternsAndRetireAction1710000062000 implements MigrationInterface {
  name = 'PauseEasternsAndRetireAction1710000062000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE dealers
      SET routing_config = jsonb_set(routing_config, '{assignment_mode}', '"manual"'::jsonb, true),
          updated_at = CURRENT_TIMESTAMP
      WHERE routing_config->>'group' LIKE 'Easterns%'
         OR name ILIKE 'Easterns%'
    `);
    await queryRunner.query(`
      UPDATE dealers
      SET active = false, updated_at = CURRENT_TIMESTAMP
      WHERE code IN ('ACTION-CARS-ES', 'ACTION-CARS-EN')
         OR routing_config->>'group' = 'Action Pre Owned Cars'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE dealers
      SET routing_config = routing_config - 'assignment_mode',
          updated_at = CURRENT_TIMESTAMP
      WHERE routing_config->>'group' LIKE 'Easterns%'
         OR name ILIKE 'Easterns%'
    `);
    await queryRunner.query(`
      UPDATE dealers
      SET active = true, updated_at = CURRENT_TIMESTAMP
      WHERE code IN ('ACTION-CARS-ES', 'ACTION-CARS-EN')
    `);
  }
}
