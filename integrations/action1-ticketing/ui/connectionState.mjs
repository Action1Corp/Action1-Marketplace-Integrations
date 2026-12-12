import { normalizeCustomServerInput } from './settingsSavePayload.mjs';

const SECRET_MASK = '***';

export function hasSavedConnection({ providerId, provider, savedSettings = {}, storedSecrets = {} } = {}) {
  if (!provider || provider.providerId !== providerId || provider.available !== true || provider.contractMajor !== 1) return false;
  const keys = provider.connectionSettingKeys || [];
  const customServerKey = providerId === 'connectwise-psa' ? 'TicketingProvider_connectwise_psa_CustomServer' : null;
  const requiredKeys = keys.filter((key) => key !== customServerKey);
  if (!requiredKeys.length || !requiredKeys.every((key) => String(savedSettings[key] || '').trim() || storedSecrets[key])) return false;
  if (customServerKey && String(savedSettings.TicketingProvider_connectwise_psa_ApiRegion || '') === 'CUSTOM'
    && !String(savedSettings[customServerKey] || '').trim() && !storedSecrets[customServerKey]) return false;
  return true;
}

export function hasUnsavedConnectionChanges({ settings = {}, savedSettings = {}, provider, sensitiveSettingKeys = new Set(), customServerKey } = {}) {
  if (!provider?.connectionSettingKeys?.length) return false;
  const keys = provider.connectionSettingKeys;
  for (const key of keys) {
    if (!(sensitiveSettingKeys.has(key) || key.endsWith('_PrivateApiKey'))) continue;
    const current = String(settings[key] ?? '');
    const saved = String(savedSettings[key] ?? '');
    if (current !== saved && current !== SECRET_MASK && current.trim()) return true;
  }

  const canonicalValue = (source, key) => {
    const raw = source[key] == null ? '' : String(source[key]);
    if (key === customServerKey && String(source.TicketingProvider_connectwise_psa_ApiRegion || '') === 'CUSTOM' && raw.trim()) {
      try { return normalizeCustomServerInput(raw); } catch { return raw.trim(); }
    }
    return raw;
  };
  const currentCustomActive = !customServerKey || String(settings.TicketingProvider_connectwise_psa_ApiRegion || '') === 'CUSTOM';
  const savedCustomActive = !customServerKey || String(savedSettings.TicketingProvider_connectwise_psa_ApiRegion || '') === 'CUSTOM';
  for (const key of keys) {
    if (sensitiveSettingKeys.has(key) || key.endsWith('_PrivateApiKey')) continue;
    if (key === customServerKey && !currentCustomActive && !savedCustomActive) continue;
    if (canonicalValue(settings, key) !== canonicalValue(savedSettings, key)) return true;
  }
  return false;
}

export function cancelConnectionSecretReplacement(settings = {}, key, hasStoredSecret = false) {
  if (!hasStoredSecret || !key) return settings;
  return { ...settings, [key]: SECRET_MASK };
}

export async function saveConnectionSettings(fetcher, payload) {
  const response = await fetcher('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.ok === false) throw new Error(result.message || 'Unable to save connection settings.');
  return result;
}

export function resolveConnectionFooterFeedback({ saveMessage = '', hasUnsavedChanges = false } = {}) {
  const message = String(saveMessage || '');
  const isError = Boolean(message && message !== 'Connection settings saved successfully.');
  if (isError) {
    return { showUnsavedChanges: false, saveMessage: message, isError: true };
  }
  if (message && !hasUnsavedChanges) return { showUnsavedChanges: false, saveMessage: message, isError: false };
  return { showUnsavedChanges: Boolean(hasUnsavedChanges), saveMessage: '', isError: false };
}

export function resolveConnectionMode({ hasSavedConnection: saved, expanded } = {}) {
  if (!saved) return 'new';
  return expanded ? 'editing' : 'collapsed';
}

export function shouldShowUnavailableProvider({ providerId, registry = {} } = {}) {
  const provider = registry[providerId];
  return !provider || provider.available !== true || provider.contractMajor !== 1;
}

export function buildConnectionPayload(currentSettings = {}, connectionSettingKeys = [], sensitiveKeys = new Set(), secretMask = '***') {
  const payload = { _secretModes: {} };
  for (const key of connectionSettingKeys) {
    const value = currentSettings[key];
    const isStoredSecret = sensitiveKeys.has(key) || key.endsWith('_PrivateApiKey');
    if (isStoredSecret && (value === secretMask || value === undefined)) {
      payload._secretModes[key] = 'stored';
      continue;
    }
    if (value !== undefined) payload[key] = value;
  }
  return payload;
}
