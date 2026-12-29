CREATE TABLE IF NOT EXISTS action1_automation_chaining_endpoint_steps (
  run_id TEXT NOT NULL,
  endpoint_id TEXT NOT NULL,
  step_number INTEGER NOT NULL CHECK (step_number > 0),
  status TEXT NOT NULL,
  batch_id TEXT REFERENCES action1_automation_chaining_batches(id),
  message TEXT,
  updated_at TIMESTAMP NOT NULL,
  PRIMARY KEY (run_id, endpoint_id, step_number),
  FOREIGN KEY (run_id, endpoint_id)
    REFERENCES action1_automation_chaining_run_endpoints(run_id, endpoint_id)
);
