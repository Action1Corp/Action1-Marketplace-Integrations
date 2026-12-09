const test = require('node:test');
const assert = require('node:assert/strict');
const { listOrganizations } = require('../organizations');

function fixture(read) {
  const calls = [];
  return {
    calls,
    context: {
      action1: { getCredentials: async () => ({ apiKey: 'test-client', apiSecret: 'test-secret', baseUrl: 'https://app.action1.com/api/3.0' }) },
      http: { get: async (url, options) => { calls.push({ url, options }); return { data: await read(url, options) }; } }
    },
    deps: { fetch: async () => Response.json({ access_token: 'test-access-token' }) }
  };
}

test('organization discovery uses authorized API results, deduplicates and does not read audits unnecessarily', async () => {
  const f = fixture(async () => ({ items: [{ id: 'b', name: 'Beta' }, { id: 'a', name: 'Alpha' }, { id: 'a', name: 'Alpha' }] }));
  const result = await listOrganizations(f.context, {}, f.deps);
  assert.equal(result.ok, true); assert.equal(result.partial, false);
  assert.deepEqual(result.organizations, [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }]);
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0].options.maxRedirects, 0);
});

test('organization discovery follows supported offset pagination', async () => {
  const f = fixture(async (url, options) => ({ items: options.params.from === 0 ? Array.from({ length: 1000 }, (_, i) => ({ id: String(i), name: String(i) })) : [{ id: 'last', name: 'Last' }] }));
  const result = await listOrganizations(f.context, {}, f.deps);
  assert.equal(result.organizations.length, 1001); assert.equal(result.partial, false);
  assert.deepEqual(f.calls.map(x => x.options.params.from), [0, 1000]);
});

for (const denied of [false, true]) test(`audit-only credentials populate observed organizations after ${denied ? '403' : 'empty organization list'}`, async () => {
  const f = fixture(async url => {
    if (url.endsWith('/organizations')) { if (denied) throw { response: { status: 403 } }; return { items: [] }; }
    return { items: [{ org_id: 'org-a', org_name: 'My Organization' }, { org_id: 'org-a', org_name: 'My Organization' }, { org_id: '' }, { org_id: '00000000-0000-0000-0000-000000000000', org_name: 'Entire enterprise' }] };
  });
  const result = await listOrganizations(f.context, {}, f.deps);
  assert.equal(result.ok, true); assert.equal(result.source, 'audit'); assert.equal(result.partial, true);
  assert.equal(result.organizations.length, 2); assert.match(result.message, /may be incomplete/);
});

test('service errors are not presented as an empty authorized list or leaked to users', async () => {
  const f = fixture(async () => { const e = new Error('test-secret test-access-token'); e.response = { status: 500 }; throw e; });
  const result = await listOrganizations(f.context, {}, f.deps);
  assert.equal(result.ok, false); assert.equal(f.calls.length, 1);
  assert.ok(!result.message.includes('test-secret')); assert.ok(!result.message.includes('test-access-token'));
});

test('saved selections survive a missing, partial or changed organization list', async () => {
  const { selectedOrganizationIds, organizationOptions } = await import('../ui/organizationOptions.mjs');
  const selected = selectedOrganizationIds('org-a, org-missing, org-a');
  assert.deepEqual(selected, ['org-a', 'org-missing']);
  const choices = organizationOptions([{ id: 'org-a', name: 'Known' }], selected);
  assert.deepEqual(choices.map(x => x.id), selected); assert.equal(choices[1].name, 'Saved selection');
  assert.deepEqual(organizationOptions([], selected).map(x => x.id), selected);
  assert.deepEqual(selectedOrganizationIds(''), []);
});
