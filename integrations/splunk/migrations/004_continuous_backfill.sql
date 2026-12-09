ALTER TABLE splunk_connections ADD COLUMN initial_backfill_completed_at BIGINT;
ALTER TABLE splunk_connections ADD COLUMN initial_backfill_retry_at BIGINT;
UPDATE splunk_connections SET initial_backfill_completed_at=COALESCE(last_collection_at,last_delivery_at,0) WHERE cursor_id IS NOT NULL;
