const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { configuration, sync, status, validate } = require('../pipeline');
const { normalize, offsetMinutes } = require('../events');
const { requestJson, hecUrl, action1Base } = require('../transport');

function fixture(databasePath = ':memory:') {
  const sqlite = new DatabaseSync(databasePath);
  sqlite.exec(fs.readFileSync(path.join(__dirname, '../migrations/001_create_pipeline.sql'), 'utf8'));
  if (!sqlite.prepare('PRAGMA table_info(splunk_connections)').all().some(column => column.name === 'bootstrap_timefrom')) sqlite.exec(fs.readFileSync(path.join(__dirname, '../migrations/003_bootstrap_progress.sql'), 'utf8'));
  if (!sqlite.prepare('PRAGMA table_info(splunk_connections)').all().some(column => column.name === 'initial_backfill_completed_at')) sqlite.exec(fs.readFileSync(path.join(__dirname, '../migrations/004_continuous_backfill.sql'), 'utf8'));
  const settings = {
    SplunkLiveForwardingEnabled: 'true',
    SplunkHecUrl: 'https://splunk.example.test/services/collector/event', SplunkHecToken: 'synthetic-hec-token',
    SplunkIndex: 'action1_audit', SplunkSourceOffset: '+00:00', SplunkOrganizationIds: 'test-org'
  };
  const context = {
    settings: { all: async () => ({ ...settings }), get: async key => settings[key] },
    action1: { getCredentials: async () => ({ baseUrl: 'https://app.action1.com/api/3.0', apiKey: 'synthetic-client', apiSecret: 'synthetic-secret' }) },
    db: {
      run: async (sql, params = []) => sqlite.prepare(sql).run(...params),
      get: async (sql, params = []) => sqlite.prepare(sql).get(...params),
      all: async (sql, params = []) => sqlite.prepare(sql).all(...params)
    }
  };
  return { sqlite, settings, context };
}
test('runtime buffer configuration honors the full 1–100000 range and default', async () => {
  const f = fixture();
  try {
    for (const [value, expected] of [['', 10000], [undefined, 10000], ['1', 1], ['100000', 100000]]) {
      f.settings.SplunkMaxPending = value;
      assert.equal((await configuration(f.context)).config.maxPending, expected);
    }
    for (const value of [0, 100001, 1.5, true, [], {}]) {
      f.settings.SplunkMaxPending = value;
      await assert.rejects(configuration(f.context), /integer between 1 and 100000/);
    }
  } finally { f.sqlite.close(); }
});
test('Action1 timestamps default to UTC throughout the year regardless of legacy source offset', async () => {
  const f = fixture();
  try {
    const original = (await configuration(f.context)).config;
    for (const legacy of [undefined, '', '-05:00', '+09:00']) {
      f.settings.SplunkSourceOffset = legacy;
      const { config } = await configuration(f.context);
      assert.equal(config.offset, '+00:00');
      assert.equal(config.connectionId, original.connectionId, 'Existing UTC stream identity must be preserved');
      for (const [raw, expected] of [
        ['2026-01-15_10-00-00', '2026-01-15T10:00:00.000Z'],
        ['2026-07-15_10-00-00', '2026-07-15T10:00:00.000Z'],
        ['2026-11-01_01-30-00', '2026-11-01T01:30:00.000Z'],
        ['2026-07-15T10:00:00.125Z', '2026-07-15T10:00:00.125Z'],
        ['2026-07-15T10:00:00+02:00', '2026-07-15T08:00:00.000Z']
      ]) {
        const payload = normalize({ id: '1', timestamp: raw }, config.connectionId, config);
        assert.equal(payload.event.timestamp_utc, expected);
        assert.equal(payload.time, Date.parse(expected) / 1000);
        assert.equal(payload.event.original_event.timestamp, raw);
      }
    }
  } finally { f.sqlite.close(); }
});
const event = (id, extras = {}) => ({ id: String(id), timestamp: '2026-11-13_10-00-00', event: 'GET', org_id: 'test-org', ...extras });
const json = (data, statusCode = 200, headers = {}) => new Response(JSON.stringify(data), { status: statusCode, headers });

function fakeTransport(rows, options = {}) {
  const received = [];
  let auditCalls = 0;
  const deps = {
    sleep: async () => {},
    fetch: async (url, init) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/oauth2/token')) return json({ access_token: 'synthetic-bearer' });
      if (u.pathname.endsWith('/audit/events')) {
        auditCalls += 1;
        assert.equal(u.searchParams.get('sortby'), 'id');
        assert.equal(u.searchParams.get('event'), options.eventFilter || null);
        const cursor = BigInt(u.searchParams.get('from_id') || 0);
        const selected = u.searchParams.get('event')?.split(',');
        const result = rows.filter(row => BigInt(row.id) > cursor && (options.ignoreFilter || !selected || selected.includes(row.event))).slice(0, options.pageSize || 100);
        return json({ items: result, next_page: result.length && options.pageSize ? '/API/audit/events' : '' });
      }
      assert.equal(u.href, 'https://splunk.example.test/services/collector/event');
      received.push(...init.body.split('\n').map(line => JSON.parse(line)));
      if (options.failDelivery) return json({ text: 'synthetic-secret', code: 9 }, 503);
      return json({ code: options.hecCode || 0 });
    }
  };
  return { deps, received, auditCalls: () => auditCalls };
}

test('initial lookback defaults to thirty days and validates the expanded bounds', async () => {
  const f = fixture();
  try {
    assert.equal((await configuration(f.context)).config.backfillHours, 720);
    f.settings.SplunkBackfillHours = '';
    assert.equal((await configuration(f.context)).config.backfillHours, 720);
    for (const hours of [1, 168, 720]) {
      f.settings.SplunkBackfillHours = String(hours);
      assert.equal((await configuration(f.context)).config.backfillHours, hours);
    }
    for (const hours of ['0', '721', '1.5', 'invalid']) {
      f.settings.SplunkBackfillHours = hours;
      await assert.rejects(configuration(f.context), /between 1 and 720/);
    }
    assert.equal(require('../ui/settingsSchema.json').find(x => x.key === 'SplunkBackfillHours').defaultValue, '720');
  } finally { f.sqlite.close(); }
});

test('thirty-day initial window is persisted once and a later setting change preserves the checkpoint', async () => {
  const f = fixture();
  try {
    const before = Date.now(), remote = fakeTransport([event(1)]);
    await sync(f.context, {}, remote.deps);
    const initial = f.sqlite.prepare('SELECT initial_timefrom, cursor_id FROM splunk_connections').get();
    const epoch = Date.parse(initial.initial_timefrom.replace(/^(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})$/, '$1T$2:$3:$4Z'));
    assert.ok(epoch >= before - 720 * 3600000 - 1000);
    assert.ok(epoch <= Date.now() - 720 * 3600000);
    assert.equal(initial.cursor_id, '1');
    f.settings.SplunkBackfillHours = '1';
    await sync(f.context, {}, remote.deps);
    assert.deepEqual(f.sqlite.prepare('SELECT initial_timefrom, cursor_id FROM splunk_connections').get(), initial);
    assert.equal(remote.received.length, 1);
  } finally { f.sqlite.close(); }
});

test('empty bootstrap windows resume after the ten-page run budget and survive reopening the database', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'splunk-bootstrap-')), file = path.join(dir, 'queue.sqlite');
  let f = fixture(file);
  try {
    const { config } = await configuration(f.context);
    await f.context.db.run('INSERT INTO splunk_connections(connection_id,initial_timefrom) VALUES(?,?)', [config.connectionId,'2026-11-01_00-00-00']);
    const starts = [];
    const deps = { now: () => Date.parse('2026-12-01T00:00:00Z'), fetch: async target => {
      const url = new URL(target);
      if (url.pathname.endsWith('/oauth2/token')) return json({ access_token: 'synthetic-bearer' });
      assert.ok(url.pathname.endsWith('/audit/events'));starts.push(url.searchParams.get('timefrom'));
      return json({ items: [] });
    } };
    await sync(f.context, {}, deps);assert.equal(starts.length,10);
    let saved = f.sqlite.prepare('SELECT initial_timefrom,bootstrap_timefrom,cursor_id FROM splunk_connections').get();
    assert.equal(saved.initial_timefrom,'2026-11-01_00-00-00');assert.equal(saved.bootstrap_timefrom,'2026-11-11_00-00-00');assert.equal(saved.cursor_id,null);
    f.sqlite.close();f=fixture(file);starts.length=0;
    await sync(f.context, {}, deps);assert.equal(starts[0],'2026-11-11_00-00-00');assert.equal(starts.length,10);
    saved=f.sqlite.prepare('SELECT bootstrap_timefrom FROM splunk_connections').get();assert.equal(saved.bootstrap_timefrom,'2026-11-21_00-00-00');
  } finally { f.sqlite.close();fs.rmSync(dir,{recursive:true,force:true}); }
});

test('short bounded first page continues into later dates by cursor rather than stopping at the discovery day', async () => {
  const f=fixture();const received=[],calls=[];
  try {
    const {config}=await configuration(f.context);await f.context.db.run('INSERT INTO splunk_connections(connection_id,initial_timefrom) VALUES(?,?)',[config.connectionId,'2026-11-01_00-00-00']);
    const deps={now:()=>Date.parse('2026-12-01T00:00:00Z'),fetch:async(target,options)=>{
      const url=new URL(target);if(url.pathname.endsWith('/oauth2/token'))return json({access_token:'synthetic-bearer'});
      if(url.pathname.endsWith('/audit/events')){calls.push(url);const from=url.searchParams.get('timefrom'),cursor=url.searchParams.get('from_id');
        if(from==='2026-11-01_00-00-00')return json({items:[]});
        if(from==='2026-11-02_00-00-00')return json({items:[event(1,{timestamp:'2026-11-02_10-00-00'})],next_page:''});
        if(cursor==='1')return json({items:[event(2,{timestamp:'2026-11-10_10-00-00'})],next_page:''});
        assert.fail('Unexpected lookup');
      }
      received.push(...options.body.split('\n').map(JSON.parse));return json({code:0});
    }};
    const result=await sync(f.context,{},deps);assert.equal(result.accepted,2);assert.equal(result.cursor_id,'2');
    assert.equal(calls.length,3);assert.equal(calls[2].searchParams.has('timeto'),false);
    assert.equal(f.sqlite.prepare('SELECT bootstrap_timefrom FROM splunk_connections').get().bootstrap_timefrom,null);
  } finally {f.sqlite.close();}
});

test('a failed bootstrap window retains its search boundary instead of skipping history', async () => {
  const f=fixture();
  try {
    const {config}=await configuration(f.context);await f.context.db.run('INSERT INTO splunk_connections(connection_id,initial_timefrom) VALUES(?,?)',[config.connectionId,'2026-11-01_00-00-00']);
    const deps={now:()=>Date.parse('2026-12-01T00:00:00Z'),sleep:async()=>{},fetch:async target=>{
      const url=new URL(target);if(url.pathname.endsWith('/oauth2/token'))return json({access_token:'synthetic-bearer'});
      assert.equal(url.searchParams.get('sortby'),'id');
      return url.searchParams.get('timefrom')==='2026-11-01_00-00-00'?json({items:[]}):json({},503);
    }};
    await assert.rejects(sync(f.context,{},deps),/HTTP 503/);
    const saved=f.sqlite.prepare('SELECT bootstrap_timefrom,cursor_id FROM splunk_connections').get();assert.equal(saved.bootstrap_timefrom,'2026-11-02_00-00-00');assert.equal(saved.cursor_id,null);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM splunk_events').get().count,0);
  }finally{f.sqlite.close();}
});

test('collects GET/new event types and resumes across pages without replaying accepted events', async () => {
  const f = fixture();
  try {
    const remote = fakeTransport([event(1), event(2, { event: 'Future Event' }), event(3)], { pageSize: 2 });
    const first = await sync(f.context, {}, remote.deps);
    assert.equal(first.accepted, 3);
    assert.equal(first.assetsProcessed, 3);
    assert.equal(first.pending, 0);
    assert.equal(first.cursor_id, '3');
    assert.deepEqual(remote.received.map(x => x.event.action), ['GET', 'Future Event', 'GET']);
    assert.equal((await sync(f.context, {}, remote.deps)).accepted, 0);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM splunk_events WHERE payload IS NOT NULL').get().count, 0);
  } finally { f.sqlite.close(); }
});

test('event selection filters API reads and delivery, preserves checkpoints, and resumes without replay', async () => {
  const f = fixture();
  try {
    const originalId = (await configuration(f.context)).config.connectionId;
    await sync(f.context, {}, fakeTransport([event(1)]).deps);
    f.settings.SplunkEventTypes = 'Login,POST';
    assert.equal((await configuration(f.context)).config.connectionId, originalId);
    const remote = fakeTransport([event(1), event(2, { event: 'Login' }), event(3), event(4, { event: 'POST' })], { eventFilter: 'Login,POST' });
    const result = await sync(f.context, {}, remote.deps);
    assert.equal(result.cursor_id, '4'); assert.equal(result.accepted, 2);
    assert.deepEqual(remote.received.map(row => row.event.action), ['Login', 'POST']);
    assert.equal((await sync(f.context, {}, remote.deps)).accepted, 0);
    f.settings.SplunkEventTypes = '';
    const all = fakeTransport([event(3), event(4), event(5, { event: 'Future Event' }), event(6)]);
    assert.equal((await sync(f.context, {}, all.deps)).accepted, 2);
    assert.deepEqual(all.received.map(row => row.event.action), ['Future Event', 'GET']);
  } finally { f.sqlite.close(); }
});

test('unselected events are never buffered even if Action1 returns them despite the filter', async () => {
  const f = fixture();
  try {
    f.settings.SplunkEventTypes = 'Login';
    const remote = fakeTransport([event(1), event(2, { event: 'Login' }), event(3)], { eventFilter: 'Login', ignoreFilter: true });
    const result = await sync(f.context, {}, remote.deps);
    assert.equal(result.cursor_id, '3'); assert.equal(result.accepted, 1);
    assert.deepEqual(remote.received.map(row => row.event.action), ['Login']);
  } finally { f.sqlite.close(); }
});

test('changing event selection does not discard events already buffered for delivery', async () => {
  const f = fixture();
  try {
    await assert.rejects(sync(f.context, {}, fakeTransport([event(1)], { failDelivery: true }).deps));
    f.settings.SplunkEventTypes = 'Login';
    const remote = fakeTransport([event(1), event(2, { event: 'Login' })], { eventFilter: 'Login' });
    const result = await sync(f.context, {}, remote.deps);
    assert.equal(result.accepted, 2); assert.equal(result.pending, 0);
    assert.deepEqual(remote.received.map(row => row.event.action), ['GET', 'Login']);
  } finally { f.sqlite.close(); }
});

test('current MFA/recovery and package event selections use exact Action1 names and are delivered', async () => {
  const f = fixture();
  try {
    const types = ['Create Package', 'Generate Recovery Code', 'Enable App-based MFA', 'Revert to Email-based MFA', 'Recover App-based MFA'];
    f.settings.SplunkEventTypes = types.join(',');
    const rows = [event(1), ...types.map((type, index) => event(index + 2, { event: type }))];
    const remote = fakeTransport(rows, { eventFilter: [...types].sort().join(',') });
    const result = await sync(f.context, {}, remote.deps);
    assert.equal(result.accepted, types.length);
    assert.deepEqual(remote.received.map(row => row.event.action), types);
    assert.equal(result.pending, 0);
  } finally { f.sqlite.close(); }
});

test('disabled forwarding blocks manual or scheduled collection before credentials, database or network access', async () => {
  const context = {
    settings: { get: async () => 'false' },
    action1: { getCredentials: () => assert.fail('Disabled forwarding must not access credentials') },
    db: { run: () => assert.fail('Disabled forwarding must not modify storage') }
  };
  await assert.rejects(sync(context, {}, { fetch: () => assert.fail('No network access while disabled') }), error => error.statusCode === 409 && /Live forwarding is disabled/.test(error.message));
  assert.equal(await require('../index').canRunScheduledSync(context), false);
});

test('paused status preserves saved statistics across connection changes without credentials, writes or network', async () => {
  const f = fixture();
  try {
    await sync(f.context, {}, fakeTransport([event(1)]).deps);
    f.context.action1.getCredentials = async () => ({ baseUrl: 'https://app.action1.com/api/3.0', apiKey: 'changed-client', apiSecret: 'synthetic-secret' });
    await assert.rejects(sync(f.context, {}, fakeTransport([event(2)], { failDelivery: true }).deps));
    f.sqlite.exec('UPDATE splunk_connections SET last_collection_at = last_collection_at + 1000 WHERE last_error IS NOT NULL');
    const expected = f.sqlite.prepare('SELECT MAX(last_collection_at) AS collected, MAX(last_delivery_at) AS delivered FROM splunk_connections').get();
    const oldest = f.sqlite.prepare('SELECT MIN(created_at) AS oldest FROM splunk_events WHERE accepted_at IS NULL').get().oldest;
    const before = f.sqlite.prepare('SELECT COUNT(*) AS count FROM splunk_connections').get().count;
    f.settings.SplunkLiveForwardingEnabled = 'false';
    f.settings.SplunkSourceOffset = '';
    f.context.action1.getCredentials = () => assert.fail('Paused status must not access credentials');
    f.context.settings.all = () => assert.fail('Paused status must not validate connection settings');
    f.context.db.run = () => assert.fail('Paused status must be read-only');
    const get = f.context.db.get;
    f.context.db.get = async (...args) => {
      const row = await get(...args);
      return row && Object.fromEntries(Object.entries(row).map(([key, value]) => [key,
        ['last_collection_at', 'last_delivery_at', 'oldest', 'count'].includes(key) && value != null ? String(value) : value]));
    };
    const result = await status(f.context);
    assert.equal(result.forwarding_enabled, false);
    assert.equal(result.statistics_scope, 'all_saved_connections');
    assert.equal(result.pending, 1);
    assert.equal(result.oldest_pending_at, oldest);
    assert.equal(result.last_collection_at, expected.collected);
    assert.equal(result.last_delivery_at, expected.delivered);
    assert.ok(result.last_error);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM splunk_connections').get().count, before);
    assert.equal(f.settings.SplunkLiveForwardingEnabled, 'false');
    assert.equal(await require('../index').canRunScheduledSync(f.context), false);
  } finally { f.sqlite.close(); }
});

test('paused status with no saved activity returns an empty queue and null timestamps', async () => {
  const f = fixture();
  try {
    f.settings.SplunkLiveForwardingEnabled = 'false';
    f.context.action1.getCredentials = () => assert.fail('No credentials needed');
    const result = await status(f.context);
    assert.equal(result.pending, 0);
    assert.equal(result.oldest_pending_at, null);
    assert.equal(result.last_collection_at, null);
    assert.equal(result.last_delivery_at, null);
    assert.equal(result.last_error, null);
  } finally { f.sqlite.close(); }
});

test('verified idle cursor failure retains the checkpoint and resumes when a newer event appears', async () => {
  const f=fixture(), rows=[event(1)], remote=fakeTransport(rows), original=remote.deps.fetch, logs=[];
  let idle=false;
  remote.deps.fetch=async (url,options)=>{
    const u=new URL(url);
    if(u.pathname.endsWith('/audit/events')&&u.searchParams.get('sortby')==='-id')return json({items:[{id:'1'}]});
    if(idle&&u.pathname.endsWith('/audit/events')&&u.searchParams.has('from_id'))return json({},500);
    return original(url,options);
  };
  const request={run:{appendLog:async message=>logs.push(message),setAssetsProcessed:async()=>{}}};
  try{
    assert.equal((await sync(f.context,request,remote.deps)).accepted,1);
    idle=true;
    const second=await sync(f.context,request,remote.deps);
    assert.equal(second.cursor_id,'1');assert.equal(second.collected,0);assert.equal(second.accepted,0);assert.equal(second.pending,0);
    assert.ok(logs.some(message=>/latest-ID check confirmed no newer/.test(message)));
    idle=false;rows.push(event(2));
    assert.equal((await sync(f.context,request,remote.deps)).accepted,1);
    assert.deepEqual(remote.received.map(row=>row.event.action1_event_id),['1','2']);
  }finally{f.sqlite.close();}
});

test('destination outage retains payload and cursor, later run recovers without refetching delivery', async () => {
  const f = fixture();
  try {
    const remote = fakeTransport([event(1)], { failDelivery: true });
    await assert.rejects(sync(f.context, {}, remote.deps), /503/);
    assert.equal((await status(f.context)).pending, 1);
    assert.equal((await status(f.context)).cursor_id, '1');
    const recovered = fakeTransport([event(1)]);
    assert.equal((await sync(f.context, {}, recovered.deps)).accepted, 1);
    assert.equal(recovered.received[0].event.event_id, remote.received[0].event.event_id);
  } finally { f.sqlite.close(); }
});

test('disk queue and checkpoint survive closing and reopening the database', async () => {
  const file = path.join(os.tmpdir(), `splunk-restart-${randomUUID()}.db`);
  let f = fixture(file);
  try {
    await assert.rejects(sync(f.context, {}, fakeTransport([event(1)], { failDelivery: true }).deps));
    f.sqlite.close();
    f = fixture(file);
    assert.equal((await status(f.context)).pending, 1);
    const remote = fakeTransport([event(1)]);
    const result = await sync(f.context, {}, remote.deps);
    assert.equal(result.accepted, 1);
    assert.equal(result.cursor_id, '1');
    assert.equal(remote.received.length, 1);
  } finally { f.sqlite.close(); fs.unlinkSync(file); }
});

test('destination changes do not reroute buffered customer events', async () => {
  const f = fixture();
  try {
    await assert.rejects(sync(f.context, {}, fakeTransport([event(1)], { failDelivery: true }).deps));
    f.settings.SplunkIndex = 'different_index';
    const next = fakeTransport([]);
    const result = await sync(f.context, {}, next.deps);
    assert.equal(result.accepted, 0);
    assert.equal(result.pending, 1);
    assert.match(result.warning, /previous destination/);
    assert.equal(next.received.length, 0);
  } finally { f.sqlite.close(); }
});

test('scope includes enterprise records and excludes other organization records', async () => {
  const f = fixture();
  try {
    const remote = fakeTransport([event(1, { org_id: 'other-org' }), event(2, { org_id: '' }), event(3)]);
    const result = await sync(f.context, {}, remote.deps);
    assert.equal(result.accepted, 2);
    assert.equal(result.cursor_id, '3');
  } finally { f.sqlite.close(); }
});

test('invalid rows do not advance checkpoint and safely replay already-buffered rows', async () => {
  const f = fixture();
  try {
    await assert.rejects(sync(f.context, {}, fakeTransport([event(1), event(2, { timestamp: 'invalid' })]).deps), /timestamp/);
    assert.equal((await status(f.context)).cursor_id, null);
    const recovery = fakeTransport([event(1), event(2)]);
    assert.equal((await sync(f.context, {}, recovery.deps)).accepted, 2);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM splunk_events').get().count, 2);
  } finally { f.sqlite.close(); }
});

test('durable lease blocks an overlapping run', async () => {
  const f = fixture();
  try {
    await sync(f.context, {}, fakeTransport([]).deps);
    f.sqlite.prepare('UPDATE splunk_connections SET lease_owner = ?, lease_until = ?').run('another-process', Date.now() + 60000);
    await assert.rejects(sync(f.context, {}, fakeTransport([]).deps), /already active/);
  } finally { f.sqlite.close(); }
});

test('normalization preserves identity, redacts secrets and handles explicit offset', () => {
  const mapped = normalize(event('9007199254740993', {
    timestamp: '2026-11-13T10:00:00-05:00', event: 'Login', description: 'Login from 192.0.2.1', details: { client_secret: 'synthetic-secret', note: 'synthetic-secret' }
  }), 'connection', { index: 'audit', offset: '-05:00' }, ['synthetic-secret']);
  assert.equal(mapped.event.timestamp_utc, '2026-11-13T15:00:00.000Z');
  assert.equal(mapped.event.src_ip, '192.0.2.1');
  assert.equal(mapped.event.action1_event_id, '9007199254740993');
  assert.equal(JSON.stringify(mapped).includes('synthetic-secret'), false);
  assert.throws(() => offsetMinutes(''), /confirmed/);
  assert.throws(() => offsetMinutes('+14:30'), /confirmed/);
});

test('HEC code rejection retains pending data even when HTTP is 200', async () => {
  const f = fixture();
  try {
    await assert.rejects(sync(f.context, {}, fakeTransport([event(1)], { hecCode: 7 }).deps), /HEC rejected/);
    assert.equal((await status(f.context)).pending, 1);
  } finally { f.sqlite.close(); }
});

test('transport obeys long Retry-After without rapid retries or leaking remote errors', async () => {
  let calls = 0;
  await assert.rejects(requestJson('https://example.test', {}, { fetch: async () => { calls++; return json({ secret: 'do-not-log' }, 429, { 'retry-after': '120' }); } }), /next scheduled run/);
  assert.equal(calls, 1);
  await assert.rejects(requestJson('https://example.test', {}, { fetch: async () => json({ secret: 'do-not-log' }, 403) }), error => !error.message.includes('do-not-log'));
  assert.throws(() => hecUrl('http://example.test/services/collector/event'), /HTTPS/);
  assert.throws(() => action1Base('https://example.test/api/3.0'), /supported/);
});

test('missing configuration returns a safe validation result without network access', async () => {
  const result = await validate({ action1: { getCredentials: async () => ({}) } }, {});
  assert.equal(result.ok, false);
});

test('certificate failures fail promptly with a safe diagnostic code and no leaked error text', async () => {
  let attempts = 0;
  await assert.rejects(requestJson('https://example.test', {}, {
    fetch: async () => {
      attempts += 1;
      const error = new Error('synthetic-secret must not appear in logs');
      error.cause = { code: 'SELF_SIGNED_CERT_IN_CHAIN' };
      throw error;
    },
    sleep: () => assert.fail('Certificate configuration failures must not be retried')
  }), error => error.message.includes('SELF_SIGNED_CERT_IN_CHAIN') && !error.message.includes('synthetic-secret'));
  assert.equal(attempts, 1);
});

test('loopback mock HEC receives structured JSON through an actual HTTP request', async t => {
  const f = fixture();
  const received = [];
  const server = http.createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    received.push(...body.trim().split('\n').map(JSON.parse));
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ code: 0 }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); f.sqlite.close(); });
  const remote = fakeTransport([event(1)]);
  const deps = { ...remote.deps, fetch: (url, init) => new URL(url).hostname === 'splunk.example.test'
    ? fetch(`http://127.0.0.1:${server.address().port}/services/collector/event`, init)
    : remote.deps.fetch(url, init) };
  const result = await sync(f.context, {}, deps);
  assert.equal(result.accepted, 1);
  assert.equal(received[0].sourcetype, 'action1:audit');
  assert.equal(received[0].event.original_event.id, '1');
});

test('PostgreSQL string epochs produce numeric dashboard timestamps', async () => {
  const f = fixture();
  try {
    await assert.rejects(sync(f.context, {}, fakeTransport([event(1)], { failDelivery: true }).deps));
    const get = f.context.db.get;
    f.context.db.get = async (...args) => {
      const row = await get(...args);
      return row && Object.fromEntries(Object.entries(row).map(([key, value]) => [key,
        ['last_collection_at', 'last_delivery_at', 'oldest'].includes(key) && value != null ? String(value) : value]));
    };
    const result = await status(f.context);
    assert.equal(typeof result.last_collection_at, 'number');
    assert.equal(typeof result.oldest_pending_at, 'number');
    assert.equal(result.last_delivery_at, null);
    assert.ok(Number.isFinite(new Date(result.last_collection_at).getTime()));
  } finally { f.sqlite.close(); }
});

test('bounded runs stop after ten pages and resume the remaining backlog', async () => {
  const f = fixture();
  try {
    const remote = fakeTransport(Array.from({ length: 1200 }, (_, i) => event(i + 1)), { pageSize: 100 });
    assert.equal((await sync(f.context, {}, remote.deps)).accepted, 1000);
    assert.equal((await status(f.context)).initial_backfill_pending, true);
    assert.equal(await require('../index').needsContinuousSync(f.context), true);
    assert.equal(remote.auditCalls(), 10);
    assert.equal((await sync(f.context, {}, remote.deps)).accepted, 200);
    assert.equal((await status(f.context)).initial_backfill_pending, false);
    assert.equal(await require('../index').needsContinuousSync(f.context), false);
    assert.equal(await require('../index').canRunScheduledSync(f.context), true);
    assert.equal(new Set(remote.received.map(row => row.event.event_id)).size, 1200);
    assert.equal((await status(f.context)).pending, 0);
  } finally { f.sqlite.close(); }
});

test('initial backfill errors persist a retry time that honors long Retry-After and survives reopening', async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'splunk-backoff-')),file=path.join(dir,'queue.sqlite');let f=fixture(file);
  try {
    const before=Date.now();const remote=fakeTransport([event(1)]),base=remote.deps.fetch;
    remote.deps.fetch=(target,options)=>new URL(target).pathname.endsWith('/audit/events')?json({},429,{'Retry-After':'600'}):base(target,options);
    await assert.rejects(sync(f.context,{},remote.deps),/HTTP 429/);
    const state=await status(f.context);assert.equal(state.initial_backfill_pending,true);assert.ok(state.initial_backfill_retry_at>=before+600000);assert.equal(await require('../index').needsContinuousSync(f.context),false);assert.equal(await require('../index').canRunScheduledSync(f.context),false);
    f.sqlite.close();f=fixture(file);assert.equal(await require('../index').needsContinuousSync(f.context),false);
    f.sqlite.exec('UPDATE splunk_connections SET initial_backfill_retry_at=0');assert.equal(await require('../index').needsContinuousSync(f.context),true);
    await sync(f.context,{},fakeTransport([event(1)]).deps);assert.equal((await status(f.context)).initial_backfill_pending,false);
  }finally{f.sqlite.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('pausing during initial backfill stops before the next source page and resumes without rewinding', async () => {
  const f=fixture();const rows=Array.from({length:300},(_,i)=>event(i+1)),remote=fakeTransport(rows,{pageSize:100}),base=remote.deps.fetch;
  try {
    remote.deps.fetch=async(target,options)=>{const result=await base(target,options);if(new URL(target).hostname==='splunk.example.test')f.settings.SplunkLiveForwardingEnabled='false';return result};
    await sync(f.context,{},remote.deps);assert.equal(remote.auditCalls(),1);assert.equal(remote.received.length,100);assert.equal(await require('../index').needsContinuousSync(f.context),false);
    const row=f.sqlite.prepare('SELECT cursor_id,initial_backfill_completed_at FROM splunk_connections').get();assert.equal(row.cursor_id,'100');assert.equal(row.initial_backfill_completed_at,null);
    f.settings.SplunkLiveForwardingEnabled='true';const next=fakeTransport(rows,{pageSize:100});await sync(f.context,{},next.deps);assert.equal(next.received.length,200);assert.equal((await status(f.context)).initial_backfill_pending,false);
  }finally{f.sqlite.close();}
});

test('manual-only and foreign-destination queues cannot start a background continuation', async () => {
  const f=fixture();
  try {
    f.settings.CronSchedule_splunk='';assert.equal(await require('../index').needsContinuousSync(f.context),false);
    f.settings.CronSchedule_splunk='   ';assert.equal(await require('../index').needsContinuousSync(f.context),false);
    f.settings.CronSchedule_splunk='*/15 * * * *';const {config}=await configuration(f.context);await f.context.db.run('INSERT INTO splunk_connections(connection_id,initial_timefrom,cursor_id) VALUES(?,?,?)',[config.connectionId,'2026-11-01_00-00-00','1']);await f.context.db.run('INSERT INTO splunk_events(connection_id,event_id,destination_id,payload,created_at) VALUES(?,?,?,?,?)',[config.connectionId,'1','previous-destination','{}',Date.now()]);assert.equal(await require('../index').needsContinuousSync(f.context),false);
  }finally{f.sqlite.close();}
});

test('full buffer from a prior destination stops collection without advancing cursor', async () => {
  const f = fixture();
  try {
    f.settings.SplunkMaxPending = '100';
    await assert.rejects(sync(f.context, {}, fakeTransport(Array.from({ length: 100 }, (_, i) => event(i + 1)), { failDelivery: true }).deps));
    f.settings.SplunkIndex = 'another_index';
    const remote = fakeTransport([event(101)]);
    await assert.rejects(sync(f.context, {}, remote.deps), /capacity reached/);
    assert.equal(remote.auditCalls(), 0);
    assert.equal((await status(f.context)).cursor_id, '100');
    assert.equal((await status(f.context)).pending, 100);
  } finally { f.sqlite.close(); }
});

test('oversized source events do not enter the queue or advance the checkpoint', async () => {
  const f = fixture();
  try {
    const remote = fakeTransport([event(1, { description: 'x'.repeat(1024 * 1024) })]);
    await assert.rejects(sync(f.context, {}, remote.deps), /1 MB buffer limit/);
    assert.equal((await status(f.context)).cursor_id, null);
    assert.equal((await status(f.context)).pending, 0);
    assert.equal(remote.received.length, 0);
  } finally { f.sqlite.close(); }
});
