const assert = require('assert');
const { buildTicketContentFromCandidate } = require('../lifecycle/ticketContentBuilder');
const { buildGroupedTicketContentFromCandidate } = require('../lifecycle/groupedTicketContentBuilder');

const baseUrl = 'https://app.eu.action1.com/api/3.0/';

function endpointCandidate(signalType, overrides = {}) {
  const { signal = {}, ...otherOverrides } = overrides;
  return {
    identity: { key: 'map-1|ep-1|VULNERABILITY' },
    endpoint: { id: 'ep-1', name: '<endpoint & one>', os: 'Windows', platform: 'Desktop', lastSeenAt: '2026-05-01_10-11-12' },
    routing: { action1OrgId: 'org/1', action1OrgName: '<Acme & Co>' },
    signal: { type: signalType, matchedCount: 0, matchedItemsPreview: [], details: {}, ...signal },
    ...otherOverrides
  };
}

function testEndpointSignalContentAndSafeEncoding() {
  const offline = buildTicketContentFromCandidate({ candidate: endpointCandidate('OFFLINE', { signal: { details: { thresholdDays: 7 } } }), action1BaseUrl: baseUrl });
  assert.strictEqual(offline.summary, '[Action1] Endpoint offline - <endpoint & one>');
  assert(offline.details.includes('Why this ticket was created:'));
  assert(offline.details.includes('Offline threshold (days): 7'));
  assert(offline.details.includes('https://app.eu.action1.com/console/endpoints?'));
  assert(offline.detailsHtml.includes('&lt;endpoint &amp; one&gt;'));
  assert.strictEqual(offline.details.includes('Last seen: May 1, 2026, 10:11'), true, 'endpoint timestamp is human-readable without changing source wall time');
  assert(offline.action1Links.endpoint.url.includes('/console/endpoints?'));
  assert(!offline.detailsHtml.includes('<endpoint & one>'), 'untrusted endpoint/organization labels are escaped in HTML');

  const reboot = buildTicketContentFromCandidate({ candidate: endpointCandidate('REBOOT_REQUIRED'), action1BaseUrl: baseUrl });
  assert(reboot.details.includes('Reboot status in Action1: Unknown'));
  assert(reboot.detailsHtml.includes('app.eu.action1.com'), 'console links retain the Action1 region origin');
}

function testApprovedSummaryNamesForAllSupportedModes() {
  const endpointName = 'NYC-IT-WS-001';
  const expectedEndpoint = {
    OFFLINE: '[Action1] Endpoint offline - NYC-IT-WS-001',
    REBOOT_REQUIRED: '[Action1] Reboot required - NYC-IT-WS-001',
    AUTOMATION_FAILED: '[Action1] Automation failed - NYC-IT-WS-001',
    VULNERABILITY: '[Action1] Vulnerabilities detected - NYC-IT-WS-001',
    UPDATE: '[Action1] Updates required - NYC-IT-WS-001'
  };
  for (const [signalType, summary] of Object.entries(expectedEndpoint)) {
    assert.strictEqual(buildTicketContentFromCandidate({ candidate: endpointCandidate(signalType, { endpoint: { id: 'ep-1', name: endpointName } }) }).summary, summary);
  }

  const grouped = (signalType, issueMetadata, impactedEndpointCount, issueKey = 'issue') => buildGroupedTicketContentFromCandidate({ candidate: {
    identity: { identityKey: `org|${signalType}|issue`, orgLinkId: 'org-link', signalType },
    issueKey, routing: { action1OrgName: 'Contoso' }, signal: { type: signalType },
    grouped: { issueMetadata, impactedEndpointCount, impactedEndpoints: [] }
  } }).summary;
  assert.strictEqual(grouped('AUTOMATION_FAILED', { automationName: 'Test Automation 19' }, 1), '[Action1] Automation failed on 1 endpoint - Test Automation 19');
  assert.strictEqual(grouped('AUTOMATION_FAILED', { automationName: 'Test Automation 19' }, 2), '[Action1] Automation failed on 2 endpoints - Test Automation 19');
  assert.strictEqual(grouped('VULNERABILITY', { cveId: 'CVE-2026-110161' }, 3), '[Action1] Vulnerability on 3 endpoints - CVE-2026-110161');
  assert.strictEqual(grouped('UPDATE', { packageName: '2024-10 Cumulative Update', version: 'KB5044280' }, 2), '[Action1] Missing update on 2 endpoints - 2024-10 Cumulative Update KB5044280');
  assert.strictEqual(buildTicketContentFromCandidate({ candidate: endpointCandidate('OFFLINE', { endpoint: {} }) }).summary, '[Action1] Endpoint offline - Unknown Endpoint');
  assert.strictEqual(grouped('VULNERABILITY', {}, 1, ''), '[Action1] Vulnerability on 1 endpoint - Vulnerability');
  assert.strictEqual(grouped('UPDATE', {}, 1, ''), '[Action1] Missing update on 1 endpoint - Missing update');
  assert.strictEqual(grouped('AUTOMATION_FAILED', {}, 1, ''), '[Action1] Automation failed on 1 endpoint - Automation run');
}

function testVulnerabilityAndUpdateOrderingCapsAndLinks() {
  const vulnerabilities = Array.from({ length: 12 }, (_, index) => ({
    id: `CVE-${String(12 - index).padStart(4, '0')}`,
    cvssScore: index,
    severity: index === 11 ? 'Critical' : 'High',
    remediationStatus: 'Overdue',
    remediationDeadline: `2026-06-${String(index + 1).padStart(2, '0')}`
  }));
  const vuln = buildTicketContentFromCandidate({
    candidate: endpointCandidate('VULNERABILITY', { signal: { matchedCount: 12, matchedItemsPreview: vulnerabilities, details: { severityCounts: { HIGH: 11, CRITICAL: 1 }, enabledSeverities: ['CRITICAL', 'HIGH'] } } }),
    action1BaseUrl: baseUrl
  });
  assert.strictEqual(vuln.topItems, 10);
  assert(vuln.details.includes('HIGH: 11 matched'));
  assert(vuln.details.includes('Only the first 10 matching vulnerabilities are shown'));
  assert(vuln.details.indexOf('CVE-0001') < vuln.details.indexOf('CVE-0002'), 'vulnerability facts retain donor score sorting');
  assert(!vuln.details.includes('CVE-0012'), 'the lower-ranked item falls beyond the donor top-ten cap');
  assert(vuln.details.includes('/console/endpoints?') && vuln.details.includes('org=org%2F1'));

  const update = buildTicketContentFromCandidate({
    candidate: endpointCandidate('UPDATE', { signal: { matchedCount: 1, matchedItemsPreview: [{ packageName: '<Pkg & One>', version: '1.2', severity: 'Important', remediationStatus: 'Due_soon' }] } }),
    action1BaseUrl: baseUrl
  });
  assert(update.summary.startsWith('[Action1]'));
  assert(update.details.includes('Action1 endpoint:'));
  assert(!update.details.includes('Action1 update:'));
  assert(!update.details.includes('/console/updates?'));
  assert(update.detailsHtml.includes('&lt;Pkg &amp; One&gt;'));
  assert.strictEqual(update.action1Links.problem, null, 'individual updates do not expose a single problem-level link');
  assert.strictEqual(update.action1Links.issues.length, 1);
  const updateIssueUrl = new URL(update.action1Links.issues[0].url);
  assert.strictEqual(updateIssueUrl.pathname, '/console/updates');
  assert.strictEqual(updateIssueUrl.searchParams.get('filter'), '<Pkg & One>');
  assert.strictEqual(updateIssueUrl.searchParams.get('org'), 'org/1');
}

function testVulnerabilityPublishedDatesUseDateOnlyDisplayFormat() {
  const candidate = endpointCandidate('VULNERABILITY', { signal: {
    matchedCount: 2,
    matchedItemsPreview: [
      { id: 'CVE-2027-1', cvssScore: 9.8, publishedDate: '2027-02-12', remediationDeadline: '2027-03-01' },
      { id: 'CVE-2027-2', cvssScore: 8.1, publishedDate: '2026-11-07', remediationDeadline: '2027-03-02' }
    ]
  } });
  const content = buildTicketContentFromCandidate({ candidate });
  assert(content.details.includes('published Feb 12, 2027 | deadline 2027-03-01'));
  assert(content.details.includes('published Nov 7, 2026 | deadline 2027-03-02'));
}

function testGroupedAutomationRunTimesUseSharedFormatterInTextAndHtml() {
  const candidate = {
    routing: { action1OrgName: 'Org One' },
    signal: { type: 'AUTOMATION_FAILED' },
    grouped: { issueMetadata: {
      automationName: 'Nightly',
      startedAt: '2026-12-17_21-01-00',
      endedAt: '2026-12-18_03-02-34'
    }, impactedEndpointCount: 0, impactedEndpoints: [] }
  };
  const content = buildGroupedTicketContentFromCandidate({ candidate });
  for (const output of [content.details, content.detailsHtml]) {
    assert(output.includes('Dec 17, 2026, 21:01'));
    assert(output.includes('Dec 18, 2026, 03:02'));
    assert(!output.includes('2026-12-17_21-01-00'));
    assert(!output.includes('2026-12-18_03-02-34'));
  }

  const malformed = buildGroupedTicketContentFromCandidate({ candidate: {
    ...candidate,
    grouped: { ...candidate.grouped, issueMetadata: { startedAt: 'not-a-date', endedAt: '' } }
  } });
  assert(malformed.details.includes('Started: not-a-date'));
  assert(!malformed.details.includes('Ended:'));
  assert(malformed.detailsHtml.includes('<strong>Started:</strong> not-a-date'));
  assert(!malformed.detailsHtml.includes('<strong>Ended:</strong>'));
}

function testAutomationContentAndTitleCap() {
  const content = buildTicketContentFromCandidate({
    candidate: endpointCandidate('AUTOMATION_FAILED', { endpoint: { id: 'ep-1', name: 'E'.repeat(300) }, signal: { matchedCount: 1, matchedItemsPreview: [{ instanceName: '<Job>', failureTime: '2026-06-01_12-00-00', status: 'Error', actionName: 'Script', percentCompleted: 80, description: '<failed & unsafe>' }] } }),
    action1BaseUrl: baseUrl
  });
  assert.strictEqual(content.summary.length, 240, 'donor title cap remains 240 characters');
  assert(content.details.includes('Recent automation failures:'));
  assert(content.detailsHtml.includes('&lt;failed &amp; unsafe&gt;'));

  const capped = buildTicketContentFromCandidate({
    candidate: endpointCandidate('AUTOMATION_FAILED', { signal: { matchedCount: 12, matchedItemsPreview: Array.from({ length: 12 }, (_, index) => ({ instanceId: `instance-${index + 1}`, instanceName: `Automation ${index + 1}`, status: 'Error', failureTime: `2026-06-01_12-${String(index).padStart(2, '0')}-00` })) } }),
    action1BaseUrl: baseUrl
  });
  assert.strictEqual(capped.topItems, 10);
  assert.strictEqual(capped.action1Links.issues.length, 10, 'automation issue links use the same ten-row preview limit');
  assert(capped.details.includes('Only the first 10 matching automation failures are shown'));
  assert(!capped.details.includes('Automation 11 |'), 'rows beyond the existing cap stay hidden');
}

function testGroupedContentPreservesIdentityFactsOrderCapAndBranding() {
  const impactedEndpoints = [
    { endpointId: 'ep-3', endpointName: 'Zulu', lastSeenAt: '2026-05-03' },
    { endpointId: 'ep-1', endpointName: '<Alpha & One>', lastSeenAt: '2026-05-01' },
    { endpointId: 'ep-2', endpointName: 'Beta', lastSeenAt: '2026-05-02' }
  ];
  const candidate = {
    identity: { identityKey: 'map-1|VULNERABILITY|CVE-2026-1', orgLinkId: 'map-1', signalType: 'VULNERABILITY' },
    issueKey: 'CVE-2026-1',
    routing: { action1OrgId: 'org-1', action1OrgName: 'Org One' },
    signal: { type: 'VULNERABILITY' },
    grouped: { issueMetadata: { cveId: 'CVE-2026-1', severity: 'High', cvssScore: 8.1, remediationStatus: 'Overdue' }, impactedEndpointCount: 3, impactedEndpoints }
  };
  const content = buildGroupedTicketContentFromCandidate({ candidate, action1BaseUrl: baseUrl, maxImpactedEndpointsInGroupedTicket: 2 });
  assert.strictEqual(content.summary.length <= 240, true);
  assert(content.details.includes('Action1 Ticketing Connector'));
  assert(content.details.includes('Showing 2 of 3 impacted endpoints.'));
  assert(content.details.includes('Additional impacted endpoints are available in Action1.'));
  assert.deepStrictEqual(content.visibleImpactedEndpoints.map((row) => row.endpointName), ['<Alpha & One>', 'Beta']);
  assert(content.detailsHtml.includes('&lt;Alpha &amp; One&gt;'), 'grouped endpoint values are escaped in HTML');
  assert(content.problemUrl.includes('/console/vulnerabilities/CVE-2026-1/affected_endpoints?org=org-1'));
  assert.strictEqual(content.action1Links.problem.url, content.problemUrl);
  assert(content.details.includes('Beta  May 2, 2026'), 'grouped timestamps use the shared display format');
}

testEndpointSignalContentAndSafeEncoding();
testApprovedSummaryNamesForAllSupportedModes();
testVulnerabilityAndUpdateOrderingCapsAndLinks();
testVulnerabilityPublishedDatesUseDateOnlyDisplayFormat();
testGroupedAutomationRunTimesUseSharedFormatterInTextAndHtml();
testAutomationContentAndTitleCap();
testGroupedContentPreservesIdentityFactsOrderCapAndBranding();
