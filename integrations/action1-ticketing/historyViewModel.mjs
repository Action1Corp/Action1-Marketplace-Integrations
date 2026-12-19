const SUMMARY_BLOCK_BEGIN = 'ACTION1_TICKETING_SYNC_SUMMARY_BEGIN';
const SUMMARY_BLOCK_END = 'ACTION1_TICKETING_SYNC_SUMMARY_END';
const LEGACY_SUMMARY_BLOCK_BEGIN = 'HALO_PSA_SYNC_SUMMARY_BEGIN';
const LEGACY_SUMMARY_BLOCK_END = 'HALO_PSA_SYNC_SUMMARY_END';
const CONNECTWISE_FAILURES_BEGIN = 'CONNECTWISE_CREATE_FAILURES_BEGIN';
const CONNECTWISE_FAILURES_END = 'CONNECTWISE_CREATE_FAILURES_END';
const ACTION1_FAILURES_BEGIN = 'ACTION1_TICKETING_COLLECTION_FAILURES_BEGIN';
const ACTION1_FAILURES_END = 'ACTION1_TICKETING_COLLECTION_FAILURES_END';
const SAFE_FAILURE_CATEGORIES = new Set(['validation', 'authentication', 'authorization', 'rate_limit', 'http_error', 'http_5xx', 'network']);
const SAFE_FAILURE_FIELDS = new Set(['board', 'status/id', 'type/id', 'summary', 'company/id']);
const SUSPICIOUS_FAILURE_TEXT = /(?:secret|token|authorization|bearer|password|api.?key|cookie|ticket description|internal note|private.?key)/i;

export function normalizeRunStatus(rawStatus) {
  const value = String(rawStatus || '').trim().toLowerCase();

  if (!value) {
    return 'Not started';
  }
  if (value === 'running' || value === 'in progress') {
    return 'Running';
  }
  if (value === 'completed' || value === 'success' || value === 'succeeded') {
    return 'Completed';
  }
  if (value === 'interrupted') {
    return 'Interrupted';
  }
  if (value === 'failed' || value === 'error') {
    return 'Failed';
  }

  return String(rawStatus || '').trim() || 'Not started';
}

export function formatDateTime(value) {
  if (!value) {
    return 'Not yet recorded';
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return 'Not yet recorded';
  }

  return parsed.toLocaleString();
}

export function extractTotals(details) {
  const defaults = { created: 0, updated: 0, skipped: 0, failed: 0 };
  const parsed = normalizeDetailsPayload(details);
  const text = parsed.text;

  if (!text && !parsed.object) {
    return defaults;
  }

  const summary = extractStructuredSummary(parsed.object, text);
  if (summary) {
    return {
      created: Number(summary.created || 0),
      updated: Number(summary.updated || 0),
      skipped: Number(summary.skipped || 0),
      failed: Number(summary.failed || 0)
    };
  }

  const delimitedSummary = extractDelimitedSummaryBlock(text);
  if (delimitedSummary) {
    return {
      created: readCountFromText(delimitedSummary, 'created'),
      updated: readCountFromText(delimitedSummary, 'updated'),
      skipped: readCountFromText(delimitedSummary, 'skipped'),
      failed: readCountFromText(delimitedSummary, 'failed')
    };
  }

  return {
    created: readCountFromText(text, 'created'),
    updated: readCountFromText(text, 'updated'),
    skipped: readCountFromText(text, 'skipped'),
    failed: readCountFromText(text, 'failed')
  };
}

export function buildHistoryRows(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const totals = extractTotals(row?.details);
    const normalizedDetails = normalizeDetailsPayload(row?.details);
    const provider = extractProviderAttribution(row?.details, normalizedDetails.text);
    const failureDetails = extractFailureDetails(normalizedDetails.text);

    const marketplaceStatus = normalizeRunStatus(row?.status);
    const outcome = extractApplicationOutcome(normalizedDetails.text);
    return {
      id: row?.id ?? null,
      started: formatDateTime(row?.timestamp),
      result: outcome || marketplaceStatus,
      marketplaceStatus,
      created: totals.created,
      updated: totals.updated,
      skipped: totals.skipped,
      failed: totals.failed,
      actionId: String(row?.action_id || '').trim(),
      actionLabel: String(row?.action_label || '').trim(),
      providerId: provider.providerId,
      providerLabel: provider.providerLabel,
      details: normalizedDetails.text,
      failureDetails,
      failureDetailsRemaining: Number(failureDetails.remaining || 0),
      assetsProcessed: Number(row?.assets_processed || 0)
    };
  });
}

export function extractFailureDetails(detailsText) {
  const text = String(detailsText || '');
  const start = text.indexOf(CONNECTWISE_FAILURES_BEGIN);
  const end = text.indexOf(CONNECTWISE_FAILURES_END, start + CONNECTWISE_FAILURES_BEGIN.length);
  const action1Start = text.indexOf(ACTION1_FAILURES_BEGIN);
  const action1End = text.indexOf(ACTION1_FAILURES_END, action1Start + ACTION1_FAILURES_BEGIN.length);
  let action1 = [];
  let remaining = 0;
  if (action1Start >= 0 && action1End >= 0) {
    try {
      const parsed = JSON.parse(text.slice(action1Start + ACTION1_FAILURES_BEGIN.length, action1End).trim());
      const rows = Array.isArray(parsed) ? parsed : parsed?.items;
      remaining = Number.isInteger(parsed?.remaining) && parsed.remaining > 0 ? parsed.remaining : 0;
      action1 = (Array.isArray(rows) ? rows : []).map(normalizeAction1Failure).filter(Boolean).slice(0, 3);
    } catch { action1 = []; }
  }
  if (start < 0 || end < 0) { if (action1.length) action1.remaining = remaining; return action1; }
  const json = text.slice(start + CONNECTWISE_FAILURES_BEGIN.length, end).trim();
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    const connectWise = parsed.map(normalizeFailureDetail).filter(Boolean).slice(0, 3);
    const allDetails = [...action1, ...connectWise];
    const combined = allDetails.slice(0, 3);
    combined.remaining = remaining + Math.max(0, allDetails.length - combined.length);
    return combined;
  } catch {
    return [];
  }
}

function normalizeAction1Failure(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const organization = String(value.organization || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120);
  const stage = String(value.stage || '');
  const category = String(value.category || '');
  const status = value.status === undefined ? null : Number(value.status);
  if (!organization || !['ENDPOINTS', 'VULNERABILITY', 'UPDATE', 'AUTOMATION_FAILED', 'COLLECTION'].includes(stage)
    || !['rate_limit', 'http_5xx', 'http_error', 'network', 'collection_error'].includes(category)
    || (status !== null && (!Number.isInteger(status) || status < 400 || status > 599))) return null;
  return { kind: 'action1', organization, stage, ...(status ? { status } : {}), category, reason: 'collection_failed' };
}

export function extractApplicationOutcome(text) {
  const match = String(text || '').match(/(?:^|\r?\n)(?:\d{2}:\d{2}:\d{2} - )?ACTION1_TICKETING_OUTCOME:\s*(Completed|Warning|Failed)(?:\r?\n|$)/i);
  if (!match) return '';
  return match[1][0].toUpperCase() + match[1].slice(1).toLowerCase();
}

function normalizeFailureDetail(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const category = String(value.category || '');
  const status = value.status === undefined || value.status === null ? null : Number(value.status);
  const count = Number(value.count);
  if (!SAFE_FAILURE_CATEGORIES.has(category) || (status !== null && (!Number.isInteger(status) || status < 400 || status > 599))
    || !Number.isInteger(count) || count < 1 || count > 1000000) return null;
  let field;
  let message = '';
  if (category === 'validation') {
    if (!SAFE_FAILURE_FIELDS.has(value.field) || typeof value.message !== 'string') return null;
    message = value.message.trim();
    if (!message || message.length > 180 || /[\u0000-\u001f\u007f]/.test(message) || SUSPICIOUS_FAILURE_TEXT.test(message)
      || !isSafeConnectWiseValidationMessage(value.field, message)) message = '';
    else field = value.field;
  }
  return { ...(status ? { status } : {}), category, ...(field ? { field } : {}), message, count };
}

function isSafeConnectWiseValidationMessage(field, message) {
  if (field === 'board') return message === 'Cannot find default team for board specified';
  if (field === 'status/id') return /^Service Status \d{1,12} not found for Service Board \d{1,12}$/i.test(message);
  if (field === 'type/id') return /^Service Type \d{1,12} not found for Service Board \d{1,12}$/i.test(message);
  if (field === 'summary') return /^The summary field is required\.?$/i.test(message);
  if (field === 'company/id') return /^This company is in a status that does not allow saving Service Ticket\.?$/i.test(message);
  return false;
}

function extractProviderAttribution(details, detailsText) {
  let parsed = details;
  if (typeof details === 'string') {
    try { parsed = JSON.parse(details); } catch { parsed = null; }
  }
  const candidates = [
    parsed,
    parsed?.result,
    parsed?.details,
    parsed?.provider,
    parsed?.details?.provider
  ].filter((value) => value && typeof value === 'object');
  let providerId = '';
  let providerLabel = '';
  for (const value of candidates) {
    providerId ||= normalizeProviderId(value.providerId || value.provider?.id || value.id);
    providerLabel ||= normalizeProviderLabel(value.providerLabel || value.provider?.label || value.label);
  }
  const text = String(detailsText || '');
  if (!providerId) providerId = normalizeProviderId(readLineValue(text, 'providerId'));
  if (!providerLabel) providerLabel = normalizeProviderLabel(readLineValue(text, 'providerLabel'));
  if (!providerLabel && providerId === 'connectwise-psa') providerLabel = 'ConnectWise PSA';
  return { providerId, providerLabel: providerLabel || 'Provider not recorded' };
}

function readLineValue(text, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = String(text || '').match(new RegExp(`(?:^|\\r?\\n)(?:\\d{2}:\\d{2}:\\d{2} - )?${escaped}\\s*:\\s*([^\\r\\n]{1,160})`, 'i'));
  return match?.[1]?.trim() || '';
}

function normalizeProviderId(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) ? id : '';
}

function normalizeProviderLabel(value) {
  const label = typeof value === 'string' ? value.trim() : '';
  if (!label || label.length > 80 || /[\r\n]|(?:secret|token|password|authorization|bearer)/i.test(label)) return '';
  return label;
}

function normalizeDetailsPayload(details) {
  if (details && typeof details === 'object') {
    try {
      return {
        object: details,
        text: JSON.stringify(details)
      };
    } catch {
      return {
        object: details,
        text: ''
      };
    }
  }

  const text = String(details || '').trim();
  return {
    object: null,
    text
  };
}

function extractStructuredSummary(detailsObject, detailsText) {
  if (detailsObject && typeof detailsObject === 'object') {
    const summary = detailsObject?.summary || detailsObject?.details?.summary || detailsObject;
    if (summary && typeof summary === 'object') {
      return summary;
    }
  }

  if (!detailsText) {
    return null;
  }

  try {
    const parsed = JSON.parse(detailsText);
    const summary = parsed?.summary || parsed?.details?.summary || parsed;
    return summary && typeof summary === 'object' ? summary : null;
  } catch {
    return null;
  }
}

function extractDelimitedSummaryBlock(detailsText) {
  const text = String(detailsText || '');
  if (!text) {
    return '';
  }

  const begin = text.includes(SUMMARY_BLOCK_BEGIN) ? SUMMARY_BLOCK_BEGIN : LEGACY_SUMMARY_BLOCK_BEGIN;
  const end = begin === SUMMARY_BLOCK_BEGIN ? SUMMARY_BLOCK_END : LEGACY_SUMMARY_BLOCK_END;
  const startIndex = text.indexOf(begin);
  if (startIndex < 0) {
    return '';
  }

  const afterBegin = startIndex + begin.length;
  const endIndex = text.indexOf(end, afterBegin);
  if (endIndex < 0) {
    return '';
  }

  return text.slice(afterBegin, endIndex).trim();
}

function readCountFromText(text, label) {
  const match = String(text || '').match(new RegExp(`(?:^|\\n|\\r)\\s*${label}\\s*[:=]\\s*(\\d+)`, 'i'));
  return match ? Number(match[1]) : 0;
}
