const { randomUUID } = require('node:crypto');
const { normalizeDraft } = require('./chainDraft');
const { authenticationMessage } = require('./action1Discovery');
const { createRunClient, endpointIdentity, executionConnection, instanceConfiguration, instanceStartTime, requiresSigning } = require('./action1RunClient');
const { nextOccurrence } = require('./occurrence');
const { recordBatchOutcome, recordStepOutcome } = require('./endpointHistory');
const { applyEndpointRetries } = require('./endpointRetry');
const { signingFailedMessage, signingSetupMessage } = require('./instanceSigner');

const chains = 'action1_automation_chaining_drafts';
const runs = 'action1_automation_chaining_runs';
const endpoints = 'action1_automation_chaining_run_endpoints';
const batches = 'action1_automation_chaining_batches';
const worker = 'action1_automation_chaining_worker';
const minute = 60_000;
const batchSize = 100;
const active = "('queued', 'running')";
const automaticSigningFailed = 'Automatic signing failed. Check the saved passphrase in Settings or sign this batch from the Dashboard.';

function chainId(value) {
  return typeof value === 'string' && value.length <= 256 && value.trim() ? value : '';
}

function nextEnabledRun(schedule, now) {
  const next = nextOccurrence(schedule, now);
  if (schedule.frequency === 'once' && next == null) throw new Error('Set the one-time start date and time in the future.');
  return next;
}

async function setChainEnabled(context, { payload } = {}) {
  const id = chainId(payload?.chainId);
  const enabled = payload?.enabled;
  if (!id || typeof enabled !== 'boolean') return { ok: false, message: 'Select a chain.' };
  const row = await context.db.get(`SELECT * FROM ${chains} WHERE id = ? AND deleted_at IS NULL`, [id]);
  if (!row) return { ok: false, message: 'The chain is no longer available.' };
  if (Number(row.enabled) === 1 && enabled) return { ok: true, enabled: true, nextRunAt: row.next_run_at };
  let next = null;
  let signerRef = null;
  try {
    if (enabled) {
      const definition = normalizeDraft(JSON.parse(row.definition));
      const connection = await executionConnection(context, definition.organizationId);
      if (requiresSigning(connection)) signerRef = await context.action1.provisioner?.bindChainSigner?.(definition.organizationId) ?? null;
      next = nextEnabledRun(definition.schedule, Date.now());
    }
  } catch (error) {
    return { ok: false, message: error.message };
  }
  const changed = await context.db.run(
    `UPDATE ${chains} SET enabled = ?, next_run_at = ?, signer_ref = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND revision = ? AND deleted_at IS NULL`, [enabled ? 1 : 0, next, signerRef, id, row.revision]
  );
  if (!changed.changes) return { ok: false, message: 'This chain changed. Refresh the list and try again.' };
  return { ok: true, enabled, nextRunAt: next };
}

async function insertRun(context, chain, trigger, now, dueAt = null) {
  const definition = normalizeDraft(JSON.parse(chain.definition));
  const id = trigger === 'scheduled' ? chain.id + ':' + dueAt : randomUUID();
  const params = [id, chain.id, JSON.stringify(definition.steps.map(step => step.automationName)),
    new Date(now).toISOString(), trigger, JSON.stringify(definition), chain.signer_ref ?? null, chain.id, chain.revision];
  const due = dueAt == null ? '' : ' AND next_run_at = ?';
  if (due) params.push(dueAt);
  const row = await context.db.run(
    `INSERT INTO ${runs} (id, chain_id, status, step_names, started_at, trigger_type, definition, signer_ref)
      SELECT ?, ?, 'queued', ?, ?, ?, ?, ?
      FROM ${chains} WHERE id = ? AND revision = ? AND enabled = 1 AND deleted_at IS NULL${due}
      ON CONFLICT DO NOTHING`, params
  );
  return row.changes ? id : null;
}

async function runChainNow(context, { payload } = {}) {
  const id = chainId(payload?.chainId);
  if (!id) return { ok: false, message: 'Select a chain.' };
  const row = await context.db.get(`SELECT * FROM ${chains} WHERE id = ? AND enabled = 1 AND deleted_at IS NULL`, [id]);
  if (!row) return { ok: false, message: 'Enable the chain before using Run Now.' };
  try {
    const { organizationId } = JSON.parse(row.definition);
    const connection = await executionConnection(context, organizationId);
    row.signer_ref = requiresSigning(connection)
      ? await context.action1.provisioner?.bindChainSigner?.(organizationId) ?? null : null;
    const runId = await insertRun(context, row, 'manual', Date.now());
    if (!runId) return { ok: false, message: 'This chain already has an active run or was changed. Refresh the list.' };
    return { ok: true, runId, message: 'Run queued.' };
  } catch (error) {
    return { ok: false, message: error.message };
  }
}

async function canRunScheduledSync(context, now = Date.now()) {
  const row = await context.db.get(
    `SELECT 1 AS work
      WHERE EXISTS (SELECT 1 FROM ${chains} WHERE enabled = 1 AND deleted_at IS NULL AND next_run_at <= ?)
         OR EXISTS (SELECT 1 FROM action1_automation_chaining_retries WHERE applied = 0)
         OR EXISTS (SELECT 1 FROM ${runs} WHERE status IN ${active} AND definition IS NOT NULL)`, [now]
  );
  return Boolean(row);
}

async function enqueueDueRuns(context, now) {
  const due = await context.db.all(
    `SELECT * FROM ${chains} WHERE enabled = 1 AND deleted_at IS NULL AND next_run_at <= ? ORDER BY next_run_at`, [now]
  );
  for (const chain of due) {
    const { schedule } = normalizeDraft(JSON.parse(chain.definition));
    const occurrence = Number(chain.next_run_at);
    if (now < occurrence + schedule.retryMinutes * minute) {
      await insertRun(context, chain, 'scheduled', now, occurrence);
    }
    const next = nextOccurrence(schedule, now);
    await context.db.run(`UPDATE ${chains} SET next_run_at = ? WHERE id = ? AND revision = ? AND next_run_at = ?`,
      [next, chain.id, chain.revision, occurrence]);
  }
}

async function loadSnapshot(context, client, run, definition, renew) {
  if (run.snapshot) return JSON.parse(run.snapshot);
  const snapshot = await client.snapshot(definition);
  await renew();
  await context.db.run(`UPDATE ${runs} SET snapshot = ? WHERE id = ?`, [JSON.stringify(snapshot), run.id]);
  return snapshot;
}

async function initializeEndpoints(context, run, snapshot, now) {
  if (run.status !== 'queued') return;
  for (let offset = 0; offset < snapshot.endpoints.length; offset += batchSize) {
    const rows = snapshot.endpoints.slice(offset, offset + batchSize);
    await context.db.run(
      `INSERT INTO ${endpoints} (run_id, endpoint_id, endpoint_name, step_number, status, ready_at)
       VALUES ${rows.map(() => "(?, ?, ?, 1, 'pending', ?)").join(', ')} ON CONFLICT DO NOTHING`,
      rows.flatMap(endpoint => [run.id, endpoint.id, endpoint.name, now])
    );
  }
  await context.db.run(`UPDATE ${runs} SET status = 'running' WHERE id = ?`, [run.id]);
}

async function finish(context, runId, status, now, message = null) {
  await context.db.run(`UPDATE ${runs} SET status = ?, ended_at = ?, message = COALESCE(?, message) WHERE id = ?`,
    [status, new Date(now).toISOString(), message, runId]);
}

async function settleBatch(context, batch, status, message) {
  await recordBatchOutcome(context, batch, status, message ?? null);
  await context.db.run(`UPDATE ${endpoints} SET status = ?, finished = 1, updated_at = CURRENT_TIMESTAMP
    WHERE batch_id = ? AND finished = 0`, [status, batch.id]);
  await context.db.run(`UPDATE ${batches} SET state = 'finished' WHERE id = ?`, [batch.id]);
  if (message) await context.db.run(`UPDATE ${runs} SET message = ? WHERE id = ?`, [message, batch.run_id]);
}

function statusFor(result) {
  const status = String(result?.status || result?.last_status || '').toLowerCase();
  return ['success', 'error', 'warning', 'stopped', 'running'].includes(status) ? status : 'pending';
}

async function pollBatch(context, client, run, definition, batch, now, renew) {
  if (batch.state === 'signed_submitting' && now < Number(batch.deadline_at)) return;
  if (batch.state === 'submitting' || batch.state === 'signed_submitting') {
    return settleBatch(context, batch, 'warning', 'Action1 did not confirm a batch submission. Review Automation History before rerunning.');
  }
  let results;
  try {
    results = await client.results(definition.organizationId, batch.instance_id);
  } catch {
    if (now < Number(batch.deadline_at)) return;
    await renew();
    return settleBatch(context, batch, 'timed_out', 'Marketplace could not confirm all endpoint results before the deadline.');
  }
  await renew();
  const statusById = new Map(results.map(row => [endpointIdentity(row), statusFor(row)]));
  const activeEndpoints = await context.db.all(
    `SELECT endpoint_id, attempt_number FROM ${endpoints} WHERE batch_id = ? AND finished = 0`, [batch.id]
  );
  const step = definition.steps[batch.step_number - 1];
  for (const endpoint of activeEndpoints) {
    let status = statusById.get(endpoint.endpoint_id) || 'pending';
    if (status === 'pending' || status === 'running') {
      if (now < Number(batch.deadline_at)) {
        await context.db.run(`UPDATE ${endpoints} SET status = ?, updated_at = CURRENT_TIMESTAMP
          WHERE run_id = ? AND endpoint_id = ? AND status <> ?`, [status, run.id, endpoint.endpoint_id, status]);
        continue;
      }
      status = 'timed_out';
    }
    await recordStepOutcome(context, batch, endpoint.endpoint_id, status, status === 'timed_out'
      ? 'The endpoint did not finish before the automation completion deadline.' : null, now);
    const outcome = status === 'error' ? 'failure' : status;
    const allowed = Number(endpoint.attempt_number) > 1
      ? status === 'success'
      : step.continueOn === outcome || (step.continueOn === 'either' && ['success', 'error'].includes(status));
    if (allowed && Number(batch.step_number) < definition.steps.length) {
      await context.db.run(`UPDATE ${endpoints}
        SET step_number = step_number + 1, attempt_number = 1, status = 'waiting', ready_at = ?, batch_id = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE run_id = ? AND endpoint_id = ? AND batch_id = ?`,
      [now + step.delayMinutes * minute, run.id, endpoint.endpoint_id, batch.id]);
    } else {
      await context.db.run(`UPDATE ${endpoints} SET status = ?, finished = 1, updated_at = CURRENT_TIMESTAMP
        WHERE run_id = ? AND endpoint_id = ? AND batch_id = ?`, [status, run.id, endpoint.endpoint_id, batch.id]);
    }
  }
  const remaining = await context.db.get(`SELECT 1 AS work FROM ${endpoints} WHERE batch_id = ? AND finished = 0 LIMIT 1`, [batch.id]);
  if (!remaining) await context.db.run(`UPDATE ${batches} SET state = 'finished' WHERE id = ?`, [batch.id]);
  if (run.message === authenticationMessage && activeEndpoints.some(endpoint => statusById.has(endpoint.endpoint_id))) {
    await context.db.run(`UPDATE ${runs} SET message = NULL WHERE id = ? AND message = ?`, [run.id, authenticationMessage]);
  }
}

async function dispatchBatch(context, client, run, definition, snapshot, now, renew, clock) {
  const ready = await context.db.all(`SELECT endpoint_id, step_number FROM ${endpoints}
    WHERE run_id = ? AND finished = 0 AND batch_id IS NULL AND ready_at <= ?
    ORDER BY step_number, ready_at, endpoint_id LIMIT ?`, [run.id, now, batchSize]);
  if (!ready.length) return;
  const stepNumber = Number(ready[0].step_number);
  const ids = ready.filter(row => Number(row.step_number) === stepNumber).map(row => row.endpoint_id);
  const retryMinutes = definition.schedule.retryMinutes ?? 1440;
  const start = now + client.startDelay;
  const batch = { id: randomUUID(), run_id: run.id, step_number: stepNumber };
  await context.db.run(`INSERT INTO ${batches} (id, run_id, step_number, state, deadline_at)
    VALUES (?, ?, ?, 'submitting', ?)`, [batch.id, run.id, stepNumber, start + retryMinutes * minute]);
  const claim = await context.db.run(`UPDATE ${endpoints} SET batch_id = ?, status = ?, updated_at = CURRENT_TIMESTAMP
    WHERE run_id = ? AND endpoint_id IN (${ids.map(() => '?').join(', ')}) AND batch_id IS NULL`,
  [batch.id, client.managedSigning ? 'awaiting_signature' : 'pending', run.id, ...ids]);
  if (Number(claim.changes) !== ids.length) {
    return settleBatch(context, batch, 'warning', 'The endpoint batch could not be claimed for submission.');
  }
  await renew();
  const step = snapshot.steps[stepNumber - 1];
  if (client.managedSigning) {
    await context.db.run(`UPDATE ${batches} SET state = 'awaiting_signature' WHERE id = ?`, [batch.id]);
    return tryAutomaticSigning(context, client, run, definition, snapshot, batch, now, renew, clock);
  }
  let submit = () => client.submit(definition, step, ids, batch.id, start, retryMinutes);
  if (client.etp) {
    let signed;
    try {
      signed = await client.signInstance(definition, step, batch.id, start);
      if (start - Math.max(clock(), now) <= 20_000) throw new Error('The signed start time is too close.');
    } catch (error) {
      await renew();
      return settleBatch(context, batch, 'error', error.message === signingSetupMessage ? signingSetupMessage : signingFailedMessage);
    }
    await renew();
    submit = () => client.submitSigned(signed, ids);
  }
  const submitted = await submitClaimedBatch(context, batch, submit, renew);
  if (submitted && client.etp && [signingSetupMessage, signingFailedMessage].includes(run.message)) {
    await context.db.run(`UPDATE ${runs} SET message = NULL WHERE id = ? AND message IN (?, ?)`,
      [batch.run_id, signingSetupMessage, signingFailedMessage]);
  }
}

async function submitClaimedBatch(context, batch, submit, renew, completionDeadline = null) {
  let response;
  try {
    response = await submit();
    if (typeof response?.id !== 'string' || !response.id.trim()) throw new Error('Missing instance ID.');
  } catch (error) {
    await renew();
    const code = Number(error.response?.status);
    const rejected = [400, 401, 403, 404, 409, 422, 429].includes(code);
    const detail = rejected ? submissionErrorDetail(error.response) : '';
    await settleBatch(context, batch, rejected ? 'error' : 'warning', rejected
      ? 'Action1 rejected a batch (HTTP ' + code + '). ' + (detail || 'Review the Action1 connection and automation.')
      : 'Action1 did not confirm a batch submission. Review Automation History before rerunning.');
    return false;
  }
  await renew();
  await context.db.run(`UPDATE ${batches} SET state = 'submitted', instance_id = ?, deadline_at = COALESCE(?, deadline_at)
    WHERE id = ?`, [response.id, completionDeadline, batch.id]);
  return true;
}

function submissionErrorDetail(response) {
  const body = response.data;
  const messages = [body?.user_message, body?.developer_message, body?.error_description, body?.message]
    .filter(value => typeof value === 'string' && !/[{}<>]|-----BEGIN|\bbearer\s+\S|\b(?:passphrase|password|client.secret|api.secret|private.key|access.token|authorization|cookie|object_signature)\b["'\s]*[:=]/i.test(value))
    .map(value => value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 350))
    .filter(Boolean);
  const requestId = response.headers?.['x-request-id'] || response.headers?.['x-correlation-id'];
  const detail = [...new Set(messages)].slice(0, 2).join(' ');
  return [detail, typeof requestId === 'string' && /^[a-zA-Z0-9._:-]{1,100}$/.test(requestId)
    ? 'Request ID ' + requestId + '.' : ''].filter(Boolean).join(' ');
}

async function submitManagedBatch(context, client, batch, signed, start, renew = async () => {}) {
  const targets = await context.db.all(`SELECT endpoint_id FROM ${endpoints}
    WHERE batch_id = ? AND finished = 0 ORDER BY endpoint_id`, [batch.id]);
  if (!targets.length || targets.length > batchSize) throw new Error('This batch has an invalid endpoint scope.');
  const claim = await context.db.run(`UPDATE ${batches} SET state = 'signed_submitting', deadline_at = ?
    WHERE id = ? AND state = 'awaiting_signature'`, [start, batch.id]);
  if (!claim.changes) return false;
  await context.db.run(`UPDATE ${endpoints} SET status = 'pending', updated_at = CURRENT_TIMESTAMP
    WHERE batch_id = ? AND finished = 0`, [batch.id]);
  const submitted = await submitClaimedBatch(context, batch, () => client.submitSigned(signed, targets.map(row => row.endpoint_id)),
    renew, start + Number(signed.configuration.retry_minutes) * minute);
  if (submitted) await context.db.run(`UPDATE ${runs} SET message = NULL WHERE id = ? AND message = ?`,
    [batch.run_id, automaticSigningFailed]);
  return submitted;
}

async function tryAutomaticSigning(context, client, run, definition, snapshot, batch, now, renew, clock) {
  if (!client.managedSigning || !run.signer_ref) return;
  const start = Math.max(now, clock()) + client.startDelay;
  const configuration = instanceConfiguration(definition, snapshot.steps[batch.step_number - 1], randomUUID(), instanceStartTime(start));
  let signature;
  try {
    signature = await context.action1.provisioner.signChainBatch(run.signer_ref, configuration);
  } catch {
    await renew();
    await context.db.run(`UPDATE ${runs} SET message = ?
      WHERE id = ? AND EXISTS (SELECT 1 FROM ${batches} WHERE id = ? AND state = 'awaiting_signature')`,
    [automaticSigningFailed, run.id, batch.id]);
    return;
  }
  await renew();
  if (signature && start - Math.max(now, clock()) > 20_000) {
    await submitManagedBatch(context, client, batch, { configuration, signature }, start, renew);
  }
}

async function processChainRuns(context, now = Date.now(), getClient = createRunClient, clock = Date.now) {
  const owner = randomUUID();
  const lease = 180_000;
  const acquired = await context.db.run(
    `INSERT INTO ${worker} (id, owner, lease_until) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE
      SET owner = excluded.owner, lease_until = excluded.lease_until WHERE ${worker}.lease_until <= ?`,
    [owner, now + lease, now]
  );
  if (!acquired.changes) return { ok: true };

  async function renew() {
    const time = Math.max(clock(), now);
    const result = await context.db.run(`UPDATE ${worker} SET lease_until = ? WHERE id = 1 AND owner = ?`, [time + lease, owner]);
    if (!result.changes) throw new Error('The chain worker lease was lost.');
  }

  try {
    await applyEndpointRetries(context, now);
    await enqueueDueRuns(context, now);
    // An enqueue already in flight when the chain was deleted can still commit.
    await context.db.run(`UPDATE ${runs} SET status = 'stopped', ended_at = ?,
        message = 'The chain was deleted before the run started.'
      WHERE status = 'queued' AND chain_id IN (SELECT id FROM ${chains} WHERE deleted_at IS NOT NULL)`,
    [new Date(now).toISOString()]);
    const activeRuns = await context.db.all(`SELECT r.* FROM ${runs} r JOIN ${chains} c ON c.id = r.chain_id
      WHERE r.status IN ${active} AND r.definition IS NOT NULL AND c.deleted_at IS NULL ORDER BY r.started_at, r.id`);
    if (!activeRuns.length) return { ok: true };
    let client;
    try {
      client = await getClient(context);
    } catch (error) {
      for (const run of activeRuns) {
        if (run.status === 'queued') await finish(context, run.id, 'completed_with_errors', now, error.message);
        else await context.db.run(`UPDATE ${runs} SET message = ? WHERE id = ?`, [error.message, run.id]);
      }
      return { ok: true };
    }
    for (const run of activeRuns) {
      await renew();
      const definition = JSON.parse(run.definition);
      let snapshot;
      try {
        snapshot = await loadSnapshot(context, client, run, definition, renew);
      } catch (error) {
        await renew();
        await finish(context, run.id, 'completed_with_errors', now, error.message);
        continue;
      }
      if (client.action1Base !== snapshot.action1Base || (snapshot.etp && !client.etp)) {
        await context.db.run(`UPDATE ${runs} SET message = ? WHERE id = ?`,
          ['Restore the Action1 connection used to start this run.', run.id]);
        continue;
      }
      await renew();
      await initializeEndpoints(context, run, snapshot, now);
      const pending = await context.db.all(`SELECT * FROM ${batches}
        WHERE run_id = ? AND state <> 'finished' ORDER BY deadline_at, id`, [run.id]);
      for (const batch of pending) {
        await renew();
        if (batch.state === 'awaiting_signature') await tryAutomaticSigning(context, client, run, definition, snapshot, batch, now, renew, clock);
        else await pollBatch(context, client, run, definition, batch, now, renew);
      }
      await renew();
      await dispatchBatch(context, client, run, definition, snapshot, Math.max(now, clock()), renew, clock);
      const counts = await context.db.get(`SELECT
        SUM(CASE WHEN finished = 0 THEN 1 ELSE 0 END) AS remaining,
        SUM(CASE WHEN status <> 'success' THEN 1 ELSE 0 END) AS exceptions
        FROM ${endpoints} WHERE run_id = ?`, [run.id]);
      if (!Number(counts.remaining)) await finish(context, run.id,
        Number(counts.exceptions) ? 'completed_with_errors' : 'completed', now);
    }
    return { ok: true };
  } finally {
    await context.db.run(`DELETE FROM ${worker} WHERE id = 1 AND owner = ?`, [owner]);
  }
}

module.exports = { canRunScheduledSync, nextEnabledRun, processChainRuns, runChainNow, setChainEnabled, submitManagedBatch };
