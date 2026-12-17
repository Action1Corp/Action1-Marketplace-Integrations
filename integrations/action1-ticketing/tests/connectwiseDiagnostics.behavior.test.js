const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createMarketplaceRunLogger } = require('../runtimeLogging');
const { createConnectWiseApi } = require('../providers/connectwiseApi');
const { createConnectWiseAdapter } = require('../providers/connectwisePsaAdapter');
const { actions } = require('../actions');

const connection = {
  TicketingProvider_connectwise_psa_ApiRegion: 'CUSTOM',
  TicketingProvider_connectwise_psa_CustomServer: 'https://api-staging.connectwisedev.com',
  TicketingProvider_connectwise_psa_CompanyId: 'company',
  TicketingProvider_connectwise_psa_PublicApiKey: 'public',
  TicketingProvider_connectwise_psa_PrivateApiKey: 'private'
};

async function run() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'connectwise-diagnostics-'));
  const env = { HALO_PSA_DIAGNOSTIC_LOGS: 'true', HALO_PSA_LOG_DIR: root };
  const logger = createMarketplaceRunLogger({ env, integrationId: 'action1-ticketing' }).child({ correlationId: 'corr-save-1' });
  const api = createConnectWiseApi({ clientId: 'client-id' });

  await assert.rejects(
    api.request({
      transport: async () => ({ status: 503, data: { message: 'service unavailable' } }),
      connection,
      path: '/service/boards',
      logger,
      correlationId: 'corr-save-1',
      purpose: 'save-validation'
    }),
    (error) => error.code === 'CONNECTWISE_SERVICE_ERROR'
  );

  const log = await fs.readFile(path.join(root, 'action1-ticketing-runtime.log'), 'utf8');
  assert.match(log, /correlationId.*corr-save-1/);
  assert.match(log, /save-validation/);
  assert.match(log, /service\/boards/);
  assert.match(log, /503/);
  assert.match(log, /http_5xx/);
  assert.match(log, /durationMs/);
  assert.doesNotMatch(log, /company|public|private|client-id|Authorization|service unavailable/);

  const failureCases = [
    { path: '/service/priorities', response: { status: 401, data: {} }, category: 'authentication' },
    { path: '/service/sources', response: { status: 429, data: {} }, category: 'rate_limit' },
    { path: '/service/boards/1/statuses', response: { status: 200, headers: { 'content-type': 'application/json' }, data: 'not-json' }, category: 'invalid_json' }
  ];
  for (const failure of failureCases) {
    await api.request({ transport: async () => failure.response, connection, path: failure.path, logger, purpose: 'save-validation' }).catch(() => {});
  }
  await api.request({
    transport: async () => { const error = new Error('timed out'); error.code = 'ETIMEDOUT'; throw error; },
    connection,
    path: '/service/boards',
    logger,
    purpose: 'save-validation'
  }).catch(() => {});
  await api.request({
    transport: async () => { const error = new Error('connection reset'); error.code = 'ECONNRESET'; throw error; },
    connection,
    path: '/service/tickets',
    logger,
    purpose: 'createTicket'
  }).catch(() => {});
  const failureLog = await fs.readFile(path.join(root, 'action1-ticketing-runtime.log'), 'utf8');
  for (const category of ['authentication', 'rate_limit', 'invalid_json', 'timeout', 'network']) assert.match(failureLog, new RegExp(category));

  const routingConnection = {
    ...connection,
    TicketingProvider_connectwise_psa_ServiceBoardId: '1',
    TicketingProvider_connectwise_psa_InitialStatusId: '2',
    TicketingProvider_connectwise_psa_TicketTypeId: '3',
    TicketingProvider_connectwise_psa_PriorityId: '4',
    TicketingProvider_connectwise_psa_SourceId: '5'
  };
  const routingCalls = [];
  const routingAdapter = createConnectWiseAdapter({ api: createConnectWiseApi({ clientId: 'client-id' }) });
  const routingResult = await routingAdapter.validateConfiguration({
    input: { mode: 'settings-save', settings: routingConnection },
    connection: routingConnection,
    logger,
    transport: async (options) => {
      const url = new URL(options.url);
      routingCalls.push(url);
      if (url.pathname.endsWith('/service/boards')) return { status: 200, data: [{ id: '1', inactiveFlag: false, projectFlag: false }] };
      if (url.pathname.endsWith('/statuses')) return { status: 200, data: [{ id: '2', inactive: false, closedStatus: false }] };
      if (url.pathname.endsWith('/types')) return { status: 200, data: [{ id: '3', inactiveFlag: false }] };
      if (url.pathname.endsWith('/service/priorities') || url.pathname.endsWith('/service/sources')) {
        if (url.searchParams.has('conditions')) return { status: 400, data: { message: 'unsupported conditions' } };
        return { status: 200, data: [{ id: url.pathname.endsWith('/priorities') ? '4' : '5', inactiveFlag: false }] };
      }
      return { status: 200, data: [] };
    }
  });
  assert.equal(routingResult.ok, true, 'active Priority and Source selections should pass without server-side filters');
  assert.deepEqual(routingCalls.filter((url) => /\/service\/(priorities|sources)$/.test(url.pathname)).map((url) => [...url.searchParams.keys()]), [['pageSize'], ['pageSize']]);

  const routingLog = await fs.readFile(path.join(root, 'action1-ticketing-runtime.log'), 'utf8');
  assert.doesNotMatch(routingLog, /internal_normalization_failure/);

  const inactiveResult = await routingAdapter.validateConfiguration({
    input: { mode: 'settings-save', settings: { ...routingConnection, TicketingProvider_connectwise_psa_PriorityId: '4' } },
    connection: routingConnection,
    transport: async (options) => {
      const url = new URL(options.url);
      if (url.pathname.endsWith('/service/boards')) return { status: 200, data: [{ id: '1', inactiveFlag: false, projectFlag: false }] };
      if (url.pathname.endsWith('/statuses')) return { status: 200, data: [{ id: '2', inactive: false, closedStatus: false }] };
      if (url.pathname.endsWith('/types')) return { status: 200, data: [{ id: '3', inactiveFlag: false }] };
      if (url.pathname.endsWith('/service/priorities')) return { status: 200, data: [{ id: '4', inactiveFlag: true }] };
      if (url.pathname.endsWith('/service/sources')) return { status: 200, data: [{ id: '5', inactiveFlag: false }] };
      return { status: 200, data: [] };
    }
  });
  assert.equal(inactiveResult.ok, false);
  assert(inactiveResult.errors.some((error) => error.field === 'PriorityId'));

  const actionRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'connectwise-action-diagnostics-'));
  const actionEnv = { HALO_PSA_DIAGNOSTIC_LOGS: 'true', HALO_PSA_LOG_DIR: actionRoot };
  const state = { ...connection };
  const writes = [];
  const key = (name) => `TicketingProvider_connectwise_psa_${name}`;
  const actionContext = {
    env: actionEnv,
    settings: {
      async get(name) { return state[name] || ''; },
      async all(names) { return Object.fromEntries(names.map((name) => [name, state[name] || ''])); },
      async set(name, value) { writes.push(name); state[name] = value; }
    },
    http: async (request) => {
      const route = new URL(request.url).pathname;
      if (route.endsWith('/service/boards')) return { status: 200, data: [{ id: '1', inactiveFlag: false, projectFlag: false }] };
      if (route.endsWith('/statuses')) return { status: 200, data: [{ id: '2', inactive: false, closedStatus: false }] };
      if (route.endsWith('/types')) return { status: 200, data: [{ id: '3', inactiveFlag: false }] };
      return { status: 200, data: [] };
    }
  };
  const actionResult = await actions['save-provider-settings'](actionContext, {
    correlationId: 'corr-action-save',
    settings: { [key('ServiceBoardId')]: '1', [key('InitialStatusId')]: '999', [key('TicketTypeId')]: '3' },
    payload: { providerId: 'connectwise-psa' }
  });
  assert.equal(actionResult.ok, false);
  assert.deepEqual(writes, []);
  const actionLog = await fs.readFile(path.join(actionRoot, 'action1-ticketing-runtime.log'), 'utf8');
  assert.match(actionLog, /corr-action-save/);
  assert.match(actionLog, /Settings resolution completed/);
  assert.match(actionLog, /save-validation/);
  assert.match(actionLog, /InitialStatusId/);
  assert.match(actionLog, /writesAttempted/);
  assert.doesNotMatch(actionLog, /client-id|Authorization|api-staging\.connectwisedev\.com|private-secret/);

  const createLogEntries = [];
  const createAdapter = createConnectWiseAdapter({ api: createConnectWiseApi({ clientId: 'client-id' }) });
  const createConnection = { ...connection, TicketingProvider_connectwise_psa_ApiRegion: 'NA' };
  const createPayload = { summary: 'Safe summary', initialDescription: 'DO NOT LOG TICKET DESCRIPTION', externalXRef: 'Action1:OFFLINE', company: { id: 12 }, board: { id: 8 }, status: { id: 2 }, type: { id: 3 } };
  const createTransport = async (options) => {
    const route = new URL(options.url).pathname;
    if (route.endsWith('/company/companies/12')) return { status: 200, data: { id: 12, status: { id: 5 } } };
    if (route.endsWith('/company/companies/statuses')) return { status: 200, data: [{ id: 5, disallowSavingFlag: false }] };
    if (route.endsWith('/service/tickets')) return { status: 400, data: { code: 'InvalidObject', errors: [{ code: 'NotFound', message: 'Cannot find default team for board specified', resource: 'ticket', field: 'board' }] } };
    throw new Error('unexpected request');
  };
  await assert.rejects(() => createAdapter.createTicket({ input: { preparedTicket: createPayload }, connection: createConnection, transport: createTransport, logger: {
    async info(message, context) { createLogEntries.push({ message, ...context }); },
    async warn(message, context) { createLogEntries.push({ message, ...context }); }
  } }), (error) => error.code === 'CONNECTWISE_VALIDATION_ERROR' && error.diagnostic?.field === 'board');
  const createHttpLog = createLogEntries.find((entry) => entry.method === 'POST');
  assert.equal(createHttpLog.status, 400);
  assert.equal(createHttpLog.providerId, 'connectwise-psa');
  assert.equal(createHttpLog.purpose, 'createTicket');
  assert.equal(createHttpLog.route, '/service/tickets');
  assert.equal(createHttpLog.category, 'validation');
  assert.equal(createHttpLog.field, 'board');
  assert.equal(createHttpLog.validationMessage, 'Cannot find default team for board specified');
  assert.doesNotMatch(JSON.stringify(createLogEntries), /DO NOT LOG TICKET DESCRIPTION|Safe summary|Authorization|private/);

  const persistenceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'connectwise-persistence-diagnostics-'));
  const persistenceState = { ...connection };
  const persistenceWrites = [];
  const persistenceContext = {
    env: { HALO_PSA_DIAGNOSTIC_LOGS: 'true', HALO_PSA_LOG_DIR: persistenceRoot },
    settings: {
      async get(name) { return persistenceState[name] || ''; },
      async all(names) { return Object.fromEntries(names.map((name) => [name, persistenceState[name] || ''])); },
      async set(name, value) { persistenceWrites.push(name); persistenceState[name] = value; }
    },
    http: actionContext.http
  };
  const persistenceResult = await actions['save-provider-settings'](persistenceContext, {
    correlationId: 'corr-persistence-save',
    settings: {
      [key('ServiceBoardId')]: '1', [key('InitialStatusId')]: '2', [key('TicketTypeId')]: '3',
    },
    payload: { providerId: 'connectwise-psa' }
  });
  assert.equal(persistenceResult.ok, true, 'unset TicketContentUpdateMode should use its schema default');
  assert(persistenceWrites.length > 0);

  const invalidRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'connectwise-provider-setting-diagnostics-'));
  const invalidContext = { ...persistenceContext, env: { HALO_PSA_DIAGNOSTIC_LOGS: 'true', HALO_PSA_LOG_DIR: invalidRoot }, settings: persistenceContext.settings };
  const invalidResult = await actions['save-provider-settings'](invalidContext, {
    correlationId: 'corr-invalid-setting',
    settings: { [key('ServiceBoardId')]: '1', [key('InitialStatusId')]: '2', [key('TicketTypeId')]: '3', [key('TicketContentUpdateMode')]: 'invalid-mode' },
    payload: { providerId: 'connectwise-psa' }
  });
  assert.equal(invalidResult.ok, false);
  const invalidLog = await fs.readFile(path.join(invalidRoot, 'action1-ticketing-runtime.log'), 'utf8');
  assert.match(invalidLog, /TicketContentUpdateMode/);
  assert.match(invalidLog, /provider_setting_invalid/);
  assert.match(invalidLog, /corr-invalid-setting/);
  assert.doesNotMatch(invalidLog, /saved-company|saved-public|saved-private|Authorization/);

  console.log('ConnectWise diagnostics behavior tests passed.');
}

run().catch((error) => { console.error(error); process.exit(1); });
