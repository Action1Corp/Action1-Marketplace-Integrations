const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');
const { actions } = require('../index');
const { processChainRuns } = require('../execution');
const { authenticationMessage } = require('../action1Discovery');
const { createRunClient } = require('../action1RunClient');
const { createInstanceSigner } = require('../instanceSigner');
const { nextOccurrence } = require('../occurrence');

const definition = {
  name: 'Pilot', organizationId: 'org', organizationName: 'Test Org', scope: 'selected',
  groupIds: [], endpointIds: ['a', 'b', 'c'],
  steps: [
    { automationId: 'install', automationName: 'Install', continueOn: 'success', delayMinutes: 5 },
    { automationId: 'verify', automationName: 'Verify' }
  ],
  schedule: { frequency: 'none' }
};

function fixture(t, connection = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  for (const migration of ['001_create_chain_drafts.sql', '002_create_chain_runs.sql',
    '003_enable_chain_execution.sql', '004_create_endpoint_step_results.sql',
    '005_retry_failed_endpoints.sql', '006_delete_chains.sql', '007_chain_signing.sql']) {
    db.exec(readFileSync(join(__dirname, '../migrations', migration), 'utf8'));
  }
  const context = {
    db: Object.fromEntries(['run', 'get', 'all'].map(method => [
      method, (query, values = []) => db.prepare(query)[method](...values)
    ])),
    action1: { getCredentials: async () => ({
      apiKey: 'fixture', apiSecret: 'fixture', baseUrl: 'https://mock.action1.test/api/4.0', ...connection
    }) }
  };
  const action = (name, payload) => actions[name](context, { payload });
  return { context, db, action };
}

test('deleting a draft removes it from Chains and Dashboard and rejects stale edits', async t => {
  const { action } = fixture(t);
  const { chain } = await action('save-chain', { draft: definition });
  const payload = { chainId: chain.id };
  assert.equal((await action('delete-chain', payload)).ok, true);
  assert.deepEqual((await action('list-chains')).chains, []);
  assert.deepEqual((await action('get-dashboard')).chains, []);
  assert.equal((await action('save-chain', { draft: chain })).ok, false);
  assert.equal((await action('delete-chain', payload)).ok, false);
});

test('deleting an enabled chain waits for active work, hides it from Dashboard, and preserves history', async t => {
  const { action, db } = fixture(t);
  const { chain } = await action('save-chain', { draft: definition });
  const payload = { chainId: chain.id };
  assert.equal((await action('set-chain-enabled', { ...payload, enabled: true })).ok, true);
  db.prepare('UPDATE action1_automation_chaining_drafts SET next_run_at = ? WHERE id = ?').run(Date.now(), chain.id);
  const { runId } = await action('run-chain-now', payload);
  assert.ok(runId);
  assert.match((await action('delete-chain', payload)).message, /queued or running/);
  db.prepare("UPDATE action1_automation_chaining_runs SET status = 'completed_with_errors' WHERE id = ?").run(runId);
  db.prepare(`INSERT INTO action1_automation_chaining_run_endpoints
    (run_id, endpoint_id, endpoint_name, step_number, status, finished) VALUES (?, 'a', 'Pilot PC', 1, 'error', 1)`).run(runId);
  db.prepare(`INSERT INTO action1_automation_chaining_retries
    (run_id, endpoint_id, step_number, attempt_number, requested_at) VALUES (?, 'a', 1, 2, 0)`).run(runId);
  assert.match((await action('delete-chain', payload)).message, /queued or running/);
  db.prepare('UPDATE action1_automation_chaining_retries SET applied = 1 WHERE run_id = ?').run(runId);

  assert.equal((await action('delete-chain', payload)).ok, true);
  const stored = db.prepare('SELECT enabled, next_run_at FROM action1_automation_chaining_drafts WHERE id = ?').get(chain.id);
  assert.equal(stored.enabled, 0);
  assert.equal(stored.next_run_at, null);
  assert.deepEqual((await action('list-chains')).chains, []);
  assert.deepEqual((await action('get-dashboard')).chains, []);
  assert.equal((await action('list-chain-runs', payload)).runs[0].id, runId);
  const details = await action('get-run-endpoints', { ...payload, runId });
  assert.equal(details.endpoints[0].name, 'Pilot PC');
  assert.equal(details.endpoints[0].canRetry, false);
  assert.equal((await action('run-chain-now', payload)).ok, false);
  assert.equal((await action('set-chain-enabled', { ...payload, enabled: true })).ok, false);
  assert.equal((await action('retry-failed-endpoints', { ...payload, runId })).ok, false);
});

test('manual run advances only successful endpoints after their own delay and survives worker restart', async t => {
  const { action, context } = fixture(t);
  const { chain } = await action('save-chain', { draft: definition });
  assert.equal((await action('run-chain-now', { chainId: chain.id })).ok, false);
  assert.equal((await action('set-chain-enabled', { chainId: chain.id, enabled: true })).ok, true);
  const { runId } = await action('run-chain-now', { chainId: chain.id });
  assert.ok(runId);
  assert.equal((await action('run-chain-now', { chainId: chain.id })).ok, false);
  const begin = Date.now();
  const dispatched = [];
  let late = false;
  const factory = async () => ({
    action1Base: 'https://mock.action1.test/api/4.0', startDelay: 0,
    snapshot: async () => ({ action1Base: 'https://mock.action1.test/api/4.0',
      steps: definition.steps, endpoints: definition.endpointIds.map(id => ({ id, name: id.toUpperCase() })) }),
    submit: async (_chain, step, ids) => {
      dispatched.push([step.automationId, ids]);
      return { id: 'instance-' + dispatched.length };
    },
    results: async (_org, instance) => instance === 'instance-1'
      ? [{ id: 'a', status: 'Success' }, { id: 'b', status: 'Error' }, { id: 'c', status: late ? 'Success' : 'Pending' }]
      : [{ id: instance === 'instance-2' ? 'a' : 'c', status: 'Success' }]
  });
  const tick = minutes => processChainRuns(context, begin + minutes * 60000, factory, () => begin + minutes * 60000);
  await tick(0);
  await tick(1);
  assert.deepEqual(dispatched, [['install', ['a', 'b', 'c']]]);
  const detail = () => action('get-run-endpoints', { chainId: chain.id, runId });
  assert.deepEqual((await detail()).counts, { error: 1, pending: 1, waiting: 1 });
  late = true;
  await tick(3);
  await tick(6);
  assert.deepEqual(dispatched.at(-1), ['verify', ['a']]);
  await tick(7);
  assert.equal((await detail()).counts.waiting, 1);
  await tick(8);
  await tick(9);
  assert.deepEqual(dispatched, [['install', ['a', 'b', 'c']], ['verify', ['a']], ['verify', ['c']]]);
  assert.deepEqual((await detail()).counts, { success: 2, error: 1 });
  const endpointHistory = id => action('get-endpoint-history', { chainId: chain.id, runId, endpointId: id });
  const currentChain = (await action('list-chains')).chains.find(item => item.id === chain.id);
  const edited = await action('save-chain', { draft: { ...currentChain, steps: [
    { ...currentChain.steps[0], continueOn: 'failure', delayMinutes: 0 }, currentChain.steps[1]
  ] } });
  assert.equal(edited.ok, true);
  assert.deepEqual((await endpointHistory('a')).steps.map(step => [step.transition, step.continueOn, step.delayMinutes]),
    [[true, 'success', 5], [false, null, null]]);
  assert.deepEqual((await endpointHistory('a')).steps.map(step => [step.status, step.hasDiagnostics]),
    [['success', true], ['success', true]]);
  assert.deepEqual((await endpointHistory('b')).steps.map(step => step.status), ['error', 'not_started']);
  assert.equal((await endpointHistory('another-endpoint')).ok, false);

  const detailPaths = [];
  context.http = {
    post: async () => ({ data: { access_token: 'test' } }),
    get: async url => {
      detailPaths.push(new URL(url).pathname);
      return { data: { items: [
        { status: 'Error', action_name: 'Install', description: 'Installer returned error 1603.' },
        { status: 'Warning', description: 'Reboot required' },
        { status: 'Success', description: 'Successful action output' }
      ] } };
    }
  };
  const logs = await action('get-endpoint-diagnostics', { chainId: chain.id, runId, endpointId: 'b' });
  assert.deepEqual(detailPaths, ['/api/4.0/automations/instances/org/instance-1/endpoint-results/b/details']);
  assert.deepEqual(logs.diagnostics[1].messages.map(message => message.message),
    ['Installer returned error 1603.', 'Reboot required']);
  const history = await action('list-chain-runs', { chainId: chain.id });
  assert.equal(history.runs[0].status, 'completed_with_errors');
  assert.equal(history.runs[0].trigger, 'manual');
});

test('the authentication banner clears when a poll returns endpoint status', async t => {
  const { action, context, db } = fixture(t);
  const { chain } = await action('save-chain', { draft: definition });
  const payload = { chainId: chain.id };
  await action('set-chain-enabled', { ...payload, enabled: true });
  const { runId } = await action('run-chain-now', payload);
  const begin = Date.now();
  const client = {
    action1Base: 'https://mock.action1.test/api/4.0', startDelay: 0,
    snapshot: async () => ({ action1Base: client.action1Base, steps: definition.steps, endpoints: [{ id: 'a', name: 'Pilot PC' }] }),
    submit: async () => ({ id: 'instance-1' })
  };
  const tick = (minutes, factory = async () => client) => {
    const now = begin + minutes * 60_000;
    return processChainRuns(context, now, factory, () => now);
  };
  const message = async () => (await action('list-chain-runs', payload)).runs[0].message;

  await tick(0);
  await tick(1, async () => { throw new Error(authenticationMessage); });
  assert.equal(await message(), authenticationMessage);
  client.results = async () => { throw new Error('Endpoint status is unavailable'); };
  await tick(2);
  assert.equal(await message(), authenticationMessage);
  client.results = async () => [];
  await tick(3);
  assert.equal(await message(), authenticationMessage);

  client.results = async () => [{ id: 'a', status: 'Running' }];
  await tick(4);
  assert.equal(await message(), null);
  assert.deepEqual((await action('get-run-endpoints', { ...payload, runId })).counts, { running: 1 });
  const otherMessage = 'Action1 rejected a batch (HTTP 400).';
  db.prepare('UPDATE action1_automation_chaining_runs SET message = ? WHERE id = ?').run(otherMessage, runId);
  await tick(5);
  assert.equal(await message(), otherMessage);
});

test('each new run resolves current managed endpoints and group members, including later pages', async t => {
  const { context } = fixture(t);
  let enrolled = false;
  context.http = {
    post: async () => ({ data: { access_token: 'fixture' } }),
    get: async url => {
      const { pathname, searchParams } = new URL(url);
      const row = id => ({ id, name: id.toUpperCase() });
      const page = ids => {
        const from = Number(searchParams.get('from'));
        return { data: { items: ids.slice(from, from + 1).map(row), total_items: String(ids.length) } };
      };
      if (pathname.includes('/endpoints/managed/')) return page(enrolled ? ['a', 'b', 'c'] : ['a', 'b']);
      if (pathname.includes('/contents')) return page(enrolled ? ['b', 'c'] : ['a']);
      return { data: { configuration: { actions: [{ template_id: 'run_script' }] } } };
    }
  };
  const client = await createRunClient(context);
  const all = { ...definition, scope: 'all', endpointIds: [], groupIds: [] };
  const group = { ...definition, endpointIds: [], groupIds: ['dynamic-group'] };
  const fixed = { ...definition, endpointIds: ['a'] };
  const firstAll = await client.snapshot(all);
  const firstGroup = await client.snapshot(group);
  enrolled = true;
  const ids = snapshot => snapshot.endpoints.map(endpoint => endpoint.id);
  assert.deepEqual(ids(firstAll), ['a', 'b']);
  assert.deepEqual(ids(firstGroup), ['a']);
  assert.deepEqual(ids(await client.snapshot(all)), ['a', 'b', 'c']);
  assert.deepEqual(ids(await client.snapshot(group)), ['b', 'c']);
  assert.deepEqual(ids(await client.snapshot(fixed)), ['a']);
});

test('a transient Action1 token timeout retries before endpoint discovery, while a rejection fails immediately', async t => {
  const { context } = fixture(t);
  let requests = 0;
  context.http = {
    post: async () => {
      if (++requests === 1) throw Object.assign(new Error('Timed out'), { code: 'ECONNABORTED' });
      return { data: { access_token: 'fixture' } };
    }
  };
  assert.ok(await createRunClient(context));
  assert.equal(requests, 2);
  context.http.post = async () => {
    requests++;
    throw Object.assign(new Error('Unauthorized'), { response: { status: 401 } });
  };
  await assert.rejects(createRunClient(context), /Unable to authenticate/);
  assert.equal(requests, 3);
});

test('a one-time chain is queued by the scheduled worker once using the Action1 batch API', async t => {
  const { action, context } = fixture(t);
  const date = new Date(Date.now() + 3 * 60000).toISOString().slice(0, 16);
  const { chain } = await action('save-chain', { draft: {
    ...definition, endpointIds: ['a'], schedule: { frequency: 'once', date: date.slice(0, 10),
      time: date.slice(11), timezone: 'UTC', retryMinutes: 10 }
  } });
  const enabled = await action('set-chain-enabled', { chainId: chain.id, enabled: true });
  assert.equal(enabled.ok, true);
  const posts = [];
  context.http = {
    get: async url => {
      const route = new URL(url).pathname;
      if (route.includes('/endpoints/managed/')) return { data: { items: [{ id: 'a', name: 'Lab A' }, { id: 'b', name: 'Lab B' }] } };
      if (route.includes('/automations/schedules/')) return { data: { configuration: {
        actions: [{ id: 'stored', template_id: 'deploy_package', name: 'Install', params: { package: 'fixture' } }],
        settings: 'ORIGINAL'
      } } };
      return { data: { items: [{ id: 'a', status: 'Success' }] } };
    },
    post: async (url, data) => {
      if (url.endsWith('/oauth2/token')) return { data: { access_token: 'fixture' } };
      assert.match(url, /\/automations\/instances\/org$/);
      posts.push(data);
      return { data: { id: 'a1-' + posts.length } };
    }
  };
  const start = enabled.nextRunAt;
  await processChainRuns(context, start - 1, undefined, () => start - 1);
  assert.equal(posts.length, 0);
  await processChainRuns(context, start, undefined, () => start);
  await processChainRuns(context, start + 60_000, undefined, () => start + 60_000);
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].endpoints, [{ type: 'Endpoint', id: 'a' }]);
  assert.equal(posts[0].configuration.settings, undefined);
  assert.equal(posts[0].configuration.retry_minutes, '10');
  assert.notEqual(posts[0].configuration.actions[0].id, 'stored');
  const history = await action('list-chain-runs', { chainId: chain.id });
  assert.equal(history.total, 1);
  assert.equal(history.runs[0].trigger, 'scheduled');
});

test('an uncertain batch is held for review and never submitted again', async t => {
  const { action, context, db } = fixture(t);
  const { chain } = await action('save-chain', { draft: definition });
  await action('set-chain-enabled', { chainId: chain.id, enabled: true });
  const { runId } = await action('run-chain-now', { chainId: chain.id });
  const start = Date.now();
  let submissions = 0;
  const getClient = async () => ({
    action1Base: 'mock', startDelay: 0,
    snapshot: async () => ({ action1Base: 'mock', steps: definition.steps, endpoints: [{ id: 'a', name: 'Lab A' }] }),
    submit: async () => { submissions += 1; throw new Error('Connection dropped'); }
  });
  await processChainRuns(context, start, getClient, () => start);
  await processChainRuns(context, start + 60000, getClient, () => start + 60000);
  assert.equal(submissions, 1);
  const result = await action('get-run-endpoints', { chainId: chain.id, runId });
  assert.deepEqual(result.counts, { warning: 1 });
  const endpoint = await action('get-endpoint-history', { chainId: chain.id, runId, endpointId: 'a' });
  assert.match(endpoint.steps[0].message, /did not confirm/);
  assert.match(db.prepare('SELECT message FROM action1_automation_chaining_runs WHERE id = ?').get(runId).message,
    /did not confirm/);
});

test('an Action1 rejection records its diagnostic message without saving credential-bearing text', async t => {
  const { action, context } = fixture(t);
  const { chain } = await action('save-chain', { draft: definition });
  await action('set-chain-enabled', { chainId: chain.id, enabled: true });
  const { runId } = await action('run-chain-now', { chainId: chain.id });
  const now = Date.now();
  const createClient = async () => ({
    action1Base: 'fixture', startDelay: 0,
    snapshot: async () => ({ action1Base: 'fixture', steps: definition.steps, endpoints: [{ id: 'a', name: 'Lab A' }] }),
    submit: async () => { throw Object.assign(new Error('request failed'), { response: {
      status: 400, headers: { 'x-request-id': 'request-123' },
      data: { user_message: 'The configuration is missing a required field.', developer_message: 'client_secret=test-secret' }
    } }); }
  });
  await processChainRuns(context, now, createClient, () => now);
  const result = await action('get-endpoint-history', { chainId: chain.id, runId, endpointId: 'a' });
  assert.equal(result.steps[0].message,
    'Action1 rejected a batch (HTTP 400). The configuration is missing a required field. Request ID request-123.');
  assert.equal((await action('list-chain-runs', { chainId: chain.id })).runs[0].message, result.steps[0].message);
});

test('ETP requires a signing key and passphrase before enabling a chain', async t => {
  const { action } = fixture(t, { etpEnabled: true });
  const { chain } = await action('save-chain', { draft: definition });
  const result = await action('set-chain-enabled', { chainId: chain.id, enabled: true });
  assert.equal(result.ok, false);
  assert.match(result.message, /signing key and passphrase/);
});

test('activation warns only when Marketplace ETP signing needs a manual passphrase', async t => {
  const { action, context } = fixture(t, { etpEnabled: true });
  assert.equal((await action('get-chain-signing-requirement')).manualSigning, false);
  context.action1.provisioner = { hasSavedChainPassphrase: async () => false };
  assert.equal((await action('get-chain-signing-requirement')).manualSigning, true);
  context.action1.provisioner.hasSavedChainPassphrase = async () => true;
  assert.equal((await action('get-chain-signing-requirement')).manualSigning, false);
  context.action1.getCredentials = async () => ({ etpMode: 'legacy' });
  context.action1.provisioner.hasSavedChainPassphrase = async () => assert.fail('legacy mode queried ETP');
  assert.equal((await action('get-chain-signing-requirement')).manualSigning, false);
});

test('ETP signs each new batch with the organization’s secret and never submits a signing failure', async t => {
  const { action, context } = fixture(t, { etpEnabled: true });
  const root = mkdtempSync(join(tmpdir(), 'chain-etp-test-'));
  const keys = join(root, 'keys');
  const passphrases = join(root, 'passphrases');
  mkdirSync(keys);
  mkdirSync(passphrases);
  writeFileSync(join(keys, 'org.key'), 'test key file', { mode: 0o600 });
  writeFileSync(join(passphrases, 'org.passphrase'), 'test passphrase file', { mode: 0o600 });
  const env = { ETP_ACTION1SIGN: process.execPath, ACTION1_CHAIN_ETP_KEY_DIR: keys, ACTION1_CHAIN_ETP_PASSPHRASE_DIR: passphrases };
  const previous = Object.fromEntries(Object.keys(env).map(name => [name, process.env[name]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(root, { force: true, recursive: true });
  });
  const signed = [];
  const posted = [];
  let signerFailed = false;
  const signer = createInstanceSigner(env, async (binary, args) => {
    assert.equal(binary, process.execPath);
    assert.equal(readFileSync(args[2].split('=')[1], 'utf8'), 'test passphrase file');
    const configuration = JSON.parse(readFileSync(args[0].split('=')[1], 'utf8'));
    signed.push(configuration);
    if (signerFailed) throw new Error('Unexpected signing CLI failure');
    writeFileSync(args[3].split('=')[1], JSON.stringify({ alg: 'test', iat: 1, kid: 'test-key', value: 'test-signature' }));
  });
  const draft = { ...definition, endpointIds: ['a'], steps: [
    { ...definition.steps[0], delayMinutes: 0 }, definition.steps[1]
  ] };
  context.http = {
    get: async url => {
      const path = new URL(url).pathname;
      if (path.includes('/endpoints/managed/')) return { data: { items: [{ id: 'a' }] } };
      if (path.includes('/automations/schedules/')) return { data: { configuration: {
        actions: [{ name: 'Run Add-on', template_id: 'run_script', params: {} }]
      } } };
      return { data: { items: [{ id: 'a', status: 'Success' }] } };
    },
    post: async (url, payload) => {
      if (url.endsWith('/oauth2/token')) return { data: { access_token: 'fixture' } };
      assert.match(url, /\/automations\/instances\/org$/);
      posted.push(payload);
      return { data: { id: 'instance-' + posted.length } };
    }
  };
  const { chain } = await action('save-chain', { draft });
  const payload = { chainId: chain.id };
  assert.equal((await action('set-chain-enabled', { ...payload, enabled: true })).ok, true);
  const { runId } = await action('run-chain-now', payload);
  const now = Date.now();
  const tick = minute => {
    const date = now + minute * 60_000;
    return processChainRuns(context, date, ctx => createRunClient(ctx, signer), () => date);
  };
  await tick(0);
  assert.deepEqual(posted[0].configuration, signed[0]);
  assert.deepEqual(posted[0].endpoints, [{ type: 'Endpoint', id: 'a' }]);
  assert.deepEqual(posted[0].signatures[0], {
    object_reference: { id: signed[0].id, type: signed[0].type, organization_id: 'org' },
    object_signature: { alg: 'test', iat: 1, kid: 'test-key', value: 'test-signature' }
  });

  signerFailed = true;
  await tick(2);
  assert.equal(signed.length, 2);
  assert.equal(posted.length, 1);
  const { runs } = await action('list-chain-runs', payload);
  assert.equal(runs[0].status, 'completed_with_errors');
  assert.match(runs[0].message, /could not sign this batch/);
  assert.equal((await action('retry-failed-endpoints', { ...payload, runId })).queuedCount, 1);

  signerFailed = false;
  await tick(3);
  assert.equal(posted.length, 2);
  assert.deepEqual(posted[1].configuration, signed[2]);
  assert.match(posted[1].configuration.name, /Verify/);
  assert.notEqual(posted[0].configuration.id, posted[1].configuration.id);
  await tick(5);
  assert.equal((await action('list-chain-runs', payload)).runs[0].status, 'completed');
});

test('daily schedules keep their wall clock time across DST', () => {
  assert.equal(new Date(nextOccurrence({ frequency: 'daily', date: '2027-03-01', time: '09:00',
    timezone: 'America/New_York' }, Date.parse('2027-03-13T14:00:00Z'))).toISOString(), '2027-03-14T13:00:00.000Z');
});

test('Marketplace ETP prompts when no passphrase is saved and automatically signs later batches once available', async t => {
  const { action, context } = fixture(t, { etpEnabled: true });
  let job;
  let saved = false;
  const posted = [];
  const signature = { alg: 'fixture', iat: 1, kid: 'test-key', value: 'signature' };
  context.integrationId = 'action1-automation-chaining';
  context.action1.provisioner = {
    bindChainSigner: async org => org === 'org' ? 'bound-ref' : null,
    signChainBatch: async ref => { assert.equal(ref, 'bound-ref'); return saved ? signature : null; },
    prepareSigning: async ({ objects }) => {
      job ??= { id: 'request', digest: 'digest', objects, purpose: 'sign-only', state: 'awaiting_signature',
        integrationId: context.integrationId, origin: 'https://mock.action1.test', expiresAt: Date.now() + 600_000 };
      assert.deepEqual(objects, job.objects);
      return { signingId: job.id, digest: job.digest, outcome: job.state };
    },
    getSigning: async id => { assert.equal(id, job.id); return job; }
  };
  context.http = {
    get: async url => {
      const path = new URL(url).pathname;
      if (path.includes('/endpoints/managed/')) return { data: { items: [{ id: 'a' }] } };
      if (path.includes('/automations/schedules/')) return { data: { configuration: { actions: [{ template_id: 'run_script' }] } } };
      return { data: { items: [{ id: 'a', status: 'Success' }] } };
    },
    post: async (url, payload) => {
      if (url.endsWith('/oauth2/token')) return { data: { access_token: 'fixture' } };
      posted.push(payload);
      return { data: { id: 'instance-' + posted.length } };
    }
  };
  const { chain } = await action('save-chain', { draft: { ...definition, endpointIds: ['a'],
    steps: [{ ...definition.steps[0], delayMinutes: 0 }, definition.steps[1]] } });
  const payload = { chainId: chain.id };
  assert.equal((await action('set-chain-enabled', { ...payload, enabled: true })).ok, true);
  const { runId } = await action('run-chain-now', payload);
  const now = Date.now();
  await processChainRuns(context, now, undefined, () => now);
  const details = await action('get-run-endpoints', { ...payload, runId });
  assert.deepEqual(details.counts, { awaiting_signature: 1 });
  assert.equal(details.run.status, 'awaiting_signature');
  assert.equal((await action('list-chain-runs', payload)).runs[0].status, 'awaiting_signature');
  assert.equal((await action('get-dashboard')).chains[0].lastRunStatus, 'awaiting_signature');
  assert.equal(posted.length, 0);
  const batch = { ...payload, runId, batchId: details.pendingSignatures[0].id };
  const { signingId, digest } = await action('prepare-batch-signing', batch);
  const signedStart = value => Date.parse(value.replace(/^(.*)_(\d\d)-(\d\d)-(\d\d)$/, '$1T$2:$3:$4Z'));
  assert.ok(signedStart(job.objects[0].configuration.start_time) - Date.now() <= 90_000);
  await assert.rejects(action('submit-signed-batch', { ...batch, signingId, digest }), /does not match/);
  job.state = 'signed';
  job.results = [{ id: batch.batchId, signature }];
  await action('submit-signed-batch', { ...batch, signingId, digest });
  assert.equal((await action('list-chain-runs', payload)).runs[0].status, 'running');
  assert.equal((await action('get-dashboard')).chains[0].lastRunStatus, 'running');
  assert.deepEqual(posted[0].configuration, job.objects[0].configuration);
  assert.deepEqual(posted[0].endpoints, [{ id: 'a', type: 'Endpoint' }]);
  await assert.rejects(action('submit-signed-batch', { ...batch, signingId, digest }), /no longer waiting/);
  saved = true;
  await processChainRuns(context, now + 60_000, undefined, () => now + 60_000);
  assert.equal(posted.length, 2);
  assert.match(posted[1].configuration.name, /Verify/);
  assert.ok(signedStart(posted[1].configuration.start_time) - (now + 60_000) <= 90_000);
  assert.deepEqual(posted[1].signatures[0].object_signature, signature);
});

test('retries only the failed endpoint at its failed step and preserves the previous attempts', async t => {
  const { action, context } = fixture(t);
  const { chain } = await action('save-chain', { draft: definition });
  await action('set-chain-enabled', { chainId: chain.id, enabled: true });
  const { runId } = await action('run-chain-now', { chainId: chain.id });
  const now = Date.now();
  const submissions = [];
  const factory = async () => ({
    action1Base: 'https://mock.action1.test/api/4.0', startDelay: 0,
    snapshot: async () => ({ action1Base: 'https://mock.action1.test/api/4.0',
      steps: definition.steps, endpoints: definition.endpointIds.map(id => ({ id, name: id.toUpperCase() })) }),
    submit: async (_chain, step, ids) => {
      submissions.push([step.automationId, ids]);
      return { id: 'instance-' + submissions.length };
    },
    results: async (_org, instance) => {
      if (instance === 'instance-1') return [
        { id: 'a', status: 'Success' }, { id: 'b', status: 'Error' }, { id: 'c', status: 'Success' }
      ];
      if (instance === 'instance-2') return [{ id: 'a', status: 'Success' }, { id: 'c', status: 'Success' }];
      return [{ id: 'b', status: instance === 'instance-3' ? 'Error' : 'Success' }];
    }
  });
  const tick = minutes => processChainRuns(context, now + minutes * 60000, factory, () => now + minutes * 60000);
  await tick(0); await tick(1); await tick(6); await tick(7);
  const endpointPayload = { chainId: chain.id, runId, endpointId: 'b' };
  assert.equal((await action('retry-endpoint', { ...endpointPayload, endpointId: 'a' })).ok, false);
  assert.equal((await action('retry-endpoint', { ...endpointPayload, chainId: 'another-chain' })).ok, false);
  assert.equal((await action('retry-endpoint', endpointPayload)).ok, true);
  assert.equal((await action('retry-endpoint', endpointPayload)).ok, true);
  const dashboard = () => action('get-run-endpoints', { chainId: chain.id, runId });
  assert.equal((await dashboard()).endpoints.find(endpoint => endpoint.id === 'b').retryQueued, true);
  await tick(8);
  assert.deepEqual(submissions.at(-1), ['install', ['b']]);
  let history = await action('get-endpoint-history', endpointPayload);
  assert.equal(history.steps[0].status, 'pending');
  assert.deepEqual(history.steps[0].previousAttempts.map(attempt => [attempt.attempt, attempt.status]), [[1, 'error']]);
  await tick(9);
  assert.equal((await dashboard()).counts.error, 1);
  assert.equal((await action('retry-endpoint', endpointPayload)).ok, true);
  await tick(10); await tick(11);
  assert.deepEqual(submissions.at(-1), ['install', ['b']]);
  assert.equal(submissions.length, 4);
  await tick(15);
  assert.equal(submissions.length, 4);
  await tick(16); await tick(17);
  assert.deepEqual(submissions, [
    ['install', ['a', 'b', 'c']], ['verify', ['a', 'c']], ['install', ['b']], ['install', ['b']], ['verify', ['b']]
  ]);
  history = await action('get-endpoint-history', endpointPayload);
  assert.deepEqual(history.steps.map(step => [step.attempt, step.status]), [[3, 'success'], [1, 'success']]);
  assert.deepEqual(history.steps[0].previousAttempts.map(attempt => attempt.status), ['error', 'error']);
  assert.equal((await dashboard()).run.status, 'completed');
});

test('bulk retry includes failed endpoints from different steps and skips successes and queued retries', async t => {
  const { action, context } = fixture(t);
  const definitionForRun = { ...definition, endpointIds: ['a', 'b', 'c', 'd', 's'] };
  const { chain } = await action('save-chain', { draft: definitionForRun });
  await action('set-chain-enabled', { chainId: chain.id, enabled: true });
  const { runId } = await action('run-chain-now', { chainId: chain.id });
  const selection = { chainId: chain.id, runId };
  const now = Date.now();
  const submissions = [];
  const factory = async () => ({
    action1Base: 'https://mock.action1.test/api/4.0', startDelay: 0,
    snapshot: async () => ({ action1Base: 'https://mock.action1.test/api/4.0',
      steps: definition.steps, endpoints: definitionForRun.endpointIds.map(id => ({ id, name: id })) }),
    submit: async (_chain, step, ids) => {
      submissions.push([step.automationId, ids]);
      return { id: String(submissions.length) };
    },
    results: async (_org, batchId) => submissions[Number(batchId) - 1][1].map(id => ({
      id, status: (batchId === '1' && ['a', 'd'].includes(id)) || (batchId === '2' && ['b', 'c'].includes(id))
        ? 'Error' : 'Success'
    }))
  });
  const tick = minutes => processChainRuns(context, now + minutes * 60000, factory, () => now + minutes * 60000);
  await tick(0); await tick(1); await tick(6); await tick(7);
  assert.equal((await action('retry-endpoint', { ...selection, endpointId: 'a' })).ok, true);
  const filtered = await action('get-run-endpoints', { ...selection, status: 'success', search: 's' });
  assert.equal(filtered.total, 1);
  assert.equal(filtered.retryableCount, 3);
  assert.equal((await action('retry-failed-endpoints', { ...selection, chainId: 'another-chain' })).ok, false);
  assert.equal((await action('retry-failed-endpoints', selection)).queuedCount, 3);
  assert.equal((await action('retry-failed-endpoints', selection)).queuedCount, 0);
  assert.equal((await action('get-run-endpoints', selection)).retryableCount, 0);
  await tick(8); await tick(9); await tick(10); await tick(14); await tick(15);
  assert.deepEqual(submissions, [
    ['install', ['a', 'b', 'c', 'd', 's']],
    ['verify', ['b', 'c', 's']],
    ['install', ['a', 'd']],
    ['verify', ['b', 'c']],
    ['verify', ['a', 'd']]
  ]);
  assert.deepEqual((await action('get-run-endpoints', selection)).counts, { success: 5 });
});
