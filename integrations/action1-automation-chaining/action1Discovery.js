const { setTimeout: delay } = require('node:timers/promises');

const authenticationMessage = 'Unable to authenticate with Action1. Check the Marketplace Action1 connection.';

function isTransientAuthenticationError(error) {
  return error.response
    ? [502, 503, 504].includes(error.response.status)
    : ['ECONNABORTED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN'].includes(error.code);
}

async function createDiscovery(context, connection) {
  const { apiKey, apiSecret, baseUrl } = connection ?? await context.action1.getCredentials();
  if (!apiKey || !apiSecret || !baseUrl) {
    throw new Error('Configure the Action1 connection in Marketplace Settings.');
  }
  const base = baseUrl.replace(/\/+$/, '');
  const credentials = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: apiKey,
    client_secret: apiSecret
  });
  const requestToken = () => context.http.post(base + '/oauth2/token', credentials, {
    timeout: 15000,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
  });
  let response;
  try {
    response = await requestToken();
  } catch (error) {
    if (!isTransientAuthenticationError(error)) throw new Error(authenticationMessage);
    await delay(500);
    response = await requestToken().catch(() => { throw new Error(authenticationMessage); });
  }
  const token = response.data?.access_token;
  if (!token) throw new Error('Action1 did not return an access token.');

  const options = { headers: { Authorization: 'Bearer ' + token }, timeout: 15000 };
  const get = async path => (await context.http.get(base + path, options)).data;
  const post = async (path, data) => (await context.http.post(base + path, data, { ...options, maxRedirects: 0 })).data;

  async function readRows(path, label) {
    const rows = [];
    const limit = 500;
    let previousPage;
    for (let offset = 0; ; ) {
      let data;
      try {
        data = await get(path + (path.includes('?') ? '&' : '?') + 'limit=' + limit + '&from=' + offset);
      } catch {
        throw new Error('Unable to load Action1 ' + label + '. Check access and try again.');
      }
      const items = Array.isArray(data) ? data : data?.items ?? data?.organizations;
      if (!Array.isArray(items)) throw new Error('Action1 returned an unexpected ' + label + ' response.');
      rows.push(...items);
      offset += items.length;
      const total = data?.total_items == null ? NaN : Number(data.total_items);
      if (!items.length || (Number.isFinite(total) ? offset >= total : items.length < limit && !data?.next_page)) break;
      const signature = JSON.stringify(items.map(row => row.id ?? row.endpoint_id ?? row.org_id));
      if (signature === previousPage) throw new Error('Action1 did not advance to the next page of ' + label + '.');
      previousPage = signature;
    }
    return rows;
  }

  async function list(path, label, normalize = row => ({ id: row.id, name: row.name || row.display_name })) {
    const rows = new Map();
    for (const row of await readRows(path, label)) {
      const { id, name } = normalize(row);
      if (typeof id === 'string' && typeof name === 'string' && name.trim()) rows.set(id, { id, name });
    }
    return [...rows.values()].sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
  }

  return { list, readRows, get, post };
}

module.exports = { authenticationMessage, createDiscovery };
