const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fetchPage } = require('../transport');
const auth = { base: 'https://app.action1.com/api/3.0', token: 'synthetic-token' };
const now = () => Date.parse('2026-12-01T15:00:00Z');

test('thirty-day initial lookup requests only one bounded day and switches to cursor paging even on a short first page', async () => {
  const page = await fetchPage(auth, { initial_timefrom: '2026-11-01_15-00-00' }, 100, { now, fetch: async target => {
    const url = new URL(target);
    assert.equal(url.searchParams.get('timefrom'), '2026-11-01_15-00-00');
    assert.equal(url.searchParams.get('timeto'), '2026-11-02_15-00-00');
    assert.equal(url.searchParams.has('from_id'), false);
    return Response.json({ items: [{ id: '1' }], next_page: '' });
  } });
  assert.equal(page.next_page, 'bootstrap-cursor');
});

test('confirmed empty day yields an overlapping boundary for the next persisted search', async () => {
  const page = await fetchPage(auth, { initial_timefrom: '2026-11-01_15-00-00', bootstrap_timefrom: '2026-11-10_15-00-00' }, 100, { now, fetch: async target => {
    const url = new URL(target);assert.equal(url.searchParams.get('timefrom'), '2026-11-10_15-00-00');
    assert.equal(url.searchParams.get('timeto'), '2026-11-11_15-00-00');
    return Response.json({ items: [], next_page: '' });
  } });
  assert.equal(page.bootstrap_next_timefrom, '2026-11-11_15-00-00');
  assert.equal(page.next_page, 'bootstrap-scan');
});

test('final empty window uses confirmed source offset and a single captured current time', async () => {
  let clocks = 0;
  const page = await fetchPage(auth, { initial_timefrom: '2026-12-01_09-00-00', source_offset: '-05:00' }, 100, { now: () => { clocks++;return now(); }, fetch: async target => {
    assert.equal(new URL(target).searchParams.get('timeto'), '2026-12-01_10-00-00');
    return Response.json({ items: [] });
  } });
  assert.equal(clocks, 1);assert.equal(page.next_page, '');assert.equal(page.bootstrap_next_timefrom, '2026-12-01_10-00-00');
});

test('existing cursors retain unbounded ID paging without bootstrap time filters', async () => {
  const response = { items: [{ id: '43' }], next_page: '' };
  assert.deepEqual(await fetchPage(auth, { cursor_id: '42', bootstrap_timefrom: '2026-11-01_00-00-00' }, 100, { fetch: async target => {
    const url = new URL(target);assert.equal(url.searchParams.get('from_id'), '42');
    assert.equal(url.searchParams.has('timefrom'), false);assert.equal(url.searchParams.has('timeto'), false);
    return Response.json(response);
  } }), response);
});

test('invalid or future bootstrap boundaries cannot silently skip history', async () => {
  for (const start of ['invalid', '2026-12-02_00-00-00']) await assert.rejects(fetchPage(auth, { initial_timefrom: start }, 100, { now, fetch: () => assert.fail('Invalid boundary must not read source') }), /Invalid initial audit search boundary/);
});
