// Synthetic release checks against the current integration source.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const { sync, status } = require('../integrations/splunk/pipeline');

function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(__dirname, '../integrations/splunk/migrations/001_create_pipeline.sql'), 'utf8'));
  sqlite.exec(fs.readFileSync(path.join(__dirname, '../integrations/splunk/migrations/003_bootstrap_progress.sql'), 'utf8'));
  sqlite.exec(fs.readFileSync(path.join(__dirname, '../integrations/splunk/migrations/004_continuous_backfill.sql'), 'utf8'));
  const settings = { SplunkLiveForwardingEnabled: 'true', SplunkHecUrl: 'https://splunk.example.test/services/collector/event', SplunkHecToken: 'synthetic-hec-token', SplunkIndex: 'synthetic_audit', SplunkSourceOffset: '+00:00' };
  const context = { settings: { get: async k => settings[k], all: async () => settings }, action1: { getCredentials: async () => ({ baseUrl: 'https://app.action1.com/api/3.0', apiKey: 'synthetic-client', apiSecret: 'synthetic-secret' }) },
    db: { run: async (sql, args = []) => sqlite.prepare(sql).run(...args), get: async (sql, args = []) => sqlite.prepare(sql).get(...args), all: async (sql, args = []) => sqlite.prepare(sql).all(...args) } };
  const received = []; let rejectAuth = false; let auditReads = 0;
  const deps = { sleep: async () => {}, fetch: async (target, options) => {
    const url = new URL(target);
    if (url.pathname.endsWith('/oauth2/token')) return Response.json(rejectAuth ? { secret: 'synthetic-secret' } : { access_token: 'synthetic-bearer' }, { status: rejectAuth ? 401 : 200 });
    if (url.pathname.endsWith('/audit/events')) {
      auditReads++;
      return Response.json({ items: [{ id: '1', timestamp: '2026-11-30_15-00-00', event: 'GET', description: 'Synthetic boundary test' }], next_page: '' });
    }
    assert.equal(url.href, settings.SplunkHecUrl);
    received.push(...options.body.split('\n').map(JSON.parse));
    return Response.json({ code: 0 });
  } };
  return { sqlite, context, deps, received, rejectAuthentication: () => { rejectAuth = true; }, auditReads: () => auditReads };
}

test('acceptance followed by failed local acknowledgement replays with a stable deduplication ID', async () => {
  const f = fixture(); const run = f.context.db.run; let failOnce = true;
  f.context.db.run = async (sql, args) => {
    if (failOnce && sql.startsWith('UPDATE splunk_events SET payload = NULL')) { failOnce = false; throw new Error('Synthetic acknowledgement write failure'); }
    return run(sql, args);
  };
  try {
    await assert.rejects(sync(f.context, {}, f.deps), /acknowledgement write failure/);
    assert.equal(f.received.length, 1); assert.equal((await status(f.context)).pending, 1);
    const recovered = await sync(f.context, {}, f.deps);
    assert.equal(recovered.accepted, 1); assert.equal(recovered.pending, 0);
    assert.equal(f.received.length, 2);
    assert.equal(f.received[0].event.event_id, f.received[1].event.event_id);
    assert.equal(recovered.cursor_id, '1');
  } finally { f.sqlite.close(); }
});

test('failed durable queue write prevents delivery and checkpoint advancement', async () => {
  const f = fixture(); const run = f.context.db.run;
  f.context.db.run = async (sql, args) => { if (sql.startsWith('INSERT INTO splunk_events')) throw new Error('Synthetic disk full'); return run(sql, args); };
  try {
    await assert.rejects(sync(f.context, {}, f.deps), /disk full/);
    assert.equal(f.received.length, 0); assert.equal((await status(f.context)).cursor_id, null);
    f.context.db.run = run;
    assert.equal((await sync(f.context, {}, f.deps)).accepted, 1);
    assert.equal(f.received.length, 1);
  } finally { f.sqlite.close(); }
});

test('authentication rejection leaves no event payload or cursor and does not leak response contents', async () => {
  const f = fixture(); f.rejectAuthentication();
  try {
    await assert.rejects(sync(f.context, {}, f.deps), error => /HTTP 401/.test(error.message) && !error.message.includes('synthetic-secret'));
    assert.equal(f.auditReads(), 0); assert.equal(f.received.length, 0);
    const result = await status(f.context);
    assert.equal(result.pending, 0); assert.equal(result.cursor_id, null);
    assert.ok(!result.last_error.includes('synthetic-secret'));
  } finally { f.sqlite.close(); }
});
