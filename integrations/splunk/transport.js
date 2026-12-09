const { setTimeout: sleep } = require('node:timers/promises');
const { offsetMinutes } = require('./events');

const CONFIGURATION_ERRORS = new Set([
  'SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID', 'ENOTFOUND'
]);

// Never include response bodies, request headers or credentials in thrown errors.
async function requestJson(url, options = {}, deps = {}) {
  const fetcher = deps.fetch || fetch;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let response;
    try {
      response = await fetcher(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(15000) });
    } catch (error) {
      const code = error?.cause?.code || error?.code;
      if (CONFIGURATION_ERRORS.has(code)) {
        const remedy = code === 'ENOTFOUND'
          ? 'Confirm the ingestion hostname with Splunk.'
          : 'Confirm the endpoint and obtain its official CA chain. Certificate verification remains enabled.';
        throw new Error(`Connection configuration error (${code}). ${remedy}`);
      }
      if (attempt === 2) throw new Error('Connection failed or timed out. Check network and TLS configuration.');
      await (deps.sleep || sleep)(500 * (2 ** attempt));
      continue;
    }
    if (response.status === 429 || response.status >= 500) {
      const retry = response.headers.get('retry-after');
      const wait = retry == null ? 500 * (2 ** attempt) : /^\d+(\.\d+)?$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
      if (attempt === 2 || wait > 30000) {
        const error = new Error(`Service unavailable (HTTP ${response.status}); retry on the next scheduled run.`);
        error.httpStatus = response.status;
        error.retryAfter = retry;
        throw error;
      }
      await response.body?.cancel();
      await (deps.sleep || sleep)(Math.max(0, Number.isFinite(wait) ? wait : 1000));
      continue;
    }
    if (!response.ok) throw new Error(`Request rejected (HTTP ${response.status}). Check credentials, permissions and configuration.`);
    try { return await response.json(); } catch { throw new Error('Service returned invalid JSON.'); }
  }
}

function action1Base(value) {
  const url = new URL(value);
  const hosts = ['app.action1.com', 'app.na-2.action1.com', 'app.eu.action1.com', 'app.au.action1.com'];
  if (url.protocol !== 'https:' || !hosts.includes(url.hostname) || url.port || url.username || url.password || url.search || url.hash || !/^\/api\/3\.0\/?$/.test(url.pathname)) {
    throw new Error('Use a supported regional Action1 API 3.0 connection.');
  }
  return url.href.replace(/\/$/, '');
}

function hecUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/services/collector/event') {
    throw new Error('HEC URL must use HTTPS and end with /services/collector/event without query parameters.');
  }
  return url.href;
}

async function authenticate(credentials, deps) {
  const base = action1Base(credentials.baseUrl);
  if (!credentials.apiKey || !credentials.apiSecret) throw new Error('Configure shared Action1 credentials in Marketplace settings.');
  const data = await requestJson(`${base}/oauth2/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: credentials.apiKey, client_secret: credentials.apiSecret, grant_type: 'client_credentials' })
  }, deps);
  if (!data.access_token) throw new Error('Action1 did not return an access token.');
  return { base, token: data.access_token };
}

async function fetchPage(auth, state, limit, deps) {
  const url = new URL(`${auth.base}/audit/events`);
  url.searchParams.set('sortby', 'id');
  url.searchParams.set('limit', String(limit));
  let bootstrapWindow;
  // All types is unfiltered, preserving GET and future types by default.
  if (state.event_types?.length) url.searchParams.set('event', state.event_types.join(','));
  if (state.cursor_id) url.searchParams.set('from_id', state.cursor_id);
  else {
    // Bound only discovery of the first cursor. Cursor requests deliberately
    // carry no time filters: Action1 may ignore those when from_id is present.
    const start = Date.parse(String(state.bootstrap_timefrom || state.initial_timefrom).replace(/^(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})$/, '$1T$2:$3:$4Z'));
    const wallNow = Math.floor((deps?.now ? deps.now() : Date.now()) / 1000) * 1000 + offsetMinutes(state.source_offset || '+00:00') * 60000;
    if (!Number.isFinite(start) || start > wallNow) throw new Error('Invalid initial audit search boundary; checkpoint unchanged.');
    const end = Math.min(start + 86400000, wallNow);
    const format = value => new Date(value).toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
    url.searchParams.set('timefrom', format(start));
    url.searchParams.set('timeto', format(end));
    bootstrapWindow = { end: format(end), more: end < wallNow };
  }
  const options = { headers: { Authorization: `Bearer ${auth.token}` } };
  let page;
  try { page = await requestJson(url, options, deps); }
  catch (error) {
    // Action1 can return 500 instead of an empty result at the end of its log.
    // Never infer emptiness from an error alone. A separate successful newest-ID
    // read must exactly equal the retained cursor; any uncertainty stays an error.
    if (error.httpStatus !== 500 || error.retryAfter != null || !/^\d+$/.test(String(state.cursor_id || ''))) throw error;
    const latestUrl = new URL(`${auth.base}/audit/events`);
    latestUrl.searchParams.set('sortby', '-id'); latestUrl.searchParams.set('limit', '1');
    if (state.event_types?.length) latestUrl.searchParams.set('event', state.event_types.join(','));
    let latest;
    try { latest = await requestJson(latestUrl, options, deps); } catch { throw error; }
    if (state.event_types?.length && Array.isArray(latest?.items) && latest.items.length === 0) {
      return { items: [], next_page: '', empty_verified_by_latest_id: true };
    }
    const id = latest?.items?.[0]?.id;
    if (!Array.isArray(latest?.items) || latest.items.length !== 1 ||
      (typeof id !== 'string' && !(typeof id === 'number' && Number.isSafeInteger(id))) ||
      !/^\d+$/.test(String(id)) ||
      (state.event_types?.length ? BigInt(id) > BigInt(state.cursor_id) : String(id) !== String(state.cursor_id))) throw error;
    return { items: [], next_page: '', empty_verified_by_latest_id: true };
  }
  if (!Array.isArray(page.items)) throw new Error('Unexpected Action1 audit response; checkpoint unchanged.');
  if (page.items.length > limit) throw new Error('Action1 returned more events than requested; checkpoint unchanged.');
  if (!state.cursor_id) {
    if (page.items.length) return { ...page, next_page: 'bootstrap-cursor' };
    return { ...page, bootstrap_next_timefrom: bootstrapWindow.end, next_page: bootstrapWindow.more ? 'bootstrap-scan' : '' };
  }
  return page;
}

async function deliver(config, payloads, deps) {
  const data = await requestJson(config.url, {
    method: 'POST', headers: { Authorization: `Splunk ${config.token}`, 'Content-Type': 'application/json' },
    body: payloads.join('\n')
  }, deps);
  if (data.code !== 0) throw new Error('HEC rejected the event batch; buffered events retained.');
}

module.exports = { requestJson, action1Base, hecUrl, authenticate, fetchPage, deliver };
