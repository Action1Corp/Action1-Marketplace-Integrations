ALTER TABLE action1_automation_chaining_drafts ADD COLUMN enabled INTEGER;
ALTER TABLE action1_automation_chaining_drafts ADD COLUMN next_run_at BIGINT;
ALTER TABLE action1_automation_chaining_runs ADD COLUMN trigger_type TEXT;
ALTER TABLE action1_automation_chaining_runs ADD COLUMN definition TEXT;
ALTER TABLE action1_automation_chaining_runs ADD COLUMN snapshot TEXT;
ALTER TABLE action1_automation_chaining_runs ADD COLUMN message TEXT;
ALTER TABLE action1_automation_chaining_run_endpoints ADD COLUMN ready_at BIGINT;
ALTER TABLE action1_automation_chaining_run_endpoints ADD COLUMN batch_id TEXT;
ALTER TABLE action1_automation_chaining_run_endpoints ADD COLUMN finished INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS action1_automation_chaining_active_run
  ON action1_automation_chaining_runs (chain_id) WHERE status IN ('queued', 'running');

CREATE INDEX IF NOT EXISTS action1_automation_chaining_endpoints_ready
  ON action1_automation_chaining_run_endpoints (run_id, finished, ready_at);

CREATE INDEX IF NOT EXISTS action1_automation_chaining_endpoints_batch
  ON action1_automation_chaining_run_endpoints (batch_id, finished);

CREATE TABLE IF NOT EXISTS action1_automation_chaining_batches (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES action1_automation_chaining_runs(id),
  step_number INTEGER NOT NULL,
  state TEXT NOT NULL,
  instance_id TEXT,
  deadline_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS action1_automation_chaining_worker (
  id INTEGER PRIMARY KEY,
  owner TEXT NOT NULL,
  lease_until BIGINT NOT NULL
);

INSERT INTO settings(key, value) VALUES ('CronSchedule_action1-automation-chaining', '* * * * *')
  ON CONFLICT(key) DO NOTHING;
