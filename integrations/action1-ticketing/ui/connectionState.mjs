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
