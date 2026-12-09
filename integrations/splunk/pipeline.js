const { randomUUID } = require('node:crypto');
const { authenticate, fetchPage, deliver, hecUrl, action1Base } = require('./transport');
const { hash, apiTime, normalize } = require('./events');
const schema = require('./ui/settingsSchema.json');
const { parseEventTypes } = require('./eventTypes');

async function forwardingEnabled(context, request = {}) {
  const value = request.settings?.SplunkLiveForwardingEnabled ?? (context.settings ? await context.settings.get('SplunkLiveForwardingEnabled') : false);
  return value === true || value === 'true' || value === '1';
}

function bounded(value, fallback, min, max) {
  if (value == null || value === '') return fallback;
  const n = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`Numeric setting must be an integer between ${min} and ${max}.`);
  return n;
}

async function configuration(context, request = {}) {
  const stored = context.settings ? await context.settings.all(schema.map(x => x.key)) : {};
  const s = { ...stored, ...request.settings };
  const credentials = await context.action1.getCredentials();
  const base = action1Base(credentials.baseUrl);
  // Action1 audit API timestamps without an explicit offset are UTC in all regions.
  // Retain +00:00 in connection identity so existing UTC checkpoints stay valid.
  const offset = '+00:00';
  const index = String(s.SplunkIndex || '').trim();
  if (!/^[A-Za-z0-9_-]+$/.test(index)) throw new Error('Set a valid Splunk destination index.');
  const organizations = [...new Set(String(s.SplunkOrganizationIds || '').split(',').map(x => x.trim()).filter(Boolean))].sort();
  const config = {
    url: hecUrl(s.SplunkHecUrl), token: String(s.SplunkHecToken || ''), index, offset, organizations,
    eventTypes: parseEventTypes(s.SplunkEventTypes),
    backfillHours: bounded(s.SplunkBackfillHours, 720, 1, 720), maxPending: bounded(s.SplunkMaxPending, 10000, 1, 100000)
  };
  if (!config.token) throw new Error('Configure a Splunk HEC token.');
  config.connectionId = hash([base, credentials.apiKey, organizations, offset]);
  config.destinationId = hash([config.url, index, 'action1:audit']);
  return { config, credentials };
}

async function ensureConnection(db, config) {
  await db.run('INSERT INTO splunk_connections (connection_id, initial_timefrom) VALUES (?, ?) ON CONFLICT(connection_id) DO NOTHING',
    [config.connectionId, apiTime(Date.now() - config.backfillHours * 3600000, config.offset)]);
}

async function status(context, request) {
  if (!(await forwardingEnabled(context, request))) {
    // A pause blocks collection, not visibility. Read saved local statistics
    // without credentials, configuration validation, writes or network calls.
    const state = await context.db.get('SELECT MAX(last_collection_at) AS last_collection_at, MAX(last_delivery_at) AS last_delivery_at FROM splunk_connections');
    const pending = await context.db.get('SELECT COUNT(*) AS count, MIN(created_at) AS oldest FROM splunk_events WHERE accepted_at IS NULL');
    const latest = await context.db.get('SELECT last_error FROM splunk_connections ORDER BY COALESCE(last_collection_at, 0) DESC, COALESCE(last_delivery_at, 0) DESC, connection_id LIMIT 1');
    return {
      ok: true, forwarding_enabled: false, configuration_ready: false,
      paused_reason: 'Live forwarding is paused. Saved statistics include all connection configurations.',
      statistics_scope: 'all_saved_connections',
      pending: Number(pending?.count || 0),
      oldest_pending_at: pending?.oldest == null ? null : Number(pending.oldest),
      last_collection_at: state?.last_collection_at == null ? null : Number(state.last_collection_at),
      last_delivery_at: state?.last_delivery_at == null ? null : Number(state.last_delivery_at),
      last_error: latest?.last_error || null,
      delivery_semantics: 'HEC acceptance; indexing must be verified in Splunk'
    };
  }
  let config;
  try { ({ config } = await configuration(context, request)); }
  catch { return { ok: true, forwarding_enabled: false, configuration_ready: false, paused_reason: 'Complete the connection settings before forwarding.', pending: null }; }
  const state = await context.db.get('SELECT cursor_id, last_collection_at, last_delivery_at, last_error, lease_until, initial_backfill_completed_at, initial_backfill_retry_at FROM splunk_connections WHERE connection_id = ?', [config.connectionId]);
  const pending = await context.db.get('SELECT COUNT(*) AS count, MIN(created_at) AS oldest FROM splunk_events WHERE connection_id = ? AND accepted_at IS NULL', [config.connectionId]);
  const current = await context.db.get('SELECT COUNT(*) AS count FROM splunk_events WHERE connection_id = ? AND destination_id = ? AND accepted_at IS NULL', [config.connectionId, config.destinationId]);
  // PostgreSQL BIGINT fields arrive as strings; expose epoch milliseconds as
  // numbers so browser Date construction has the same meaning as with SQLite.
  const timestamps = Object.fromEntries(['last_collection_at', 'last_delivery_at', 'lease_until', 'initial_backfill_completed_at', 'initial_backfill_retry_at'].map(key => [key, state?.[key] == null ? null : Number(state[key])]));
  return { ok: true, forwarding_enabled: true, configuration_ready: true, ...(state || {}), ...timestamps, initial_backfill_pending: state?.initial_backfill_completed_at == null, pending: Number(pending?.count || 0), current_destination_pending: Number(current?.count || 0), oldest_pending_at: pending?.oldest == null ? null : Number(pending.oldest),
    delivery_semantics: 'HEC acceptance; indexing must be verified in Splunk',
    warning: Number(pending?.count || 0) > Number(current?.count || 0) ? 'Some events belong to a previous destination. Restore that destination to deliver them.' : null };
}

// Per-connection durable lease also prevents overlap between separate host processes.
async function sync(context, request = {}, deps = {}) {
  if (!(await forwardingEnabled(context, request))) {
    const error = new Error('Live forwarding is disabled. Enable it in integration settings to collect events.');
    error.statusCode = 409;
    throw error;
  }
  const { config, credentials } = await configuration(context, request);
  const db = context.db;
  await ensureConnection(db, config);
  const owner = randomUUID();
  await db.run('UPDATE splunk_connections SET lease_owner = ?, lease_until = ? WHERE connection_id = ? AND lease_until < ?', [owner, Date.now() + 900000, config.connectionId, Date.now()]);
  const leased = await db.get('SELECT * FROM splunk_connections WHERE connection_id = ?', [config.connectionId]);
  if (leased?.lease_owner !== owner) throw new Error('An audit pipeline run is already active.');
  let collected = 0;
  let accepted = 0;
  const sendPending = async () => {
    for (let batch = 0; batch < 20; batch += 1) {
      const rows = await db.all('SELECT event_id, payload FROM splunk_events WHERE connection_id = ? AND destination_id = ? AND accepted_at IS NULL ORDER BY created_at, event_id LIMIT 50', [config.connectionId, config.destinationId]);
      if (!rows.length) break;
      // Bound each HTTP batch independently of the per-event storage limit.
      const batchRows = [];
      let bytes = 0;
      for (const row of rows) {
        const size = Buffer.byteLength(row.payload) + 1;
        if (batchRows.length && bytes + size > 1024 * 1024) break;
        batchRows.push(row);
        bytes += size;
      }
      await deliver(config, batchRows.map(row => row.payload), deps);
      // A crash between HEC acceptance and these writes can replay; IDs stay stable.
      for (const row of batchRows) await db.run('UPDATE splunk_events SET payload = NULL, accepted_at = ? WHERE connection_id = ? AND event_id = ?', [Date.now(), config.connectionId, row.event_id]);
      accepted += batchRows.length;
      await db.run('UPDATE splunk_connections SET last_delivery_at = ?, lease_until = ? WHERE connection_id = ? AND lease_owner = ?', [Date.now(), Date.now() + 900000, config.connectionId, owner]);
    }
  };
  try {
    await sendPending();
    const auth = await authenticate(credentials, deps);
    for (let pageNumber = 0; pageNumber < 10; pageNumber += 1) {
      if (!(await forwardingEnabled(context, request))) break;
      const pending = await db.get('SELECT COUNT(*) AS count FROM splunk_events WHERE connection_id = ? AND accepted_at IS NULL', [config.connectionId]);
      const capacity = config.maxPending - Number(pending.count);
      if (capacity <= 0) throw new Error('Audit buffer capacity reached; checkpoint retained. Restore delivery before collecting more events.');
      const state = await db.get('SELECT * FROM splunk_connections WHERE connection_id = ?', [config.connectionId]);
      const page = await fetchPage(auth, { ...state, source_offset: config.offset, event_types: config.eventTypes }, Math.min(100, capacity), deps);
      if (page.empty_verified_by_latest_id) await request.run?.appendLog('Action1 returned HTTP 500 for an incremental read; a successful latest-ID check confirmed no newer audit records. Checkpoint retained.');
      let cursor = state.cursor_id;
      for (const event of page.items) {
        const id = String(event.id || '');
        if (!/^\d+$/.test(id)) throw new Error('Invalid audit event ID; checkpoint unchanged.');
        if (cursor && BigInt(id) < BigInt(cursor)) throw new Error('Audit events are out of order; checkpoint unchanged.');
        if (!state.cursor_id || BigInt(id) > BigInt(state.cursor_id)) {
          if ((!config.organizations.length || config.organizations.includes(event.org_id) || !event.org_id) &&
              (!config.eventTypes.length || config.eventTypes.includes(event.event))) {
            const payload = JSON.stringify(normalize(event, config.connectionId, config, [credentials.apiKey, credentials.apiSecret, auth.token, config.token]));
            if (Buffer.byteLength(payload) > 1024 * 1024) throw new Error('Audit event exceeds the 1 MB buffer limit; checkpoint unchanged.');
            await db.run('INSERT INTO splunk_events (connection_id, event_id, destination_id, payload, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(connection_id, event_id) DO NOTHING', [config.connectionId, id, config.destinationId, payload, Date.now()]);
            collected += 1;
          }
          cursor = id;
        }
      }
      if (page.items.length && cursor === state.cursor_id && page.next_page) throw new Error('Audit pagination made no progress; checkpoint retained.');
      // Every selected row has been durably buffered before collection advances.
      const bootstrap = cursor ? null : page.bootstrap_next_timefrom || state.bootstrap_timefrom || null;
      await db.run('UPDATE splunk_connections SET cursor_id = ?, bootstrap_timefrom = ?, last_collection_at = ?, last_error = NULL, initial_backfill_retry_at = NULL, lease_until = ? WHERE connection_id = ? AND lease_owner = ?', [cursor, bootstrap, Date.now(), Date.now() + 900000, config.connectionId, owner]);
      if (page.bootstrap_next_timefrom) await request.run?.appendLog('Initial audit lookup confirmed an empty bounded window; next search boundary saved.');
      await sendPending();
      if (!page.next_page || (!page.items.length && !page.bootstrap_next_timefrom)) {
        const remaining = await db.get('SELECT COUNT(*) AS count FROM splunk_events WHERE connection_id = ? AND accepted_at IS NULL', [config.connectionId]);
        if (Number(remaining.count) === 0) await db.run('UPDATE splunk_connections SET initial_backfill_completed_at = COALESCE(initial_backfill_completed_at, ?), initial_backfill_retry_at = NULL WHERE connection_id = ? AND lease_owner = ?', [Date.now(), config.connectionId, owner]);
        break;
      }
    }
    await request.run?.setAssetsProcessed(accepted);
    await request.run?.appendLog(`Buffered ${collected} audit events; HEC accepted ${accepted}. Verify indexing in Splunk.`);
    return { ...(await status(context, request)), collected, accepted, assetsProcessed: accepted };
  } catch (error) {
    // Errors from transport deliberately exclude remote body contents and secrets.
    const safeMessage = error.message && ![credentials.apiKey, credentials.apiSecret, config.token].filter(Boolean).some(secret => error.message.includes(secret)) ? error.message : 'Audit pipeline failed; buffered events retained.';
    const retry = error.retryAfter;
    const instructed = retry == null ? 0 : /^\d+(\.\d+)?$/.test(String(retry)) ? Date.now() + Number(retry) * 1000 : Date.parse(retry);
    const retryAt = leased.initial_backfill_completed_at == null ? Math.max(Date.now() + 300000, Number.isFinite(instructed) ? instructed : 0) : null;
    await db.run('UPDATE splunk_connections SET last_error = ?, initial_backfill_retry_at = ? WHERE connection_id = ?', [safeMessage, retryAt, config.connectionId]);
    throw new Error(safeMessage);
  } finally {
    await db.run('UPDATE splunk_connections SET lease_owner = NULL, lease_until = 0 WHERE connection_id = ? AND lease_owner = ?', [config.connectionId, owner]);
  }
}

async function validate(context, request = {}, deps = {}) {
  try {
    const { config, credentials } = await configuration(context, request);
    const auth = await authenticate(credentials, deps);
    await fetchPage(auth, { initial_timefrom: apiTime(Date.now() - 3600000, config.offset), source_offset: config.offset, event_types: config.eventTypes }, 1, deps);
    return { ok: true, action1: { ok: true, message: 'Authentication and audit read succeeded.' }, splunk: { ok: true, message: 'Configuration is valid. HEC delivery and indexing have not been tested.' }, message: 'Action1 audit access verified; Splunk delivery remains unverified.' };
  } catch (error) {
    return { ok: false, message: error.message || 'Connection validation failed.' };
  }
}

module.exports = { configuration, forwardingEnabled, status, sync, validate };
