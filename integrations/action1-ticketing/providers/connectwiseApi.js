'use strict';

const API_PATH = '/v4_6_release/apis/3.0';
const REGIONS = Object.freeze({
  NA: 'https://api-na.myconnectwise.net',
  EU: 'https://api-eu.myconnectwise.net',
  AU: 'https://api-au.myconnectwise.net'
});
const API_VERSION = '2026.11';

function read(connection, field) {
  return connection?.[`TicketingProvider_connectwise_psa_${field}`] ?? connection?.[field] ?? '';
}

function resolveConnectWiseBaseUrl(connection = {}) {
  const region = String(read(connection, 'ApiRegion')).trim().toUpperCase();
  let origin = REGIONS[region];
  if (region === 'CUSTOM') {
    origin = normalizeConnectWiseCustomServer(read(connection, 'CustomServer'));
  }
  if (!origin) throw new Error('Select a supported ConnectWise API region.');
  return `${origin}${API_PATH}`;
}

function normalizeConnectWiseCustomServer(value) {
  const raw = String(value || '').trim();
  if (!raw) throw new Error('Custom server URL is invalid.');
  const candidate = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(raw) ? raw : `https://${raw}`;
  let url;
  try { url = new URL(candidate); } catch { throw new Error('Custom server URL is invalid.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || (url.pathname && url.pathname !== '/') || !url.hostname || isLocalHost(url.hostname)) {
    throw new Error('Custom server must be a secure HTTPS server URL without credentials, path, query, or fragment.');
  }
  return url.origin;
}

function isLocalHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0';
}

function validateConnectWiseConnection(connection = {}) {
  const errors = [];
  for (const [field, label] of [['ApiRegion', 'API Region / Server'], ['CompanyId', 'PSA Company ID'], ['PublicApiKey', 'Public API Key'], ['PrivateApiKey', 'Private API Key']]) {
    if (!String(read(connection, field)).trim()) errors.push({ field, message: `${label} is required.` });
  }
  try { resolveConnectWiseBaseUrl(connection); } catch (error) { errors.push({ field: 'CustomServer', message: error.message }); }
  return { ok: errors.length === 0, errors };
}

function createConnectWiseApi({ clientId }) {
  return Object.freeze({
    async request({ transport, connection, method = 'GET', path, query, headers: requestHeaders = {}, body, signal, logger, connectionTest = false, providerId = 'connectwise-psa', purpose = connectionTest ? 'test-connection' : 'unspecified' } = {}) {
      const startedAt = Date.now();
      const route = routeTemplate(path);
      const logRequest = async ({ statusCode, succeeded, category, failureStage } = {}) => {
        if (!logger) return;
        const event = connectionTest ? 'ConnectWise Test Connection probe' : 'ConnectWise API request';
        const entry = {
          event,
          providerId,
          purpose,
          method: String(method).toUpperCase(),
          route,
          ...(statusCode ? { status: statusCode } : {}),
          outcome: succeeded ? 'succeeded' : 'failed',
          durationMs: Math.max(0, Date.now() - startedAt),
          ...(category ? { category } : {}),
          ...(failureStage ? { failureStage } : {})
        };
        try {
          if (succeeded && typeof logger.info === 'function') await logger.info(event, entry);
          else if (!succeeded && typeof logger.warn === 'function') await logger.warn(event, entry);
        } catch {}
      };
      try {
        if (!transport || (typeof transport !== 'function' && typeof transport.request !== 'function')) throw safeError('CONNECTWISE_TRANSPORT_UNAVAILABLE', 'The ConnectWise service could not be reached.');
        const baseUrl = resolveConnectWiseBaseUrl(connection);
        const companyId = String(read(connection, 'CompanyId')).trim();
        const publicKey = String(read(connection, 'PublicApiKey')).trim();
        const privateKey = String(read(connection, 'PrivateApiKey'));
        const url = new URL(`${baseUrl}${normalizePath(path)}`);
        for (const [key, value] of Object.entries(query || {})) if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
        const options = {
          method: String(method).toUpperCase(), url: url.toString(),
          headers: {
            Authorization: `Basic ${Buffer.from(`${companyId}+${publicKey}:${privateKey}`, 'utf8').toString('base64')}`,
            clientId: String(clientId || ''),
            Accept: `application/vnd.connectwise.com+json; version=${API_VERSION}`,
            ...(String(requestHeaders['pagination-type'] || '').toLowerCase() === 'forward-only' ? { 'pagination-type': 'forward-only' } : {})
          },
          timeoutMs: 15000,
          maxAttempts: String(method).toUpperCase() === 'GET' ? 3 : 1,
          ...(signal ? { signal } : {}),
          ...(body !== undefined ? { data: body } : {})
        };
        const raw = typeof transport === 'function' ? await transport(options) : await transport.request(options);
        const normalized = normalizeResponse(raw, options.method);
        if (hasInvalidJsonPayload(raw)) await logRequest({ statusCode: normalized.statusCode, succeeded: false, category: 'invalid_json', failureStage: 'response-parsing' });
        else await logRequest({ statusCode: normalized.statusCode, succeeded: true });
        return normalized;
      } catch (error) {
        if (String(error?.code || '').startsWith('CONNECTWISE_')) {
          await logRequest({ statusCode: error.statusCode, succeeded: false, category: diagnosticCategory(error), failureStage: diagnosticStage(error) });
          throw error;
        }
        const classified = classifyError(normalizeError(error));
        await logRequest({ statusCode: classified.statusCode, succeeded: false, category: diagnosticCategory(error, classified), failureStage: diagnosticStage(error, classified) });
        throw classified;
      }
    }
  });
}

function routeTemplate(path) {
  return String(path || '')
    .replace(/\d+/g, ':id')
    .replace(/[^A-Za-z0-9_./:{}-]/g, '')
    .slice(0, 180) || '<invalid-route>';
}

function hasInvalidJsonPayload(response = {}) {
  const headers = response.headers || response.responseHeaders || {};
  const contentType = String(headers['content-type'] || headers['Content-Type'] || '').toLowerCase();
  const payload = response.data ?? response.payload ?? response.body ?? response.json;
  if (!contentType.includes('json') || typeof payload !== 'string') return false;
  try { JSON.parse(payload); return false; } catch { return true; }
}

function diagnosticCategory(original, classified = original) {
  const code = String(original?.code || classified?.code || '');
  if (/ETIMEDOUT|TIMEOUT|TIMED_OUT/i.test(code)) return 'timeout';
  if (/JSON/i.test(code)) return 'invalid_json';
  if (code === 'CONNECTWISE_AUTHENTICATION_FAILED') return 'authentication';
  if (code === 'CONNECTWISE_PERMISSION_DENIED') return 'authorization';
  if (code === 'CONNECTWISE_RATE_LIMITED') return 'rate_limit';
  if (code === 'CONNECTWISE_SERVICE_ERROR') return 'http_5xx';
  if (code === 'CONNECTWISE_HTTP_ERROR') return 'http_error';
  if (code === 'CONNECTWISE_REQUEST_INVALID') return 'request_construction';
  if (code === 'CONNECTWISE_TRANSPORT_UNAVAILABLE' || code === 'CONNECTWISE_NETWORK_ERROR') return 'network';
  if (code === 'CONNECTWISE_INVALID_PROBE_RESPONSE') return 'unexpected_response';
  return code || 'internal';
}

function diagnosticStage(error, classified = error) {
  const code = String(error?.code || classified?.code || '');
  if (/REQUEST_INVALID|TRANSPORT_UNAVAILABLE/.test(code)) return 'request-construction';
  if (/JSON/.test(code)) return 'response-parsing';
  if (/HTTP|AUTHENTICATION|PERMISSION|RATE_LIMITED|SERVICE_ERROR/.test(code)) return 'http-response';
  if (/TIMEOUT|NETWORK/.test(code)) return 'transport';
  return 'provider-request';
}

function normalizePath(path) {
  const value = String(path || '');
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('..')) throw safeError('CONNECTWISE_REQUEST_INVALID', 'The ConnectWise request could not be prepared.');
  return value;
}

function parsePayload(value) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
}

function normalizeResponse(response, method) {
  const raw = response || {};
  const statusCode = Number(raw.statusCode ?? raw.status ?? 200);
  const headers = raw.headers ?? raw.responseHeaders ?? {};
  const data = parsePayload(raw.data ?? raw.payload ?? raw.body ?? raw.json);
  if (statusCode < 200 || statusCode >= 300) throw classifyError({ statusCode, data });
  return { statusCode, headers: headers && typeof headers === 'object' ? headers : {}, data, ...(method === 'HEAD' ? {} : {}) };
}

function normalizeError(error) {
  const response = error?.response || error || {};
  return {
    statusCode: Number(response.statusCode ?? response.status ?? 0),
    headers: response.headers ?? response.responseHeaders ?? {},
    data: parsePayload(response.data ?? response.payload ?? response.body ?? response.json),
    code: String(error?.code || response.code || '')
  };
}

function classifyError(error = {}) {
  const statusCode = Number(error.statusCode || 0);
  const bodyText = typeof error.data === 'string' ? error.data : JSON.stringify(error.data || {});
  if (statusCode === 401 || (statusCode === 400 && /invalid\s*token|not.?authenticated|authentication failed|invalid credentials/i.test(bodyText))) {
    return safeError('CONNECTWISE_AUTHENTICATION_FAILED', 'ConnectWise rejected the credentials. Check the PSA Company ID and API keys.', statusCode);
  }
  if (statusCode === 403 || (statusCode === 400 && /unauthorized|not authorized|permission|security/i.test(bodyText))) {
    return safeError('CONNECTWISE_PERMISSION_DENIED', 'ConnectWise denied access. Check the API Member permissions and company eligibility.', statusCode);
  }
  if (statusCode === 404) return safeError('CONNECTWISE_HTTP_ERROR', 'ConnectWise could not find the requested resource.', statusCode);
  if (statusCode === 429) return safeError('CONNECTWISE_RATE_LIMITED', 'ConnectWise is temporarily limiting requests. Try again later.', statusCode);
  if (statusCode >= 500) return safeError('CONNECTWISE_SERVICE_ERROR', 'ConnectWise is temporarily unavailable.', statusCode);
  if (statusCode) return safeError('CONNECTWISE_HTTP_ERROR', 'The ConnectWise request failed.', statusCode);
  return safeError('CONNECTWISE_NETWORK_ERROR', 'The ConnectWise service could not be reached. Check the server address and network connection.');
}

function safeError(code, message, statusCode) {
  return Object.assign(new Error(message), { code, ...(statusCode ? { statusCode } : {}) });
}

module.exports = { API_PATH, API_VERSION, REGIONS, createConnectWiseApi, normalizeConnectWiseCustomServer, resolveConnectWiseBaseUrl, validateConnectWiseConnection };
