const assert = require('assert');
const {
  createConnectWiseApi,
  resolveConnectWiseBaseUrl,
  validateConnectWiseConnection
} = require('../providers/connectwiseApi');

function response(status, data, headers = {}) {
  return { status, data, headers };
}

async function run() {
  const baseConnection = { CompanyId: 'tenant', PublicApiKey: 'public', PrivateApiKey: 'private', ApiRegion: 'NA' };
  assert.strictEqual(resolveConnectWiseBaseUrl(baseConnection), 'https://api-na.myconnectwise.net/v4_6_release/apis/3.0');
  assert.strictEqual(resolveConnectWiseBaseUrl({ ...baseConnection, ApiRegion: 'EU' }), 'https://api-eu.myconnectwise.net/v4_6_release/apis/3.0');
  assert.strictEqual(resolveConnectWiseBaseUrl({ ...baseConnection, ApiRegion: 'AU' }), 'https://api-au.myconnectwise.net/v4_6_release/apis/3.0');
  assert.strictEqual(resolveConnectWiseBaseUrl({ ...baseConnection, ApiRegion: 'CUSTOM', CustomServer: 'api-staging.connectwisedev.com' }), 'https://api-staging.connectwisedev.com/v4_6_release/apis/3.0');
  assert.strictEqual(resolveConnectWiseBaseUrl({ ...baseConnection, ApiRegion: 'CUSTOM', CustomServer: '  api-staging.connectwisedev.com  ' }), 'https://api-staging.connectwisedev.com/v4_6_release/apis/3.0');
  assert.strictEqual(resolveConnectWiseBaseUrl({ ...baseConnection, ApiRegion: 'CUSTOM', CustomServer: 'https://psa.example.test' }), 'https://psa.example.test/v4_6_release/apis/3.0');
  for (const CustomServer of [
    'HTTP://psa.example.test', 'http://psa.example.test', 'https://user:pass@psa.example.test',
    'https://psa.example.test/path', 'https://psa.example.test/?q=x',
    'https://psa.example.test/#frag', 'https://127.0.0.1'
  ]) {
    assert.throws(() => resolveConnectWiseBaseUrl({ ...baseConnection, ApiRegion: 'CUSTOM', CustomServer }), /server|url|invalid/i);
  }
  assert.strictEqual(validateConnectWiseConnection(baseConnection).ok, true);
  assert.strictEqual(validateConnectWiseConnection({ ...baseConnection, ApiRegion: 'CUSTOM' }).ok, false);

  const calls = [];
  const api = createConnectWiseApi({ clientId: 'synthetic-action1-client-id' });
  const transport = async (options) => {
    calls.push(options);
    return response(200, { ok: true });
  };
  const result = await api.request({
    transport, connection: baseConnection, path: '/service/boards',
    query: { conditions: "name='A & B'", pageSize: 1 }
  });
  assert.deepStrictEqual(result, { statusCode: 200, headers: {}, data: { ok: true } });
  assert.strictEqual(calls.length, 1);
  assert(calls[0].url.includes('conditions=name%3D%27A+%26+B%27'));
  assert.strictEqual(calls[0].method, 'GET');
  assert.strictEqual(calls[0].timeoutMs, 15000);
  assert.strictEqual(calls[0].maxAttempts, 3);
  assert.strictEqual(calls[0].headers.Authorization, `Basic ${Buffer.from('tenant+public:private').toString('base64')}`);
  assert.strictEqual(calls[0].headers.clientId, 'synthetic-action1-client-id');
  assert.strictEqual(calls[0].headers.Accept, 'application/vnd.connectwise.com+json; version=2026.11');
  assert(!JSON.stringify(result).includes('private'));
  assert(!JSON.stringify(result).includes('synthetic-action1-client-id'));

  let objectRequest;
  const objectTransport = { async request(options) { objectRequest = options; return { statusCode: 200, payload: [], responseHeaders: { etag: 'x' } }; } };
  const objectResult = await api.request({ transport: objectTransport, connection: baseConnection, path: '/company/companies' });
  assert.strictEqual(objectRequest.method, 'GET');
  assert.deepStrictEqual(objectResult, { statusCode: 200, headers: { etag: 'x' }, data: [] });

  const bodyApi = createConnectWiseApi({ clientId: 'synthetic-action1-client-id' });
  let bodyRequest;
  const bodyTransport = async (options) => { bodyRequest = options; return { status: 200, body: { accepted: true } }; };
  await bodyApi.request({ transport: bodyTransport, connection: baseConnection, method: 'POST', path: '/sample', body: { x: 1 } });
  assert.deepStrictEqual(bodyRequest.data, { x: 1 }, 'Marketplace request body is forwarded under data');
  assert.strictEqual(Object.prototype.hasOwnProperty.call(bodyRequest, 'body'), false);

  await assert.rejects(() => api.request({
    transport: async () => response(400, 'Invalid Token'), connection: baseConnection, path: '/system/info'
  }), (error) => error.code === 'CONNECTWISE_AUTHENTICATION_FAILED' && error.statusCode === 400);
  await assert.rejects(() => api.request({
    transport: async () => response(401, { message: 'authentication required' }), connection: baseConnection, path: '/system/info'
  }), (error) => error.code === 'CONNECTWISE_AUTHENTICATION_FAILED' && error.statusCode === 401);
  await assert.rejects(() => api.request({
    transport: async () => response(403, { message: 'not permitted' }), connection: baseConnection, path: '/service/boards'
  }), (error) => error.code === 'CONNECTWISE_PERMISSION_DENIED');
  await assert.rejects(() => api.request({
    transport: async () => response(400, { errors: [{ code: 'Unauthorized', message: 'synthetic private value' }] }),
    connection: baseConnection, path: '/service/boards'
  }), (error) => error.code === 'CONNECTWISE_PERMISSION_DENIED' && !error.message.includes('synthetic private value'));

  const validationResponse = {
    code: 'InvalidObject', message: 'ticket object is invalid', errors: [
      { code: 'NotFound', message: 'Cannot find default team for board specified', resource: 'ticket', field: 'board' }
    ]
  };
  await assert.rejects(() => api.request({
    transport: async () => response(400, validationResponse), connection: baseConnection,
    path: '/service/tickets', method: 'POST', purpose: 'createTicket'
  }), (error) => error.code === 'CONNECTWISE_VALIDATION_ERROR'
    && error.statusCode === 400
    && error.diagnostic?.field === 'board'
    && error.diagnostic?.message === 'Cannot find default team for board specified'
    && !JSON.stringify(error).includes('InvalidObject'));
  for (const unsafe of [
    { ...validationResponse, errors: [{ code: 'NotFound', message: 'token=private-value', resource: 'ticket', field: 'board' }] },
    { ...validationResponse, errors: [{ code: 'NotFound', message: 'Ticket description: DO NOT DISPLAY this content', resource: 'ticket', field: 'board' }] },
    { ...validationResponse, errors: [{ code: 'NotFound', message: 'x'.repeat(181), resource: 'ticket', field: 'board' }] },
    { ...validationResponse, errors: [{ code: 'NotFound', message: 'bad\nmessage', resource: 'ticket', field: 'board' }] },
    { ...validationResponse, errors: [{ code: 'NotFound', message: 'unknown field', resource: 'ticket', field: 'team/id' }] },
    { ...validationResponse, errors: [{ code: 'Unauthorized', message: 'denied', resource: 'ticket', field: 'board' }] }
  ]) {
    await assert.rejects(() => api.request({
      transport: async () => response(400, unsafe), connection: baseConnection,
      path: '/service/tickets', method: 'POST'
    }), (error) => error.code !== 'CONNECTWISE_VALIDATION_ERROR' || !error.diagnostic?.message);
  }
  await assert.rejects(() => api.request({
    transport: async () => response(400, { code: 'InvalidObject', errors: [{ code: 'MissingRequiredField', message: 'The summary field is required.', resource: 'ticket', field: 'summary' }] }),
    connection: baseConnection, path: '/service/tickets', method: 'POST', purpose: 'createTicket'
  }), (error) => error.diagnostic?.field === 'summary');
  await assert.rejects(() => api.request({
    transport: async () => response(400, { code: 'InvalidObject', errors: [{ code: 'Security', message: 'This company is in a status that does not allow saving Service Ticket.', resource: 'ticket', field: 'company/id' }] }),
    connection: baseConnection, path: '/service/tickets', method: 'POST', purpose: 'createTicket'
  }), (error) => error.diagnostic?.field === 'company/id');
  await assert.rejects(() => api.request({
    transport: async () => response(400, { code: 'InvalidObject', errors: [{ code: 'NotFound', message: 'Service Type 99999 not found for Service Board 1', resource: 'ticket', field: 'type/id' }] }),
    connection: baseConnection, path: '/service/tickets', method: 'POST', purpose: 'createTicket'
  }), (error) => error.diagnostic?.field === 'type/id');
  const multiError = { code: 'InvalidObject', errors: [
    { code: 'InvalidObject', message: 'unsupported', resource: 'ticket', field: 'team/id' },
    { code: 'NotFound', message: 'Service Status 99999 not found for Service Board 1', resource: 'ticket', field: 'status/id' }
  ] };
  await assert.rejects(() => api.request({ transport: async () => response(400, multiError), connection: baseConnection, path: '/service/tickets', method: 'POST', purpose: 'createTicket' }),
    (error) => error.diagnostic?.field === 'status/id' && error.diagnostic.message.length <= 180);
  for (const body of [null, {}, { code: 'InvalidObject' }, { code: 'InvalidObject', errors: [{ code: 'UnknownCode', message: 'unsafe', resource: 'ticket', field: 'summary' }] }, 'not-json']) {
    await assert.rejects(() => api.request({ transport: async () => response(400, body), connection: baseConnection, path: '/service/tickets', method: 'POST' }),
      (error) => error.code === 'CONNECTWISE_HTTP_ERROR' && !error.diagnostic?.message);
  }
  await assert.rejects(() => api.request({
    transport: async () => ({ status: 400, headers: { 'content-type': 'application/json' }, data: '{ malformed' }),
    connection: baseConnection, path: '/service/tickets', method: 'POST', purpose: 'createTicket'
  }), (error) => error.code === 'CONNECTWISE_HTTP_ERROR' && !error.diagnostic?.message);
  for (const [status, code, category] of [[401, 'CONNECTWISE_AUTHENTICATION_FAILED', 'authentication'], [403, 'CONNECTWISE_PERMISSION_DENIED', 'authorization'], [429, 'CONNECTWISE_RATE_LIMITED', 'rate_limit'], [500, 'CONNECTWISE_SERVICE_ERROR', 'http_5xx']]) {
    await assert.rejects(() => api.request({ transport: async () => response(status, {}), connection: baseConnection, path: '/service/tickets', method: 'POST' }),
      (error) => error.code === code && error.diagnostic?.category === category && error.diagnostic?.statusCode === status);
  }
  await assert.rejects(() => api.request({ transport: async () => { throw Object.assign(new Error('raw failure'), { code: 'ECONNRESET' }); }, connection: baseConnection, path: '/service/tickets', method: 'POST', purpose: 'createTicket' }),
    (error) => error.diagnostic?.category === 'network' && error.diagnostic?.statusCode === undefined && error.diagnostic?.operation === 'createTicket' && !error.message.includes('raw failure'));
  await assert.rejects(() => api.request({
    transport: async () => { throw Object.assign(new Error('host wrapper'), { response: { statusCode: 403, payload: 'Permission denied', responseHeaders: { 'content-type': 'text/plain' } } }); },
    connection: baseConnection, path: '/company/companies'
  }), (error) => error.code === 'CONNECTWISE_PERMISSION_DENIED' && error.statusCode === 403);
  await assert.rejects(() => api.request({
    transport: async () => { throw Object.assign(new Error('synthetic-network-secret'), { code: 'ETIMEDOUT' }); },
    connection: baseConnection, path: '/system/info'
  }), (error) => error.code === 'CONNECTWISE_NETWORK_ERROR' && !error.message.includes('synthetic-network-secret'));

  const logEntries = [];
  await api.request({
    transport: async () => response(200, { version: 'synthetic' }), connection: baseConnection, path: '/system/info',
    logger: { info: (...args) => logEntries.push(args), warn: (...args) => logEntries.push(args) }, connectionTest: true
  });
  const serializedLogs = JSON.stringify(logEntries);
  assert(serializedLogs.includes('"route":"/system/info"'), 'diagnostics use a sanitized route template rather than the full URL');
  assert(!serializedLogs.includes('private') && !serializedLogs.includes('synthetic-action1-client-id'));

  console.log('ConnectWise API contract tests passed.');
}

run().catch((error) => { console.error(error); process.exit(1); });
