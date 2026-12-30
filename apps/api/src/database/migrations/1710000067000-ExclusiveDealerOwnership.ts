import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ExclusiveDealerOwnership1710000067000 implements MigrationInterface {
  name = 'ExclusiveDealerOwnership1710000067000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE leads ADD COLUMN owner_dealer_id uuid REFERENCES dealers(id)`);
    // Alias ownership takes precedence over retired catalog locations. Shared
    // accounts keep their original non-copied assignment, even when inactive.
    await runner.query(`
      CREATE FUNCTION resolve_lead_owner(location_id text, preferred_id uuid DEFAULT NULL)
      RETURNS uuid LANGUAGE sql STABLE AS $$
        WITH candidates AS (
          SELECT d.id FROM dealers d WHERE EXISTS (
            SELECT 1 FROM dealer_location_aliases a WHERE a.ghl_location_id=location_id AND a.dealer_id=d.id
          ) OR (d.ghl_location_id=location_id AND NOT EXISTS (
            SELECT 1 FROM dealer_location_aliases a WHERE a.ghl_location_id=location_id
          ))
        )
        SELECT CASE WHEN count(*)=1 THEN (array_agg(id))[1]
          WHEN preferred_id=ANY(array_agg(id)) THEN preferred_id ELSE NULL END FROM candidates
      $$`);
    await runner.query(`UPDATE leads l SET owner_dealer_id=resolve_lead_owner(l.ghl_location_id, (
      SELECT ld.dealer_id FROM lead_dealers ld WHERE ld.lead_id=l.id
        AND COALESCE(ld.routing_reason,'') NOT LIKE 'Copied from%'
      ORDER BY ld.created_at,ld.dealer_id LIMIT 1
    ))`);
    await runner.query(`CREATE INDEX leads_owner_identity_idx ON leads(owner_dealer_id,canonical_phone)`);
    await runner.query(`CREATE FUNCTION enforce_lead_owner() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE expected uuid;
      BEGIN
        expected := resolve_lead_owner(NEW.ghl_location_id, NEW.owner_dealer_id);
        IF TG_OP='UPDATE' AND OLD.owner_dealer_id IS NOT NULL THEN
          IF NEW.owner_dealer_id IS DISTINCT FROM OLD.owner_dealer_id THEN
            RAISE EXCEPTION 'Lead ownership cannot change between dealers' USING ERRCODE='23514';
          END IF;
          IF NEW.ghl_location_id IS DISTINCT FROM OLD.ghl_location_id
            AND expected IS DISTINCT FROM OLD.owner_dealer_id THEN
            RAISE EXCEPTION 'GHL location belongs to another dealer' USING ERRCODE='23514';
          END IF;
        ELSIF NEW.owner_dealer_id IS NOT NULL AND expected IS DISTINCT FROM NEW.owner_dealer_id THEN
          RAISE EXCEPTION 'GHL location does not identify this dealer' USING ERRCODE='23514';
        ELSE
          NEW.owner_dealer_id := expected;
        END IF;
        RETURN NEW;
      END $$`);
    await runner.query(`CREATE TRIGGER leads_exclusive_owner BEFORE INSERT OR UPDATE OF owner_dealer_id,ghl_location_id
      ON leads FOR EACH ROW EXECUTE FUNCTION enforce_lead_owner()`);
    await runner.query(`CREATE FUNCTION enforce_lead_dealer_owner() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE actual_owner uuid; location_id text;
      BEGIN
        -- Preserve historical copies without allowing new copies or transfers.
        IF TG_OP='UPDATE' AND NEW.lead_id=OLD.lead_id AND NEW.dealer_id=OLD.dealer_id
          AND NEW.assigned_dealer_id IS NOT DISTINCT FROM OLD.assigned_dealer_id THEN RETURN NEW; END IF;
        SELECT owner_dealer_id,ghl_location_id INTO actual_owner,location_id FROM leads WHERE id=NEW.lead_id FOR UPDATE;
        IF actual_owner IS NULL THEN
          actual_owner := resolve_lead_owner(location_id, NEW.dealer_id);
          IF actual_owner IS NULL THEN RAISE EXCEPTION 'Unresolved GHL dealer ownership' USING ERRCODE='23514'; END IF;
          UPDATE leads SET owner_dealer_id=actual_owner WHERE id=NEW.lead_id;
        END IF;
        IF NEW.dealer_id<>actual_owner OR COALESCE(NEW.assigned_dealer_id,NEW.dealer_id)<>actual_owner THEN
          RAISE EXCEPTION 'Cross-dealer copies and assignments are disabled' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
      END $$`);
    await runner.query(`CREATE TRIGGER lead_dealers_exclusive_owner BEFORE INSERT OR UPDATE OF lead_id,dealer_id,assigned_dealer_id
      ON lead_dealers FOR EACH ROW EXECUTE FUNCTION enforce_lead_dealer_owner()`);
    await runner.query(`CREATE FUNCTION enforce_conversation_owner() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE actual_owner uuid; expected uuid;
      BEGIN
        IF TG_OP='UPDATE' AND NEW.lead_id=OLD.lead_id AND NEW.ghl_location_id=OLD.ghl_location_id
          AND NEW.qualification_snapshot->>'assigned_dealer_id' IS NOT DISTINCT FROM OLD.qualification_snapshot->>'assigned_dealer_id'
          THEN RETURN NEW; END IF;
        SELECT owner_dealer_id INTO actual_owner FROM leads WHERE id=NEW.lead_id;
        expected := resolve_lead_owner(NEW.ghl_location_id,actual_owner);
        IF actual_owner IS NOT NULL AND (expected IS DISTINCT FROM actual_owner OR
          (NULLIF(NEW.qualification_snapshot->>'assigned_dealer_id','') IS NOT NULL
            AND NEW.qualification_snapshot->>'assigned_dealer_id'<>actual_owner::text)) THEN
          RAISE EXCEPTION 'Conversation cannot cross dealer ownership' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
      END $$`);
    await runner.query(`CREATE TRIGGER conversations_exclusive_owner BEFORE INSERT OR UPDATE OF lead_id,ghl_location_id,qualification_snapshot
      ON conversations FOR EACH ROW EXECUTE FUNCTION enforce_conversation_owner()`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP TRIGGER conversations_exclusive_owner ON conversations; DROP FUNCTION enforce_conversation_owner()`);
    await runner.query(`DROP TRIGGER lead_dealers_exclusive_owner ON lead_dealers; DROP FUNCTION enforce_lead_dealer_owner()`);
    await runner.query(`DROP TRIGGER leads_exclusive_owner ON leads; DROP FUNCTION enforce_lead_owner()`);
    await runner.query(`DROP INDEX leads_owner_identity_idx; ALTER TABLE leads DROP COLUMN owner_dealer_id; DROP FUNCTION resolve_lead_owner(text,uuid)`);
  }
}
