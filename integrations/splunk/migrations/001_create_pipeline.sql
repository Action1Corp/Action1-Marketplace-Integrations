CREATE TABLE IF NOT EXISTS splunk_connections (
  connection_id TEXT PRIMARY KEY,
  cursor_id TEXT,
  initial_timefrom TEXT NOT NULL,
  last_collection_at BIGINT,
  last_delivery_at BIGINT,
  last_error TEXT,
  lease_owner TEXT,
  lease_until BIGINT NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS splunk_events (
  connection_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  destination_id TEXT NOT NULL,
  payload TEXT,
  created_at BIGINT NOT NULL,
  accepted_at BIGINT,
  PRIMARY KEY (connection_id, event_id)
);
CREATE INDEX IF NOT EXISTS splunk_pending ON splunk_events(connection_id, destination_id, accepted_at, created_at);
