const { endpointPageSize, endpointStatuses, normalizeEndpointSort, runPageSize } = require('./runStatus.mjs');

const runsTable = 'action1_automation_chaining_runs';
const endpointsTable = 'action1_automation_chaining_run_endpoints';
const batchesTable = 'action1_automation_chaining_batches';
const displayedRunStatus = `CASE WHEN r.status = 'running' AND EXISTS (
  SELECT 1 FROM ${batchesTable} b WHERE b.run_id = r.id AND b.state = 'awaiting_signature'
) THEN 'awaiting_signature' ELSE r.status END`;
const sortColumns = { name: 'LOWER(endpoint_name)', stepNumber: 'step_number', status: 'status', updatedAt: 'updated_at' };
const queuedRetry = `EXISTS (
  SELECT 1 FROM action1_automation_chaining_retries q
  WHERE q.run_id = e.run_id AND q.endpoint_id = e.endpoint_id AND q.step_number = e.step_number
    AND q.attempt_number = e.attempt_number + 1 AND q.applied = 0
)`;

function offsetOf(value, size) {
  const offset = (Number(value ?? 1) - 1) * size;
  return Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
}

function isId(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 256;
}

async function getDashboard(context) {
  const rows = await context.db.all(
    `SELECT d.id, d.definition, r.id AS last_run_id, ${displayedRunStatus} AS last_run_status,
            r.started_at AS last_run_at, COALESCE(r.total_runs, 0) AS total_runs
       FROM action1_automation_chaining_drafts d
       LEFT JOIN (
         SELECT id, chain_id, status, started_at,
                COUNT(*) OVER (PARTITION BY chain_id) AS total_runs,
                ROW_NUMBER() OVER (PARTITION BY chain_id ORDER BY started_at DESC, id DESC) AS position
           FROM ${runsTable}
       ) r ON r.chain_id = d.id AND r.position = 1
       WHERE d.deleted_at IS NULL
       ORDER BY CASE WHEN r.started_at IS NULL THEN 1 ELSE 0 END, r.started_at DESC, d.updated_at DESC, d.id`
  );

  return { ok: true, chains: rows.map(row => {
    const { name, organizationName, steps } = JSON.parse(row.definition);
    return {
      id: row.id, name, organizationName, stepCount: steps.length,
      runCount: Number(row.total_runs), lastRunId: row.last_run_id,
      lastRunAt: row.last_run_at, lastRunStatus: row.last_run_status
    };
  }) };
}

async function listRuns(context, { payload } = {}) {
  const chainId = payload?.chainId;
  if (!isId(chainId)) return { ok: false, message: 'Select a chain.' };
  const offset = offsetOf(payload.page, runPageSize);
  const [rows, total] = await Promise.all([
    context.db.all(
      `SELECT r.id, ${displayedRunStatus} AS status, r.started_at, r.ended_at, r.trigger_type, r.message,
               COUNT(e.endpoint_id) AS endpoint_count
         FROM (
           SELECT id, status, started_at, ended_at, trigger_type, message FROM ${runsTable}
            WHERE chain_id = ? ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?
         ) r
         LEFT JOIN ${endpointsTable} e ON e.run_id = r.id
         GROUP BY r.id, r.status, r.started_at, r.ended_at, r.trigger_type, r.message
         ORDER BY r.started_at DESC, r.id DESC`,
      [chainId, runPageSize, offset]
    ),
    context.db.get(`SELECT COUNT(*) AS total FROM ${runsTable} WHERE chain_id = ?`, [chainId])
  ]);
  return { ok: true, total: Number(total.total), runs: rows.map(row => ({
    id: row.id, status: row.status, startedAt: row.started_at, endedAt: row.ended_at, endpointCount: Number(row.endpoint_count),
    trigger: row.trigger_type, message: row.message
  })) };
}

async function getRunEndpoints(context, { payload } = {}) {
  const { chainId, runId, page, status } = payload ?? {};
  if (!isId(chainId) || !isId(runId)) return { ok: false, message: 'Select a chain run.' };
  if (status && !Object.hasOwn(endpointStatuses, status)) return { ok: false, message: 'Choose an endpoint status.' };
  const run = await context.db.get(
    `SELECT r.id, r.status, r.step_names, r.started_at, r.ended_at, c.enabled,
            CASE WHEN r.snapshot IS NULL THEN 0 ELSE 1 END AS has_snapshot
       FROM ${runsTable} r JOIN action1_automation_chaining_drafts c ON c.id = r.chain_id
       WHERE r.id = ? AND r.chain_id = ?`, [runId, chainId]
  );
  if (!run) return { ok: false, message: 'This run is no longer available for the selected chain.' };
  const filters = ['run_id = ?'];
  const params = [runId];
  if (status) {
    filters.push('status = ?');
    params.push(status);
  }
  if (typeof payload.search === 'string' && payload.search.trim()) {
    filters.push("LOWER(endpoint_name) LIKE ? ESCAPE '!'");
    params.push('%' + payload.search.trim().slice(0, 120).toLowerCase().replace(/[!%_]/g, '!$&') + '%');
  }
  const where = filters.join(' AND ');
  const { column, direction } = normalizeEndpointSort(payload.sort);
  const order = sortColumns[column] + ' ' + direction.toUpperCase() +
    (column === 'name' ? '' : ', LOWER(endpoint_name) ASC') + ', endpoint_id ASC';
  const retriesAllowed = Boolean(Number(run.enabled) && Number(run.has_snapshot));
  const [rows, filtered, totals, pendingSignatures] = await Promise.all([
    context.db.all(
      `SELECT endpoint_id, endpoint_name, step_number, status, updated_at, finished, attempt_number,
        CASE WHEN ${queuedRetry} THEN 1 ELSE 0 END AS retry_queued FROM ${endpointsTable} e
        WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`,
      [...params, endpointPageSize, offsetOf(page, endpointPageSize)]
    ),
    context.db.get(`SELECT COUNT(*) AS total FROM ${endpointsTable} WHERE ${where}`, params),
    context.db.all(`SELECT e.status, COUNT(*) AS total,
      SUM(CASE WHEN e.status = 'error' AND e.finished = 1 AND NOT ${queuedRetry} THEN 1 ELSE 0 END) AS retryable
      FROM ${endpointsTable} e WHERE e.run_id = ? GROUP BY e.status`, [runId]),
    context.db.all(`SELECT b.id, b.step_number, COUNT(e.endpoint_id) AS endpoint_count
      FROM ${batchesTable} b JOIN ${endpointsTable} e ON e.batch_id = b.id AND e.finished = 0
      WHERE b.run_id = ? AND b.state = 'awaiting_signature'
      GROUP BY b.id, b.step_number ORDER BY b.step_number, b.id`, [runId])
  ]);
  return {
    ok: true,
    run: { id: run.id, status: run.status === 'running' && pendingSignatures.length ? 'awaiting_signature' : run.status,
      startedAt: run.started_at, endedAt: run.ended_at, stepNames: JSON.parse(run.step_names) },
    total: Number(filtered.total),
    retryableCount: retriesAllowed ? Number(totals.find(row => row.status === 'error')?.retryable ?? 0) : 0,
    counts: Object.fromEntries(totals.map(row => [row.status, Number(row.total)])),
    pendingSignatures: pendingSignatures.map(row => ({
      id: row.id, step: Number(row.step_number), endpointCount: Number(row.endpoint_count)
    })),
    endpoints: rows.map(row => ({
      id: row.endpoint_id, name: row.endpoint_name, stepNumber: Number(row.step_number), status: row.status, updatedAt: row.updated_at,
      attempt: Number(row.attempt_number), retryQueued: Boolean(Number(row.retry_queued)),
      canRetry: retriesAllowed && row.status === 'error' && Boolean(Number(row.finished))
    }))
  };
}

module.exports = { getDashboard, getRunEndpoints, listRuns };
