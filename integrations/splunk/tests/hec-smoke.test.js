const { test } = require('node:test');
const assert = require('node:assert/strict');
const { smokeTest } = require('../scripts/hec-smoke');

test('smoke test sends only a synthetic marker through the production HEC transport', async () => {
  let event;
  const result = await smokeTest({ SPLUNK_HEC_URL: 'https://example.test/services/collector/event', SPLUNK_HEC_TOKEN: 'test-token', SPLUNK_INDEX: 'action1_audit' }, {
    fetch: async (url, options) => {
      assert.equal(String(url), 'https://example.test/services/collector/event');
      assert.equal(options.headers.Authorization, 'Splunk test-token');
      event = JSON.parse(options.body);
      return new Response(JSON.stringify({ code: 0 }), { status: 200 });
    }
  });
  assert.equal(event.event.synthetic, true);
  assert.equal(JSON.stringify(event).includes('test-token'), false);
  assert.equal(event.event.original_event, undefined);
  assert.equal(result.hecAccepted, true);
  assert.equal(result.indexingVerified, false);
  assert.ok(result.search.includes(result.eventId));
});

test('missing token prevents any network request', async () => {
  await assert.rejects(smokeTest({ SPLUNK_HEC_URL: 'https://example.test/services/collector/event', SPLUNK_INDEX: 'audit' }, {
    fetch: () => assert.fail('Must not connect without a token')
  }), /SPLUNK_HEC_TOKEN/);
});
