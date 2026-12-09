const { createHash } = require('node:crypto');
const { isIP } = require('node:net');
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function offsetMinutes(offset) {
  if (!/^[+-](?:0\d|1[0-4]):[0-5]\d$/.test(offset || '') || (offset.slice(1, 3) === '14' && offset.slice(4) !== '00')) {
    throw new Error('Set a confirmed source timezone offset, such as +00:00.');
  }
  return (offset[0] === '-' ? -1 : 1) * (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4)));
}

function apiTime(epochMs, offset) {
  return new Date(epochMs + offsetMinutes(offset) * 60000).toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
}

function redact(value, secrets = []) {
  if (Array.isArray(value)) return value.map(item => redact(item, secrets));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
    /password|secret|token|authorization|api[_-]?key|credential/i.test(key) ? '[REDACTED]' : redact(item, secrets)]));
  if (typeof value !== 'string') return value;
  let result = value;
  for (const secret of secrets.filter(Boolean)) result = result.split(secret).join('[REDACTED]');
  return result.replace(/((?:password|client_secret|access_token|api_key|authorization)=)[^&\s]+/gi, '$1[REDACTED]');
}

function normalize(event, connectionId, config, secrets = []) {
  event = redact(event, secrets);
  if (!/^\d+$/.test(String(event.id || ''))) throw new Error('Audit event missing sequential ID; checkpoint unchanged.');
  const rawTime = String(event.timestamp || '');
  const wallTime = rawTime.replace(/^(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})$/, '$1T$2:$3:$4');
  const instant = Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(wallTime) ? wallTime : wallTime + 'Z');
  if (!Number.isFinite(instant) || !wallTime.includes('T')) throw new Error('Invalid audit timestamp; checkpoint unchanged.');
  const srcIp = event.event === 'Login' ? String(event.description || '').match(/(?:\d{1,3}\.){3}\d{1,3}/g)?.find(value => isIP(value)) : undefined;
  return {
    time: instant / 1000, source: 'action1:audit', sourcetype: 'action1:audit', index: config.index,
    event: {
      schema_version: 1, event_id: hash([connectionId, String(event.id)]), action1_event_id: String(event.id),
      timestamp_utc: new Date(instant).toISOString(), user: event.user_name, user_id: event.user_id,
      organization_id: event.org_id, organization_name: event.org_name, action: event.event,
      resource: event.object_url, outcome: event.status_message, ...(srcIp ? { src_ip: srcIp } : {}),
      original_event: redact(event, secrets)
    }
  };
}

module.exports = { hash, offsetMinutes, apiTime, normalize, redact };
