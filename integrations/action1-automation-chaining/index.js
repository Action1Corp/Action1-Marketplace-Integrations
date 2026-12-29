const { randomUUID } = require('node:crypto');
const { createDiscovery } = require('./action1Discovery');
const { requiresSigning } = require('./action1RunClient');
const { normalizeDraft } = require('./chainDraft');
const { getDashboard, getRunEndpoints, listRuns } = require('./dashboardStore');
const { getEndpointHistory, getEndpointDiagnostics } = require('./endpointHistory');
const { retryEndpoint, retryFailedEndpoints } = require('./endpointRetry');
const { prepareBatchSigning, submitSignedBatch } = require('./batchSigning');
const { canRunScheduledSync, nextEnabledRun, processChainRuns, runChainNow, setChainEnabled } = require('./execution');

const table = 'action1_automation_chaining_drafts';

function parseRow(row) {
  return { ...JSON.parse(row.definition), id: row.id, revision: Number(row.revision), updatedAt: row.updated_at,
    state: row.enabled == null ? 'draft' : Number(row.enabled) === 1 ? 'enabled' : 'disabled',
    nextRunAt: row.next_run_at == null ? null : Number(row.next_run_at) };
}

async function listChains(context) {
  const rows = await context.db.all(`SELECT * FROM ${table} WHERE deleted_at IS NULL ORDER BY updated_at DESC, id`);
  return { ok: true, chains: rows.map(parseRow) };
}

async function getChainSigningRequirement(context) {
  const hasSavedPassphrase = context.action1.provisioner?.hasSavedChainPassphrase;
  const connection = await context.action1.getCredentials();
  const manualSigning = Boolean(requiresSigning(connection) && hasSavedPassphrase && !(await hasSavedPassphrase()));
  return { ok: true, manualSigning };
}

async function deleteChain(context, { payload } = {}) {
  const id = payload?.chainId;
  if (typeof id !== 'string' || !id.trim() || id.length > 256) {
    return { ok: false, message: 'Select a chain.' };
  }
  const result = await context.db.run(
    `UPDATE ${table} SET deleted_at = CURRENT_TIMESTAMP, enabled = 0, next_run_at = NULL,
       revision = revision + 1, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND deleted_at IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM action1_automation_chaining_runs
         WHERE chain_id = ? AND status IN ('queued', 'running')
       )
       AND NOT EXISTS (
         SELECT 1 FROM action1_automation_chaining_retries q
         JOIN action1_automation_chaining_runs r ON r.id = q.run_id
         WHERE r.chain_id = ? AND q.applied = 0
       )`, [id, id, id]
  );
  if (result.changes) return { ok: true };
  const row = await context.db.get(`SELECT id FROM ${table} WHERE id = ? AND deleted_at IS NULL`, [id]);
  return { ok: false, message: row
    ? 'Wait for queued or running work to finish before deleting this chain.'
    : 'The chain is no longer available.' };
}

async function saveChain(context, { payload }) {
  const value = payload?.draft;
  let definition;
  try {
    definition = JSON.stringify(normalizeDraft(value));
  } catch (error) {
    return { ok: false, message: error.message };
  }
  const id = value.id || randomUUID();
  if (value.id) {
    if (typeof id !== 'string' || !Number.isSafeInteger(value.revision) || value.revision < 1) {
      return { ok: false, message: 'Reload the chain before saving.' };
    }
    const stored = await context.db.get(`SELECT * FROM ${table} WHERE id = ? AND revision = ? AND deleted_at IS NULL`, [id, value.revision]);
    let next = null;
    const schedule = JSON.parse(definition).schedule;
    const reschedule = Number(stored?.enabled) === 1 &&
      JSON.stringify(JSON.parse(stored.definition).schedule) !== JSON.stringify(schedule);
    if (reschedule) {
      try {
        next = nextEnabledRun(schedule, Date.now());
      } catch (error) {
        return { ok: false, message: error.message };
      }
    }
    // Scope changes must never reuse a different editor’s automatic signing authorization.
    const signerRef = stored?.definition === definition ? stored.signer_ref : null;
    const result = stored && await context.db.run(
      `UPDATE ${table} SET definition = ?, next_run_at = CASE WHEN ? = 1 THEN ? ELSE next_run_at END,
        signer_ref = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND revision = ? AND deleted_at IS NULL`,
      [definition, reschedule ? 1 : 0, next, signerRef ?? null, id, value.revision]
    );
    if (!result?.changes) return { ok: false, message: 'This chain changed since it was opened. Close the wizard and reload the chain.' };
  } else {
    await context.db.run(`INSERT INTO ${table} (id, definition) VALUES (?, ?)`, [id, definition]);
  }
  const row = await context.db.get(`SELECT * FROM ${table} WHERE id = ?`, [id]);
  return { ok: true, chain: parseRow(row) };
}

async function listOrganizations(context) {
  const { list } = await createDiscovery(context);
  const organizations = await list('/organizations', 'organizations', row => ({
    id: row.id || row.org_id || row.organization_id,
    name: row.name || row.org_name || row.organization_name
  }));
  return { ok: true, organizations };
}

async function listOrganizationResources(context, { payload }) {
  const id = typeof payload?.organizationId === 'string' ? payload.organizationId.trim() : '';
  if (!id || id.length > 256 || ['all', '.', '..'].includes(id.toLowerCase())) {
    return { ok: false, message: 'Choose an Action1 organization.' };
  }
  const resource = payload.resource ?? 'all';
  if (!['all', 'targets', 'automations'].includes(resource)) {
    return { ok: false, message: 'Choose a resource to refresh.' };
  }
  const segment = encodeURIComponent(id);
  const { list } = await createDiscovery(context);
  const requests = [];
  if (resource !== 'automations') {
    requests.push(['groups', list('/endpoints/groups/' + segment, 'endpoint groups')]);
    requests.push(['endpoints', list('/endpoints/managed/' + segment, 'endpoints', row => ({
      id: row.id,
      name: row.name || row.endpoint_name || row.hostname
    }))]);
  }
  if (resource !== 'targets') {
    requests.push(['automations', list('/automations/schedules/' + segment, 'automations', row => ({
      id: row.id,
      name: row.name || row.configuration?.name
    }))]);
  }
  const result = await Promise.all(requests.map(async ([key, request]) => [key, await request]));
  return { ok: true, ...Object.fromEntries(result) };
}

module.exports = { canRunScheduledSync, actions: {
  'process-chain-runs': context => processChainRuns(context),
  'set-chain-enabled': setChainEnabled,
  'run-chain-now': runChainNow,
  'get-dashboard': getDashboard,
  'list-chain-runs': listRuns,
  'get-run-endpoints': getRunEndpoints,
  'prepare-batch-signing': prepareBatchSigning,
  'submit-signed-batch': submitSignedBatch,
  'get-endpoint-history': getEndpointHistory,
  'get-endpoint-diagnostics': getEndpointDiagnostics,
  'retry-endpoint': retryEndpoint,
  'retry-failed-endpoints': retryFailedEndpoints,
  'list-chains': listChains,
  'get-chain-signing-requirement': getChainSigningRequirement,
  'delete-chain': deleteChain,
  'list-organizations': listOrganizations,
  'list-organization-resources': listOrganizationResources,
  'save-chain': saveChain
} };
