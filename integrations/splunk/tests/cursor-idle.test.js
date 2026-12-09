const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fetchPage } = require('../transport');
const auth = { base: 'https://app.action1.com/api/3.0', token: 'synthetic-token' };
function fixture(head, status = 500, headers = {}) {
  const calls = [];
  return { calls, deps: { sleep: async () => {}, fetch: async target => {
    const url = new URL(target); calls.push(url);
    if (url.searchParams.get('sortby') === '-id') {
      assert.equal(url.searchParams.get('limit'), '1'); assert.equal(url.searchParams.has('from_id'), false);
      return Response.json({ items: head });
    }
    return Response.json({ developer_message: 'must not leak remote content' }, { status, headers });
  } } };
}
test('exhausted cursor HTTP 500 is idle only when a successful latest-ID read equals the cursor', async () => {
  const f = fixture([{ id: '9223372036854775801' }]);
  const result = await fetchPage(auth, { cursor_id: '9223372036854775801' }, 100, f.deps);
  assert.deepEqual(result.items, []); assert.equal(result.next_page, ''); assert.equal(result.empty_verified_by_latest_id, true);
  assert.equal(f.calls.length, 4);
});
for (const [label,head] of [['newer',[{id:'43'}]],['older',[{id:'41'}]],['missing',[]],['malformed',[{id:'invalid'}]],['multiple',[{id:'42'},{id:'41'}]]]) {
  test(`cursor HTTP 500 remains an error when latest-ID evidence is ${label}`, async () => {
    const f = fixture(head);
    await assert.rejects(fetchPage(auth, { cursor_id: '42' }, 100, f.deps), error => /HTTP 500/.test(error.message) && !error.message.includes('must not leak'));
  });
}
test('a failed latest-ID request cannot turn a source outage into an empty page', async () => {
  await assert.rejects(fetchPage(auth, { cursor_id: '42' }, 100, { sleep: async () => {}, fetch: async () => Response.json({}, { status: 500 }) }), /HTTP 500/);
});
for (const status of [401,403,429,503]) {
  test(`HTTP ${status} is not reclassified by the idle workaround`, async () => {
    const f=fixture([{id:'42'}],status);
    await assert.rejects(fetchPage(auth, {cursor_id:'42'},100,f.deps),new RegExp('HTTP '+status));
    assert.equal(f.calls.some(url=>url.searchParams.get('sortby')==='-id'),false);
  });
}
test('initial-window errors and explicit Retry-After do not invoke latest-ID fallback', async () => {
  for(const [state,headers] of [[{initial_timefrom:'2026-12-01_00-00-00'},{}],[{cursor_id:'42'},{'Retry-After':'120'}]]) {
    const f=fixture([{id:'42'}],500,headers);
    await assert.rejects(fetchPage(auth,state,100,f.deps),/HTTP 500/);
    assert.equal(f.calls.some(url=>url.searchParams.get('sortby')==='-id'),false);
  }
});
