const assert = require('node:assert/strict');
const { saveProviderSettingsAction } = require('../saveProviderSettings');

const key = (name) => `TicketingProvider_connectwise_psa_${name}`;

function makeContext(values, transport = async () => ({ status: 200, data: {} })) {
  const state = { ...values };
  const writes = [];
  return {
    state,
    writes,
    http: transport,
    settings: {
      async get(name) { return state[name] || ''; },
      async all(names) { return Object.fromEntries(names.map((name) => [name, state[name] || ''])); },
      async set(name, value) { writes.push([name, value]); state[name] = value; }
    }
  };
}

async function run() {
  const context = makeContext({
    [key('PrivateApiKey')]: 'existing-secret',
    [key('ServiceBoardId')]: 'board-1',
    [key('InitialStatusId')]: 'status-1',
    [key('TicketTypeId')]: 'type-1',
    TicketingOfflineEnabled: 'false',
    TicketingMappingSentinel: 'keep-me'
  });

  const result = await saveProviderSettingsAction(context, {
    providerId: 'connectwise-psa',
    settings: {
      [key('ApiRegion')]: 'CUSTOM',
      [key('CustomServer')]: 'https://api-staging.connectwisedev.com',
      [key('CompanyId')]: 'action1_1',
      [key('PublicApiKey')]: 'public-key',
      [key('PrivateApiKey')]: '***',
      _secretModes: { [key('PrivateApiKey')]: 'stored' }
    }
  });

  assert.equal(result.ok, true, 'connection-only save should succeed without Ticket Configuration');
  assert.equal(context.state[key('PrivateApiKey')], 'existing-secret', 'unchanged secret must be retained');
  assert.equal(context.state[key('ServiceBoardId')], 'board-1', 'Ticket Configuration must remain untouched');
  assert.equal(context.state[key('InitialStatusId')], 'status-1');
  assert.equal(context.state[key('TicketTypeId')], 'type-1');
  assert.equal(context.state.TicketingOfflineEnabled, 'false', 'shared signal settings must remain untouched');
  assert.equal(context.state.TicketingMappingSentinel, 'keep-me', 'unrelated settings must remain untouched');
  assert.deepEqual(context.writes.map(([name]) => name).sort(), [
    key('ApiRegion'), key('CompanyId'), key('CustomServer'), key('PublicApiKey')
  ].sort());
  assert(!JSON.stringify(result).includes('existing-secret'));

  const envelopeContext = makeContext();
  const envelopeSave = await saveProviderSettingsAction(envelopeContext, {
    settings: {
      [key('ApiRegion')]: 'CUSTOM',
      [key('CustomServer')]: 'api-staging.connectwisedev.com',
      [key('CompanyId')]: 'action1_1',
      [key('PublicApiKey')]: 'public-key',
      [key('PrivateApiKey')]: 'private-key'
    },
    payload: { providerId: 'connectwise-psa' }
  });
  assert.equal(envelopeSave.ok, true, 'Marketplace-compatible payload.providerId must resolve the provider');
  assert.equal(envelopeContext.state[key('CustomServer')], 'https://api-staging.connectwisedev.com');

  const missingProvider = await saveProviderSettingsAction(makeContext(), { settings: {}, payload: {} });
  assert.equal(missingProvider.ok, false);
  assert.equal(missingProvider.message, 'The requested ticketing system is not available in this version.');
  const unknownProvider = await saveProviderSettingsAction(makeContext(), { settings: {}, payload: { providerId: 'unknown-provider' } });
  assert.equal(unknownProvider.ok, false);
  assert.equal(unknownProvider.message, 'The requested ticketing system is not available in this version.');

  const pageContext = makeContext({
    [key('ApiRegion')]: 'CUSTOM',
    [key('CustomServer')]: 'https://saved.example.test',
    [key('CompanyId')]: 'saved-company',
    [key('PublicApiKey')]: 'saved-public',
    [key('PrivateApiKey')]: 'saved-private',
    TicketingOfflineEnabled: 'true',
    TicketingExistingOpenTicketBehavior: 'update_existing_open'
  }, async (request) => {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/service/boards')) return { status: 200, data: [{ id: '1', inactiveFlag: false, projectFlag: false }] };
    if (url.pathname.endsWith('/statuses')) return { status: 200, data: [{ id: '2', inactive: false, closedStatus: false }] };
    if (url.pathname.endsWith('/types')) return { status: 200, data: [{ id: '3', inactiveFlag: false }] };
    return { status: 200, data: {} };
  });
  const pageSave = await saveProviderSettingsAction(pageContext, {
    settings: {
      [key('ServiceBoardId')]: '1',
      [key('InitialStatusId')]: '2',
      [key('TicketTypeId')]: '3',
      TicketingOfflineEnabled: 'false',
      TicketingExistingOpenTicketBehavior: 'skip_existing_open'
    },
    payload: { providerId: 'connectwise-psa' }
  });
  assert.equal(pageSave.ok, true, 'page-level save should persist routing and shared settings');
  assert.equal(pageContext.state[key('ServiceBoardId')], '1');
  assert.equal(pageContext.state.TicketingOfflineEnabled, 'false');
  assert.equal(pageContext.state[key('ApiRegion')], 'CUSTOM', 'page-level save must not rewrite connection settings');
  assert.equal(pageContext.state[key('CustomServer')], 'https://saved.example.test');
  assert.equal(pageContext.state[key('PrivateApiKey')], 'saved-private');

  const hostnameContext = makeContext();
  const hostnameSave = await saveProviderSettingsAction(hostnameContext, {
    providerId: 'connectwise-psa',
    settings: {
      [key('ApiRegion')]: 'CUSTOM',
      [key('CustomServer')]: '  api-staging.connectwisedev.com  ',
      [key('CompanyId')]: 'action1_1',
      [key('PublicApiKey')]: 'public-key',
      [key('PrivateApiKey')]: 'private-key'
    }
  });
  assert.equal(hostnameSave.ok, true, 'hostname-only Custom Server should save through the provider action boundary');
  assert.equal(hostnameContext.state[key('CustomServer')], 'https://api-staging.connectwisedev.com');

  const missing = makeContext();
  const rejected = await saveProviderSettingsAction(missing, {
    providerId: 'connectwise-psa',
    settings: { [key('ApiRegion')]: 'NA', [key('CompanyId')]: '', [key('PublicApiKey')]: 'public-key', [key('PrivateApiKey')]: 'private-key' }
  });
  assert.equal(rejected.ok, false, 'missing connection fields remain rejected');
  assert.equal(missing.writes.length, 0);

  console.log('Connection settings behavior tests passed.');
}

run().catch((error) => { console.error(error); process.exit(1); });
