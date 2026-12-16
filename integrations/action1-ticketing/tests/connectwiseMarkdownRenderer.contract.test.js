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
    assert(markdown.includes('**Endpoint:** Host \\[A\\] (prod)\\_\\*'), `${signalType} endpoint name is plain text with Markdown syntax protected`);
    assert.strictEqual((markdown.match(/\[View endpoint in Action1\]\(/g) || []).length, 1, `${signalType} has one descriptive endpoint link`);
    assert(!markdown.includes('[Host '), `${signalType} endpoint name is not itself a link`);
    assert(markdown.includes(signalType === 'UPDATE' ? '[View missing update in Action1](' : '[View endpoint in Action1]('), `${signalType} Action1 link has descriptive text`);
    assert(markdown.includes('**Action1 Organization:** Contoso \\[EU\\] (R&D)\\_\\*'), `${signalType} organization text protects Markdown syntax without escaping ordinary punctuation`);
    assert(markdown.includes('**Why this ticket was created**'), `${signalType} includes a bold section label`);
    assert(!/^#{1,3} /m.test(markdown), `${signalType} contains no Markdown heading syntax`);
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
      impactedEndpointCount: 2,
      impactedEndpoints: [
        { endpointId: 'ep-1', endpointName: 'Host [A] (prod)_*', lastSeenAt: '2026-11-07_13-17-57' },
        { endpointId: 'ep-2', endpointName: 'NYC-IT_WS-002 [Ops] (West)_é', lastSeenAt: '' }
      ]
    }
  };
  const content = buildGroupedTicketContentFromCandidate({ candidate: groupedCandidate, action1BaseUrl: baseUrl });
  const markdown = renderConnectWiseMarkdown({ candidate: groupedCandidate, content });
  assert(markdown.includes('[View affected endpoints in Action1]('));
  assert(markdown.includes('[View vulnerability in Action1](') === false, 'grouped vulnerability uses its established affected-endpoints label');
  assert(markdown.includes('- [Host \\[A\\] (prod)\\_\\*]('));
  assert(markdown.includes('- [NYC-IT\\_WS-002 \\[Ops\\] (West)\\_é]('), 'multiple grouped endpoints remain linked without escaping hyphens or parentheses');
  assert(markdown.includes('Last seen: -'), 'a missing grouped timestamp remains safely represented');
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
    assert(rendered.includes('- [Host \\[A\\] (prod)\\_\\*]('), `${signalType} grouped content links impacted endpoints`);
    assert(rendered.includes('Nov 7, 2026, 13:17'), `${signalType} grouped timestamps use the shared formatter`);
    assert(!rendered.includes('<a ') && !rendered.includes('<strong>'));
  }
}

function testEscapingAndUrlSafety() {
  const data = candidate('OFFLINE', {
    matchedCount: 1,
    matchedItemsPreview: [],
    candidate: { endpoint: { id: 'ep-1', name: 'NYC-IT-WS-001_é [prod] (A&B) *safe*', lastSeenAt: '2027-02-12_13-17-00' } }
  });
  const content = buildTicketContentFromCandidate({ candidate: data, action1BaseUrl: baseUrl });
  const markdown = renderConnectWiseMarkdown({ candidate: data, content });
  assert(markdown.includes('NYC-IT-WS-001'), 'hyphens remain literal in endpoint names');
  const dateMarkdown = renderConnectWiseMarkdown({ content: { details: 'Deadline: 2027-02-12' } });
  assert(dateMarkdown.includes('2027-02-12'), 'hyphens remain literal in ISO dates');
  assert(markdown.includes('é'), 'Unicode is preserved');
  assert(markdown.includes('(A&B)'), 'ordinary parentheses and ampersands remain literal');
  assert(markdown.includes('\\_') && markdown.includes('\\*'), 'Markdown-significant underscore and asterisk characters remain escaped');
  assert(!markdown.includes('NYC\\-') && !dateMarkdown.includes('2027\\-'), 'ordinary hyphens are never escaped');

  const unsafeLabel = renderConnectWiseMarkdown({ content: {
    details: 'Endpoint: [Injected](https://example.test)\\*literal*'
  } });
  assert(!unsafeLabel.includes('[Injected]('), 'plain field values cannot inject a Markdown link');

  const unsafeDestination = renderConnectWiseMarkdown({ content: {
    details: 'Action1 endpoint:',
    action1Links: { endpoint: { url: 'javascript:alert(1)' } }
  } });
  assert(!unsafeDestination.includes(']('), 'non-HTTPS link destinations are rejected');

  const safeUrl = 'https://app.eu.action1.com/console/endpoints?filter=Host%20%26%20One&org=org%2F1';
  const safeLink = renderConnectWiseMarkdown({ content: {
    details: 'Action1 endpoint:\n' + safeUrl,
    action1Links: { endpoint: { url: safeUrl } }
  } });
  assert(safeLink.includes(`[View endpoint in Action1](${safeUrl})`), 'valid HTTPS destinations remain intact without double encoding');
}

testTimestampFormatting();
testStandaloneSignalMarkdown();
testGroupedMarkdownLinksAndTimestamp();
testEscapingAndUrlSafety();
process.stdout.write('ConnectWise Markdown renderer contract tests passed.\n');
