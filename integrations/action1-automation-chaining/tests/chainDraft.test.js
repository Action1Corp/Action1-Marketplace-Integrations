const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');
const { actions } = require('../index');

const draft = {
  name: 'Deploy agent',
  organizationId: 'org-1',
  organizationName: 'Test organization',
  scope: 'selected',
  groupIds: ['group-1', 'group-1'],
  endpointIds: ['endpoint-1'],
  steps: [
    { automationId: 'first', automationName: 'Install', continueOn: 'success', delayMinutes: '5' },
    { automationId: 'second', automationName: 'Verify' }
  ],
  schedule: { frequency: 'weekly', start: '2027-01-06T13:00' }
};

test('saves, reloads, and edits a chain draft without accepting stale writes', async () => {
  const database = new DatabaseSync(':memory:');
  database.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  database.exec(readFileSync(join(__dirname, '../migrations/001_create_chain_drafts.sql'), 'utf8'));
  database.exec(readFileSync(join(__dirname, '../migrations/002_create_chain_runs.sql'), 'utf8'));
  database.exec(readFileSync(join(__dirname, '../migrations/003_enable_chain_execution.sql'), 'utf8'));
  database.exec(readFileSync(join(__dirname, '../migrations/006_delete_chains.sql'), 'utf8'));
  database.exec(readFileSync(join(__dirname, '../migrations/007_chain_signing.sql'), 'utf8'));
  const context = {
    db: Object.fromEntries(['run', 'get', 'all'].map(method => [
      method, (query, values = []) => database.prepare(query)[method](...values)
    ]))
  };
  const save = async value => (await actions['save-chain'](context, { payload: { draft: value } }));
  try {
    const created = await save(draft);
    assert.equal(created.ok, true);
    assert.deepEqual(created.chain.groupIds, ['group-1']);
    assert.equal(created.chain.steps[0].delayMinutes, 5);
    assert.deepEqual(created.chain.schedule, {
      frequency: 'weekly', time: '13:00', timezone: 'UTC', weekdays: ['Wed'], retryMinutes: 1440
    });
    assert.equal(created.chain.revision, 1);

    const edited = await save({ ...created.chain, name: 'Verify and install', steps: [
      { ...created.chain.steps[1], continueOn: 'either', delayMinutes: 0 }, created.chain.steps[0]
    ] });
    assert.equal(edited.ok, true);
    assert.equal(edited.chain.revision, 2);
    assert.equal(edited.chain.steps[0].automationId, 'second');
    assert.equal(edited.chain.steps[0].continueOn, 'either');
    assert.equal(edited.chain.steps[1].continueOn, undefined);
    assert.equal((await save(created.chain)).ok, false);

    const invalid = await save({ ...edited.chain, schedule: { frequency: 'once', start: '2027-02-31T13:00' } });
    assert.equal(invalid.ok, false);
    assert.deepEqual((await actions['list-chains'](context)).chains, [edited.chain]);
  } finally {
    database.close();
  }
});

test('loads only the selected organization’s resources across Action1 result pages', async () => {
  const urls = [];
  const context = {
    action1: { getCredentials: async () => ({ apiKey: 'test', apiSecret: 'test', baseUrl: 'https://example.test/api/4.0' }) },
    http: {
      post: async () => ({ data: { access_token: 'token' } }),
      get: async (url, options) => {
        urls.push(url);
        assert.equal(options.headers.Authorization, 'Bearer token');
        const { pathname, searchParams } = new URL(url);
        if (pathname.includes('/endpoints/groups/')) return { data: { items: [{ id: 'group-1', name: 'Servers' }] } };
        if (pathname.includes('/automations/schedules/')) return { data: { items: [{ id: 'first', configuration: { name: 'Install' } }] } };
        return {
          data: { total_items: 2, items: [
            searchParams.get('from') === '0' ? { id: 'e2', name: 'Endpoint B' } : { id: 'e1', name: 'Endpoint A' }
          ] }
        };
      }
    }
  };
  const result = await actions['list-organization-resources'](context, { payload: { organizationId: 'org-1' } });
  assert.deepEqual(result.endpoints.map(item => item.id), ['e1', 'e2']);
  assert.deepEqual(result.automations, [{ id: 'first', name: 'Install' }]);
  assert.equal(urls.length, 4);
  assert.ok(urls.every(url => new URL(url).pathname.endsWith('/org-1')));
});

test('refreshes the requested Action1 resource and returns new automations without loading endpoints', async () => {
  const paths = [];
  let automationName = 'Original automation';
  const context = {
    action1: { getCredentials: async () => ({ apiKey: 'test', apiSecret: 'test', baseUrl: 'https://example.test/api/4.0' }) },
    http: {
      post: async () => ({ data: { access_token: 'token' } }),
      get: async url => {
        const path = new URL(url).pathname;
        paths.push(path);
        return { data: { items: [{ id: 'a1', name: automationName }] } };
      }
    }
  };
  const action = actions['list-organization-resources'];
  const automationRequest = { payload: { organizationId: 'org-1', resource: 'automations' } };
  assert.deepEqual(await action(context, automationRequest), { ok: true, automations: [{ id: 'a1', name: automationName }] });
  automationName = 'Updated automation';
  assert.deepEqual(await action(context, automationRequest), { ok: true, automations: [{ id: 'a1', name: automationName }] });
  assert.deepEqual(paths, ['/api/4.0/automations/schedules/org-1', '/api/4.0/automations/schedules/org-1']);
  paths.length = 0;
  const targets = await action(context, { payload: { organizationId: 'org-1', resource: 'targets' } });
  assert.ok(targets.groups && targets.endpoints);
  assert.deepEqual(paths, ['/api/4.0/endpoints/groups/org-1', '/api/4.0/endpoints/managed/org-1']);
});
