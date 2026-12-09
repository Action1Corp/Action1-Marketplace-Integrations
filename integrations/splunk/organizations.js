const { authenticate } = require('./transport');

function rowsOf(data, keys) {
  if (Array.isArray(data)) return data;
  for (const key of keys) if (Array.isArray(data?.[key])) return data[key];
  throw new Error('Unexpected organization response.');
}

function choices(rows, audit = false) {
  const found = new Map();
  for (const row of rows) {
    const id = String((audit ? row.org_id : row.id ?? row.organization_id) || '').trim();
    if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) continue;
    const name = String((audit ? row.org_name : row.name ?? row.organization_name) || id);
    found.set(id, { id, name });
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

async function listOrganizations(context, request = {}, deps = {}) {
  try {
    const auth = await authenticate(await context.action1.getCredentials(), deps);
    const read = async (path, params) => (await context.http.get(auth.base + path, {
      params, headers: { Authorization: `Bearer ${auth.token}` }, timeout: 10000, maxRedirects: 0
    })).data;
    const organizations = [];
    let incomplete = false;
    try {
      for (let page = 0; page < 10; page++) {
        const data = await read('/organizations', { limit: 1000, from: page * 1000 });
        const rows = rowsOf(data, ['items', 'organizations', 'data']);
        organizations.push(...rows);
        if (rows.length < 1000 || (Number(data.total_items) > 0 && (page + 1) * 1000 >= Number(data.total_items))) break;
        incomplete = page === 9;
      }
    } catch (error) {
      if (error.response?.status !== 403) throw error;
      incomplete = organizations.length > 0;
    }
    if (organizations.length) return {
      ok: true, organizations: choices(organizations), source: 'organizations', partial: incomplete,
      message: incomplete ? 'Only part of the organization list could be loaded.' : ''
    };
    const data = await read('/audit/events', { sortby: '-id', limit: 1000 });
    return {
      ok: true, organizations: choices(rowsOf(data, ['items']), true), source: 'audit', partial: true,
      message: 'An organization list is not available with these credentials. Showing organizations found in recent audit activity; this list may be incomplete.'
    };
  } catch {
    return { ok: false, organizations: [], message: 'Unable to load organizations. Check your Action1 credentials and retry. Existing selections have been kept.' };
  }
}

module.exports = { listOrganizations };
