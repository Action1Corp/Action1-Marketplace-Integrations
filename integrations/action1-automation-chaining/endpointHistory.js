const { createDiscovery } = require('./action1Discovery');

const stepsTable = 'action1_automation_chaining_endpoint_steps';
const endpointTable = 'action1_automation_chaining_run_endpoints';
const batchTable = 'action1_automation_chaining_batches';
const runTable = 'action1_automation_chaining_runs';
const attemptTable = 'action1_automation_chaining_step_attempts';

function upsertSteps(select) {
  return `INSERT INTO ${stepsTable} (run_id, endpoint_id, step_number, attempt_number, status, batch_id, message, updated_at)
    ${select}
    ON CONFLICT (run_id, endpoint_id, step_number) DO UPDATE
      SET status = excluded.status, attempt_number = excluded.attempt_number, batch_id = excluded.batch_id,
          message = excluded.message, updated_at = excluded.updated_at`;
}

async function recordStepOutcome(context, batch, endpointId, status, message, now) {
  await context.db.run(upsertSteps(`SELECT run_id, endpoint_id, step_number, attempt_number, ?, batch_id, ?, ?
    FROM ${endpointTable} WHERE batch_id = ? AND endpoint_id = ? AND finished = 0`),
  [status, message, new Date(now).toISOString(), batch.id, endpointId]);
}

async function recordBatchOutcome(context, batch, status, message) {
  await context.db.run(upsertSteps(`SELECT run_id, endpoint_id, step_number, attempt_number, ?, batch_id, ?, CURRENT_TIMESTAMP
    FROM ${endpointTable} WHERE batch_id = ? AND finished = 0`), [status, message, batch.id]);
}

function isId(value) {
  return typeof value === 'string' && value.length <= 256 && Boolean(value.trim());
}

async function findHistory(context, payload) {
  const { chainId, runId, endpointId } = payload ?? {};
  if (![chainId, runId, endpointId].every(isId)) return null;
  const current = await context.db.get(`SELECT e.endpoint_name, e.step_number, e.attempt_number, e.status, e.updated_at,
    b.instance_id, r.step_names, r.definition, r.snapshot
    FROM ${endpointTable} e JOIN ${runTable} r ON r.id = e.run_id
    LEFT JOIN ${batchTable} b ON b.id = e.batch_id
    WHERE r.chain_id = ? AND r.id = ? AND e.endpoint_id = ?`, [chainId, runId, endpointId]);
  if (!current) return null;

  const [rows, archived] = await Promise.all([
    context.db.all(`SELECT s.step_number, s.attempt_number, s.status, s.message, s.updated_at, b.instance_id
      FROM ${stepsTable} s LEFT JOIN ${batchTable} b ON b.id = s.batch_id
      WHERE s.run_id = ? AND s.endpoint_id = ? ORDER BY s.step_number`, [runId, endpointId]),
    context.db.all(`SELECT a.step_number, a.attempt_number, a.status, a.message, a.updated_at, b.instance_id
      FROM ${attemptTable} a LEFT JOIN ${batchTable} b ON b.id = a.batch_id
      WHERE a.run_id = ? AND a.endpoint_id = ? ORDER BY a.step_number, a.attempt_number`, [runId, endpointId])
  ]);
  const byStep = new Map(rows.map(row => [Number(row.step_number), row]));
  const currentStep = Number(current.step_number);
  const definition = JSON.parse(current.definition || 'null');
  const steps = JSON.parse(current.step_names).map((name, index, names) => {
    const number = index + 1;
    const recorded = byStep.get(number);
    const row = number === currentStep && Number(recorded?.attempt_number) !== Number(current.attempt_number)
      ? current : recorded ?? (number === currentStep ? current : null);
    const attempt = Number(row?.attempt_number ?? 1);
    const transition = index < names.length - 1;
    const settings = definition?.steps?.[index];
    return {
      number, name, status: row?.status ?? (number < currentStep ? 'unavailable' : 'not_started'),
      updatedAt: row?.updated_at ?? null, message: row?.message ?? null, instanceId: row?.instance_id ?? null,
      transition, continueOn: transition ? settings?.continueOn ?? null : null,
      delayMinutes: transition ? settings?.delayMinutes ?? null : null,
      attempt,
      previousAttempts: archived.filter(item => Number(item.step_number) === number && Number(item.attempt_number) < attempt)
        .map(item => ({ attempt: Number(item.attempt_number), status: item.status, message: item.message,
          updatedAt: item.updated_at, instanceId: item.instance_id }))
    };
  });
  return { name: current.endpoint_name, organizationId: definition?.organizationId,
    action1Base: JSON.parse(current.snapshot || 'null')?.action1Base, steps };
}

async function getEndpointHistory(context, { payload } = {}) {
  const history = await findHistory(context, payload);
  if (!history) return { ok: false, message: 'This endpoint is no longer available for the selected chain run.' };
  const describe = ({ instanceId, ...attempt }) => ({
    ...attempt, hasDiagnostics: Boolean(instanceId && history.organizationId && history.action1Base)
  });
  return { ok: true, name: history.name, steps: history.steps.map(step => ({
    ...describe(step), previousAttempts: step.previousAttempts.map(describe)
  })) };
}

function diagnosticText(value) {
  return typeof value === 'string' ? value.trim().slice(0, 800) : '';
}

function messagesOf(response) {
  const rows = Array.isArray(response) ? response : response?.items ?? response?.details;
  if (!Array.isArray(rows)) throw new Error('Action1 returned an unexpected diagnostics response.');
  return rows.flatMap(row => {
    const status = typeof row?.status === 'string' ? row.status.toLowerCase() : '';
    const message = diagnosticText(row?.description);
    if (!['error', 'warning'].includes(status) || !message) return [];
    return [{ status, message, action: diagnosticText(row.action_name), time: diagnosticText(row.time) }];
  }).slice(0, 20);
}

async function getEndpointDiagnostics(context, { payload } = {}) {
  const history = await findHistory(context, payload);
  if (!history) return { ok: false, message: 'This endpoint is no longer available for the selected chain run.' };
  const candidates = history.steps.flatMap(step => [
    { key: step.number, instanceId: step.instanceId },
    ...step.previousAttempts.map(attempt => ({ key: step.number + ':' + attempt.attempt, instanceId: attempt.instanceId }))
  ]).filter(item => item.instanceId && history.organizationId && history.action1Base);
  if (!candidates.length) return { ok: true, diagnostics: {} };

  let api;
  try {
    const connection = await context.action1.getCredentials();
    if (connection?.baseUrl !== history.action1Base) {
      return { ok: false, message: 'Use the Action1 connection that started this run to load its diagnostics.' };
    }
    api = await createDiscovery(context, connection);
  } catch {
    return { ok: false, message: 'Unable to connect to Action1 to load endpoint diagnostics.' };
  }

  const organization = encodeURIComponent(history.organizationId);
  const endpoint = encodeURIComponent(payload.endpointId);
  const diagnostics = {};
  for (let offset = 0; offset < candidates.length; offset += 4) {
    await Promise.all(candidates.slice(offset, offset + 4).map(async step => {
      const instance = encodeURIComponent(step.instanceId);
      try {
        const data = await api.get('/automations/instances/' + organization + '/' + instance +
          '/endpoint-results/' + endpoint + '/details');
        diagnostics[step.key] = { messages: messagesOf(data) };
      } catch {
        diagnostics[step.key] = { messages: [], unavailable: true };
      }
    }));
  }
  return { ok: true, diagnostics };
}

module.exports = { getEndpointHistory, getEndpointDiagnostics, recordStepOutcome, recordBatchOutcome };
