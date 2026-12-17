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
      const logRequest = async ({ statusCode, succeeded, category, failureStage, field, validationMessage } = {}) => {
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
          ...(failureStage ? { failureStage } : {}),
          ...(field ? { field } : {}),
          ...(validationMessage ? { validationMessage } : {})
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
        const normalized = normalizeResponse(raw, options.method, purpose, path);
        if (hasInvalidJsonPayload(raw)) await logRequest({ statusCode: normalized.statusCode, succeeded: false, category: 'invalid_json', failureStage: 'response-parsing' });
        else await logRequest({ statusCode: normalized.statusCode, succeeded: true });
        return normalized;
      } catch (error) {
        if (String(error?.code || '').startsWith('CONNECTWISE_')) {
          await logRequest({ statusCode: error.statusCode, succeeded: false, category: diagnosticCategory(error), failureStage: diagnosticStage(error), field: error.diagnostic?.field, validationMessage: error.diagnostic?.message });
          throw error;
        }
        const classified = classifyError({ ...normalizeError(error), operation: purpose, method: String(method).toUpperCase(), path });
        await logRequest({ statusCode: classified.statusCode, succeeded: false, category: diagnosticCategory(error, classified), failureStage: diagnosticStage(error, classified), field: classified.diagnostic?.field, validationMessage: classified.diagnostic?.message });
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
  if (classified?.diagnostic?.category) return classified.diagnostic.category;
  if (code === 'CONNECTWISE_AUTHENTICATION_FAILED') return 'authentication';
  if (code === 'CONNECTWISE_PERMISSION_DENIED') return 'authorization';
  if (code === 'CONNECTWISE_RATE_LIMITED') return 'rate_limit';
  if (code === 'CONNECTWISE_VALIDATION_ERROR') return 'validation';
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

function normalizeResponse(response, method, operation, path) {
  const raw = response || {};
  const statusCode = Number(raw.statusCode ?? raw.status ?? 200);
  const headers = raw.headers ?? raw.responseHeaders ?? {};
  const data = parsePayload(raw.data ?? raw.payload ?? raw.body ?? raw.json);
  if (statusCode < 200 || statusCode >= 300) throw classifyError({ statusCode, data, operation, method, path });
  return { statusCode, headers: headers && typeof headers === 'object' ? headers : {}, data, ...(method === 'HEAD' ? {} : {}) };
}

function normalizeError(error) {
  const response = error?.response || error || {};
  return {
    statusCode: Number(response.statusCode ?? response.status ?? 0),
    headers: response.headers ?? response.responseHeaders ?? {},
    data: parsePayload(response.data ?? response.payload ?? response.body ?? response.json),
    code: String(error?.code || response.code || ''),
    operation: String(error?.operation || '')
  };
}

function classifyError(error = {}) {
  const statusCode = Number(error.statusCode || 0);
  const validation = statusCode === 400 && error.method === 'POST' && error.path === '/service/tickets' && error.operation === 'createTicket'
    ? parseValidationDiagnostic(error.data, error.operation) : null;
  if (validation) return safeError('CONNECTWISE_VALIDATION_ERROR', 'ConnectWise rejected the ticket because one or more fields failed validation.', statusCode, validation);
  const bodyText = typeof error.data === 'string' ? error.data : JSON.stringify(error.data || {});
  if (statusCode === 401 || (statusCode === 400 && /invalid\s*token|not.?authenticated|authentication failed|invalid credentials/i.test(bodyText))) {
    return safeError('CONNECTWISE_AUTHENTICATION_FAILED', 'ConnectWise rejected the credentials. Check the PSA Company ID and API keys.', statusCode, makeDiagnostic(statusCode, 'authentication', error.operation));
  }
  if (statusCode === 403 || (statusCode === 400 && /unauthorized|not authorized|permission|security/i.test(bodyText))) {
    return safeError('CONNECTWISE_PERMISSION_DENIED', 'ConnectWise denied access. Check the API Member permissions and company eligibility.', statusCode, makeDiagnostic(statusCode, 'authorization', error.operation));
  }
  if (statusCode === 404) return safeError('CONNECTWISE_HTTP_ERROR', 'ConnectWise could not find the requested resource.', statusCode, makeDiagnostic(statusCode, 'http_error', error.operation));
  if (statusCode === 429) return safeError('CONNECTWISE_RATE_LIMITED', 'ConnectWise is temporarily limiting requests. Try again later.', statusCode, makeDiagnostic(statusCode, 'rate_limit', error.operation));
  if (statusCode >= 500) return safeError('CONNECTWISE_SERVICE_ERROR', 'ConnectWise is temporarily unavailable.', statusCode, makeDiagnostic(statusCode, 'http_5xx', error.operation));
  if (statusCode) return safeError('CONNECTWISE_HTTP_ERROR', 'The ConnectWise request failed.', statusCode, makeDiagnostic(statusCode, 'http_error', error.operation));
  return safeError('CONNECTWISE_NETWORK_ERROR', 'The ConnectWise service could not be reached. Check the server address and network connection.', undefined, makeDiagnostic(0, 'network', error.operation));
}

const SAFE_VALIDATION_CODES = new Set(['NotFound', 'MissingRequiredField', 'Security']);
const SAFE_VALIDATION_FIELDS = new Set(['board', 'status/id', 'type/id', 'summary', 'company/id']);
const SUSPICIOUS_VALIDATION_TEXT = /(?:secret|token|authorization|bearer|password|api.?key|cookie|ticket description|internal note|private.?key)/i;

function parseValidationDiagnostic(data, operation) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.code !== 'InvalidObject' || !Array.isArray(data.errors)) return null;
  const item = data.errors.find((row) => row && typeof row === 'object'
    && SAFE_VALIDATION_CODES.has(row.code) && SAFE_VALIDATION_FIELDS.has(row.field)
    && row.resource === 'ticket' && isSafeValidationMessage(row.message, row.code, row.field));
  if (!item) return null;
  return { ...makeDiagnostic(400, 'validation', operation), field: item.field, message: item.message.trim().slice(0, 180) };
}

function isSafeValidationMessage(value, code, field) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 180
    || /[\u0000-\u001f\u007f]/.test(value) || SUSPICIOUS_VALIDATION_TEXT.test(value)) return false;
  const message = value.trim();
  if (code === 'NotFound' && field === 'board') return message === 'Cannot find default team for board specified';
  if (code === 'NotFound' && field === 'status/id') return /^Service Status \d{1,12} not found for Service Board \d{1,12}$/i.test(message);
  if (code === 'NotFound' && field === 'type/id') return /^Service Type \d{1,12} not found for Service Board \d{1,12}$/i.test(message);
  if (code === 'MissingRequiredField' && field === 'summary') return /^The summary field is required\.?$/i.test(message);
  if (code === 'Security' && field === 'company/id') return /^This company is in a status that does not allow saving Service Ticket\.?$/i.test(message);
  return false;
}

function makeDiagnostic(statusCode, category, operation) {
  const safeOperation = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(String(operation || '')) ? String(operation) : 'providerRequest';
  return { providerId: 'connectwise-psa', category, ...(statusCode ? { statusCode } : {}), operation: safeOperation };
}

function safeError(code, message, statusCode, diagnostic) {
  return Object.assign(new Error(message), { code, ...(statusCode ? { statusCode } : {}), ...(diagnostic ? { diagnostic } : {}) });
}

module.exports = { API_PATH, API_VERSION, REGIONS, createConnectWiseApi, normalizeConnectWiseCustomServer, resolveConnectWiseBaseUrl, validateConnectWiseConnection };
