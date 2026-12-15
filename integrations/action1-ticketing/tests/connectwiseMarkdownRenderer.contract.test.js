'use strict';

const assert = require('assert');
const { renderConnectWiseMarkdown } = require('../providers/connectwiseMarkdownRenderer');
const { formatTicketTimestamp } = require('../lifecycle/timestampFormatter');
const { buildTicketContentFromCandidate } = require('../lifecycle/ticketContentBuilder');
const { buildGroupedTicketContentFromCandidate } = require('../lifecycle/groupedTicketContentBuilder');

const baseUrl = 'https://app.eu.action1.com/api/3.0/';

function candidate(signalType, extra = {}) {
  return {
    identity: { signalType },
    endpoint: { id: 'ep-1', name: 'Host [A] (prod)_*', lastSeenAt: '2026-11-07_13-17-57', os: 'Windows', platform: 'Desktop' },
    routing: { action1OrgId: 'org/1', action1OrgName: 'Contoso [EU] (R&D)_*' },
    signal: { type: signalType, matchedCount: 0, matchedItemsPreview: [], details: { thresholdDays: 7 }, ...extra },
    ...extra.candidate
  };
}

function testTimestampFormatting() {
  assert.strictEqual(formatTicketTimestamp('2026-11-07_13-17-57'), 'Nov 7, 2026, 13:17');
  assert.strictEqual(formatTicketTimestamp('2026-11-07T13:17:57'), 'Nov 7, 2026, 13:17');
  assert.strictEqual(formatTicketTimestamp('2026-11-07T13:17:57-08:00'), 'Nov 7, 2026, 13:17', 'offset timestamps retain their source wall clock');
  assert.strictEqual(formatTicketTimestamp('2026-02-31_13-17-57'), '2026-02-31_13-17-57', 'impossible calendar dates remain unmodified');
  assert.strictEqual(formatTicketTimestamp('not-a-date'), 'not-a-date', 'malformed timestamp remains safe and recognizable');
  assert.strictEqual(formatTicketTimestamp(''), '-');
}

function testStandaloneSignalMarkdown() {
  for (const signalType of ['OFFLINE', 'REBOOT_REQUIRED', 'AUTOMATION_FAILED', 'VULNERABILITY', 'UPDATE']) {
    const data = candidate(signalType, {
      matchedCount: 1,
      matchedItemsPreview: signalType === 'UPDATE'
        ? [{ id: 'KB_2026 (Preview)', packageName: 'Update [One] (x)_*', version: '13.1', severity: 'Moderate', remediationDeadline: '2026-12-27' }]
        : signalType === 'VULNERABILITY'
          ? [{ id: 'CVE-2026-1234', cvssScore: 8.1, severity: 'High' }]
          : [{ instanceName: 'Job [One] (x)_*', failureTime: '2026-11-07_13-17-57', status: 'Error', description: 'failed [step] (retry)_*' }]
    });
    const content = buildTicketContentFromCandidate({ candidate: data, action1BaseUrl: baseUrl });
    const markdown = renderConnectWiseMarkdown({ candidate: data, content });
    assert(markdown.startsWith('This ticket was created automatically by the Action1 Ticketing Connector.'), `${signalType} has the introductory sentence`);
    assert(markdown.includes('**Endpoint:** [Host \\[A\\] \\(prod\\)\\_\\*]('), `${signalType} endpoint label and link are formatted safely`);
    assert(markdown.includes(signalType === 'UPDATE' ? '[View missing update in Action1](' : '[View endpoint in Action1]('), `${signalType} Action1 link has descriptive text`);
    assert(markdown.includes('**Action1 Organization:** Contoso \\[EU\\] \\(R&D\\)\\_\\*'), `${signalType} organization text is Markdown-escaped`);
    assert(markdown.includes('## Why this ticket was created'), `${signalType} includes a section heading`);
    if (signalType === 'VULNERABILITY') assert(markdown.includes('[View vulnerability in Action1]('));
    if (signalType === 'UPDATE') assert(markdown.includes('[View missing update in Action1]('));
    assert(!markdown.includes('<strong>') && !markdown.includes('<a '), `${signalType} contains no raw HTML`);
  }
}

function testGroupedMarkdownLinksAndTimestamp() {
  const groupedCandidate = {
    identity: { identityKey: 'm1|VULNERABILITY|CVE-2026-1234', signalType: 'VULNERABILITY', orgLinkId: 'm1' },
    issueKey: 'CVE-2026-1234',
    routing: { action1OrgId: 'org/1', action1OrgName: 'Contoso' },
    signal: { type: 'VULNERABILITY' },
    grouped: {
      issueMetadata: { cveId: 'CVE-2026-1234', cvssScore: 8.1, severity: 'High', remediationStatus: 'Overdue' },
      impactedEndpointCount: 1,
      impactedEndpoints: [{ endpointId: 'ep-1', endpointName: 'Host [A] (prod)_*', lastSeenAt: '2026-11-07_13-17-57' }]
    }
  };
  const content = buildGroupedTicketContentFromCandidate({ candidate: groupedCandidate, action1BaseUrl: baseUrl });
  const markdown = renderConnectWiseMarkdown({ candidate: groupedCandidate, content });
  assert(markdown.includes('[View affected endpoints in Action1]('));
  assert(markdown.includes('[View vulnerability in Action1](') === false, 'grouped vulnerability uses its established affected-endpoints label');
  assert(markdown.includes('- [Host \\[A\\] \\(prod\\)\\_\\*]('));
  assert(markdown.includes('Last seen: Nov 7, 2026, 13:17'));
  assert(markdown.includes('**Affected endpoints**'));
  assert(!markdown.includes('2026-11-07_13-17-57'));

  for (const signalType of ['UPDATE', 'AUTOMATION_FAILED']) {
    const issueMetadata = signalType === 'UPDATE'
      ? { packageName: 'Patch [One] (test)_*', version: '13.1', vendor: 'Vendor', severity: 'Moderate', slaDeadline: '2026-12-27' }
      : { automationInstanceId: 'run-1', automationName: 'Nightly [job]', status: 'Failed', startedAt: '2026-11-07_12-17-57', endedAt: '2026-11-07_13-17-57' };
    const row = signalType === 'UPDATE'
      ? { endpointId: 'ep-1', endpointName: 'Host [A] (prod)_*', lastSeenAt: '2026-11-07_13-17-57' }
      : { endpointId: 'ep-1', endpointName: 'Host [A] (prod)_*', status: 'Failed', time: '2026-11-07_13-17-57', description: 'Task [x]' };
    const grouped = {
      ...groupedCandidate,
      issueKey: signalType === 'UPDATE' ? 'patch-13.1' : 'run-1',
      signal: { type: signalType },
      grouped: { issueMetadata, impactedEndpointCount: 1, impactedEndpoints: [row] }
    };
    const groupedContent = buildGroupedTicketContentFromCandidate({ candidate: grouped, action1BaseUrl: baseUrl });
    const rendered = renderConnectWiseMarkdown({ candidate: grouped, content: groupedContent });
    const label = signalType === 'UPDATE' ? 'View missing update in Action1' : 'View automation run in Action1';
    assert(rendered.includes(`[${label}](`), `${signalType} grouped content has descriptive Action1 link`);
    assert(rendered.includes('- [Host \\[A\\] \\(prod\\)\\_\\*]('), `${signalType} grouped content links impacted endpoints`);
    assert(rendered.includes('Nov 7, 2026, 13:17'), `${signalType} grouped timestamps use the shared formatter`);
    assert(!rendered.includes('<a ') && !rendered.includes('<strong>'));
  }
}

testTimestampFormatting();
testStandaloneSignalMarkdown();
testGroupedMarkdownLinksAndTimestamp();
process.stdout.write('ConnectWise Markdown renderer contract tests passed.\n');
