const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');
const { actions } = require('../index');

test('dashboard includes chains without runs and pages endpoints within a selected run', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
    for (const migration of ['001_create_chain_drafts.sql', '002_create_chain_runs.sql',
      '003_enable_chain_execution.sql', '004_create_endpoint_step_results.sql',
      '005_retry_failed_endpoints.sql', '006_delete_chains.sql']) {
      db.exec(readFileSync(join(__dirname, '../migrations', migration), 'utf8'));
    }
    const context = { db: {
      all: (query, params = []) => db.prepare(query).all(...params),
      get: (query, params = []) => db.prepare(query).get(...params)
    } };
    const addChain = db.prepare('INSERT INTO action1_automation_chaining_drafts (id, definition) VALUES (?, ?)');
    addChain.run('active', JSON.stringify({ name: 'Pilot', organizationName: 'Engineering', steps: [{}, {}] }));
    addChain.run('draft', JSON.stringify({ name: 'Draft only', organizationName: 'Engineering', steps: [{}, {}] }));
    const addRun = db.prepare(`INSERT INTO action1_automation_chaining_runs
      (id, chain_id, status, step_names, started_at) VALUES (?, ?, ?, ?, ?)`);
    addRun.run('prior', 'active', 'completed', '["Install","Verify"]', '2026-12-15 09:00:00');
    addRun.run('current', 'active', 'running', '["Install","Verify"]', '2026-12-16 09:00:00');
    const addEndpoint = db.prepare(`INSERT INTO action1_automation_chaining_run_endpoints
      (run_id, endpoint_id, endpoint_name, step_number, status) VALUES (?, ?, ?, ?, ?)`);
    for (let i = 1; i <= 27; i += 1) addEndpoint.run('current', String(i), 'Pilot-' + i, 2, 'success');
    addEndpoint.run('current', 'pending1', 'PC_01', 1, 'pending');
    addEndpoint.run('current', 'pending2', 'PC-01', 1, 'pending');
    addEndpoint.run('prior', 'pending1', 'PC_01', 2, 'success');

    const dashboard = await actions['get-dashboard'](context);
    assert.deepEqual(dashboard.chains.map(chain => [chain.id, chain.runCount, chain.lastRunId]),
      [['active', 2, 'current'], ['draft', 0, null]]);
    const runs = await actions['list-chain-runs'](context, { payload: { chainId: 'active' } });
    assert.deepEqual(runs.runs.map(run => [run.id, run.endpointCount]), [['current', 29], ['prior', 1]]);
    assert.deepEqual(await actions['list-chain-runs'](context, { payload: { chainId: 'draft' } }),
      { ok: true, total: 0, runs: [] });

    const results = payload => actions['get-run-endpoints'](context, { payload: {
      chainId: 'active', runId: 'current', ...payload
    } });
    const first = await results({ status: 'success' });
    const second = await results({ status: 'success', page: 2 });
    assert.equal(first.total, 27);
    assert.equal(first.endpoints.length, 25);
    assert.equal(second.endpoints.length, 2);
    assert.deepEqual(first.counts, { pending: 2, success: 27 });
    assert.deepEqual(first.run.stepNames, ['Install', 'Verify']);
    assert.deepEqual((await results({ status: 'pending', search: 'pc_' })).endpoints.map(endpoint => endpoint.name), ['PC_01']);
    assert.equal((await results({ chainId: 'draft' })).ok, false);

    const nameSort = { column: 'name', direction: 'desc' };
    const descending = await results({ status: 'success', sort: nameSort });
    const descendingPageTwo = await results({ status: 'success', page: 2, sort: nameSort });
    assert.deepEqual([...descending.endpoints, ...descendingPageTwo.endpoints].map(endpoint => endpoint.id),
      [...first.endpoints, ...second.endpoints].map(endpoint => endpoint.id).reverse());
    assert.equal((await results({ sort: { column: 'stepNumber', direction: 'asc' } })).endpoints[0].stepNumber, 1);
    assert.equal((await results({ sort: { column: 'status', direction: 'asc' } })).endpoints[0].status, 'pending');
    db.prepare('UPDATE action1_automation_chaining_run_endpoints SET updated_at = ? WHERE run_id = ? AND endpoint_id = ?')
      .run('2030-12-31 14:00:00', 'current', 'pending1');
    const updated = await results({ sort: { column: 'updatedAt', direction: 'desc' } });
    assert.equal(updated.endpoints[0].id, 'pending1');
    const fallback = await results({ status: 'success', sort: { column: 'name; DROP TABLE', direction: 'unknown' } });
    assert.deepEqual(fallback.endpoints, first.endpoints);
    const old = await actions['get-endpoint-history'](context, { payload: {
      chainId: 'active', runId: 'prior', endpointId: 'pending1'
    } });
    assert.deepEqual(old.steps.map(step => [step.status, step.hasDiagnostics]), [['unavailable', false], ['success', false]]);
    assert.deepEqual(old.steps.map(step => [step.transition, step.continueOn, step.delayMinutes]),
      [[true, null, null], [false, null, null]]);
  } finally {
    db.close();
  }
});
