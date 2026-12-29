CREATE TABLE IF NOT EXISTS action1_automation_chaining_runs (
  id TEXT PRIMARY KEY,
  chain_id TEXT NOT NULL REFERENCES action1_automation_chaining_drafts(id),
  status TEXT NOT NULL,
  step_names TEXT NOT NULL,
  started_at TIMESTAMP NOT NULL,
  ended_at TIMESTAMP
);

CREATE INDEX IF NOT EXISTS action1_automation_chaining_runs_chain_started
  ON action1_automation_chaining_runs (chain_id, started_at DESC, id);

CREATE TABLE IF NOT EXISTS action1_automation_chaining_run_endpoints (
  run_id TEXT NOT NULL REFERENCES action1_automation_chaining_runs(id),
  endpoint_id TEXT NOT NULL,
  endpoint_name TEXT NOT NULL,
  step_number INTEGER NOT NULL CHECK (step_number > 0),
  status TEXT NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (run_id, endpoint_id)
);

CREATE INDEX IF NOT EXISTS action1_automation_chaining_run_endpoints_status
  ON action1_automation_chaining_run_endpoints (run_id, status);
