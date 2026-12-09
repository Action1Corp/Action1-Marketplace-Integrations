const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseEventTypes } = require('../eventTypes');
const { validateSettings } = require('../polling');
const { fetchPage } = require('../transport');
const types = require('../eventTypes.json');

test('event types default to all and validate before any settings write', () => {
  for (const value of [undefined, null, '']) assert.deepEqual(parseEventTypes(value), []);
  assert.deepEqual(parseEventTypes('POST,Login,POST'), ['Login', 'POST']);
  assert.equal(parseEventTypes(types.join(',')).length, 18);
  assert.deepEqual(parseEventTypes('Create SoftwareRepositoryPackage'), ['Create SoftwareRepositoryPackage']);
  for (const type of ['Create Package', 'Generate Recovery Code', 'Enable App-based MFA', 'Revert to Email-based MFA', 'Recover App-based MFA']) {
    assert.ok(types.includes(type));
    assert.deepEqual(parseEventTypes(type), [type]);
  }
  for (const value of [true, [], {}, ' ', 'Unknown Type', 'Login,', 'Login,GET&limit=9999']) {
    assert.throws(() => validateSettings({ SplunkEventTypes: value }), error => error.statusCode === 400);
  }
});

const auth = { base: 'https://app.action1.com/api/3.0', token: 'synthetic-token' };
test('event filter applies to the initial bounded lookup', async () => {
  await fetchPage(auth, { initial_timefrom: '2026-12-01_00-00-00', event_types: ['Login', 'Remote Connect'] }, 100, {
    now: () => Date.parse('2026-12-08T00:00:00Z'),
    fetch: async target => {
      const url = new URL(target);
      assert.equal(url.searchParams.get('event'), 'Login,Remote Connect');
      assert.equal(url.searchParams.get('timefrom'), '2026-12-01_00-00-00');
      return Response.json({ items: [], next_page: '' });
    }
  });
});

for (const [label, latest, idle] of [
  ['older matching event', { items: [{ id: '8' }] }, true],
  ['equal matching event', { items: [{ id: '10' }] }, true],
  ['no matching events', { items: [] }, true],
  ['newer matching event', { items: [{ id: '11' }] }, false],
  ['malformed latest event', { items: [{ id: 'invalid' }] }, false]
]) test(`filtered end-of-log HTTP 500 checks the same selection: ${label}`, async () => {
  let latestReads = 0;
  const result = fetchPage(auth, { cursor_id: '10', event_types: ['Login'] }, 100, {
    sleep: async () => {},
    fetch: async target => {
      const url = new URL(target);
      assert.equal(url.searchParams.get('event'), 'Login');
      if (url.searchParams.get('sortby') === '-id') { latestReads++; return Response.json(latest); }
      return Response.json({}, { status: 500 });
    }
  });
  if (idle) assert.equal((await result).empty_verified_by_latest_id, true);
  else await assert.rejects(result, /HTTP 500/);
  assert.equal(latestReads, 1);
});
