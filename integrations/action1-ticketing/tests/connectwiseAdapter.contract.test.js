const assert = require('assert');
const { PROVIDER_ADAPTER_OPERATIONS } = require('../providerAdapterContract');
const { createConnectWiseAdapter } = require('../providers/connectwisePsaAdapter');
const { createProviderDispatcher, PROVIDER_REGISTRY, resolveProvider } = require('../providerRegistry');
const { buildTicketContentFromCandidate } = require('../lifecycle/ticketContentBuilder');
const { buildGroupedTicketContentFromCandidate } = require('../lifecycle/groupedTicketContentBuilder');

function createConnection() {
  return {
    TicketingProvider_connectwise_psa_ApiRegion: 'NA',
    TicketingProvider_connectwise_psa_CompanyId: 'tenant',
    TicketingProvider_connectwise_psa_PublicApiKey: 'public',
    TicketingProvider_connectwise_psa_PrivateApiKey: 'private'
  };
}

async function run() {
  const calls = [];
  const adapter = createConnectWiseAdapter({ clientId: 'synthetic-action1-client-id' });
  assert.deepStrictEqual(Object.keys(adapter).sort(), [...PROVIDER_ADAPTER_OPERATIONS].sort());
  const productionProvider = resolveProvider('connectwise-psa');
  assert.strictEqual(productionProvider.ok, true, 'the static production registry exposes the real adapter');
  assert.strictEqual(PROVIDER_REGISTRY['connectwise-psa'].contractMajor, 1);
  assert.strictEqual(typeof PROVIDER_REGISTRY['connectwise-psa'].adapter.validateConfiguration, 'function');
  const productionDispatcher = createProviderDispatcher({
    'connectwise-psa': { providerId: 'connectwise-psa', label: 'ConnectWise PSA', contractMajor: 1, adapter }
  });
  const dispatched = await productionDispatcher.invoke({
    providerId: 'connectwise-psa', operation: 'validateConfiguration',
    input: { mode: 'test-connection', settings: createConnection() }
  });
  assert.strictEqual(dispatched.ok, true);
  const probeTransport = async (options) => {
    calls.push(options);
    if (options.url.endsWith('/system/info')) return { statusCode: 200, data: { version: 'synthetic' } };
    return { status: 200, data: [] };
  };
  const config = await adapter.validateConfiguration({ input: { mode: 'test-connection', settings: createConnection() } });
  assert.deepStrictEqual(config, { ok: true, errors: [] });
  const tested = await adapter.testConnection({ input: { settings: createConnection() }, transport: probeTransport });
  assert.strictEqual(tested.ok, true);
  assert.strictEqual(calls.length, 3);
  assert(calls[0].url.endsWith('/system/info'));
  assert(calls[1].url.endsWith('/service/boards?pageSize=1'));
  assert(calls[2].url.endsWith('/company/companies?pageSize=1'));
  assert(calls.every((call) => call.method === 'GET'));
  assert(calls.every((call) => !call.url.includes('/tickets')));

  const diagnosticLogs = [];
  const diagnosticResult = await adapter.testConnection({
    input: { settings: createConnection() },
    logger: { info: (...args) => diagnosticLogs.push(args), warn: (...args) => diagnosticLogs.push(args) },
    transport: probeTransport
  });
  assert.strictEqual(diagnosticResult.ok, true);
  assert.strictEqual(diagnosticLogs.length, 3);
  const diagnosticText = JSON.stringify(diagnosticLogs);
  assert(diagnosticText.includes('ConnectWise Test Connection probe'));
  assert(!diagnosticText.includes('public') && !diagnosticText.includes('private'));

  const incomplete = await adapter.validateConfiguration({ input: { mode: 'full-provider', settings: createConnection() } });
  assert.strictEqual(incomplete.ok, false, 'routing is not implemented in Slice 7.1');
  const discovered = await adapter.discover({ input: { kind: 'service-boards' }, connection: createConnection(), transport: probeTransport });
  assert(Array.isArray(discovered.options));

  const cwConnection = {
    ...createConnection(),
    TicketingProvider_connectwise_psa_ServiceBoardId: '1',
    TicketingProvider_connectwise_psa_InitialStatusId: '2',
    TicketingProvider_connectwise_psa_TicketTypeId: '3'
  };
  const generatedCandidate = {
    identity: { signalType: 'AUTOMATION_FAILED' },
    endpoint: { id: 'ep-1', name: 'NYC-IT-WS-001', lastSeenAt: '2026-11-07_13-17-57' },
    routing: { action1OrgId: 'org/1', action1OrgName: 'Contoso' },
    signal: { type: 'AUTOMATION_FAILED', matchedCount: 1, matchedItemsPreview: [{ instanceId: 'instance-create', instanceName: 'Job', status: 'Error', actionName: 'Install', percentCompleted: 80, description: 'Install failed', failureTime: '2026-11-07_13-17-57' }] }
  };
  const generatedContent = buildTicketContentFromCandidate({ candidate: generatedCandidate, action1BaseUrl: 'https://app.eu.action1.com/api/3.0/' });
  const prepared = await adapter.prepareTicket({
    input: { candidate: generatedCandidate, content: { ...generatedContent, detailsHtml: '<strong>HTML must not be sent</strong>' }, route: { destinationId: '42' } },
    connection: cwConnection
  });
  assert.strictEqual(prepared.payload.summary, '[Action1] Automation failed - NYC-IT-WS-001');
  assert(prepared.payload.initialDescription.startsWith('This ticket was created automatically by the Action1 Ticketing Connector.'));
  assert(prepared.payload.initialDescription.includes('NYC-IT-WS-001'));
  assert(prepared.payload.initialDescription.includes('**Endpoint:** NYC-IT-WS-001'));
  assert(prepared.payload.initialDescription.includes('**Why this ticket was created**'));
  assert(prepared.payload.initialDescription.includes('[Job](https://app.eu.action1.com/console/automations/history/instance-create/details?limit=50&from=0&org=org%2F1)'), 'CREATE includes the per-instance automation link');
  assert(prepared.payload.initialDescription.includes('Nov 7, 2026, 13:17 | status Error | action Install | completion 80% | Install failed'));
  assert(!prepared.payload.initialDescription.includes('**- Job'));
  assert(!prepared.payload.initialDescription.includes('NYC\\-IT\\-WS\\-001'));
  assert(!prepared.payload.initialDescription.includes('## '));
  assert(!prepared.payload.initialDescription.includes('<strong>') && !prepared.payload.initialDescription.includes('<a '), 'ConnectWise CREATE sends Markdown without raw HTML');
  assert(!prepared.payload.initialDescription.includes('HTML must not be sent'), 'ConnectWise serialization ignores the shared HTML representation');
  assert.strictEqual(prepared.payload.externalXRef, 'Action1:AUTOMATION_FAILED');
  assert.strictEqual(prepared.payload.company.id, 42);
  assert.strictEqual(prepared.payload.board.id, 1);
  assert(prepared.comparisonValue && prepared.comparisonVersion);
  assert.strictEqual(Object.hasOwn(prepared.payload, 'priority'), false, 'unset optional routing values are omitted');
  const legacyPrepared = await adapter.prepareTicket({
    input: { candidate: generatedCandidate, content: generatedContent, effectiveRoute: { destinationId: '42' } }, connection: cwConnection
  });
  assert.deepStrictEqual(legacyPrepared.payload, prepared.payload, 'zero Additional Routings preserve the existing CREATE payload exactly');
  assert.strictEqual(legacyPrepared.comparisonValue, prepared.comparisonValue);

  const additionalRouteConnection = {
    ...cwConnection,
    TicketingProvider_connectwise_psa_TicketSubtypeId: '70',
    TicketingProvider_connectwise_psa_TicketItemId: '80',
    TicketingProvider_connectwise_psa_PriorityId: '90',
    TicketingProvider_connectwise_psa_SourceId: '100',
    TicketingProvider_connectwise_psa_AdditionalRoutings: JSON.stringify([
      { boardId: '20', initialStatusId: '21', ticketTypeId: '22', ticketSubtypeId: '', ticketItemId: '', priorityId: '', sourceId: '', signals: ['VULNERABILITY', 'AUTOMATION_FAILED'] },
      { boardId: '30', initialStatusId: '31', ticketTypeId: '32', ticketSubtypeId: '33', ticketItemId: '34', priorityId: '35', sourceId: '36', signals: ['UPDATE'] }
    ])
  };
  const contentForRoute = { summary: 'Stable summary', details: 'Stable description' };
  const prepareForSignal = (signalType, connection = additionalRouteConnection) => adapter.prepareTicket({
    input: { candidate: { identity: { signalType }, signal: { type: signalType } }, content: contentForRoute, effectiveRoute: { destinationId: '42' } },
    connection
  });
  for (const [signalType, expected] of [
    ['VULNERABILITY', [20, 21, 22]], ['AUTOMATION_FAILED', [20, 21, 22]], ['UPDATE', [30, 31, 32]],
    ['OFFLINE', [1, 2, 3]], ['REBOOT_REQUIRED', [1, 2, 3]]
  ]) {
    const routed = await prepareForSignal(signalType);
    assert.deepStrictEqual([routed.payload.board.id, routed.payload.status.id, routed.payload.type.id], expected, `${signalType} resolves its assigned route or Default`);
    assert.strictEqual(routed.payload.company.id, 42, 'route selection leaves the mapped company unchanged');
  }
  const customOptional = await prepareForSignal('UPDATE');
  assert.deepStrictEqual({ subType: customOptional.payload.subType, item: customOptional.payload.item, priority: customOptional.payload.priority, source: customOptional.payload.source }, {
    subType: { id: 33 }, item: { id: 34 }, priority: { id: 35 }, source: { id: 36 }
  }, 'all optional references come from the selected Additional Routing');
  const customWithoutOptionals = await prepareForSignal('VULNERABILITY');
  assert.deepStrictEqual(['subType', 'item', 'priority', 'source'].filter((field) => Object.hasOwn(customWithoutOptionals.payload, field)), [], 'blank custom optional values do not inherit Default values');
  const changedRouteSettings = {
    ...additionalRouteConnection,
    TicketingProvider_connectwise_psa_AdditionalRoutings: JSON.stringify([
      { boardId: '40', initialStatusId: '41', ticketTypeId: '42', ticketSubtypeId: '', ticketItemId: '', priorityId: '', sourceId: '', signals: ['VULNERABILITY', 'AUTOMATION_FAILED'] },
      { boardId: '30', initialStatusId: '31', ticketTypeId: '32', ticketSubtypeId: '33', ticketItemId: '34', priorityId: '35', sourceId: '36', signals: ['UPDATE'] }
    ])
  };
  const changedRoutePrepared = await prepareForSignal('VULNERABILITY', changedRouteSettings);
  assert.notDeepStrictEqual(changedRoutePrepared.payload.board, customWithoutOptionals.payload.board);
  assert.strictEqual(customWithoutOptionals.comparisonValue, changedRoutePrepared.comparisonValue, 'route settings are excluded from managed-content comparison');
  const malformedRouting = await adapter.prepareTicket({
    input: { candidate: { identity: { signalType: 'UPDATE' } }, content: contentForRoute, effectiveRoute: { destinationId: '42' } },
    connection: { ...cwConnection, TicketingProvider_connectwise_psa_AdditionalRoutings: '{' }
  }).then(() => null, (error) => error);
  assert.strictEqual(malformedRouting.code, 'connectwise_routing_settings_invalid', 'malformed Additional Routing fails safely instead of falling back to Default');
  const configuredOptional = await adapter.prepareTicket({ input: { candidate: { signal: { type: 'UPDATE' } }, content: { summary: 'Update', details: 'Details' }, effectiveRoute: { destinationId: '42' } }, connection: {
    ...cwConnection,
    TicketingProvider_connectwise_psa_TicketSubtypeId: '7', TicketingProvider_connectwise_psa_TicketItemId: '8',
    TicketingProvider_connectwise_psa_PriorityId: '9', TicketingProvider_connectwise_psa_SourceId: '10'
  } });
  assert.deepStrictEqual({ subType: configuredOptional.payload.subType, item: configuredOptional.payload.item, priority: configuredOptional.payload.priority, source: configuredOptional.payload.source }, {
    subType: { id: 7 }, item: { id: 8 }, priority: { id: 9 }, source: { id: 10 }
  }, 'configured optional ConnectWise references are mapped explicitly');
  for (const [signalType, marker] of Object.entries({ VULNERABILITY: 'Action1:VULNERABILITY', UPDATE: 'Action1:UPDATE', OFFLINE: 'Action1:OFFLINE', REBOOT_REQUIRED: 'Action1:REBOOT_REQUIRED', AUTOMATION_FAILED: 'Action1:AUTOMATION_FAILED' })) {
    const markerPrepared = await adapter.prepareTicket({ input: { candidate: { signal: { type: signalType } }, content: { summary: 'Issue', details: 'Description' }, effectiveRoute: { haloClientId: '42' } }, connection: cwConnection });
    assert.strictEqual(markerPrepared.payload.externalXRef, marker, `${signalType} uses its approved external XRef marker`);
  }
  const longPrepared = await adapter.prepareTicket({ input: { candidate: { signal: { type: 'UPDATE' } }, content: { summary: `${'A'.repeat(99)}😀tail`, details: 'Description' }, effectiveRoute: { destinationId: '42' } }, connection: cwConnection });
  assert.strictEqual([...longPrepared.payload.summary].length, 100, 'summary truncation uses Unicode code points');
  assert.strictEqual(longPrepared.payload.summary.endsWith('…'), true, 'an arbitrary long value is shortened with an ellipsis');
  const longUpdateCandidate = {
    identity: { identityKey: 'org|UPDATE|pkg:ver', orgLinkId: 'org', signalType: 'UPDATE' },
    issueKey: 'pkg:ver', signal: { type: 'UPDATE' },
    grouped: { issueMetadata: { packageName: '2024-10 Cumulative Update for Windows 11 for x64-based Systems (KB5044280)' }, impactedEndpointCount: 3, impactedEndpoints: [] }
  };
  const fullLongUpdate = buildGroupedTicketContentFromCandidate({ candidate: longUpdateCandidate });
  assert([...fullLongUpdate.summary].length > 100, 'shared content preserves the full title beyond the ConnectWise limit');
  const shortenedUpdate = await adapter.prepareTicket({ input: { candidate: longUpdateCandidate, content: fullLongUpdate, effectiveRoute: { destinationId: '42' } }, connection: cwConnection });
  assert.strictEqual([...shortenedUpdate.payload.summary].length <= 100, true);
  assert(shortenedUpdate.payload.summary.startsWith('[Action1] Missing update on 3 endpoints - '), 'fixed signal and grouped count survive shortening');
  assert(shortenedUpdate.payload.summary.includes('… (KB5044280)'), 'the KB identifier survives while the update name is shortened');
  assert(!shortenedUpdate.payload.summary.includes('systems (KB'), 'the update name is shortened at a word boundary');
  const unchangedShort = await adapter.prepareTicket({ input: { candidate: generatedCandidate, content: { summary: '[Action1] Automation failed - NYC-IT-WS-001', details: 'Description' }, effectiveRoute: { destinationId: '42' } }, connection: cwConnection });
  assert.strictEqual(unchangedShort.payload.summary, '[Action1] Automation failed - NYC-IT-WS-001', 'normal length titles are unchanged');
  const longCve = 'CVE-2026-110161';
  const cvePrepared = await adapter.prepareTicket({ input: { candidate: { signal: { type: 'VULNERABILITY' } }, content: { summary: `[Action1] Vulnerability on 12 endpoints - ${'Very long vulnerability name '.repeat(5)}${longCve}`, details: 'Description' }, effectiveRoute: { destinationId: '42' } }, connection: cwConnection });
  assert(cvePrepared.payload.summary.includes(longCve), 'CVE identifier survives provider shortening');
  assert([...cvePrepared.payload.summary].length <= 100);
  const createCalls = [];
  const createTransport = async (options) => {
    createCalls.push(options);
    if (options.url.includes('/company/companies/statuses')) return { status: 200, data: [{ id: 5, disallowSavingFlag: false }] };
    if (options.url.includes('/company/companies/42')) return { status: 200, data: { id: 42, name: 'Synthetic Company', status: { id: 5 } } };
    if (options.method === 'POST' && options.url.endsWith('/service/tickets')) return { status: 201, data: { id: 987, summary: 'Automation failed' } };
    throw new Error(`Unexpected request ${options.method} ${options.url}`);
  };
  const created = await adapter.createTicket({ input: { preparedTicket: prepared.payload }, connection: cwConnection, transport: createTransport });
  assert.deepStrictEqual(created.externalTicketRef, { id: '987', displayId: '987' });
  assert.strictEqual(createCalls.filter((call) => call.method === 'POST').length, 1);
  const createRequest = createCalls.find((call) => call.method === 'POST');
  assert.strictEqual(createRequest.data.initialDescription, prepared.payload.initialDescription, 'CREATE sends the production-rendered Markdown');
  assert.strictEqual(createRequest.data.processNotifications, undefined, 'provider does not manage or suppress notifications');

  const vulnerabilityCandidate = {
    identity: { signalType: 'VULNERABILITY' },
    endpoint: { id: 'ep-vuln', name: 'Vulnerability Host', lastSeenAt: '2026-11-07_13-17-57' },
    routing: { action1OrgId: 'org/1', action1OrgName: 'Contoso' },
    signal: { type: 'VULNERABILITY', matchedCount: 1, matchedItemsPreview: [{ id: 'CVE-2026-110161', cvssScore: 8.1, severity: 'High', remediationStatus: 'Overdue', remediationDeadline: '2026-10-20_22-17-36' }], details: { enabledSeverities: ['HIGH'] } }
  };
  const vulnerabilityContent = buildTicketContentFromCandidate({ candidate: vulnerabilityCandidate, action1BaseUrl: 'https://app.eu.action1.com/api/3.0/' });
  const vulnerabilityPrepared = await adapter.prepareTicket({ input: { candidate: vulnerabilityCandidate, content: vulnerabilityContent, effectiveRoute: { destinationId: '42' } }, connection: cwConnection });
  await adapter.createTicket({ input: { preparedTicket: vulnerabilityPrepared.payload }, connection: cwConnection, transport: createTransport });
  const vulnerabilityPost = createCalls.find((call) => call.method === 'POST' && call.data.externalXRef === 'Action1:VULNERABILITY');
  assert(vulnerabilityPost.data.initialDescription.includes('deadline Oct 20, 2026'));
  assert(vulnerabilityPost.data.initialDescription.includes('[View vulnerability details in Action1]('));
  assert(new URL(vulnerabilityPost.data.initialDescription.match(/\[View vulnerability details in Action1\]\((https:\/\/[^)]+)\)/)[1]).pathname === '/console/vulnerabilities');
  let deniedPostCount = 0;
  const ineligible = await adapter.createTicket({ input: { preparedTicket: prepared.payload }, connection: cwConnection, transport: async (options) => {
    if (options.url.includes('/company/companies/statuses')) return { status: 200, data: [{ id: 5, disallowSavingFlag: true }] };
    if (options.url.endsWith('/company/companies/42')) return { status: 200, data: { id: 42, name: 'Blocked', status: { id: 5 } } };
    if (options.method === 'POST') deniedPostCount += 1;
    throw new Error('unexpected request');
  } }).then(() => null, (error) => error);
  assert.strictEqual(ineligible.code, 'CONNECTWISE_COMPANY_INELIGIBLE', 'ineligible destination company blocks ticket creation');
  assert.strictEqual(deniedPostCount, 0, 'ineligible company never reaches destination ticket POST');

  const ticketReadQueries = [];
  const readTransport = async (options) => {
    ticketReadQueries.push(options);
    if (options.url.includes('/service/tickets/987')) return { status: 200, data: { id: 987, recordType: 'ServiceTicket', company: { id: 42 }, board: { id: 1 }, closedFlag: false, status: { id: 6 } } };
    throw new Error(`Unexpected request ${options.method} ${options.url}`);
  };
  const read = await adapter.getTicket({ input: { externalTicketRef: { id: '987' }, expectedRoute: { destinationId: '42' } }, connection: cwConnection, transport: readTransport });
  assert.strictEqual(read.state, 'found');
  assert.strictEqual(read.openState, 'open');
  assert(new URL(ticketReadQueries[0].url).searchParams.get('fields').includes('board/id'), 'getTicket adds Board identity to the existing bounded read');
  const ownershipError = await adapter.getTicket({ input: { externalTicketRef: { id: '987' }, expectedRoute: { destinationId: '99' } }, connection: cwConnection, transport: readTransport }).then(() => null, (error) => error);
  assert.strictEqual(ownershipError.code, 'CONNECTWISE_TICKET_OWNERSHIP_MISMATCH', 'ticket owned by another mapped company is rejected');
  const closed = await adapter.getTicket({ input: { externalTicketRef: { id: '987' }, expectedRoute: { destinationId: '42' } }, connection: { ...cwConnection, TicketingProvider_connectwise_psa_AdditionalClosedStatusIds: '6' }, transport: readTransport });
  assert.strictEqual(closed.openState, 'closed', 'configured additional resolved status classifies a technically open ticket as closed for lifecycle');
  const addedBoardStatus = await adapter.getTicket({
    input: { externalTicketRef: { id: '987' }, expectedRoute: { destinationId: '42' } },
    connection: { ...cwConnection, TicketingProvider_connectwise_psa_AdditionalClosedStatusIds: '6', TicketingProvider_connectwise_psa_BoardClosedStatusRules: '{"1":["6"]}' },
    transport: readTransport
  });
  assert.strictEqual(addedBoardStatus.openState, 'closed', 'an added Board rule applies to a currently correlated ticket on that Board');
  const removedBoardStatus = await adapter.getTicket({
    input: { externalTicketRef: { id: '987' }, expectedRoute: { destinationId: '42' } },
    connection: { ...cwConnection, TicketingProvider_connectwise_psa_AdditionalClosedStatusIds: '6', TicketingProvider_connectwise_psa_BoardClosedStatusRules: '{"1":[]}' },
    transport: readTransport
  });
  assert.strictEqual(removedBoardStatus.openState, 'open', 'initialized Board rules are authoritative when a status is removed');
  const otherBoardOnlyStatus = await adapter.getTicket({
    input: { externalTicketRef: { id: '987' }, expectedRoute: { destinationId: '42' } },
    connection: { ...cwConnection, TicketingProvider_connectwise_psa_AdditionalClosedStatusIds: '6', TicketingProvider_connectwise_psa_BoardClosedStatusRules: '{"2":["6"]}' },
    transport: readTransport
  });
  assert.strictEqual(otherBoardOnlyStatus.openState, 'open', 'a same-numbered status on a different Board is never applied');
  const retainedOldBoardRule = await adapter.getTicket({
    input: { externalTicketRef: { id: '987' }, expectedRoute: { destinationId: '42' } },
    connection: {
      ...cwConnection,
      TicketingProvider_connectwise_psa_ServiceBoardId: '2',
      TicketingProvider_connectwise_psa_AdditionalClosedStatusIds: '',
      TicketingProvider_connectwise_psa_BoardClosedStatusRules: '{"1":["6"]}'
    },
    transport: readTransport
  });
  assert.strictEqual(retainedOldBoardRule.openState, 'closed', 'a correlated ticket uses its retained original Board rule after the active route Board changes');
  const nativeClosed = await adapter.getTicket({ input: { externalTicketRef: { id: '987' }, expectedRoute: { destinationId: '42' } }, connection: cwConnection, transport: async (options) => ({ status: 200, data: { id: 987, recordType: 'ServiceTicket', company: { id: 42 }, board: { id: 1 }, closedFlag: true, status: { id: 16 } } }) });
  assert.strictEqual(nativeClosed.openState, 'closed', 'native closedFlag classifies a closed ticket without requiring it in the additional list');
  const missingBoard = await adapter.getTicket({
    input: { externalTicketRef: { id: '987' }, expectedRoute: { destinationId: '42' } }, connection: cwConnection,
    transport: async () => ({ status: 200, data: { id: 987, recordType: 'ServiceTicket', company: { id: 42 }, closedFlag: true, status: { id: 16 } } })
  }).then(() => null, (error) => error);
  assert.strictEqual(missingBoard.code, 'CONNECTWISE_TICKET_STATE_UNKNOWN', 'missing Board identity is unknown even when native closedFlag is true');
  const invalidBoard = await adapter.getTicket({
    input: { externalTicketRef: { id: '987' }, expectedRoute: { destinationId: '42' } }, connection: cwConnection,
    transport: async () => ({ status: 200, data: { id: 987, recordType: 'ServiceTicket', company: { id: 42 }, board: { id: 'bad' }, closedFlag: false, status: { id: 16 } } })
  }).then(() => null, (error) => error);
  assert.strictEqual(invalidBoard.code, 'CONNECTWISE_TICKET_STATE_UNKNOWN', 'malformed Board identity is not classified as open, closed or missing');
  const invalidStatus = await adapter.getTicket({
    input: { externalTicketRef: { id: '987' }, expectedRoute: { destinationId: '42' } }, connection: cwConnection,
    transport: async () => ({ status: 200, data: { id: 987, recordType: 'ServiceTicket', company: { id: 42 }, board: { id: 1 }, closedFlag: false, status: { id: 'bad' } } })
  }).then(() => null, (error) => error);
  assert.strictEqual(invalidStatus.code, 'CONNECTWISE_TICKET_STATE_UNKNOWN', 'malformed status identity is not classified as open, closed or missing');
  const missingTransport = async (options) => {
    if (options.url.includes('/service/tickets/987')) return { status: 404, data: 'Not found' };
    if (options.url.endsWith('/system/info')) return { status: 200, data: { version: 'synthetic' } };
    throw new Error(`Unexpected request ${options.method} ${options.url}`);
  };
  const missing = await adapter.getTicket({ input: { externalTicketRef: { id: '987' }, expectedRoute: { destinationId: '42' } }, connection: cwConnection, transport: missingTransport });
  assert.deepStrictEqual(missing, { state: 'missing', confirmed: true }, 'ticket 404 is missing only after same-credential probe succeeds');
  const uncertain404 = await adapter.getTicket({ input: { externalTicketRef: { id: '987' }, expectedRoute: { destinationId: '42' } }, connection: cwConnection, transport: async (options) => options.url.includes('/service/tickets/') ? { status: 404, data: '' } : { status: 403, data: 'denied' } }).then(() => null, (error) => error);
  assert.strictEqual(uncertain404.code, 'CONNECTWISE_TICKET_STATE_UNKNOWN', 'failed verification after ticket 404 stays unknown');
  const ambiguousCalls = [];
  const ambiguousCreate = await adapter.createTicket({ input: { preparedTicket: prepared.payload }, connection: cwConnection, transport: async (options) => {
    ambiguousCalls.push(options);
    if (options.url.includes('/company/companies/statuses')) return { status: 200, data: [{ id: 5, disallowSavingFlag: false }] };
    if (options.url.endsWith('/company/companies/42')) return { status: 200, data: { id: 42, status: { id: 5 } } };
    throw Object.assign(new Error('synthetic timeout'), { code: 'ETIMEDOUT' });
  } }).then(() => null, (error) => error);
  assert.strictEqual(ambiguousCreate.ambiguous, true, 'uncertain POST failure is marked ambiguous');
  assert.strictEqual(ambiguousCalls.filter((call) => call.method === 'POST').length, 1, 'ambiguous ticket create is never retried');

  for (const [response, expectedCode] of [
    [{ status: 400, data: 'Invalid Token' }, 'CONNECTWISE_AUTHENTICATION_FAILED'],
    [{ status: 403, data: { message: 'denied' } }, 'CONNECTWISE_PERMISSION_DENIED'],
    [{ status: 200, data: [] }, 'CONNECTWISE_INVALID_PROBE_RESPONSE']
  ]) {
    let index = 0;
    const failing = async () => { index += 1; return response; };
    const result = await adapter.testConnection({ input: { settings: createConnection() }, transport: failing });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.code, expectedCode);
    assert(index <= 1, 'Test Connection stops at the first failed probe');
    assert(!JSON.stringify(result).includes('private'));
  }

  const auth401 = await adapter.testConnection({ input: { settings: createConnection() }, transport: async () => ({ status: 401, data: 'authentication required' }) });
  assert.strictEqual(auth401.code, 'CONNECTWISE_AUTHENTICATION_FAILED');

  console.log('ConnectWise adapter contract tests passed.');
}

run().catch((error) => { console.error(error); process.exit(1); });
