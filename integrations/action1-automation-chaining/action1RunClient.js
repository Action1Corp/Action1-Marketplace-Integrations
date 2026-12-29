const { randomUUID } = require('node:crypto');
const { createDiscovery } = require('./action1Discovery');
const { createInstanceSigner } = require('./instanceSigner');

// Leave room for signing and clock skew inside Action1's two-minute start window.
const etpStartDelay = 90_000;

async function executionConnection(context, organizationId) {
  const connection = await context.action1.getCredentials();
  if (!connection?.apiKey || !connection.apiSecret || !connection.baseUrl) {
    throw new Error('Configure the Action1 connection in Marketplace Settings.');
  }
  if (requiresSigning(connection)) {
    if (!new URL(connection.baseUrl).pathname.replace(/\/$/, '').endsWith('/api/4.0')) {
      throw new Error('ETP signing requires the Action1 API 4.0 connection.');
    }
    if (organizationId && !context.action1.provisioner?.bindChainSigner) await createInstanceSigner().check(organizationId);
  }
  return connection;
}

function requiresSigning(connection) {
  return connection.etpEnabled || connection.etpMode === 'etp';
}

function instanceConfiguration(definition, step, id, startTime) {
  return {
    name: definition.name + ' · ' + step.automationName,
    retry_minutes: String(definition.schedule.retryMinutes ?? 1440),
    id,
    organization_id: definition.organizationId,
    type: 'AutomationScheduleConfiguration',
    start_time: startTime,
    actions: step.actions.map(action => ({ ...action, id: randomUUID() }))
  };
}

function instanceStartTime(start) {
  return new Date(start).toISOString().slice(0, 19).replace('T', '_').replaceAll(':', '-');
}

function endpointIdentity(row) {
  return row.endpoint_id || row.endpoint?.id || row.action1_id || row.id;
}

function endpointMap(rows) {
  const endpoints = new Map();
  for (const row of rows) {
    const id = endpointIdentity(row);
    if (typeof id === 'string' && id.trim() && id.toLowerCase() !== 'all') {
      endpoints.set(id, { id, name: row.endpoint_name || row.name || row.endpoint?.name || id });
    }
  }
  return endpoints;
}

async function createRunClient(context, signer = createInstanceSigner()) {
  const connection = await executionConnection(context);
  const api = await createDiscovery(context, connection);
  const v4 = new URL(connection.baseUrl).pathname.replace(/\/$/, '').endsWith('/api/4.0');
  const etp = Boolean(requiresSigning(connection));

  async function snapshot(definition) {
    const org = encodeURIComponent(definition.organizationId);
    const managed = endpointMap(await api.readRows('/endpoints/managed/' + org, 'endpoints'));
    let targets = managed;
    if (definition.scope === 'selected') {
      targets = new Map();
      for (const id of definition.endpointIds) {
        if (!managed.has(id)) throw new Error('A selected endpoint is unavailable in this organization.');
        targets.set(id, managed.get(id));
      }
      for (const id of definition.groupIds) {
        const members = endpointMap(await api.readRows('/endpoints/groups/' + org + '/' + encodeURIComponent(id) +
          '/contents', 'endpoint group members'));
        for (const member of members.values()) {
          // The POST always uses endpoint IDs resolved inside the selected organization.
          if (managed.has(member.id)) targets.set(member.id, managed.get(member.id));
        }
      }
    }
    if (!targets.size) throw new Error('Action1 returned no managed endpoints for this target at the start of the run.');

    const steps = [];
    for (const step of definition.steps) {
      let source;
      try {
        source = await api.get('/automations/schedules/' + org + '/' + encodeURIComponent(step.automationId) +
          (v4 ? '?fields=configuration' : ''));
      } catch {
        throw new Error('Unable to read the saved automation “' + step.automationName + '”.');
      }
      const sourceActions = source?.configuration?.actions ?? source?.actions;
      if (!Array.isArray(sourceActions) || !sourceActions.length ||
          sourceActions.some(action => typeof action?.template_id !== 'string' || !action.template_id)) {
        throw new Error('The saved automation “' + step.automationName + '” has no supported action configuration.');
      }
      steps.push({
        ...step,
        actions: sourceActions.map(({ name, template_id, params }) => ({ name, template_id, params: params || {} }))
      });
    }
    return { endpoints: [...targets.values()], steps, action1Base: connection.baseUrl, etp };
  }

  function postInstance(organizationId, ids, body) {
    return api.post('/automations/instances/' + encodeURIComponent(organizationId), {
      ...body, endpoints: ids.map(id => ({ id, type: 'Endpoint' }))
    });
  }

  function submit(definition, step, ids, batchId, start, retryMinutes) {
    if (etp) throw new Error('Sign this automation instance before submitting it.');
    const fields = { name: definition.name + ' · ' + step.automationName, retry_minutes: String(retryMinutes) };
    const body = v4 ? { configuration: instanceConfiguration(definition, step, batchId, instanceStartTime(start)) }
      : { ...fields, actions: step.actions };
    return postInstance(definition.organizationId, ids, body);
  }

  function signInstance(definition, step, batchId, start) {
    const configuration = instanceConfiguration(definition, step, batchId, instanceStartTime(start));
    return signer.sign(configuration).then(signature => ({ configuration, signature }));
  }

  function submitSigned({ configuration, signature }, ids) {
    if (!etp) throw new Error('Restore the ETP connection before submitting this batch.');
    return postInstance(configuration.organization_id, ids, {
      configuration,
      signatures: [{
        object_reference: { id: configuration.id, organization_id: configuration.organization_id, type: configuration.type },
        object_signature: signature
      }]
    });
  }

  function results(organizationId, instanceId) {
    return api.readRows('/automations/instances/' + encodeURIComponent(organizationId) + '/' +
      encodeURIComponent(instanceId) + '/endpoint-results', 'automation endpoint results');
  }

  return { snapshot, submit, signInstance, submitSigned, results, etp, action1Base: connection.baseUrl,
    managedSigning: etp && typeof context.action1.provisioner?.signChainBatch === 'function',
    startDelay: etp ? etpStartDelay : v4 ? 15_000 : 0 };
}

module.exports = { createRunClient, endpointIdentity, etpStartDelay, executionConnection,
  instanceConfiguration, instanceStartTime, requiresSigning };
