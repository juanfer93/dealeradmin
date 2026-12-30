import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ConversationHistoryRetention1710000064000 implements MigrationInterface {
  name = 'ConversationHistoryRetention1710000064000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE conversations ADD COLUMN history_pruned_before TIMESTAMPTZ`);
    await runner.query(`ALTER TABLE conversation_messages ADD COLUMN history_redacted_at TIMESTAMPTZ`);
    await runner.query(`CREATE INDEX conversation_messages_retention_idx ON conversation_messages (conversation_id, occurred_at) WHERE history_redacted_at IS NULL`);
    // Keep deduplication identities and attachment parents. A retained marker is
    // irreversible through normal ingestion, including older deployed workers.
    await runner.query(`CREATE FUNCTION protect_retained_conversation_history() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE history_boundary TIMESTAMPTZ;
      BEGIN
        IF TG_OP = 'UPDATE' AND OLD.history_redacted_at IS NOT NULL THEN
          NEW.body := OLD.body;
          NEW.raw_payload := OLD.raw_payload;
          NEW.history_redacted_at := OLD.history_redacted_at;
          RETURN NEW;
        END IF;
        IF TG_OP = 'INSERT' THEN
          SELECT max(sibling.history_pruned_before) INTO history_boundary
          FROM conversations current_conversation
          JOIN conversations sibling ON sibling.ghl_location_id = current_conversation.ghl_location_id
            AND sibling.ghl_contact_id = current_conversation.ghl_contact_id
            AND sibling.channel = current_conversation.channel
          WHERE current_conversation.id = NEW.conversation_id;
          IF history_boundary IS NOT NULL THEN
            IF NEW.occurred_at < history_boundary OR EXISTS (
              SELECT 1 FROM conversations current_conversation
              JOIN conversations sibling ON sibling.ghl_location_id=current_conversation.ghl_location_id
                AND sibling.ghl_contact_id=current_conversation.ghl_contact_id AND sibling.channel=current_conversation.channel
              JOIN conversation_messages retired ON retired.conversation_id=sibling.id AND retired.history_redacted_at IS NOT NULL
              WHERE current_conversation.id=NEW.conversation_id AND
                (retired.dedupe_key=NEW.dedupe_key OR retired.ghl_message_id=NEW.ghl_message_id)
            ) THEN
              RETURN NULL;
            END IF;
          END IF;
        END IF;
        RETURN NEW;
      END $$`);
    await runner.query(`CREATE TRIGGER conversation_messages_retention_guard BEFORE INSERT OR UPDATE ON conversation_messages FOR EACH ROW EXECUTE FUNCTION protect_retained_conversation_history()`);
  }

  async down(runner: QueryRunner): Promise<void> {
    // Removing the schema cannot restore previously removed message content.
    await runner.query(`DROP TRIGGER conversation_messages_retention_guard ON conversation_messages`);
    await runner.query(`DROP FUNCTION protect_retained_conversation_history()`);
    await runner.query(`DROP INDEX conversation_messages_retention_idx`);
    await runner.query(`ALTER TABLE conversation_messages DROP COLUMN history_redacted_at`);
    await runner.query(`ALTER TABLE conversations DROP COLUMN history_pruned_before`);
  }
}
