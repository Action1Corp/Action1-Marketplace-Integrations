const { executionConnection } = require('./action1RunClient');

const chains = 'action1_automation_chaining_drafts';
const runs = 'action1_automation_chaining_runs';
const endpoints = 'action1_automation_chaining_run_endpoints';
const steps = 'action1_automation_chaining_endpoint_steps';
const attempts = 'action1_automation_chaining_step_attempts';
const retries = 'action1_automation_chaining_retries';
const active = "('queued', 'running')";

function isId(id) {
  return typeof id === 'string' && id.length <= 256 && Boolean(id.trim());
}

async function retryConnectionIssue(context, run) {
  if (run.deleted_at) return 'This chain was deleted.';
  if (!Number(run.enabled)) return 'Enable the chain before retrying failed endpoints.';
  if (!run.snapshot) return 'This run’s saved automation actions are unavailable.';
  try {
    const connection = await executionConnection(context);
    if (connection.baseUrl !== JSON.parse(run.snapshot).action1Base) {
      return 'Restore the Action1 connection used to start this run before retrying.';
    }
  } catch (error) {
    return error.message;
  }
  return '';
}

function queueRetries(context, chainId, runId, endpoint) {
  const single = endpoint ? ' AND e.endpoint_id = ? AND e.step_number = ? AND e.attempt_number = ?' : '';
  const inputs = endpoint ? [endpoint.id, endpoint.step_number, endpoint.attempt_number] : [];
  return context.db.run(`INSERT INTO ${retries} (run_id, endpoint_id, step_number, attempt_number, requested_at)
    SELECT e.run_id, e.endpoint_id, e.step_number, e.attempt_number + 1, ?
      FROM ${endpoints} e JOIN ${runs} r ON r.id = e.run_id JOIN ${chains} c ON c.id = r.chain_id
     WHERE e.run_id = ? AND r.chain_id = ? AND e.finished = 1 AND e.status = 'error'
       AND c.enabled = 1 AND c.deleted_at IS NULL AND r.snapshot IS NOT NULL${single}
    ON CONFLICT DO NOTHING`, [Date.now(), runId, chainId, ...inputs]);
}

async function retryEndpoint(context, { payload } = {}) {
  const { chainId, runId, endpointId } = payload ?? {};
  if (![chainId, runId, endpointId].every(isId)) return { ok: false, message: 'Select a failed endpoint.' };
  const target = await context.db.get(
    `SELECT e.step_number, e.attempt_number, e.status, e.finished, r.snapshot, c.enabled, c.deleted_at
       FROM ${endpoints} e JOIN ${runs} r ON r.id = e.run_id JOIN ${chains} c ON c.id = r.chain_id
      WHERE r.chain_id = ? AND e.run_id = ? AND e.endpoint_id = ?`, [chainId, runId, endpointId]
  );
  if (!target || target.status !== 'error' || !Number(target.finished)) {
    return { ok: false, message: 'Only endpoints that finished with an Error can be retried.' };
  }
  const issue = await retryConnectionIssue(context, target);
  if (issue) return { ok: false, message: issue };
  await queueRetries(context, chainId, runId, { ...target, id: endpointId });
  const queued = await context.db.get(`SELECT 1 AS queued FROM ${retries}
    WHERE run_id = ? AND endpoint_id = ? AND step_number = ? AND attempt_number = ?`,
  [runId, endpointId, target.step_number, Number(target.attempt_number) + 1]);
  return queued ? { ok: true, message: 'Retry queued for the failed step.' }
    : { ok: false, message: 'This endpoint changed before the retry could be queued. Refresh the run and try again.' };
}

async function retryFailedEndpoints(context, { payload } = {}) {
  const { chainId, runId } = payload ?? {};
  if (![chainId, runId].every(isId)) return { ok: false, message: 'Select a chain run.' };
  const run = await context.db.get(`SELECT r.snapshot, c.enabled, c.deleted_at FROM ${runs} r
    JOIN ${chains} c ON c.id = r.chain_id WHERE r.id = ? AND r.chain_id = ?`, [runId, chainId]);
  if (!run) return { ok: false, message: 'This run is no longer available for the selected chain.' };
  const issue = await retryConnectionIssue(context, run);
  if (issue) return { ok: false, message: issue };
  const saved = await queueRetries(context, chainId, runId);
  const queuedCount = Number(saved.changes);
  return {
    ok: true, queuedCount,
    message: queuedCount ? 'Retry queued for ' + queuedCount + (queuedCount === 1 ? ' failed endpoint.' : ' failed endpoints.')
      : 'No failed endpoints are available to retry. Refresh the run for the latest status.'
  };
}

async function applyEndpointRetries(context, now) {
  const queue = await context.db.all(`SELECT q.*, r.chain_id, c.deleted_at
    FROM ${retries} q JOIN ${runs} r ON r.id = q.run_id JOIN ${chains} c ON c.id = r.chain_id
    WHERE q.applied = 0 ORDER BY q.requested_at, q.run_id, q.endpoint_id`);
  for (const item of queue) {
    const key = [item.run_id, item.endpoint_id, item.step_number, item.attempt_number];
    const previousAttempt = Number(item.attempt_number) - 1;
    const current = await context.db.get(`SELECT step_number, attempt_number, status, finished
      FROM ${endpoints} WHERE run_id = ? AND endpoint_id = ?`, key.slice(0, 2));
    const matches = !item.deleted_at && Number(current?.step_number) === Number(item.step_number) &&
      Number(current?.attempt_number) === previousAttempt && current.status === 'error' && Number(current.finished) === 1;
    if (matches) {
      const run = await context.db.get(`SELECT status FROM ${runs} WHERE id = ?`, [item.run_id]);
      if (!['queued', 'running'].includes(run.status)) {
        try {
          const reopened = await context.db.run(`UPDATE ${runs} SET status = 'running', ended_at = NULL
            WHERE id = ? AND EXISTS (SELECT 1 FROM ${chains} WHERE id = ? AND deleted_at IS NULL) AND NOT EXISTS (
              SELECT 1 FROM ${runs} WHERE chain_id = ? AND id <> ? AND status IN ${active}
            )`, [item.run_id, item.chain_id, item.chain_id, item.run_id]);
          if (!reopened.changes) continue;
        } catch (error) {
          if (error.code === '23505' || /UNIQUE constraint failed/.test(error.message)) continue;
          throw error;
        }
      }
      await context.db.run(`INSERT INTO ${attempts}
        (run_id, endpoint_id, step_number, attempt_number, status, batch_id, message, updated_at)
        SELECT e.run_id, e.endpoint_id, e.step_number, e.attempt_number, e.status, e.batch_id, s.message, e.updated_at
          FROM ${endpoints} e LEFT JOIN ${steps} s
            ON s.run_id = e.run_id AND s.endpoint_id = e.endpoint_id
            AND s.step_number = e.step_number AND s.attempt_number = e.attempt_number
         WHERE e.run_id = ? AND e.endpoint_id = ? AND e.step_number = ? AND e.attempt_number = ?
        ON CONFLICT DO NOTHING`, [...key.slice(0, 3), previousAttempt]);
      await context.db.run(`UPDATE ${endpoints}
        SET status = 'pending', attempt_number = ?, finished = 0, ready_at = ?, batch_id = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE run_id = ? AND endpoint_id = ? AND step_number = ? AND attempt_number = ? AND finished = 1 AND status = 'error'`,
      [item.attempt_number, now, ...key.slice(0, 3), previousAttempt]);
    }
    await context.db.run(`UPDATE ${retries} SET applied = 1
      WHERE run_id = ? AND endpoint_id = ? AND step_number = ? AND attempt_number = ?`, key);
  }
}

module.exports = { applyEndpointRetries, retryEndpoint, retryFailedEndpoints };
