ALTER TABLE action1_automation_chaining_run_endpoints ADD COLUMN attempt_number INTEGER NOT NULL DEFAULT 1;
ALTER TABLE action1_automation_chaining_endpoint_steps ADD COLUMN attempt_number INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS action1_automation_chaining_step_attempts (
  run_id TEXT NOT NULL,
  endpoint_id TEXT NOT NULL,
  step_number INTEGER NOT NULL,
  attempt_number INTEGER NOT NULL,
  status TEXT NOT NULL,
  batch_id TEXT REFERENCES action1_automation_chaining_batches(id),
  message TEXT,
  updated_at TIMESTAMP NOT NULL,
  PRIMARY KEY (run_id, endpoint_id, step_number, attempt_number),
  FOREIGN KEY (run_id, endpoint_id) REFERENCES action1_automation_chaining_run_endpoints(run_id, endpoint_id)
);

CREATE TABLE IF NOT EXISTS action1_automation_chaining_retries (
  run_id TEXT NOT NULL,
  endpoint_id TEXT NOT NULL,
  step_number INTEGER NOT NULL,
  attempt_number INTEGER NOT NULL,
  requested_at BIGINT NOT NULL,
  applied INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (run_id, endpoint_id, step_number, attempt_number),
  FOREIGN KEY (run_id, endpoint_id) REFERENCES action1_automation_chaining_run_endpoints(run_id, endpoint_id)
);

CREATE INDEX IF NOT EXISTS action1_automation_chaining_retries_pending
  ON action1_automation_chaining_retries (requested_at) WHERE applied = 0;
