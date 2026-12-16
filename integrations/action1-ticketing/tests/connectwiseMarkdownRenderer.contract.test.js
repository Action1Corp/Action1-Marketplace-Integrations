'use strict';

const assert = require('assert');
const { renderConnectWiseMarkdown } = require('../providers/connectwiseMarkdownRenderer');
const { formatTicketTimestamp, formatTicketDate } = require('../lifecycle/timestampFormatter');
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
  assert.strictEqual(formatTicketDate('2026-10-20_22-17-36'), 'Oct 20, 2026');
  assert.strictEqual(formatTicketDate('2026-02-31_22-17-36'), '2026-02-31_22-17-36', 'invalid deadline dates remain unchanged');
  assert.strictEqual(formatTicketDate('not-a-date'), 'not-a-date', 'malformed deadline values remain recognizable');
  assert.strictEqual(formatTicketDate(''), '-', 'absent deadline dates remain represented safely');
}

function testStandaloneSignalMarkdown() {
  for (const signalType of ['OFFLINE', 'REBOOT_REQUIRED', 'AUTOMATION_FAILED', 'VULNERABILITY', 'UPDATE']) {
    const data = candidate(signalType, {
      matchedCount: 1,
      matchedItemsPreview: signalType === 'UPDATE'
        ? [{ id: 'KB_2026 (Preview)', packageName: 'Update [One] (x)_*', version: '13.1', severity: 'Moderate', remediationDeadline: '2027-02-12' }]
        : signalType === 'VULNERABILITY'
          ? [{ id: 'CVE-2026-1234', cvssScore: 8.1, severity: 'High', remediationDeadline: '2026-10-20_22-17-36' }]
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
    if (signalType === 'VULNERABILITY') {
      assert(markdown.includes('[View vulnerability details in Action1]('));
      assert(!markdown.includes('[View vulnerability in Action1]('));
      const vulnerabilityLink = markdown.match(/\[View vulnerability details in Action1\]\((https:\/\/[^)]+)\)/)?.[1];
      const url = new URL(vulnerabilityLink);
      assert.strictEqual(url.origin, 'https://app.eu.action1.com');
      assert.strictEqual(url.pathname, '/console/vulnerabilities');
      assert.strictEqual(url.searchParams.get('filter'), 'CVE-2026-1234');
      assert.strictEqual(url.searchParams.get('org'), 'org/1');
      assert(markdown.includes('deadline Oct 20, 2026'));
    }
    if (signalType === 'UPDATE') assert(markdown.includes('deadline Feb 12, 2027'));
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
      issueMetadata: { cveId: 'CVE-2026-1234', cvssScore: 8.1, severity: 'High', remediationStatus: 'Overdue', remediationDeadline: '2026-10-20_22-17-36' },
      impactedEndpointCount: 2,
      impactedEndpoints: [
        { endpointId: 'ep-1', endpointName: 'Host [A] (prod)_*', lastSeenAt: '2026-11-07_13-17-57' },
        { endpointId: 'ep-2', endpointName: 'NYC-IT_WS-002 [Ops] (West)_é', lastSeenAt: '' }
      ]
    }
  };
  const content = buildGroupedTicketContentFromCandidate({ candidate: groupedCandidate, action1BaseUrl: baseUrl });
  const markdown = renderConnectWiseMarkdown({ candidate: groupedCandidate, content });
  assert(markdown.includes('[View vulnerability details in Action1]('));
  assert(markdown.includes('[View affected endpoints in Action1](') === false, 'grouped vulnerability uses the approved vulnerability list label');
  const groupedVulnerabilityLink = markdown.match(/\[View vulnerability details in Action1\]\((https:\/\/[^)]+)\)/)?.[1];
  const groupedVulnerabilityUrl = new URL(groupedVulnerabilityLink);
  assert.strictEqual(groupedVulnerabilityUrl.pathname, '/console/vulnerabilities');
  assert.strictEqual(groupedVulnerabilityUrl.searchParams.get('filter'), 'CVE-2026-1234');
  assert.strictEqual(groupedVulnerabilityUrl.searchParams.get('org'), 'org/1');
  assert(markdown.includes('**Deadline:** Oct 20, 2026'));
  assert(markdown.includes('- [Host \\[A\\] (prod)\\_\\*]('));
  assert(markdown.includes('- [NYC-IT\\_WS-002 \\[Ops\\] (West)\\_é]('), 'multiple grouped endpoints remain linked without escaping hyphens or parentheses');
  assert.match(markdown, / - Last seen: Nov 7, 2026, 13:17/);
  assert(!markdown.includes(' — '), 'grouped vulnerability endpoint separator is an ASCII hyphen');
  assert(markdown.includes('Last seen: -'), 'a missing grouped timestamp remains safely represented');
  assert(markdown.includes('Last seen: Nov 7, 2026, 13:17'));
  assert(markdown.includes('**Affected endpoints**'));
  assert(!markdown.includes('2026-11-07_13-17-57'));

  for (const signalType of ['UPDATE', 'AUTOMATION_FAILED']) {
    const issueMetadata = signalType === 'UPDATE'
      ? { packageName: 'Patch [One] (test)_*', version: '13.1', vendor: 'Vendor', severity: 'Moderate', slaDeadline: '2027-02-12' }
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
    assert(!rendered.includes(' — '), `${signalType} grouped endpoint details use short separators`);
    if (signalType === 'UPDATE') assert(rendered.includes('**SLA deadline:** Feb 12, 2027'));
    if (signalType === 'AUTOMATION_FAILED') {
      assert.match(rendered, / - Status: Failed - Time: Nov 7, 2026, 13:17 - Description: Task/);
      assert(!rendered.includes(' — '));
    }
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
  const dateMarkdown = renderConnectWiseMarkdown({ content: { details: 'Status: 2027-02-12' } });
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

function testPerEndpointIssueLinksStayAssociatedWithEachItem() {
  const vulnCandidate = candidate('VULNERABILITY', {
    matchedCount: 2,
    matchedItemsPreview: [
      { id: 'CVE-2026-110161', cvssScore: 9.8, severity: 'Critical' },
      { id: 'CVE-2026-96196', cvssScore: 8.1, severity: 'High' }
    ]
  });
  const vulnContent = buildTicketContentFromCandidate({ candidate: vulnCandidate, action1BaseUrl: baseUrl });
  const vulnMarkdown = renderConnectWiseMarkdown({ candidate: vulnCandidate, content: vulnContent });
  for (const cve of ['CVE-2026-110161', 'CVE-2026-96196']) {
    const link = vulnMarkdown.match(new RegExp(`\\[${cve}\\]\\((https://[^)]+)\\)`))?.[1];
    assert(link, `${cve} is individually clickable`);
    const url = new URL(link);
    assert.strictEqual(url.origin, 'https://app.eu.action1.com');
    assert.strictEqual(url.pathname, '/console/vulnerabilities');
    assert.strictEqual(url.searchParams.get('filter'), cve);
    assert.strictEqual(url.searchParams.get('org'), 'org/1');
  }
  assert(!vulnMarkdown.includes('[View vulnerability details in Action1]('), 'a single-CVE problem link is omitted when multiple CVEs are shown');
  assert.strictEqual((vulnMarkdown.match(/\[View endpoint in Action1\]\(/g) || []).length, 1);

  const updateCandidate = candidate('UPDATE', {
    matchedCount: 2,
    matchedItemsPreview: [
      { id: 'pkg-a:ver-1', packageName: 'Update [A] & One', version: '1', severity: 'High' },
      { id: 'pkg-b:ver-2', packageName: 'Update B (Two)', version: '2', severity: 'Moderate' }
    ]
  });
  const updateContent = buildTicketContentFromCandidate({ candidate: updateCandidate, action1BaseUrl: baseUrl });
  const updateMarkdown = renderConnectWiseMarkdown({ candidate: updateCandidate, content: updateContent });
  const updateRows = updateMarkdown.split('\n').filter((line) => line.startsWith('- [') && line.includes('/console/updates?'));
  assert.strictEqual(updateRows.length, 2, 'both displayed updates have separate linked rows');
  const updateFiltersByLabel = new Map();
  for (const row of updateRows) {
    const close = row.indexOf('](');
    const label = row.slice(3, close);
    const url = new URL(row.slice(close + 2, row.lastIndexOf(')')));
    updateFiltersByLabel.set(label, url.searchParams.get('filter'));
    assert.strictEqual(url.origin, 'https://app.eu.action1.com');
    assert.strictEqual(url.pathname, '/console/updates');
    assert.strictEqual(url.searchParams.get('org'), 'org/1');
  }
  assert.strictEqual(updateFiltersByLabel.get('Update \\[A\\] & One'), 'Update [A] & One');
  assert.strictEqual(updateFiltersByLabel.get('Update B (Two)'), 'Update B (Two)');
  assert(updateMarkdown.includes('[View endpoint in Action1]('), 'the separate endpoint navigation link remains');

  const missingCandidate = candidate('UPDATE', { matchedCount: 1, matchedItemsPreview: [{ severity: 'Low' }] });
  const missingContent = buildTicketContentFromCandidate({ candidate: missingCandidate, action1BaseUrl: baseUrl });
  const missingMarkdown = renderConnectWiseMarkdown({ candidate: missingCandidate, content: missingContent });
  assert(missingMarkdown.includes('- - | version -'), 'update evidence without a usable issue name remains text');
  assert(!missingMarkdown.includes('[-]('), 'missing update identity does not produce a misleading issue link');
}

testTimestampFormatting();
testStandaloneSignalMarkdown();
testGroupedMarkdownLinksAndTimestamp();
testEscapingAndUrlSafety();
testPerEndpointIssueLinksStayAssociatedWithEachItem();
process.stdout.write('ConnectWise Markdown renderer contract tests passed.\n');
