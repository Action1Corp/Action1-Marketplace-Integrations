'use strict';

const assert = require('assert');
const { buildAction1EndpointUrl, buildAction1UpdatesConsoleUrl, buildAction1VulnerabilityConsoleUrl, buildAction1VulnerabilityListUrl, buildAction1AutomationHistoryUrl } = require('../lifecycle/action1ConsoleUrls');

function run() {
  const baseUrl = 'https://app.na-2.action1.com/api/3.0/';
  const filter = 'Security Patch & Tools + 100% – café';

  const updatesUrl = new URL(buildAction1UpdatesConsoleUrl(baseUrl, 'org-1', filter));
  assert.strictEqual(updatesUrl.origin, 'https://app.na-2.action1.com');
  assert.strictEqual(updatesUrl.pathname, '/console/updates');
  assert.strictEqual(updatesUrl.searchParams.get('org'), 'org-1');
  assert.strictEqual(updatesUrl.searchParams.get('filter'), filter, 'URLSearchParams returns the original update filter after one parse');
  assert.strictEqual(updatesUrl.searchParams.get('limit'), '200');
  assert.strictEqual(updatesUrl.searchParams.get('only_latest'), 'yes');
  assert.strictEqual(updatesUrl.searchParams.get('update_type'), 'Regular Updates,Critical - Non-Security,Definition Updates,Feature Updates,Security Updates,Service Packs,Tools,Update Rollups,Upgrades,Unknown');

  const endpointUrl = new URL(buildAction1EndpointUrl(baseUrl, 'org-1', 'endpoint-1', filter));
  assert.strictEqual(endpointUrl.origin, 'https://app.na-2.action1.com');
  assert.strictEqual(endpointUrl.pathname, '/console/endpoints');
  assert.strictEqual(endpointUrl.searchParams.get('org'), 'org-1');
  assert.strictEqual(endpointUrl.searchParams.get('filter'), filter, 'endpoint Console filter remains correctly encoded');
  assert.strictEqual(endpointUrl.searchParams.get('limit'), '20');

  const vulnerabilityUrl = new URL(buildAction1VulnerabilityConsoleUrl(baseUrl, 'org/1', 'CVE-2026-1234'));
  assert.strictEqual(vulnerabilityUrl.origin, 'https://app.na-2.action1.com');
  assert.strictEqual(vulnerabilityUrl.pathname, '/console/vulnerabilities/CVE-2026-1234/affected_endpoints');
  assert.strictEqual(vulnerabilityUrl.searchParams.get('org'), 'org/1');

  const vulnerabilityListUrl = new URL(buildAction1VulnerabilityListUrl(baseUrl, 'org/1', 'CVE-2026-110161'));
  assert.strictEqual(vulnerabilityListUrl.origin, 'https://app.na-2.action1.com');
  assert.strictEqual(vulnerabilityListUrl.pathname, '/console/vulnerabilities');
  assert.strictEqual(vulnerabilityListUrl.searchParams.get('limit'), '200');
  assert.strictEqual(vulnerabilityListUrl.searchParams.get('from'), '0');
  assert.strictEqual(vulnerabilityListUrl.searchParams.get('sortby'), '-cve_id');
  assert.strictEqual(vulnerabilityListUrl.searchParams.get('org'), 'org/1');
  assert.strictEqual(vulnerabilityListUrl.searchParams.get('filter'), 'CVE-2026-110161');

  const encodedVulnerabilityListUrl = new URL(buildAction1VulnerabilityListUrl(baseUrl, 'org/a&b', 'CVE 2026/110161'));
  assert.strictEqual(encodedVulnerabilityListUrl.searchParams.get('org'), 'org/a&b');
  assert.strictEqual(encodedVulnerabilityListUrl.searchParams.get('filter'), 'CVE 2026/110161', 'CVE filter is encoded exactly once');

  const automationHistoryUrl = new URL(buildAction1AutomationHistoryUrl(baseUrl, 'org/a&b', 'instance/a&b'));
  assert.strictEqual(automationHistoryUrl.origin, 'https://app.na-2.action1.com');
  assert.strictEqual(automationHistoryUrl.pathname, '/console/automations/history/instance%2Fa%26b/details');
  assert.strictEqual(automationHistoryUrl.searchParams.get('org'), 'org/a&b');
  assert.strictEqual(automationHistoryUrl.searchParams.get('limit'), '50');
  assert.strictEqual(automationHistoryUrl.searchParams.get('from'), '0');
}

try {
  run();
  process.stdout.write('Action1 Console URL contract tests passed.\n');
} catch (error) {
  process.stderr.write(`${error.stack || error}\n`);
  process.exitCode = 1;
}
