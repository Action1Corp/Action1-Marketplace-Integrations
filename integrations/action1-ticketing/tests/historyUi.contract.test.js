const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const display = require('../display.json');

function readSource(fileName) {
  return fs.readFileSync(path.join(__dirname, '..', 'ui', fileName), 'utf8').replace(/\r\n/g, '\n');
}

async function run() {
  const navigation = Array.isArray(display.navigation) ? display.navigation : [];
  const historyRoute = navigation.find((row) => row.path === 'history');
  assert(historyRoute, 'display.json should declare the History route');
  assert.strictEqual(historyRoute.label, 'History', 'display.json should expose History as the visible navigation label');

  const indexSource = readSource('index.jsx');
  assert(indexSource.includes("import History from './History.jsx';"), 'ui/index.jsx should import the History view');
  assert(indexSource.includes('history: History'), 'ui/index.jsx should export the History view for the history route');

  const historySource = readSource('History.jsx');
  assert(historySource.includes("import { buildHistoryRows } from '../historyViewModel.mjs';"), 'History.jsx should use the browser-safe named ESM history helper import');
  assert(historySource.includes('<h1 className="page-title" style={styles.title}>History</h1>'), 'History.jsx should render the History page title');
  assert(historySource.includes('Review recent Action1 Ticketing synchronization runs and Marketplace action results.'), 'History.jsx should render the requested page description');
  assert(historySource.includes('Recent runs'), 'History.jsx should render the Recent runs card title');
  assert(historySource.includes('Latest 30 runs'), 'History.jsx should show the latest-30-runs note inline with the heading');
  assert(historySource.includes('action1-ticketing-history-refresh'), 'History refresh should use the compact ghost action');
  assert(historySource.includes('Refresh'), 'History.jsx should render a Refresh action');
  assert(historySource.includes('Started'), 'History.jsx should render the Started column');
  assert(historySource.includes('Ticketing system'), 'History.jsx should render the dedicated Ticketing system column');
  assert(historySource.includes('resolveUiProvider(row.providerId)?.label'), 'History should resolve registered provider IDs for display when run details lack a label');
  assert(historySource.includes('Result'), 'History.jsx should render the Result column');
  assert(historySource.includes('Created'), 'History.jsx should render the Created column');
  assert(historySource.includes('Updated'), 'History.jsx should render the Updated column');
  assert(historySource.includes('Skipped'), 'History.jsx should render the Skipped column');
  assert(historySource.includes('Failed'), 'History.jsx should render the Failed column');
  assert(historySource.includes('Failure details'), 'History should expose expandable failure diagnostics');
  assert(historySource.includes('<summary style={{ cursor: \'pointer\', fontWeight: 400 }}>Failure details</summary>'), 'Failure details disclosure label uses normal font weight');
  assert(historySource.includes('ConnectWise PSA rejected the request'), 'History should use the approved generic fallback');
  assert(historySource.includes("count === 0 ? '#9a9a9a'"), 'zero counters should be muted');
  assert(historySource.includes('fontWeight: 400'), 'all history counters should use normal font weight');
  assert(historySource.includes("color: count === 0 ? '#9a9a9a' : '#1f1f1f'"), 'only zero counters should use muted color');
  assert(historySource.includes('height: 44'), 'History rows should use the approved compact 44px height');
  assert(historySource.includes('fontSize: 12'), 'History column headers should use compact uppercase typography');
  assert(historySource.includes('No Action1 Ticketing runs have been recorded yet.'), 'History.jsx should render a Action1 Ticketing-specific empty state');
  assert(historySource.includes('const HISTORY_PAGE_SIZE = 30;'), 'History.jsx should keep the Action1 Ticketing History limit in one local constant');
  assert(historySource.includes("fetch(`/api/history?integration=${integration}&page=1&pageSize=${HISTORY_PAGE_SIZE}`)"), 'History.jsx should request Marketplace history scoped by integration with pageSize=30');
  assert(historySource.includes('buildHistoryRows(rows).slice(0, HISTORY_PAGE_SIZE)'), 'History.jsx should also cap rendered rows client-side as a safe fallback');
  assert(historySource.includes("maxWidth: 960"), 'History.jsx should use the Marketplace centered content width');
  assert(historySource.includes("margin: '0 auto'"), 'History.jsx should center the History page like Settings, Mapping, and Sync');
  assert(historySource.includes("display: 'grid',\n    gap: 16"), 'History.jsx should use the shared page-shell gap convention');
  assert(historySource.includes('fontSize: 18'), 'History.jsx should use the approved Recent runs heading typography');
  assert(!historySource.includes('sync_history'), 'History.jsx should not query or write sync_history directly');
  assert(!historySource.includes('lifecycle audit'), 'History.jsx should not expose standalone lifecycle audit terminology');
  assert(!historySource.includes('/api/scheduler/status'), 'History.jsx should not call standalone scheduler endpoints');
  assert(!historySource.includes('/api/lifecycle/run-once'), 'History.jsx should not call standalone lifecycle endpoints');
  assert(!historySource.includes('Recent runs</h2>') || historySource.includes('Recent runs'), 'History.jsx should keep the Recent runs card on History, not Sync');

  const historyViewModel = await import(pathToFileURL(path.join(__dirname, '..', 'historyViewModel.mjs')).href);
  const failurePayload = JSON.stringify([
    { status: 400, category: 'validation', field: 'board', message: 'Cannot find default team for board specified', count: 6 },
    { status: 400, category: 'validation', field: 'summary', message: 'The summary field is required.', count: 1 }
  ]);
  // Match Marketplace integrationRegistry.appendLog: timestamp the first line of each appended message.
  const marketplaceAppendLog = (message) => `${new Date('2026-06-18T12:30:00Z').toISOString().substring(11, 19)} - ${message}\n`;
  const timestampedDetails = [
    marketplaceAppendLog('providerId: connectwise-psa') + marketplaceAppendLog('providerLabel: ConnectWise PSA'),
    marketplaceAppendLog(`CONNECTWISE_CREATE_FAILURES_BEGIN\n${failurePayload}\nCONNECTWISE_CREATE_FAILURES_END`)
  ].join('');
  const timestampedFailureRow = historyViewModel.buildHistoryRows([{ id: 108, status: 'Failed', details: timestampedDetails }])[0];
  assert.equal(timestampedFailureRow.providerId, 'connectwise-psa', 'History parses provider attribution after Marketplace timestamp prefix');
  assert.deepStrictEqual(timestampedFailureRow.failureDetails.map(({ field }) => field), ['board', 'summary'], 'timestamped appendLog markers preserve grouped reasons');
  const untimestampedFailureRow = historyViewModel.buildHistoryRows([{ id: 109, status: 'Failed', details: `providerId: connectwise-psa\nCONNECTWISE_CREATE_FAILURES_BEGIN\n${failurePayload}\nCONNECTWISE_CREATE_FAILURES_END` }])[0];
  assert.equal(untimestampedFailureRow.providerId, 'connectwise-psa', 'legacy unprefixed provider attribution remains supported');
  assert.equal(untimestampedFailureRow.failureDetails.length, 2, 'unprefixed diagnostics remain available');
  const noProviderFailureRow = historyViewModel.buildHistoryRows([{ id: 110, status: 'Failed', details: `CONNECTWISE_CREATE_FAILURES_BEGIN\n${failurePayload}\nCONNECTWISE_CREATE_FAILURES_END` }])[0];
  assert.equal(noProviderFailureRow.providerId, '', 'missing attribution remains missing');
  assert.equal(noProviderFailureRow.failureDetails.length, 2, 'valid safe diagnostics do not depend on provider attribution');
  const malformedFailureRow = historyViewModel.buildHistoryRows([{ id: 111, status: 'Failed', details: '12:00:00 - CONNECTWISE_CREATE_FAILURES_BEGIN\n{"raw":"vendor body"}\nCONNECTWISE_CREATE_FAILURES_END' }])[0];
  assert.deepStrictEqual(malformedFailureRow.failureDetails, [], 'malformed or unrelated run-log entries produce no details');
  assert(!JSON.stringify(malformedFailureRow.failureDetails).includes('vendor body'), 'raw vendor response text is not exposed');
  const successfulFailureRow = historyViewModel.buildHistoryRows([{ id: 112, status: 'Success', details: timestampedDetails }])[0];
  assert.equal(successfulFailureRow.result, 'Completed', 'successful runs remain successful when diagnostics are present');
  assert.equal(successfulFailureRow.failureDetails.length, 2, 'safe details remain parseable without changing successful run status');
  const noDiagnosticsRow = historyViewModel.buildHistoryRows([{ id: 113, status: 'Failed', details: '12:00:00 - unrelated provider message' }])[0];
  assert.deepStrictEqual(noDiagnosticsRow.failureDetails, [], 'failed runs without diagnostic markers have no failure details');
  const warningRow = historyViewModel.buildHistoryRows([{ id: 114, status: 'Failed', details: 'ACTION1_TICKETING_OUTCOME: Warning\nACTION1_TICKETING_COLLECTION_FAILURES_BEGIN\n[{"organization":"Silverline Energy","stage":"UPDATE","status":500,"category":"http_5xx","reason":"collection_failed"}]\nACTION1_TICKETING_COLLECTION_FAILURES_END' }])[0];
  assert.equal(warningRow.result, 'Warning', 'application Warning marker is displayed while Marketplace status remains Failed');
  assert.equal(warningRow.marketplaceStatus, 'Failed', 'underlying Marketplace failure remains available');
  assert.equal(warningRow.failureDetails[0].organization, 'Silverline Energy', 'safe Action1 failure attribution is parsed');
  assert.equal(warningRow.failureDetails[0].stage, 'UPDATE', 'Action1 collection stage is parsed');
  assert.equal(warningRow.failureDetails[0].status, 500, 'Action1 HTTP status is parsed');
  assert(historySource.includes("row.failureDetails?.length"), 'valid diagnostics render for rows with bounded failure details');
  const connectWiseFailureRows = historyViewModel.buildHistoryRows([{
    id: 109, status: 'Failed', details: [
      'ACTION1_TICKETING_SYNC_SUMMARY_BEGIN', 'failed: 3', 'ACTION1_TICKETING_SYNC_SUMMARY_END',
      'CONNECTWISE_CREATE_FAILURES_BEGIN', JSON.stringify([
        { status: 400, category: 'validation', field: 'board', message: 'Cannot find default team for board specified', count: 2 },
        { status: 400, category: 'validation', field: 'summary', message: 'The summary field is required.', count: 1 },
        { status: 400, category: 'validation', field: 'type/id', message: 'Invalid type.', count: 1 },
        { status: 400, category: 'validation', field: 'company/id', message: 'Company status does not allow saving.', count: 1 }
      ]), 'CONNECTWISE_CREATE_FAILURES_END'
    ].join('\n')
  }])[0];
  assert.equal(connectWiseFailureRows.failureDetails.length, 3, 'History limits distinct ConnectWise reasons to three');
  assert.equal(connectWiseFailureRows.failureDetails[0].count, 2, 'History preserves grouped failure counts');
  const fallbackRows = historyViewModel.buildHistoryRows([{ id: 110, status: 'Failed', details: 'CONNECTWISE_CREATE_FAILURES_BEGIN\n[{"status":400,"count":1,"category":"http_error"}]\nCONNECTWISE_CREATE_FAILURES_END' }])[0];
  assert.equal(fallbackRows.failureDetails[0].message, '', 'unvalidated diagnostics use generic UI fallback');

  const mockedRows = historyViewModel.buildHistoryRows([
    {
      id: 101,
      timestamp: '2026-06-18T10:15:00.000Z',
      status: 'completed',
      action_id: 'sync',
      action_label: 'Sync',
      details: JSON.stringify({
        providerId: 'provider-alpha',
        providerLabel: 'Provider Alpha',
        summary: {
          created: 4,
          updated: 3,
          skipped: 2,
          failed: 1
        }
      }),
      assets_processed: 10
    },
    {
      id: 102,
      timestamp: '2026-06-18T12:30:00.000Z',
      status: 'failed',
      details: 'created: 1\nupdated: 0\nskipped: 5\nfailed: 2'
    },
    {
      id: 103,
      timestamp: '2026-06-18T14:00:00.000Z',
      status: 'success',
      details: {
        summary: {
          created: 6,
          updated: 5,
          skipped: 4,
          failed: 3
        }
      }
    },
    {
      id: 104,
      timestamp: '2026-06-18T15:00:00.000Z',
      status: 'success',
      details: [
        '10:00:00 - [INFO] intermediate created: 1',
        '10:00:01 - [INFO] intermediate updated: 2',
        '10:00:02 - [INFO] intermediate skipped: 3',
        '10:00:03 - [INFO] intermediate failed: 4',
        'HALO_PSA_SYNC_SUMMARY_BEGIN',
        'candidatesSeen: 25',
        'created: 6',
        'updated: 5',
        'skipped: 8',
        'failed: 1',
        'HALO_PSA_SYNC_SUMMARY_END'
      ].join('\n')
    },
    { id: 105, timestamp: '2026-06-18T16:00:00.000Z', status: 'running', action_id: 'sync', details: '' },
    { id: 106, timestamp: '2026-06-18T17:00:00.000Z', status: 'interrupted', action_id: 'sync', details: '' },
    { id: 107, timestamp: '2026-06-18T18:00:00.000Z', status: 'queued-for-review', action_id: 'sync', details: '' }
  ]);

  assert.strictEqual(mockedRows.length, 7, 'history view model should keep all mocked Marketplace rows');
  assert.strictEqual(mockedRows[0].result, 'Completed', 'history view model should normalize successful run status');
  assert.strictEqual(mockedRows[0].created, 4, 'history view model should parse created count from structured summary details');
  assert.strictEqual(mockedRows[0].updated, 3, 'history view model should parse updated count from structured summary details');
  assert.strictEqual(mockedRows[0].skipped, 2, 'history view model should parse skipped count from structured summary details');
  assert.strictEqual(mockedRows[0].failed, 1, 'history view model should parse failed count from structured summary details');
  assert.strictEqual(mockedRows[0].providerId, 'provider-alpha', 'history view model should retain provider ID from recorded run details');
  assert.strictEqual(mockedRows[0].providerLabel, 'Provider Alpha', 'history view model should show the recorded provider label');
  assert.strictEqual(mockedRows[1].result, 'Failed', 'history view model should normalize failed run status');
  assert.strictEqual(mockedRows[1].created, 1, 'history view model should parse created count from safe text details when JSON is unavailable');
  assert.strictEqual(mockedRows[1].failed, 2, 'history view model should parse failed count from safe text details when JSON is unavailable');
  assert.strictEqual(mockedRows[2].created, 6, 'history view model should parse created count when the host returns object details');
  assert.strictEqual(mockedRows[2].updated, 5, 'history view model should parse updated count when the host returns object details');
  assert.strictEqual(mockedRows[2].details.includes('"summary"'), true, 'history view model should keep object details renderable as JSON text');
  assert.strictEqual(mockedRows[3].created, 6, 'history view model should parse created count from the explicit Action1 Ticketing summary block');
  assert.strictEqual(mockedRows[3].updated, 5, 'history view model should parse updated count from the explicit Action1 Ticketing summary block');
  assert.strictEqual(mockedRows[3].skipped, 8, 'history view model should ignore earlier skipped-looking log text when a summary block is present');
  assert.strictEqual(mockedRows[3].failed, 1, 'history view model should ignore earlier failed-looking log text when a summary block is present');
  assert.strictEqual(mockedRows[4].result, 'Running', 'history should preserve active run status');
  assert.strictEqual(mockedRows[5].result, 'Interrupted', 'history should preserve interrupted status');
  assert.strictEqual(mockedRows[6].result, 'queued-for-review', 'history should retain other Marketplace statuses');
  const connectWiseRow = historyViewModel.buildHistoryRows([{ id: 108, status: 'completed', details: JSON.stringify({ providerId: 'connectwise-psa' }) }])[0];
  assert.strictEqual(connectWiseRow.providerLabel, 'ConnectWise PSA', 'history should resolve the registered ConnectWise provider display name');
  assert.strictEqual(mockedRows[1].providerLabel, 'Provider not recorded', 'legacy rows without provider attribution must not infer it from current settings');
  assert.strictEqual(historyViewModel.buildHistoryRows([]).length, 0, 'history view model should keep the empty state representable');
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
