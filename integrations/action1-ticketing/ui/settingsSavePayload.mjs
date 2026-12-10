const SECRET_MASK = '***';

export function normalizeCustomServerInput(value) {
  const raw = String(value || '').trim();
  const withScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url;
  try { url = new URL(withScheme); } catch { throw new Error('Enter a valid HTTPS server origin.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || (url.pathname && url.pathname !== '/')) {
    throw new Error('Enter a valid HTTPS server origin without credentials, path, query, or fragment.');
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0') {
    throw new Error('Enter a public HTTPS server hostname.');
  }
  return url.origin;
}

export function buildConnectionSettingsPayload({ settings = {}, connectionSettingKeys = [], sensitiveSettingKeys = new Set(), secretMask = SECRET_MASK, integration, customServerKey } = {}) {
  const payload = { _integration: integration };
  const customKey = customServerKey;
  const customActive = !customKey || String(settings.TicketingProvider_connectwise_psa_ApiRegion || '') === 'CUSTOM';
  for (const key of connectionSettingKeys) {
    if (key === customKey && !customActive) continue;
    const value = settings[key];
    if (sensitiveSettingKeys.has(key) && (!String(value || '').trim() || value === secretMask)) continue;
    if (value !== undefined && value !== secretMask) payload[key] = key === customKey ? normalizeCustomServerInput(value) : String(value);
  }
  return payload;
}

export function buildSettingsSettingsPayload({ settings = {}, settingsSchema = [], providerSettingsKeys = [], connectionSettingKeys = [], sensitiveSettingKeys = new Set(), integration, serializeSettingValue } = {}) {
  const payload = { _integration: integration };
  const connectionKeys = new Set(connectionSettingKeys);
  for (const setting of settingsSchema) {
    if (setting.key === 'TicketingActiveProvider' || connectionKeys.has(setting.key) || sensitiveSettingKeys.has(setting.key)) continue;
    payload[setting.key] = serializeSettingValue(setting, settings);
  }
  for (const key of providerSettingsKeys) {
    if (connectionKeys.has(key) || sensitiveSettingKeys.has(key) || Object.hasOwn(payload, key)) continue;
    if (settings[key] !== undefined) payload[key] = String(settings[key]);
  }
  return payload;
}
