'use strict';

const assert = require('assert');
const { actions } = require('../actions');
const { buildProviderSettingKey } = require('../providerSettings');
const { createInMemoryTicketingDb } = require('./fixtures/inMemoryTicketingDb');

const PROVIDER_ID = 'connectwise-psa';
const ORG_ID = 'org-1';
const ENDPOINT_ID = 'endpoint-1';
const COMPANY_ID = '12';
const TICKET_ID = 541;
const ACTION1_BASE = 'https://app.na-2.action1.com/api/3.0/';
const CW_ORIGIN = 'https://api-na.myconnectwise.net';
const CW_PATH = '/v4_6_release/apis/3.0';
const endpointName = 'Workstation & One';

function key(field) { return buildProviderSettingKey(PROVIDER_ID, field); }

function savedSettings(overrides = {}) {
  return {
    TicketingActiveProvider: PROVIDER_ID,
    TicketingExistingOpenTicketBehavior: 'update_existing_open',
    TicketingCloseWhenSignalClears: 'true',
    TicketingCreateNewWhenLinkedClosed: 'true',
    TicketingOfflineEnabled: 'false',
    TicketingRebootRequiredEnabled: 'true',
    TicketingRebootRequiredAgeThresholdEnabled: 'false',
    TicketingAutomationFailedEnabled: 'false',
    TicketingVulnerabilityEnabled: 'false',
    TicketingUpdateEnabled: 'false',
    TicketingVulnerabilitySeverities: '',
    TicketingUpdateSeverities: '',
    [key('ApiRegion')]: 'NA',
    [key('CompanyId')]: 'synthetic-cw-company',
    [key('PublicApiKey')]: 'synthetic-public-key',
    [key('PrivateApiKey')]: 'synthetic-private-key',
    [key('ServiceBoardId')]: '1',
    [key('InitialStatusId')]: '2',
    [key('TicketTypeId')]: '3',
    ...overrides
  };
}

function response(status, data) {
  return { status, ok: status >= 200 && status < 300, headers: { get: (name) => name.toLowerCase() === 'content-type' ? 'application/json' : '' }, text: async () => JSON.stringify(data) };
}

function makeHarness(settingOverrides = {}, createStatus = 201, options = {}) {
  const memory = createInMemoryTicketingDb();
  memory.tables.set('action1_ticketing_org_client_mappings', options.mappings || [{
      id: 17, provider_id: PROVIDER_ID, action1_org_id: ORG_ID, action1_org_name: 'Contoso Manufacturing',
      destination_id: COMPANY_ID, destination_name: 'Contoso Manufacturing PSA', enabled: 1
    }]);
  const settings = savedSettings(settingOverrides);
  const action1Requests = [];
  const connectWiseRequests = [];
  const tickets = new Map();
  let nextTicketId = TICKET_ID;

  const context = {
    ...memory.context,
    settings: {
      async all(keys) { return Object.fromEntries(keys.filter((name) => Object.hasOwn(settings, name)).map((name) => [name, settings[name]])); },
      async get(name) { return settings[name] ?? ''; }
    },
    action1: { async getCredentials() { return { apiKey: 'synthetic-action1-key', apiSecret: 'synthetic-action1-secret', baseUrl: ACTION1_BASE }; } },
    http: async (request) => {
      const url = new URL(request.url);
      if (url.origin !== CW_ORIGIN) throw new Error(`Unexpected ConnectWise outbound origin: ${url.origin}`);
      const path = url.pathname.replace(CW_PATH, '');
      const method = String(request.method || 'GET').toUpperCase();
      connectWiseRequests.push({ method, path, query: url.searchParams, body: request.data });
      const injected = await options.connectWiseRequest?.({ method, path, url, request, tickets });
      if (injected !== undefined) return injected;
      if (path === '/service/boards' && method === 'GET') return { status: 200, data: [{ id: 1, name: 'Professional Services', inactiveFlag: false, projectFlag: false }] };
      if (path === '/service/boards/1/statuses' && method === 'GET') return { status: 200, data: [{ id: 2, name: 'New', inactive: false, closedStatus: false }] };
      if (path === '/service/boards/1/types' && method === 'GET') return { status: 200, data: [{ id: 3, name: 'Break-fix', inactiveFlag: false }] };
      if (path === '/service/boards/1/subtypes' && method === 'GET') return { status: 200, data: [{ id: 4, name: 'Software' }] };
      if (path === '/service/boards/1/items' && method === 'GET') return { status: 200, data: [{ id: 6, name: 'Application' }] };
      if (path === '/service/boards/1/typeSubTypeItemAssociations' && method === 'GET') return { status: 200, data: [{ id: 1, type: { id: 3 }, subType: { id: 4 }, item: { id: 6 } }] };
      if (path === '/service/priorities' && method === 'GET') return { status: 200, data: [{ id: 7, name: 'High' }] };
      if (path === '/service/sources' && method === 'GET') return { status: 200, data: [{ id: 8, name: 'Action1' }] };
      const companyMatch = path.match(/^\/company\/companies\/(\d+)$/);
      if (companyMatch && method === 'GET') {
        const id = companyMatch[1];
        const company = options.companies?.[id] || { id: Number(id), name: id === COMPANY_ID ? 'Contoso Manufacturing PSA' : `Synthetic Company ${id}`, status: { id: 5 }, deletedFlag: false };
        return { status: 200, data: company };
      }
      if (path === '/company/companies/statuses' && method === 'GET') return { status: 200, data: options.companyStatuses || [{ id: 5, name: 'Active', disallowSavingFlag: false, inactiveFlag: false }] };
      if (path === '/service/tickets' && method === 'POST') {
        if (createStatus >= 400) return { status: createStatus, data: { code: 'validation', message: 'Synthetic create rejection' } };
        nextTicketId += tickets.size ? 1 : 0;
        const created = { id: nextTicketId, recordType: 'ServiceTicket', summary: request.data.summary, company: request.data.company, board: request.data.board, status: request.data.status, closedFlag: false, notes: [{ id: 91, text: request.data.initialDescription, detailDescriptionFlag: true }] };
        tickets.set(String(created.id), created);
        return { status: options.ambiguousCreate ? 201 : 201, data: options.ambiguousCreate ? {} : { id: created.id } };
      }
      const ticketMatch = path.match(/^\/service\/tickets\/(\d+)$/);
      if (ticketMatch && method === 'GET') {
        const ticket = tickets.get(ticketMatch[1]);
        if (options.ticketReadFailure === 'unknown') return { status: 200, data: { id: Number(ticketMatch[1]), recordType: 'ConvertedProject', company: { id: 12 }, status: { id: 2 }, closedFlag: false } };
        if (options.ticketReadFailure === 'auth') return { status: 401, data: { code: 'not authorized' } };
        if (options.ticketReadFailure === 'missing') return { status: 404, data: {} };
        if (ticket && options.ticketCompanyId) ticket.company = { id: Number(options.ticketCompanyId) };
        if (ticket && options.ticketClosed) ticket.closedFlag = true;
        if (ticket && options.ticketSummary) ticket.summary = options.ticketSummary;
        return ticket ? { status: 200, data: ticket } : { status: 404, data: {} };
      }
      const notesMatch = path.match(/^\/service\/tickets\/(\d+)\/notes(?:\/(\d+))?$/);
      if (notesMatch && method === 'GET') return { status: 200, data: tickets.get(notesMatch[1])?.notes || [] };
      if (notesMatch && method === 'PATCH') {
        if (options.failPatch) return { status: 400, data: { code: 'validation' } };
        const ticket = tickets.get(notesMatch[1]);
        const note = ticket?.notes?.find((row) => String(row.id) === notesMatch[2]);
        if (!note) return { status: 404, data: {} };
        note.text = request.data?.[0]?.value || note.text;
        return { status: 200, data: note };
      }
      if (ticketMatch && method === 'PATCH') {
        if (options.failPatch) return { status: 400, data: { code: 'validation' } };
        const ticket = tickets.get(ticketMatch[1]);
        for (const operation of request.data || []) if (operation.path === 'summary') ticket.summary = operation.value;
        return { status: 200, data: ticket };
      }
      if (notesMatch && method === 'POST') {
        const ticket = tickets.get(notesMatch[1]);
        const note = { id: (ticket?.notes?.length || 0) + 100, ...request.data };
        ticket.notes.push(note);
        return { status: 201, data: note };
      }
      if (path === '/system/info' && method === 'GET') return options.systemInfoFailure ? { status: 401, data: {} } : { status: 200, data: { version: 'synthetic' } };
      throw new Error(`Unexpected ConnectWise request: ${method} ${path}`);
    }
  };

  const originalFetch = global.fetch;
  const strictAction1Fetch = async (input, requestOptions = {}) => {
    const url = new URL(String(input));
    const method = String(requestOptions.method || 'GET').toUpperCase();
    action1Requests.push({ method, path: url.pathname, query: url.searchParams });
    if (url.origin !== new URL(ACTION1_BASE).origin) throw new Error(`Unexpected outbound origin: ${url.origin}`);
    const injected = await options.action1Request?.({ url, method, requestOptions });
    if (injected instanceof Error) throw injected;
    if (injected !== undefined) return injected;
    if (url.pathname === '/api/3.0/oauth2/token' && method === 'POST') return response(200, { access_token: 'synthetic-access-token', token_type: 'Bearer', expires_in: 3600 });
    if (url.pathname === '/api/3.0/organizations' && method === 'GET') return response(200, { organizations: options.organizations || [{ id: ORG_ID, name: 'Contoso Manufacturing' }] });
    const endpointsMatch = url.pathname.match(/^\/api\/3\.0\/endpoints\/managed\/([^/]+)$/);
    if (endpointsMatch && method === 'GET') {
      const orgId = decodeURIComponent(endpointsMatch[1]);
      const rows = options.endpointsByOrg?.[orgId] || options.endpoints || [{ id: ENDPOINT_ID, name: endpointName, last_seen: new Date(Date.now() - 9 * 86400000).toISOString(), reboot_required: true }];
      return response(200, { items: rows, from: 0, total_items: rows.length });
    }
    if (/^\/api\/3\.0\/vulnerabilities\/[^/]+$/.test(url.pathname) && method === 'GET') return response(200, { items: options.vulnerabilities || [], from: 0, total_items: (options.vulnerabilities || []).length });
    const vulnEndpoint = url.pathname.match(/^\/api\/3\.0\/vulnerabilities\/([^/]+)\/([^/]+)\/endpoints$/);
    if (vulnEndpoint && method === 'GET') {
      const cveId = decodeURIComponent(vulnEndpoint[2]);
      const orgId = decodeURIComponent(vulnEndpoint[1]);
      const ids = options.vulnerabilityEndpointsByOrgCve?.[`${orgId}|${cveId}`] || options.vulnerabilityEndpointsByCve?.[cveId] || (options.endpoints || [{ id: ENDPOINT_ID }]).map((row) => row.id);
      return response(200, { items: ids.map((id) => ({ id })) });
    }
    if (/^\/api\/3\.0\/updates\/[^/]+$/.test(url.pathname) && method === 'GET') return response(200, { items: options.updates || [], from: 0, total_items: (options.updates || []).length });
    const updateEndpoints = url.pathname.match(/^\/api\/3\.0\/updates\/([^/]+)\/([^/]+)\/versions\/([^/]+)\/endpoints$/);
    if (updateEndpoints && method === 'GET') {
      const versionId = decodeURIComponent(updateEndpoints[3]);
      const orgId = decodeURIComponent(updateEndpoints[1]);
      const ids = options.updateEndpointsByOrgVersion?.[`${orgId}|${versionId}`] || options.updateEndpointsByVersion?.[versionId] || (options.endpoints || [{ id: ENDPOINT_ID }]).map((row) => row.id);
      return response(200, { items: ids.map((id) => ({ id })) });
    }
    if (/^\/api\/3\.0\/automations\/instances\/[^/]+$/.test(url.pathname) && method === 'GET') return response(200, { items: options.automationInstances || [], from: 0, total_items: (options.automationInstances || []).length });
    const automationResults = url.pathname.match(/^\/api\/3\.0\/automations\/instances\/([^/]+)\/([^/]+)\/endpoint-results$/);
    if (automationResults && method === 'GET') {
      const instanceId = decodeURIComponent(automationResults[2]);
      return response(200, { items: options.automationResultsByInstance?.[instanceId] || [] });
    }
    throw new Error(`Unexpected Action1 request: ${method} ${url.pathname}${url.search}`);
  };

  const runLogs = [];
  const run = { async appendLog(line) { runLogs.push(String(line)); }, async setAssetsProcessed(value) { runLogs.push(`assets:${value}`); } };
  async function execute() {
    global.fetch = strictAction1Fetch;
    try { return await actions.sync(context, { run }); }
    finally { global.fetch = originalFetch; }
  }
  return { context, settings, memory, action1Requests, connectWiseRequests, tickets, runLogs, options, execute };
}

async function createScenario(createStatus = 201) {
  const harness = makeHarness({}, createStatus);
  const result = await harness.execute();
  return { ...harness, result };
}

function signalSettings(signal, extra = {}) {
  const settings = {
    TicketingOfflineEnabled: 'false',
    TicketingRebootRequiredEnabled: 'false',
    TicketingAutomationFailedEnabled: 'false',
    TicketingVulnerabilityEnabled: 'false',
    TicketingUpdateEnabled: 'false',
    TicketingVulnerabilitySeverities: '',
    TicketingUpdateSeverities: '',
    TicketingVulnerabilityRemediationStatuses: '',
    TicketingUpdateRemediationStatuses: '',
    TicketingVulnerabilityTicketModel: 'endpoint',
    TicketingUpdateTicketModel: 'endpoint',
    TicketingAutomationFailedTicketModel: 'endpoint'
  };
  if (signal === 'OFFLINE') Object.assign(settings, { TicketingOfflineEnabled: 'true', TicketingOfflineThresholdDays: '7' });
  if (signal === 'REBOOT_REQUIRED') Object.assign(settings, { TicketingRebootRequiredEnabled: 'true', TicketingRebootRequiredAgeThresholdEnabled: 'false' });
  if (signal === 'AUTOMATION_FAILED') Object.assign(settings, { TicketingAutomationFailedEnabled: 'true', TicketingAutomationFailedLookbackHours: '24' });
  if (signal === 'VULNERABILITY') Object.assign(settings, { TicketingVulnerabilityEnabled: 'true', TicketingVulnerabilitySeverities: 'CRITICAL', TicketingVulnerabilityRemediationStatuses: 'OVERDUE' });
  if (signal === 'UPDATE') Object.assign(settings, { TicketingUpdateEnabled: 'true', TicketingUpdateSeverities: 'CRITICAL', TicketingUpdateRemediationStatuses: 'OVERDUE' });
  return { ...settings, ...extra };
}

function action1Fixtures(signal, endpointRows = [{ id: ENDPOINT_ID, name: endpointName }], signalOverride = {}) {
  const recent = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const fixtures = { endpoints: endpointRows.map((row) => ({ last_seen: new Date(Date.now() - 10 * 86400000).toISOString(), reboot_required: false, ...row })) };
  if (signal === 'OFFLINE') fixtures.endpoints[0].last_seen = new Date(Date.now() - 10 * 86400000).toISOString();
  if (signal === 'REBOOT_REQUIRED') Object.assign(fixtures.endpoints[0], { reboot_required: true, last_boot_time: new Date(Date.now() - 45 * 86400000).toISOString() });
  if (signal === 'AUTOMATION_FAILED') {
    fixtures.automationInstances = [{ id: 'instance-1', name: 'Patch & reboot', start_time: recent, end_time: recent }];
    fixtures.automationResultsByInstance = { 'instance-1': [{ id: endpointRows[0].id, status: 'Error', description: 'Install step failed', action_name: 'Install package', percent_completed: 80 }] };
  }
  if (signal === 'VULNERABILITY') {
    fixtures.vulnerabilities = [{ cve_id: 'CVE-2026-1234', security_severity: 'Critical', cvss_score: 9.8, remediation_status: 'Overdue', published_date: '2026-10-01', software: [{ name: 'Example App' }] }];
    fixtures.vulnerabilityEndpointsByCve = { 'CVE-2026-1234': endpointRows.map((row) => row.id) };
  }
  if (signal === 'UPDATE') {
    fixtures.updates = [{ package_id: 'pkg-1', version_id: '2.0', security_severity: 'Critical', update_sla_status: 'Overdue', package_name: 'Security Patch', version_name: '2.0' }];
    fixtures.updateEndpointsByVersion = { '2.0': endpointRows.map((row) => row.id) };
  }
  return { ...fixtures, ...signalOverride };
}

function expectedSignalPayload(signal, payload) {
  assert.strictEqual(payload.externalXRef, `Action1:${signal}`);
  assert.ok(payload.summary.startsWith('[Action1]'), `${signal} title retains Action1 intent`);
  if (signal === 'OFFLINE') assert.match(payload.initialDescription, /offline threshold/i);
  if (signal === 'REBOOT_REQUIRED') assert.match(payload.initialDescription, /\*\*Reboot status in Action1:\*\* Required/);
  if (signal === 'AUTOMATION_FAILED') assert.match(payload.initialDescription, /Install step failed/);
  if (signal === 'VULNERABILITY') assert.match(payload.initialDescription, /CVE-2026-1234/);
  if (signal === 'UPDATE') {
    assert.match(payload.initialDescription, /Security Patch/);
    assert.ok(!payload.initialDescription.includes('[View missing update in Action1]('), 'Per Endpoint UPDATE omits the single-item header link');
    assert.ok(payload.initialDescription.includes('[View endpoint in Action1]('), 'Per Endpoint UPDATE preserves its endpoint link');
    const line = payload.initialDescription.match(/- \[Security Patch\]\((https:\/\/[^)]+)\)/)?.[1];
    assert.ok(line, 'UPDATE ticket links its displayed item to its filtered Action1 Updates view');
    const url = new URL(line);
    assert.strictEqual(url.origin, 'https://app.na-2.action1.com');
    assert.strictEqual(url.searchParams.get('org'), ORG_ID);
    assert.strictEqual(url.searchParams.get('filter'), 'Security Patch', 'parsed Action1 filter value retains literal spaces and punctuation');
  }
}

let syntheticScenarioCount = 0;
const syntheticScenarioFailures = [];
async function syntheticScenario(_name, callback) {
  try {
    await callback();
    syntheticScenarioCount += 1;
  } catch (error) {
    syntheticScenarioFailures.push({ name: _name, error });
    process.stderr.write(`Synthetic scenario failed: ${_name}: ${error.message}\n`);
  }
}

async function runSignalCoverage() {
  const signals = ['OFFLINE', 'REBOOT_REQUIRED', 'AUTOMATION_FAILED', 'VULNERABILITY', 'UPDATE'];
  for (const signal of signals) {
    await syntheticScenario(`${signal} CREATE`, async () => {
      const harness = makeHarness(signalSettings(signal), 201, action1Fixtures(signal));
      const result = await harness.execute();
      assert.strictEqual(result.summary.candidatesSeen, 1, `${signal} collector and qualification produce one candidate`);
      assert.strictEqual(result.summary.created, 1, `${signal} lifecycle creates one ticket`);
      const payload = harness.connectWiseRequests.find((row) => row.method === 'POST' && row.path === '/service/tickets')?.body;
      assert.ok(payload, `${signal} reaches the production ConnectWise create operation`);
      const corr = [...(harness.memory.tables.get('action1_ticketing_endpoint_correlations') || []), ...(harness.memory.tables.get('action1_ticketing_grouped_correlations') || [])];
      assert.strictEqual(corr.length, 1, `${signal} correlation is stored only after successful create`);
      assert.strictEqual(corr[0].provider_id, PROVIDER_ID);
      assert.strictEqual(corr[0].external_ticket_id, String(TICKET_ID));
      assert.strictEqual(corr[0].identity_key, `17|${harness.options.endpoints[0].id}|${signal}`, `${signal} endpoint identity is provider-neutral and stable`);
      expectedSignalPayload(signal, payload);
    });

    await syntheticScenario(`${signal} nonqualifying`, async () => {
      const inputs = action1Fixtures(signal);
      const settings = signalSettings(signal);
      if (signal === 'OFFLINE') inputs.endpoints[0].last_seen = new Date(Date.now() - 1 * 86400000).toISOString();
      if (signal === 'REBOOT_REQUIRED') inputs.endpoints[0].reboot_required = false;
      if (signal === 'AUTOMATION_FAILED') inputs.automationResultsByInstance['instance-1'][0].status = 'Success';
      if (signal === 'VULNERABILITY') inputs.vulnerabilities[0].security_severity = 'Medium';
      if (signal === 'UPDATE') inputs.updates[0].security_severity = 'Moderate';
      const harness = makeHarness(settings, 201, inputs);
      const result = await harness.execute();
      assert.strictEqual(result.summary.candidatesSeen, 0, `${signal} nonqualifying data produces no candidate`);
      assert.strictEqual(harness.connectWiseRequests.some((row) => row.method === 'POST' && row.path === '/service/tickets'), false);
      assert.strictEqual((harness.memory.tables.get('action1_ticketing_endpoint_correlations') || []).length, 0);
      assert.strictEqual((harness.memory.tables.get('action1_ticketing_grouped_correlations') || []).length, 0);
    });
  }

  await syntheticScenario('REBOOT_REQUIRED age threshold', async () => {
    const inputs = action1Fixtures('REBOOT_REQUIRED');
    inputs.endpoints[0].last_boot_time = new Date(Date.now() - 2 * 86400000).toISOString();
    const harness = makeHarness(signalSettings('REBOOT_REQUIRED', { TicketingRebootRequiredAgeThresholdEnabled: 'true', TicketingRebootRequiredAgeThresholdDays: '30' }), 201, inputs);
    const result = await harness.execute();
    assert.strictEqual(result.summary.candidatesSeen, 0, 'reboot-required signal inside the age threshold is excluded');
  });

  await syntheticScenario('OFFLINE threshold boundary', async () => {
    const inputs = action1Fixtures('OFFLINE');
    inputs.endpoints[0].last_seen = new Date(Date.now() - (7 * 86400000 + 1000)).toISOString();
    const qualifying = makeHarness(signalSettings('OFFLINE'), 201, inputs);
    assert.strictEqual((await qualifying.execute()).summary.candidatesSeen, 1, 'whole elapsed offline days qualify at the threshold');
    inputs.endpoints[0].last_seen = new Date(Date.now() - (7 * 86400000 - 1000)).toISOString();
    const recent = makeHarness(signalSettings('OFFLINE'), 201, inputs);
    assert.strictEqual((await recent.execute()).summary.candidatesSeen, 0, 'one second below the threshold does not qualify');
  });

  await syntheticScenario('VULNERABILITY remediated exclusion', async () => {
    const inputs = action1Fixtures('VULNERABILITY');
    inputs.vulnerabilities[0].remediation_status = 'Due soon';
    const harness = makeHarness(signalSettings('VULNERABILITY'), 201, inputs);
    assert.strictEqual((await harness.execute()).summary.candidatesSeen, 0, 'configured remediation filter excludes non-overdue findings');
  });

  await syntheticScenario('UPDATE installed/excluded response', async () => {
    const inputs = action1Fixtures('UPDATE');
    inputs.updates = [];
    const harness = makeHarness(signalSettings('UPDATE'), 201, inputs);
    assert.strictEqual((await harness.execute()).summary.candidatesSeen, 0, 'no missing update findings create no candidate');
  });
}

async function createLinkedHarness(signal = 'REBOOT_REQUIRED', settingsExtra = {}, optionsExtra = {}) {
  const harness = makeHarness(signalSettings(signal, settingsExtra), 201, action1Fixtures(signal, optionsExtra.endpoints, optionsExtra));
  const result = await harness.execute();
  assert.strictEqual(result.summary.created, 1, `${signal} seed run creates the linked ticket`);
  return harness;
}

async function runLifecycleCoverage() {
  await syntheticScenario('Changed content UPDATE and unchanged SKIP', async () => {
    const harness = await createLinkedHarness();
    const correlationBefore = { ...harness.memory.tables.get('action1_ticketing_endpoint_correlations')[0] };
    harness.options.endpoints = [{ id: ENDPOINT_ID, name: 'Workstation Renamed & Patched', reboot_required: true, last_seen: new Date(Date.now() - 9 * 86400000).toISOString() }];
    let result = await harness.execute();
    assert.strictEqual(result.summary.updated, 1, 'changed managed ticket content selects UPDATE');
    assert.ok(harness.connectWiseRequests.some((row) => row.method === 'PATCH' && row.path === `/service/tickets/${TICKET_ID}`), 'ConnectWise adapter patches the changed summary');
    assert.ok(harness.connectWiseRequests.some((row) => row.method === 'PATCH' && row.path === `/service/tickets/${TICKET_ID}/notes/91`), 'Replace mode updates the original description note');
    assert.strictEqual(harness.memory.tables.get('action1_ticketing_endpoint_correlations')[0].external_ticket_id, correlationBefore.external_ticket_id);
    const postCount = harness.connectWiseRequests.filter((row) => row.method === 'POST' && row.path === '/service/tickets').length;
    result = await harness.execute();
    assert.strictEqual(result.summary.skipped, 1, 'unchanged managed content selects SKIP');
    assert.strictEqual(harness.connectWiseRequests.filter((row) => row.method === 'POST' && row.path === '/service/tickets').length, postCount, 'neither UPDATE nor SKIP creates another ticket');
  });

  await syntheticScenario('Configured existing-open policy SKIP', async () => {
    const harness = await createLinkedHarness('REBOOT_REQUIRED', { TicketingExistingOpenTicketBehavior: 'skip_existing_open' });
    harness.options.endpoints = [{ id: ENDPOINT_ID, name: 'Changed name', reboot_required: true }];
    const result = await harness.execute();
    assert.strictEqual(result.summary.skipped, 1);
    assert.strictEqual(harness.connectWiseRequests.filter((row) => ['PATCH', 'POST'].includes(row.method) && row.path.startsWith('/service/tickets')).length, 1, 'skip policy performs no write after the seed CREATE');
  });

  await syntheticScenario('Append fails safely before visibility gate', async () => {
    const harness = await createLinkedHarness('REBOOT_REQUIRED', { [key('TicketContentUpdateMode')]: 'append-new-note' });
    harness.options.endpoints = [{ id: ENDPOINT_ID, name: 'Append content changed', reboot_required: true }];
    const result = await harness.execute();
    const note = harness.connectWiseRequests.find((row) => row.method === 'POST' && row.path === `/service/tickets/${TICKET_ID}/notes`);
    assert.strictEqual(result.summary.failed, 1, 'unverified Append is required to fail safely under provider Blueprint §5.2');
    assert.strictEqual(note, undefined, 'unverified Append must not send a technician note before the Staging visibility gate');
  });

  await syntheticScenario('Closed and confirmed missing replacement', async () => {
    for (const mode of ['closed', 'missing']) {
      const harness = await createLinkedHarness();
      harness.options.ticketClosed = mode === 'closed';
      harness.options.ticketReadFailure = mode === 'missing' ? 'missing' : '';
      const previous = harness.memory.tables.get('action1_ticketing_endpoint_correlations')[0].external_ticket_id;
      const result = await harness.execute();
      assert.strictEqual(result.summary.created, 1, `${mode} linked ticket is replaced while the signal remains qualified`);
      const correlation = harness.memory.tables.get('action1_ticketing_endpoint_correlations')[0];
      assert.notStrictEqual(correlation.external_ticket_id, previous, `${mode} replacement updates the correlation only after create`);
      assert.strictEqual(harness.connectWiseRequests.filter((row) => row.method === 'POST' && row.path === '/service/tickets').length, 2);
      if (mode === 'missing') assert.ok(harness.connectWiseRequests.some((row) => row.path === '/system/info'), '404 is confirmed with authenticated probe before replacement');
    }
  });

  await syntheticScenario('Unknown linked-ticket state retention', async () => {
    for (const failure of ['unknown', 'auth']) {
      const harness = await createLinkedHarness();
      const before = { ...harness.memory.tables.get('action1_ticketing_endpoint_correlations')[0] };
      harness.options.ticketReadFailure = failure;
      const result = await harness.execute();
      assert.strictEqual(result.summary.failed, 1, `${failure} linked-ticket state fails safely`);
      assert.strictEqual(harness.connectWiseRequests.filter((row) => row.method === 'POST' && row.path === '/service/tickets').length, 1, `${failure} state does not create a replacement`);
      assert.strictEqual(harness.memory.tables.get('action1_ticketing_endpoint_correlations')[0].external_ticket_id, before.external_ticket_id, `${failure} state preserves prior correlation`);
    }
  });

  await syntheticScenario('Ticket ownership mismatch blocks UPDATE and CREATE', async () => {
    const harness = await createLinkedHarness();
    const correlation = { ...harness.memory.tables.get('action1_ticketing_endpoint_correlations')[0] };
    harness.options.endpoints = [{ id: ENDPOINT_ID, name: 'Changed endpoint name', reboot_required: true }];
    harness.options.ticketCompanyId = 13;
    const result = await harness.execute();
    assert.strictEqual(result.summary.failed, 1, 'wrong-company ticket read is reported as ownership failure');
    assert.strictEqual(harness.connectWiseRequests.filter((row) => ['POST', 'PATCH'].includes(row.method) && row.path.startsWith('/service/tickets')).length, 1, 'wrong-company ticket is never updated or replaced');
    assert.strictEqual(harness.memory.tables.get('action1_ticketing_endpoint_correlations')[0].external_ticket_id, correlation.external_ticket_id);
  });

  await syntheticScenario('Failed UPDATE correlation retention', async () => {
    const harness = await createLinkedHarness();
    const before = { ...harness.memory.tables.get('action1_ticketing_endpoint_correlations')[0] };
    harness.options.endpoints = [{ id: ENDPOINT_ID, name: 'Changed endpoint content', reboot_required: true }];
    harness.options.failPatch = true;
    const result = await harness.execute();
    assert.strictEqual(result.summary.failed, 1, 'ConnectWise PATCH failure is reported');
    const after = harness.memory.tables.get('action1_ticketing_endpoint_correlations')[0];
    assert.strictEqual(after.external_ticket_id, before.external_ticket_id);
    assert.strictEqual(after.comparison_value, before.comparison_value, 'failed UPDATE does not advance the stored comparison');
  });

  await syntheticScenario('Ambiguous CREATE no automatic retry', async () => {
    const harness = makeHarness({}, 201, { ambiguousCreate: true });
    const result = await harness.execute();
    assert.strictEqual(result.summary.failed, 1, 'missing create reference is surfaced as ambiguous failure');
    assert.strictEqual(harness.connectWiseRequests.filter((row) => row.method === 'POST' && row.path === '/service/tickets').length, 1, 'ambiguous CREATE is not automatically repeated');
    assert.strictEqual((harness.memory.tables.get('action1_ticketing_endpoint_correlations') || []).length, 0, 'ambiguous create does not claim a successful correlation');
  });

  await syntheticScenario('Resolved signal does not synthesize a write', async () => {
    const harness = await createLinkedHarness();
    const writesBefore = harness.connectWiseRequests.filter((row) => ['POST', 'PATCH'].includes(row.method) && row.path.startsWith('/service/tickets')).length;
    harness.options.endpoints = [{ id: ENDPOINT_ID, name: endpointName, reboot_required: false, last_seen: new Date().toISOString() }];
    const result = await harness.execute();
    assert.strictEqual(result.summary.candidatesSeen, 0, 'cleared signal produces no synthetic resolution candidate');
    assert.strictEqual(harness.connectWiseRequests.filter((row) => ['POST', 'PATCH'].includes(row.method) && row.path.startsWith('/service/tickets')).length, writesBefore, 'cleared signal sends no new write');
    assert.strictEqual(harness.memory.tables.get('action1_ticketing_endpoint_correlations').length, 1, 'existing external ticket correlation remains recorded');
  });
}

async function runGroupingCoverage() {
  for (const [signal, fields, fixture] of [
    ['VULNERABILITY', { TicketingVulnerabilityTicketModel: 'grouped', TicketingMaxImpactedEndpointsInGroupedTicket: '1' }, {
      endpoints: [{ id: 'endpoint-b', name: 'Beta' }, { id: 'endpoint-a', name: 'Alpha' }],
      vulnerabilities: [{ cve_id: 'CVE-2026-1234', security_severity: 'Critical', cvss_score: 9.8, remediation_status: 'Overdue' }],
      vulnerabilityEndpointsByCve: { 'CVE-2026-1234': ['endpoint-b', 'endpoint-a'] }
    }],
    ['UPDATE', { TicketingUpdateTicketModel: 'grouped' }, {
      endpoints: [{ id: 'endpoint-b', name: 'Beta' }, { id: 'endpoint-a', name: 'Alpha' }],
      updates: [{ package_id: 'pkg-1', version_id: '2.0', security_severity: 'Critical', update_sla_status: 'Overdue', package_name: 'Security Patch', version_name: '2.0' }],
      updateEndpointsByVersion: { '2.0': ['endpoint-b', 'endpoint-a'] }
    }],
    ['AUTOMATION_FAILED', { TicketingAutomationFailedTicketModel: 'grouped' }, {
      endpoints: [{ id: 'endpoint-b', name: 'Beta' }, { id: 'endpoint-a', name: 'Alpha' }],
      automationInstances: [{ id: 'instance-1', name: 'Patch Fleet', end_time: new Date(Date.now() - 3600000).toISOString() }],
      automationResultsByInstance: { 'instance-1': [{ id: 'endpoint-b', status: 'Error', description: 'Step failed' }, { id: 'endpoint-a', status: 'Error', description: 'Step failed' }] }
    }]
  ]) {
    await syntheticScenario(`${signal} grouped identity and repeat`, async () => {
      const harness = makeHarness(signalSettings(signal, fields), 201, action1Fixtures(signal, fixture.endpoints, fixture));
      const result = await harness.execute();
      assert.strictEqual(result.summary.candidatesSeen, 1, 'same mapping/issue aggregates multiple endpoints into one grouped candidate');
      assert.strictEqual(result.summary.created, 1);
      assert.strictEqual(harness.connectWiseRequests.filter((row) => row.method === 'POST' && row.path === '/service/tickets').length, 1);
      const correlations = harness.memory.tables.get('action1_ticketing_grouped_correlations') || [];
      assert.strictEqual(correlations.length, 1);
      assert.strictEqual(correlations[0].provider_id, PROVIDER_ID);
      assert.strictEqual(String(correlations[0].org_link_id), '17');
      const identity = correlations[0].identity_key;
      if (signal === 'VULNERABILITY') assert.strictEqual(identity, '17|VULNERABILITY|CVE-2026-1234');
      if (signal === 'UPDATE') assert.strictEqual(identity, '17|UPDATE|pkg-1:2.0');
      if (signal === 'AUTOMATION_FAILED') assert.strictEqual(identity, '17|AUTOMATION_FAILED|instance-1');
      const beforePosts = harness.connectWiseRequests.filter((row) => row.method === 'POST' && row.path === '/service/tickets').length;
      if (signal === 'VULNERABILITY') harness.options.vulnerabilityEndpointsByCve['CVE-2026-1234'].reverse();
      if (signal === 'UPDATE') harness.options.updateEndpointsByVersion['2.0'].reverse();
      if (signal === 'AUTOMATION_FAILED') harness.options.automationResultsByInstance['instance-1'].reverse();
      const repeat = await harness.execute();
      assert.strictEqual(repeat.summary.created, 0, 'reordered source rows preserve grouped identity and do not duplicate');
      assert.strictEqual(harness.connectWiseRequests.filter((row) => row.method === 'POST' && row.path === '/service/tickets').length, beforePosts);
      if (signal === 'VULNERABILITY') {
        const body = harness.connectWiseRequests.find((row) => row.method === 'POST' && row.path === '/service/tickets').body.initialDescription;
        assert.match(body, /Alpha/);
        assert.match(body, /Showing 1 of 2 impacted endpoints/);
        const linkLine = body.match(/\[View vulnerability details in Action1\]\((https:\/\/[^)]+)\)/)?.[1];
        assert.ok(linkLine, 'grouped vulnerability body contains its Action1 affected-endpoints link');
        const problemUrl = new URL(linkLine);
        assert.strictEqual(problemUrl.pathname, '/console/vulnerabilities');
        assert.strictEqual(problemUrl.searchParams.get('filter'), 'CVE-2026-1234');
        assert.strictEqual(problemUrl.searchParams.get('org'), ORG_ID);
        harness.options.vulnerabilities[0].cvss_score = 9.9;
        const changed = await harness.execute();
        assert.strictEqual(changed.summary.updated, 1, 'a material grouped finding change follows the normal UPDATE policy');
      }
      if (signal === 'UPDATE') {
        const body = harness.connectWiseRequests.find((row) => row.method === 'POST' && row.path === '/service/tickets').body.initialDescription;
        const linkLine = body.match(/\[View missing update in Action1\]\((https:\/\/[^)]+)\)/)?.[1];
        assert.ok(linkLine, 'grouped update body includes its Action1 updates link');
        assert.strictEqual(new URL(linkLine).searchParams.get('filter'), 'Security Patch', 'grouped update link encodes the package filter once');
      }
      if (signal === 'AUTOMATION_FAILED') {
        const body = harness.connectWiseRequests.find((row) => row.method === 'POST' && row.path === '/service/tickets').body.initialDescription;
        const linkLine = body.match(/\[View automation run in Action1\]\((https:\/\/[^)]+)\)/)?.[1];
        assert.ok(linkLine, 'grouped automation body links to the Action1 automation run');
        const automationUrl = new URL(linkLine);
        assert.strictEqual(automationUrl.pathname, '/console/automations/history/instance-1/details');
        assert.strictEqual(automationUrl.searchParams.get('org'), ORG_ID);
      }
    });
  }

  await syntheticScenario('Grouped issue does not mix organizations', async () => {
    const harness = makeHarness(signalSettings('VULNERABILITY', { TicketingVulnerabilityTicketModel: 'grouped' }), 201, {
      mappings: [
        { id: 17, provider_id: PROVIDER_ID, action1_org_id: 'org-a', action1_org_name: 'Org A', destination_id: '12', destination_name: 'Company 12', enabled: 1 },
        { id: 18, provider_id: PROVIDER_ID, action1_org_id: 'org-b', action1_org_name: 'Org B', destination_id: '13', destination_name: 'Company 13', enabled: 1 }
      ],
      endpointsByOrg: { 'org-a': [{ id: 'a-1', name: 'A endpoint' }], 'org-b': [{ id: 'b-1', name: 'B endpoint' }] },
      vulnerabilities: [{ cve_id: 'CVE-2026-1234', security_severity: 'Critical', remediation_status: 'Overdue' }],
      vulnerabilityEndpointsByOrgCve: { 'org-a|CVE-2026-1234': ['a-1'], 'org-b|CVE-2026-1234': ['b-1'] },
      companies: { 13: { id: 13, name: 'Company 13', status: { id: 5 } } }
    });
    const result = await harness.execute();
    assert.strictEqual(result.summary.created, 2, 'same issue identity is grouped independently within each organization');
    assert.deepStrictEqual(harness.connectWiseRequests.filter((row) => row.method === 'POST' && row.path === '/service/tickets').map((row) => row.body.company.id).sort(), [12, 13]);
    const rows = harness.memory.tables.get('action1_ticketing_grouped_correlations');
    assert.deepStrictEqual(rows.map((row) => String(row.org_link_id)).sort(), ['17', '18']);
    assert.strictEqual(new Set(rows.map((row) => row.identity_key)).size, 2);
  });
}

async function runMappingCoverage() {
  await syntheticScenario('Enabled, disabled, unmapped and other-provider mappings', async () => {
    const harness = makeHarness(signalSettings('REBOOT_REQUIRED'), 201, {
      mappings: [
        { id: 17, provider_id: PROVIDER_ID, action1_org_id: 'org-a', action1_org_name: 'Org A', destination_id: '12', destination_name: 'Company 12', enabled: 1 },
        { id: 18, provider_id: PROVIDER_ID, action1_org_id: 'org-b', action1_org_name: 'Org B', destination_id: '13', destination_name: 'Company 13', enabled: 1 },
        { id: 19, provider_id: PROVIDER_ID, action1_org_id: 'org-disabled', action1_org_name: 'Disabled', destination_id: '14', destination_name: 'Company 14', enabled: 0 },
        { id: 20, provider_id: 'halo-psa', action1_org_id: 'org-other-provider', action1_org_name: 'Other Provider', destination_id: '15', destination_name: 'Company 15', enabled: 1 }
      ],
      endpointsByOrg: {
        'org-a': [{ id: 'a-1', name: 'Endpoint A', reboot_required: true }],
        'org-b': [{ id: 'b-1', name: 'Endpoint B', reboot_required: true }],
        'org-disabled': [{ id: 'disabled-1', name: 'Disabled Endpoint', reboot_required: true }],
        'org-other-provider': [{ id: 'other-1', name: 'Other Endpoint', reboot_required: true }]
      },
      companies: { 13: { id: 13, name: 'Company 13', status: { id: 5 }, deletedFlag: false } }
    });
    const result = await harness.execute();
    assert.strictEqual(result.collection.organizationsSeen, 2, 'only enabled mappings for the active provider are loaded');
    const posts = harness.connectWiseRequests.filter((row) => row.method === 'POST' && row.path === '/service/tickets');
    assert.deepStrictEqual(posts.map((row) => row.body.company.id).sort(), [12, 13], 'each organization creates only for its mapped company');
    assert.strictEqual(harness.action1Requests.some((row) => row.path.endsWith('org-disabled') || row.path.endsWith('org-other-provider')), false);
    const corr = harness.memory.tables.get('action1_ticketing_endpoint_correlations') || [];
    assert.deepStrictEqual(corr.map((row) => row.provider_id), [PROVIDER_ID, PROVIDER_ID]);
  });

  await syntheticScenario('Changed mapping identity does not reuse old correlation', async () => {
    const harness = await createLinkedHarness();
    const priorCorrelation = harness.memory.tables.get('action1_ticketing_endpoint_correlations')[0];
    harness.memory.tables.set('action1_ticketing_org_client_mappings', [{
      id: 18, provider_id: PROVIDER_ID, action1_org_id: ORG_ID, action1_org_name: 'Contoso Manufacturing', destination_id: '13', destination_name: 'New company', enabled: 1
    }]);
    harness.options.companies = { 13: { id: 13, name: 'New company', status: { id: 5 } } };
    const result = await harness.execute();
    assert.strictEqual(result.summary.created, 1, 'new mapping identity starts independent tracking');
    const corr = harness.memory.tables.get('action1_ticketing_endpoint_correlations');
    assert.strictEqual(corr.length, 2, 'old mapping correlation remains attached to retired mapping identity');
    assert.ok(corr.some((row) => String(row.org_link_id) === '17' && row.external_ticket_id === priorCorrelation.external_ticket_id));
    assert.ok(corr.some((row) => String(row.org_link_id) === '18' && row.external_ticket_id !== priorCorrelation.external_ticket_id));
    const create = harness.connectWiseRequests.filter((row) => row.method === 'POST' && row.path === '/service/tickets').at(-1);
    assert.strictEqual(create.body.company.id, 13);
  });

  await syntheticScenario('Same identity correlation is isolated by provider', async () => {
    const harness = makeHarness(signalSettings('REBOOT_REQUIRED'), 201);
    harness.memory.tables.set('action1_ticketing_endpoint_correlations', [{
      id: 1, integration_id: 'action1-ticketing', provider_id: 'halo-psa', identity_key: `17|${ENDPOINT_ID}|REBOOT_REQUIRED`,
      org_link_id: '17', action1_org_id: ORG_ID, endpoint_id: ENDPOINT_ID, signal_type: 'REBOOT_REQUIRED',
      external_ticket_id: '999', external_display_id: '999', comparison_value: 'unrelated', comparison_version: 'donor',
      created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z'
    }]);
    const result = await harness.execute();
    assert.strictEqual(result.summary.created, 1, 'foreign-provider correlation is not reused by ConnectWise');
    assert.strictEqual(harness.connectWiseRequests.find((row) => row.method === 'POST' && row.path === '/service/tickets').body.company.id, 12);
    assert.ok(harness.memory.tables.get('action1_ticketing_endpoint_correlations').some((row) => row.provider_id === PROVIDER_ID && row.external_ticket_id === String(TICKET_ID)));
  });

  await syntheticScenario('One mapped company failure does not block another', async () => {
    const harness = makeHarness(signalSettings('REBOOT_REQUIRED'), 201, {
      mappings: [
        { id: 17, provider_id: PROVIDER_ID, action1_org_id: 'org-a', action1_org_name: 'Org A', destination_id: '12', destination_name: 'Company 12', enabled: 1 },
        { id: 18, provider_id: PROVIDER_ID, action1_org_id: 'org-b', action1_org_name: 'Org B', destination_id: '13', destination_name: 'Company 13', enabled: 1 }
      ],
      endpointsByOrg: { 'org-a': [{ id: 'a-1', name: 'Endpoint A', reboot_required: true }], 'org-b': [{ id: 'b-1', name: 'Endpoint B', reboot_required: true }] },
      companies: { 13: { id: 13, name: 'Company 13', status: { id: 6 } } },
      companyStatuses: [{ id: 5, name: 'Active', disallowSavingFlag: false }, { id: 6, name: 'No Tickets', disallowSavingFlag: true }]
    });
    const result = await harness.execute();
    assert.strictEqual(result.summary.created, 1, 'eligible organization still creates after a different mapping fails validation');
    assert.ok(result.summary.failed >= 1, 'ineligible company appears in Sync failure summary');
    const posts = harness.connectWiseRequests.filter((row) => row.method === 'POST' && row.path === '/service/tickets');
    assert.deepStrictEqual(posts.map((row) => row.body.company.id), [12], 'no ticket write targets the ineligible company');
  });
}

async function runWatermarkAndFailureCoverage() {
  await syntheticScenario('Automation watermark creation and repeat', async () => {
    const inputs = action1Fixtures('AUTOMATION_FAILED');
    const harness = makeHarness(signalSettings('AUTOMATION_FAILED'), 201, inputs);
    const first = await harness.execute();
    assert.strictEqual(first.summary.created, 1);
    const rows = harness.memory.tables.get('action1_ticketing_signal_watermarks') || [];
    assert.strictEqual(rows.length, 1, 'successful automation ticket operation persists one provider-scoped watermark');
    assert.strictEqual(rows[0].provider_id, PROVIDER_ID);
    assert.strictEqual(rows[0].signal_type, 'AUTOMATION_FAILED');
    const createsBefore = harness.connectWiseRequests.filter((row) => row.method === 'POST' && row.path === '/service/tickets').length;
    const second = await harness.execute();
    assert.strictEqual(second.summary.candidatesSeen, 0, 'already-watermarked instance is not reprocessed');
    assert.strictEqual(harness.connectWiseRequests.filter((row) => row.method === 'POST' && row.path === '/service/tickets').length, createsBefore);
  });

  await syntheticScenario('Automation duplicate instance and historical failure', async () => {
    const inputs = action1Fixtures('AUTOMATION_FAILED');
    inputs.automationResultsByInstance['instance-1'].push({ ...inputs.automationResultsByInstance['instance-1'][0] });
    const harness = makeHarness(signalSettings('AUTOMATION_FAILED'), 201, inputs);
    const result = await harness.execute();
    assert.strictEqual(result.summary.candidatesSeen, 1, 'duplicate endpoint result rows do not duplicate the candidate');
    const old = action1Fixtures('AUTOMATION_FAILED');
    old.automationInstances[0].end_time = new Date(Date.now() - 48 * 3600000).toISOString();
    const historical = makeHarness(signalSettings('AUTOMATION_FAILED'), 201, old);
    assert.strictEqual((await historical.execute()).summary.candidatesSeen, 0, 'failure outside configured lookback does not qualify');
    assert.strictEqual(historical.connectWiseRequests.some((row) => row.method === 'POST' && row.path === '/service/tickets'), false);
  });

  await syntheticScenario('Failed automation create does not advance watermark', async () => {
    const harness = makeHarness(signalSettings('AUTOMATION_FAILED'), 400, action1Fixtures('AUTOMATION_FAILED'));
    const result = await harness.execute();
    assert.strictEqual(result.summary.failed, 1);
    assert.strictEqual((harness.memory.tables.get('action1_ticketing_signal_watermarks') || []).length, 0, 'failed lifecycle outcome does not checkpoint away the automation event');
  });

  await syntheticScenario('Optional provider routing payload references', async () => {
    const harness = makeHarness({
      [key('TicketSubtypeId')]: '4', [key('TicketItemId')]: '6', [key('PriorityId')]: '7', [key('SourceId')]: '8'
    });
    const result = await harness.execute();
    assert.strictEqual(result.summary.created, 1);
    const payload = harness.connectWiseRequests.find((row) => row.method === 'POST' && row.path === '/service/tickets').body;
    assert.deepStrictEqual(payload.subType, { id: 4 });
    assert.deepStrictEqual(payload.item, { id: 6 });
    assert.deepStrictEqual(payload.priority, { id: 7 });
    assert.deepStrictEqual(payload.source, { id: 8 });
  });

  await syntheticScenario('Action1 auth and malformed response failure', async () => {
    const auth = makeHarness({}, 201, { action1Request: ({ url }) => url.pathname.endsWith('/oauth2/token') ? response(401, { error: 'unauthorized' }) : undefined });
    const authResult = await auth.execute();
    assert.strictEqual(authResult.summary.created, 0);
    assert.strictEqual(authResult.summary.failed, 1, 'Action1 authentication failure is reported through collection failure summary');
    assert.strictEqual(auth.connectWiseRequests.some((row) => row.method === 'POST' && row.path === '/service/tickets'), false);

    const malformed = makeHarness({}, 201, { action1Request: ({ url }) => url.pathname.endsWith('/oauth2/token') ? response(200, { access_token: '' }) : undefined });
    const malformedResult = await malformed.execute();
    assert.strictEqual(malformedResult.summary.failed, 1, 'malformed Action1 token response does not proceed to writes');
    assert.strictEqual(malformed.connectWiseRequests.some((row) => row.method === 'POST' && row.path === '/service/tickets'), false);
  });

  await syntheticScenario('Action1 timeout is isolated and cannot write', async () => {
    const harness = makeHarness({}, 201, { action1Request: ({ url }) => {
      if (url.pathname.includes('/endpoints/managed/')) throw Object.assign(new Error('Synthetic timeout'), { code: 'ETIMEDOUT' });
      return undefined;
    } });
    const result = await harness.execute();
    assert.strictEqual(result.summary.failed, 1, 'Action1 timeout is reported as collection failure');
    assert.strictEqual(harness.connectWiseRequests.some((row) => row.method === 'POST' && row.path === '/service/tickets'), false);
  });

  await syntheticScenario('Action1 429 retry and organization isolation', async () => {
    let throttled = false;
    const retry = makeHarness({}, 201, { action1Request: ({ url }) => {
      if (url.pathname.includes('/endpoints/managed/') && !throttled) { throttled = true; return response(429, { error: 'rate limited' }); }
      return undefined;
    } });
    const retryResult = await retry.execute();
    assert.strictEqual(retryResult.summary.created, 1, 'Action1 collection resumes after rate limit');
    assert.strictEqual(retry.action1Requests.filter((row) => row.path.includes('/endpoints/managed/')).length, 2, 'rate limited GET is retried through the existing client policy');

    const partial = makeHarness(signalSettings('REBOOT_REQUIRED'), 201, {
      mappings: [
        { id: 17, provider_id: PROVIDER_ID, action1_org_id: 'org-a', action1_org_name: 'Org A', destination_id: '12', destination_name: 'Company 12', enabled: 1 },
        { id: 18, provider_id: PROVIDER_ID, action1_org_id: 'org-b', action1_org_name: 'Org B', destination_id: '13', destination_name: 'Company 13', enabled: 1 }
      ],
      endpointsByOrg: { 'org-a': [{ id: 'a-1', name: 'Endpoint A', reboot_required: true }], 'org-b': [{ id: 'b-1', name: 'Endpoint B', reboot_required: true }] },
      action1Request: ({ url }) => url.pathname.endsWith('/endpoints/managed/org-a') ? response(500, { error: 'synthetic failure' }) : undefined
    });
    const partialResult = await partial.execute();
    assert.strictEqual(partialResult.summary.created, 1, 'a collection failure for one organization does not block another');
    assert.ok(partialResult.summary.failed >= 1);
    assert.equal(partialResult.applicationOutcome, 'Warning');
    assert.equal(partialResult.ok, false, 'partial Warning preserves Marketplace failure semantics');
    assert.deepStrictEqual(partial.connectWiseRequests.filter((row) => row.method === 'POST' && row.path === '/service/tickets').map((row) => row.body.company.id), [13]);
  });

  await syntheticScenario('Action1 collection isolates signal datasets and records Warning', async () => {
    const harness = makeHarness({ ...signalSettings('VULNERABILITY', { TicketingUpdateEnabled: 'true', TicketingUpdateSeverities: 'CRITICAL', TicketingUpdateRemediationStatuses: 'OVERDUE', TicketingAutomationFailedEnabled: 'true', TicketingAutomationFailedLookbackHours: '24' }) }, 201, {
      action1Request: ({ url }) => url.pathname === `/api/3.0/vulnerabilities/${ORG_ID}` ? response(500, { error: 'must not persist' }) : undefined
    });
    const result = await harness.execute();
    assert.equal(result.ok, false, 'Marketplace failure semantics are preserved');
    assert.equal(result.applicationOutcome, 'Warning');
    const paths = harness.action1Requests.map((row) => row.path);
    assert(paths.indexOf(`/api/3.0/vulnerabilities/${ORG_ID}`) < paths.indexOf(`/api/3.0/updates/${ORG_ID}`));
    assert(paths.some((path) => path === `/api/3.0/updates/${ORG_ID}`), 'UPDATE runs after vulnerability failure');
    assert(paths.some((path) => path.startsWith('/api/3.0/automations/instances/')), 'automation collection runs after vulnerability failure');
    assert.equal(result.summary.failed, 1, 'one failed stage contributes one failure');
    assert.equal(result.collection.failures[0].stage, 'VULNERABILITY');
    assert.equal(result.collection.failures[0].status, 500);
    assert(!JSON.stringify(result).includes('must not persist'));
  });

  await syntheticScenario('Endpoint failure blocks dependent collection once', async () => {
    const harness = makeHarness(signalSettings('VULNERABILITY'), 201, {
      action1Request: ({ url }) => url.pathname.includes('/endpoints/managed/') ? response(500, { error: 'failed' }) : undefined
    });
    const result = await harness.execute();
    assert.equal(result.ok, false);
    assert.equal(result.summary.failed, 1);
    assert.equal(result.collection.failures[0].stage, 'ENDPOINTS');
    assert.equal(harness.action1Requests.some((row) => row.path === `/api/3.0/vulnerabilities/${ORG_ID}`), false);
  });

  await syntheticScenario('UPDATE failure preserves vulnerability and automation collection', async () => {
    const harness = makeHarness(signalSettings('VULNERABILITY', { TicketingUpdateEnabled: 'true', TicketingUpdateSeverities: 'CRITICAL', TicketingUpdateRemediationStatuses: 'OVERDUE', TicketingAutomationFailedEnabled: 'true', TicketingAutomationFailedLookbackHours: '24' }), 201, {
      action1Request: ({ url }) => url.pathname === `/api/3.0/updates/${ORG_ID}` ? response(500, {}) : undefined
    });
    const result = await harness.execute();
    const paths = harness.action1Requests.map((row) => row.path);
    assert.equal(result.collection.failures[0].stage, 'UPDATE');
    assert(paths.includes(`/api/3.0/vulnerabilities/${ORG_ID}`));
    assert(paths.some((path) => path.startsWith(`/api/3.0/automations/instances/${ORG_ID}`)));
    assert.equal(result.applicationOutcome, 'Warning');
  });

  await syntheticScenario('Automation failure does not discard collected signal datasets or advance watermark', async () => {
    const harness = makeHarness(signalSettings('VULNERABILITY', { TicketingUpdateEnabled: 'true', TicketingUpdateSeverities: 'CRITICAL', TicketingUpdateRemediationStatuses: 'OVERDUE', TicketingAutomationFailedEnabled: 'true', TicketingAutomationFailedLookbackHours: '24' }), 201, {
      action1Request: ({ url }) => url.pathname === `/api/3.0/automations/instances/${ORG_ID}` ? response(500, {}) : undefined
    });
    const result = await harness.execute();
    assert.equal(result.collection.failures[0].stage, 'AUTOMATION_FAILED');
    assert(harness.action1Requests.some((row) => row.path === `/api/3.0/vulnerabilities/${ORG_ID}`));
    assert(harness.action1Requests.some((row) => row.path === `/api/3.0/updates/${ORG_ID}`));
    assert.equal(harness.memory.tables.get('action1_ticketing_signal_watermarks')?.length || 0, 0);
  });

  await syntheticScenario('ConnectWise auth, timeout, 429 and 5xx create failures', async () => {
    const auth = makeHarness({}, 201, { connectWiseRequest: ({ path }) => path === '/service/boards' ? { status: 401, data: { code: 'unauthorized' } } : undefined });
    assert.strictEqual((await auth.execute()).ok, false, 'ConnectWise authentication error blocks Sync before collection');
    assert.strictEqual(auth.action1Requests.length, 0);

    const timedOut = makeHarness({}, 201, { connectWiseRequest: ({ path }) => {
      if (path === '/service/boards') throw Object.assign(new Error('Synthetic timeout'), { code: 'ETIMEDOUT' });
      return undefined;
    } });
    assert.strictEqual((await timedOut.execute()).ok, false, 'provider timeout blocks ticket processing safely');
    assert.strictEqual(timedOut.connectWiseRequests.filter((row) => row.method === 'POST' && row.path === '/service/tickets').length, 0);

    for (const status of [429, 500]) {
      const harness = makeHarness({}, 201, { connectWiseRequest: ({ path, method }) => path === '/service/tickets' && method === 'POST' ? { status, data: { code: 'synthetic failure' } } : undefined });
      const result = await harness.execute();
      assert.strictEqual(result.summary.failed, 1, `${status} CREATE result is reported as failure`);
      assert.strictEqual(result.applicationOutcome, 'Failed', 'all attempted CREATE operations failing is Failed');
      assert.strictEqual(harness.connectWiseRequests.filter((row) => row.method === 'POST' && row.path === '/service/tickets').length, 1, `${status} CREATE is not retried automatically`);
      assert.strictEqual((harness.memory.tables.get('action1_ticketing_endpoint_correlations') || []).length, 0);
    }
  });
}

async function run() {
  // CREATE and payload/link contract through the exported production Sync action.
  const first = await createScenario();
  assert.strictEqual(first.result.ok, true, `production Sync completes the valid synthetic run: ${JSON.stringify({ result: first.result, requests: first.connectWiseRequests })}`);
  assert.strictEqual(first.result.applicationOutcome, 'Completed', 'fully successful Sync is displayed as Completed');
  assert.strictEqual(first.result.providerId, PROVIDER_ID, 'saved provider selection is resolved');
  assert.strictEqual(Object.hasOwn(first.settings, 'TicketingTicketTypeId'), false, 'realistic provider-owned fixture has no legacy Halo ticket type setting');
  assert.strictEqual(Object.hasOwn(first.settings, 'TicketingClosedStatusIds'), false, 'realistic provider-owned fixture has no legacy Halo closed status setting');
  assert.strictEqual(first.result.collection.organizationsSeen, 1, 'provider-scoped Mapping drives Action1 collection');
  assert.ok(first.memory.db.calls.some((call) => call.method === 'all' && call.sql.includes('action1_ticketing_org_client_mappings') && call.params[0] === PROVIDER_ID), 'runtime configuration loads the Mapping for the saved provider');
  assert.strictEqual(first.result.summary.candidatesSeen, 1, 'real candidate pipeline qualifies the reboot endpoint');
  assert.strictEqual(first.result.summary.created, 1, 'real lifecycle selects CREATE');
  assert.strictEqual(first.result.summary.failed, 0, 'CREATE scenario has no failures');
  const post = first.connectWiseRequests.find((call) => call.method === 'POST' && call.path === '/service/tickets');
  assert.ok(post, 'real ConnectWise adapter sends a ticket POST');
  assert.deepStrictEqual(post.body.company, { id: 12 });
  assert.deepStrictEqual(post.body.board, { id: 1 });
  assert.deepStrictEqual(post.body.status, { id: 2 });
  assert.deepStrictEqual(post.body.type, { id: 3 });
  assert.strictEqual(post.body.externalXRef, 'Action1:REBOOT_REQUIRED');
  assert.ok(post.body.summary.includes(endpointName), 'summary contains the Action1 endpoint name');
  assert.ok(post.body.initialDescription.includes('**Endpoint:** Workstation & One'), 'individual endpoint name is plain text');
  assert.strictEqual((post.body.initialDescription.match(/\[View endpoint in Action1\]\(/g) || []).length, 1, 'individual ticket has one separate descriptive endpoint link');
  assert.ok(!post.body.initialDescription.includes('[Workstation & One]('), 'individual endpoint name is not a duplicate link');
  assert.ok(post.body.initialDescription.includes('**Action1 Organization:** Contoso Manufacturing'));
  assert.ok(post.body.initialDescription.includes('**Why this ticket was created**'));
  assert.ok(!/^#{1,3} /m.test(post.body.initialDescription), 'ConnectWise description contains no unsupported Markdown headings');
  assert.ok(post.body.initialDescription.includes('Contoso Manufacturing'), 'description identifies the Action1 organization');
  assert.ok(post.body.initialDescription.includes('**Reboot status in Action1:** Required'), 'description contains qualifying signal evidence');
  const action1Link = post.body.initialDescription.match(/\]\((https:\/\/[^)]+)\)/)?.[1];
  assert.ok(action1Link, 'description includes a descriptive Markdown Action1 Console link');
  const link = new URL(action1Link);
  assert.strictEqual(link.origin, 'https://app.na-2.action1.com');
  assert.strictEqual(link.pathname, '/console/endpoints');
  assert.strictEqual(link.searchParams.get('org'), ORG_ID);
  assert.strictEqual(link.searchParams.get('filter'), endpointName, 'URL parsing preserves ampersands and decoded endpoint text');
  assert.ok(first.memory.tables.get('action1_ticketing_endpoint_correlations')?.some((row) => row.provider_id === PROVIDER_ID && String(row.org_link_id) === '17' && row.identity_key === `17|${ENDPOINT_ID}|REBOOT_REQUIRED` && row.endpoint_id === ENDPOINT_ID && row.signal_type === 'REBOOT_REQUIRED' && row.external_ticket_id === String(TICKET_ID)), `successful create persists provider-scoped correlation: ${JSON.stringify(first.memory.tables.get('action1_ticketing_endpoint_correlations'))}`);
  assert.ok(first.action1Requests.every((request) => request.path.startsWith('/api/3.0/')), 'all Action1 requests are intercepted by the strict synthetic transport');

  // Repeat Sync retrieves the correlation and existing open CW ticket; no duplicate POST.
  const repeat = makeHarness();
  repeat.memory.tables.set('action1_ticketing_org_client_mappings', first.memory.tables.get('action1_ticketing_org_client_mappings'));
  repeat.memory.tables.set('action1_ticketing_endpoint_correlations', first.memory.tables.get('action1_ticketing_endpoint_correlations'));
  repeat.tickets.set(String(TICKET_ID), { id: TICKET_ID, recordType: 'ServiceTicket', summary: post.body.summary, company: { id: 12 }, board: { id: 1 }, status: { id: 2, name: 'New' }, closedFlag: false });
  const repeatResult = await repeat.execute();
  assert.strictEqual(repeatResult.summary.created, 0, 'repeat sync does not create another ticket');
  assert.strictEqual(repeatResult.summary.updated, 0, 'unchanged open ticket follows lifecycle content comparison and is not rewritten');
  assert.strictEqual(repeatResult.summary.skipped, 1, 'existing open unchanged ticket is skipped');
  assert.strictEqual(repeatResult.applicationOutcome, 'Completed', 'all-skipped Sync remains Completed');
  assert.strictEqual(repeat.connectWiseRequests.filter((call) => call.method === 'POST' && call.path === '/service/tickets').length, 0, 'repeat has no ticket creation POST');

  // Incomplete provider route fails preflight before collection or correlation writes.
  const invalid = makeHarness({ [key('TicketTypeId')]: '' });
  const invalidResult = await invalid.execute();
  assert.strictEqual(invalidResult.ok, false, 'provider validation rejects missing required ticket type');
  assert.match(invalidResult.message, /TicketTypeId/, `preflight validation failure identifies missing routing field: ${invalidResult.message}`);
  assert.strictEqual(invalid.action1Requests.length, 0, 'invalid routing is rejected before Action1 collection');
  assert.strictEqual(invalid.connectWiseRequests.some((call) => call.method === 'POST' && call.path === '/service/tickets'), false);
  assert.strictEqual((invalid.memory.tables.get('action1_ticketing_endpoint_correlations') || []).length, 0);

  // Definitive 4xx create failure is reported and does not persist success correlation or retry.
  const failedCreate = await createScenario(400);
  assert.strictEqual(failedCreate.result.summary.failed, 1, 'ticket creation rejection is reflected in Sync summary');
  assert.strictEqual(failedCreate.result.summary.created, 0);
  assert.strictEqual(failedCreate.connectWiseRequests.filter((call) => call.method === 'POST' && call.path === '/service/tickets').length, 1, 'failed create is not retried');
  assert.strictEqual((failedCreate.memory.tables.get('action1_ticketing_endpoint_correlations') || []).length, 0, 'failed create does not persist a successful correlation');

  await runSignalCoverage();
  await runGroupingCoverage();
  await runLifecycleCoverage();
  await runMappingCoverage();
  await runWatermarkAndFailureCoverage();

  const attempted = syntheticScenarioCount + syntheticScenarioFailures.length + 4;
  process.stdout.write(`Synthetic Action1 Ticketing Sync E2E: ${syntheticScenarioCount + 4}/${attempted} scenario groups passed.\n`);
  if (syntheticScenarioFailures.length) {
    throw new Error(`Synthetic scenario failures:\n${syntheticScenarioFailures.map(({ name, error }) => `- ${name}: ${error.stack || error}`).join('\n')}`);
  }
}

run().catch((error) => {
  process.stderr.write(`${error.stack || error}\n`);
  process.exitCode = 1;
});
