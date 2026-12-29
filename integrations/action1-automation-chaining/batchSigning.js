const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { createRunClient, etpStartDelay, executionConnection, instanceConfiguration, instanceStartTime, requiresSigning } = require('./action1RunClient');
const { submitManagedBatch } = require('./execution');

const startFormat = /^(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})$/;

async function pendingBatch(context, payload) {
  const { chainId, runId, batchId } = payload ?? {};
  if (![chainId, runId, batchId].every(id => typeof id === 'string' && id.length > 0 && id.length <= 256)) {
    throw new Error('Select a batch waiting for a signature.');
  }
  const batch = await context.db.get(`SELECT b.*, r.definition, r.snapshot
    FROM action1_automation_chaining_batches b JOIN action1_automation_chaining_runs r ON r.id = b.run_id
    JOIN action1_automation_chaining_drafts c ON c.id = r.chain_id
    WHERE b.id = ? AND r.id = ? AND c.id = ? AND c.deleted_at IS NULL
      AND r.status = 'running' AND b.state = 'awaiting_signature'`, [batchId, runId, chainId]);
  if (!batch) throw new Error('This batch is no longer waiting for a signature. Refresh the run.');
  const definition = JSON.parse(batch.definition);
  const snapshot = JSON.parse(batch.snapshot);
  const connection = await executionConnection(context);
  if (!requiresSigning(connection) || connection.baseUrl !== snapshot.action1Base) {
    throw new Error('Restore the ETP connection used to start this batch.');
  }
  return { batch, definition, step: snapshot.steps[batch.step_number - 1], connection, signer: context.action1.provisioner };
}

const intent = (batch, configuration) => ({
  idempotencyKey: `chain-batch:${batch.id}:${configuration.id}`, objects: [{ id: batch.id, configuration }]
});

async function prepareBatchSigning(context, { payload } = {}) {
  const { batch, definition, step, signer } = await pendingBatch(context, payload);
  const configuration = instanceConfiguration(definition, step, randomUUID(), instanceStartTime(Date.now() + etpStartDelay));
  return signer.prepareSigning(intent(batch, configuration));
}

async function submitSignedBatch(context, { payload } = {}) {
  const { batch, definition, step, connection, signer } = await pendingBatch(context, payload);
  const { signingId, digest } = payload;
  const job = await signer.getSigning(signingId);
  const object = job?.objects?.[0];
  const result = job?.results?.[0];
  const configuration = object?.configuration;
  const signature = result?.signature;
  const start = typeof configuration?.start_time === 'string' && startFormat.test(configuration.start_time)
    ? Date.parse(configuration.start_time.replace(startFormat, '$1T$2:$3:$4Z')) : NaN;
  if (job?.id !== signingId || job?.digest !== digest || job?.state !== 'signed' || job?.purpose !== 'sign-only' ||
      job?.integrationId !== context.integrationId || job?.origin !== new URL(connection.baseUrl).origin ||
      !(job.expiresAt > Date.now()) || job.objects?.length !== 1 || job.results?.length !== 1 ||
      object?.id !== batch.id || result?.id !== batch.id || !signature || !Number.isFinite(start) || !configuration?.id) {
    throw new Error('The signing request does not match this batch. Sign the batch again.');
  }
  const expected = instanceConfiguration(definition, step, configuration.id, configuration.start_time);
  expected.actions = expected.actions.map((action, index) => ({ ...action, id: configuration.actions?.[index]?.id }));
  if (!expected.actions.every(action => action.id) || !isDeepStrictEqual(configuration, expected)) {
    throw new Error('The signed configuration changed. Sign the batch again.');
  }
  const current = await signer.prepareSigning(intent(batch, configuration));
  if (current.signingId !== signingId || current.digest !== digest || current.outcome !== 'signed') {
    throw new Error('The signing request changed. Sign the batch again.');
  }
  const client = await createRunClient(context);
  if (!client.etp || client.action1Base !== connection.baseUrl) throw new Error('The ETP connection changed. Sign the batch again.');
  const timeUntilStart = start - Date.now();
  if (timeUntilStart <= 20_000 || timeUntilStart > 120_000) {
    throw new Error('The signed start time is outside the Action1 submission window. Sign the batch again.');
  }
  const submitted = await submitManagedBatch(context, client, batch, { configuration, signature }, start);
  return { ok: true, message: submitted ? 'Signed batch submitted to Action1.' : 'Review the current batch status in the Dashboard.' };
}

module.exports = { prepareBatchSigning, submitSignedBatch };
