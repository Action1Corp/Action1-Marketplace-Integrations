'use strict';

const { formatTicketTimestamp, formatTicketDate } = require('../lifecycle/timestampFormatter');
const { buildAction1VulnerabilityListUrl } = require('../lifecycle/action1ConsoleUrls');

const SECTION_HEADINGS = new Set([
  'Why this ticket was created:',
  'Matching vulnerability groups:',
  'Matching update groups:',
  'Top vulnerability items:',
  'Top missing update items:',
  'Recent automation failures:'
]);
const MARKDOWN_TEXT_SPECIALS = new Set(['\\', '`', '*', '_', '[', ']']);

function renderConnectWiseMarkdown({ candidate = {}, content = {} } = {}) {
  const lines = String(content.details || '').split(/\r?\n/);
  const links = content.action1Links && typeof content.action1Links === 'object' ? content.action1Links : {};
  const grouped = Array.isArray(content.visibleImpactedEndpoints);
  const signalType = String(candidate?.signal?.type || candidate?.identity?.signalType || '').toUpperCase();
  const out = ['This ticket was created automatically by the Action1 Ticketing Connector.'];
  let skipNextUrl = false;
  let endpointsWritten = false;
  let issueIndex = 0;

  for (const sourceLine of lines) {
    const line = String(sourceLine || '').trimEnd();
    if (!line || line === 'This ticket was created automatically by the Action1 Ticketing Connector.') {
      if (out.at(-1) !== '') out.push('');
      skipNextUrl = false;
      continue;
    }
    if (skipNextUrl && /^https?:\/\//i.test(line)) {
      skipNextUrl = false;
      continue;
    }
    skipNextUrl = false;

    if (/^https?:\/\//i.test(line)) continue;

    if (SECTION_HEADINGS.has(line)) {
      out.push(`**${escapeMarkdownText(line.slice(0, -1))}**`);
      continue;
    }
    if (line === 'Action1 endpoint:' || line === 'Action1 update:') {
      const problem = links.problem;
      const label = line === 'Action1 update:'
        ? problem?.label || 'View missing update in Action1'
        : 'View endpoint in Action1';
      const url = line === 'Action1 update:' ? problem?.url : links.endpoint?.url;
      if (url) out.push(markdownLink(label, url));
      if (line === 'Action1 update:' && links.endpoint?.url) {
        out.push(markdownLink('View endpoint in Action1', links.endpoint.url));
      }
      skipNextUrl = true;
      continue;
    }
    if (links.problem?.label && line === `${links.problem.label}:`) {
      if (links.problem.url) out.push(renderProblemLink(candidate, links.problem, signalType));
      skipNextUrl = true;
      continue;
    }
    if (line === 'Action1 vulnerability:') {
      if (links.problem?.url) out.push(renderProblemLink(candidate, links.problem, signalType));
      skipNextUrl = true;
      continue;
    }
    if (grouped && line.startsWith('Showing ')) {
      out.push('**Affected endpoints**', '', escapeMarkdownText(line));
      appendGroupedEndpoints(out, content);
      endpointsWritten = true;
      continue;
    }
    if (grouped && (line === 'Endpoint  Last Seen' || line === 'Endpoint  Status  Time  Description')) continue;
    if (grouped && endpointsWritten && isGroupedEndpointText(line, content.visibleImpactedEndpoints)) continue;

    const field = line.match(/^([^:]+):\s*(.*)$/);
    if (field) {
      const label = field[1];
      const value = field[2];
      if (label === 'Endpoint') {
        out.push(`**Endpoint:** ${escapeMarkdownText(value)}`);
      } else if (label === 'Last seen') {
        out.push(`**Last seen:** ${escapeMarkdownText(formatTicketTimestamp(value))}`);
      } else if (label === 'Deadline' || label === 'SLA deadline') {
        out.push(`**${escapeMarkdownText(label)}:** ${escapeMarkdownText(formatTicketDate(value))}`);
      } else {
        out.push(`**${escapeMarkdownText(label)}:** ${escapeMarkdownText(value)}`);
        if (label === 'Signal' && signalType === 'VULNERABILITY' && links.problem?.url) {
          out.push(renderProblemLink(candidate, links.problem, signalType));
        }
      }
      continue;
    }
    if (line.startsWith('- ')) {
      const itemText = line.slice(2);
      if (signalType === 'VULNERABILITY' || signalType === 'UPDATE') {
        const itemLink = content.action1Links?.issues?.[issueIndex++];
        out.push(renderIssueLine(itemText, itemLink, signalType));
      } else {
        out.push(`- ${escapeMarkdownText(formatSignalDeadline(itemText, signalType))}`);
      }
      continue;
    }
    out.push(escapeMarkdownText(line));
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function renderIssueLine(itemText, itemLink, signalType) {
  const separator = itemText.indexOf(' | ');
  const label = separator >= 0 ? itemText.slice(0, separator) : itemText;
  const remainder = separator >= 0 ? itemText.slice(separator) : '';
  const link = itemLink && itemLink.label === label ? markdownLink(label, itemLink.url) : escapeMarkdownText(label);
  return `- ${link}${escapeMarkdownText(formatSignalDeadline(remainder, signalType))}`;
}

function appendGroupedEndpoints(out, content) {
  const endpoints = content.visibleImpactedEndpoints;
  const linkRows = Array.isArray(content.action1Links?.endpoints) ? content.action1Links.endpoints : [];
  for (let index = 0; index < endpoints.length; index += 1) {
    const row = endpoints[index] || {};
    const link = linkRows.find((item) => String(item.endpointId) === String(row.endpointId)) || linkRows[index];
    const name = escapeMarkdownText(row.endpointName || row.endpointId || 'Unknown endpoint');
    const endpoint = link?.url ? markdownLink(row.endpointName || row.endpointId || 'Unknown endpoint', link.url) : name;
    const isAutomation = Boolean(row.status || row.time || row.description);
    const timestamp = formatTicketTimestamp(row.time || row.lastSeenAt);
    const suffix = isAutomation
      ? [row.status && `Status: ${escapeMarkdownText(row.status)}`, row.time && `Time: ${escapeMarkdownText(timestamp)}`, row.description && `Description: ${escapeMarkdownText(row.description)}`].filter(Boolean).join(' - ')
      : `Last seen: ${escapeMarkdownText(formatTicketTimestamp(row.lastSeenAt))}`;
    out.push('', `- ${endpoint}${suffix ? ` - ${suffix}` : ''}`);
  }
}

function renderProblemLink(candidate, problem, signalType) {
  if (String(signalType || '').toUpperCase() !== 'VULNERABILITY') {
    return markdownLink(problem.label || 'View in Action1', problem.url);
  }
  return markdownLink('View vulnerability details in Action1', buildVulnerabilityListUrl(candidate, problem.url) || problem.url);
}

function buildVulnerabilityListUrl(candidate, affectedEndpointsUrl) {
  try {
    const current = new URL(String(affectedEndpointsUrl || ''));
    if (current.pathname === '/console/vulnerabilities') return current.toString();
    const match = current.pathname.match(/\/console\/vulnerabilities\/([^/]+)\/affected_endpoints\/?$/);
    if (!match) return '';
    const cve = decodeURIComponent(match[1]);
    const org = candidate?.routing?.action1OrgId || current.searchParams.get('org');
    return buildAction1VulnerabilityListUrl(current.origin, org, cve);
  } catch {
    return '';
  }
}

function formatSignalDeadline(value, signalType) {
  if (!['VULNERABILITY', 'UPDATE'].includes(String(signalType || '').toUpperCase())) return value;
  return String(value ?? '').replace(/(\bdeadline\s+)([^|]+)/i, (_match, label, date) => `${label}${formatTicketDate(date.trim())}`);
}

function isGroupedEndpointText(line, endpoints) {
  return endpoints.some((row) => line.startsWith(String(row.endpointName || row.endpointId || '') + '  '));
}

function markdownLink(label, url) {
  const safeUrl = safeHttpsUrl(url);
  return safeUrl ? `[${escapeMarkdownText(label)}](${safeUrl})` : escapeMarkdownText(label);
}

function safeHttpsUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.protocol !== 'https:') return '';
    return url.toString().replace(/\(/g, '%28').replace(/\)/g, '%29');
  } catch {
    return '';
  }
}

function escapeMarkdownText(value) {
  return [...String(value ?? '').replace(/[\r\n]+/g, ' ')]
    .map((character) => MARKDOWN_TEXT_SPECIALS.has(character) ? `\\${character}` : character)
    .join('');
}

module.exports = { renderConnectWiseMarkdown, escapeMarkdownText };
