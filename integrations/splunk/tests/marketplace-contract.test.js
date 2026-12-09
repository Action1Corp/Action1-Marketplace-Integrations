const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const manifest = require('../manifest.json');

const target = process.env.MARKETPLACE_TEST_URL;
test('Splunk package compatibility with an installed Marketplace host', { skip: !target && 'Set MARKETPLACE_TEST_URL and MARKETPLACE_TEST_TOKEN to run against a test host', timeout: 60000 }, async () => {
  const url = new URL(target);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  assert.ok(url.protocol === 'https:' || (loopback && url.protocol === 'http:'), 'Use HTTPS or a loopback HTTP test host');
  assert.ok(!url.username && !url.password && !url.search && !url.hash && url.pathname === '/', 'Specify only the Marketplace origin');
  const token = process.env.MARKETPLACE_TEST_TOKEN;
  assert.ok(token, 'An authenticated test-host admin token is required');
  const fresh = process.env.SPLUNK_TEST_EXPECT_FRESH === 'true';
  const disposable = process.env.SPLUNK_TEST_DISPOSABLE === 'true';
  if (disposable) assert.ok(loopback, 'Settings-write checks require a disposable loopback test instance');
  async function request(route, body) {
    const response = await fetch(new URL(route, url), {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000)
    });
    return { status: response.status, data: await response.json() };
  }
  async function read(route) { const result = await request(route); assert.equal(result.status, 200, route); return result.data; }
  const health = await read('/api/system/health');
  const numeric = version => String(version).split('.').slice(0, 3).map(part => Number.parseInt(part, 10));
  const actual = numeric(health.version), minimum = numeric(manifest.minimumMarketplaceVersion);
  let compatible = true;
  for (let i = 0; i < 3; i++) { if (actual[i] !== minimum[i]) { compatible = actual[i] > minimum[i]; break; } }
  assert.ok(actual.every(Number.isFinite) && compatible, 'Host must meet the package minimum version');
  const meta = await read('/api/marketplace/splunk');
  assert.equal(meta.id, 'splunk');
  const fields = meta.settingsSchema || meta.settings;
  const buffer = fields.find(field => field.key === 'SplunkMaxPending');
  assert.deepEqual([buffer.min, buffer.max, buffer.step, buffer.defaultValue], [1, 100000, 1, '10000']);
  const backfill = fields.find(field => field.key === 'SplunkBackfillHours');
  assert.deepEqual([backfill.min, backfill.max, backfill.defaultValue], [1, 720, '720']);
  const defaults = await read('/api/settings');
  if (fresh) {
    assert.equal(defaults.settings.CronSchedule_splunk, '*/15 * * * *');
    assert.ok(!['true', true, '1'].includes(defaults.settings.SplunkLiveForwardingEnabled));
    assert.ok(!defaults.settings.SplunkEventTypes);
  }
  if (disposable) {
    for (const [key, value] of [
      ['CronSchedule_splunk', '* * * * *'], ['SplunkMaxPending', 0], ['SplunkMaxPending', 100001],
      ['SplunkBackfillHours', 721], ['SplunkEventTypes', 'Unknown Type']
    ]) {
      const result = await request('/api/settings', { _integration: 'splunk', [key]: value, SplunkIndex: 'must_not_be_saved' });
      assert.equal(result.status, 400, `Reject invalid ${key} before any setting write`);
      assert.ok(isDeepStrictEqual(await read('/api/settings'), defaults), 'Invalid settings must not partially persist');
    }
  }
});
