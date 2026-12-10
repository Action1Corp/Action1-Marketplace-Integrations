import { useEffect, useMemo, useState } from 'react';
import { UI_PROVIDER_REGISTRY, listSelectableProviders } from './providerRegistry';
import { buildConnectionPayload } from './connectionState.mjs';
import { buildConnectionSettingsPayload } from './settingsSavePayload.mjs';

const MASK = '***';
const page = { width: '100%', maxWidth: 820, margin: '0 auto', display: 'grid', gap: '0.5rem' };
const title = { margin: 0, fontSize: '1.5rem', lineHeight: 1.2 };
const description = { margin: 0, color: '#526173', fontSize: '0.92rem', lineHeight: 1.6, maxWidth: 760 };

function Connection({ integration }) {
  const [settings, setSettings] = useState({});
  const [storedSecrets, setStoredSecrets] = useState({});
  const [providerId, setProviderId] = useState('connectwise-psa');
  const [loading, setLoading] = useState(true);
  const [validating, setValidating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [validationResult, setValidationResult] = useState(null);
  const [saveMessage, setSaveMessage] = useState('');
  const [replacePrivateKey, setReplacePrivateKey] = useState(false);
  const provider = UI_PROVIDER_REGISTRY[providerId];
  const secretKeys = useMemo(() => new Set((provider?.connectionSettingKeys || []).filter((key) => key.endsWith('PrivateApiKey'))), [provider]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/settings').then((response) => response.json()).then((data) => {
      if (cancelled) return;
      const next = { ...(data.settings || {}) };
      const savedProvider = String(next.TicketingActiveProvider || 'connectwise-psa');
      setProviderId(UI_PROVIDER_REGISTRY[savedProvider] ? savedProvider : 'connectwise-psa');
      for (const key of Object.keys(data.storedSecrets || {})) if (data.storedSecrets[key]) next[key] = MASK;
      setSettings(next);
      setStoredSecrets(data.storedSecrets || {});
    }).catch(() => { if (!cancelled) setSaveMessage('Unable to load saved connection settings.'); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const updateProvider = (nextId) => {
    setProviderId(nextId);
    setValidationResult(null);
    setSaveMessage('');
    setReplacePrivateKey(false);
  };

  const testConnection = async () => {
    setValidating(true); setValidationResult(null);
    try {
      const testSettings = { ...settings };
      for (const key of secretKeys) {
        if (storedSecrets[key] && !String(testSettings[key] || '').trim()) testSettings[key] = MASK;
      }
      const settingsPayload = buildConnectionPayload(testSettings, provider?.connectionSettingKeys || [], secretKeys, MASK);
      const response = await fetch(`/api/integrations/${integration}/actions/validate-configuration`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: settingsPayload, payload: { providerId } })
      });
      const result = await response.json();
      setValidationResult(response.ok ? result : { ...result, ok: false, message: result?.message || 'Unable to validate the ticketing connection.' });
    } catch { setValidationResult({ ok: false, message: 'Failed: Unable to validate the ticketing connection.' }); }
    finally { setValidating(false); }
  };

  const save = async (event) => {
    event.preventDefault(); setSaving(true); setSaveMessage('');
    try {
      const payload = buildConnectionSettingsPayload({
        settings, connectionSettingKeys: provider?.connectionSettingKeys || [], sensitiveSettingKeys: secretKeys,
        integration, customServerKey: 'TicketingProvider_connectwise_psa_CustomServer'
      });
      const response = await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.ok === false) throw new Error(result.message || 'Unable to save connection settings.');
      const next = { ...settings, ...payload };
      if (secretKeys.size && payload[[...secretKeys][0]]) {
        const key = [...secretKeys][0]; next[key] = MASK; setStoredSecrets((current) => ({ ...current, [key]: true }));
      }
      setSettings(next); setReplacePrivateKey(false); setSaveMessage('Connection settings saved successfully.');
    } catch (error) { setSaveMessage(error?.message || 'Unable to save connection settings.'); }
    finally { setSaving(false); }
  };

  if (loading) return <div style={{ padding: '2rem' }}>Loading connection...</div>;
  if (!provider) return <div style={{ padding: '2rem' }}>This ticketing system is not available in this package version.</div>;
  const ConnectionFields = provider.ConnectionFields;
  const key = 'TicketingProvider_connectwise_psa_PrivateApiKey';
  return <div style={page}>
    <header style={{ display: 'grid', gap: '0.35rem' }}><h1 className="page-title" style={title}>Connection</h1><p style={description}>Configure the connection to the ticketing system where Action1 creates and updates tickets.</p></header>
    <form onSubmit={save} style={{ display: 'grid', gap: '0.5rem' }}>
      <section className="glass-panel" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid var(--border-color)' }}><h3 style={{ margin: 0, fontSize: '1.125rem', fontWeight: 600, lineHeight: 1.25 }}>Ticketing System</h3><p style={{ margin: '0.35rem 0 0', color: '#526173' }}>Select a ticketing system and configure its API connection.</p></div>
        <div style={{ padding: '1.25rem 1.5rem 1rem' }}>
          <label style={{ display: 'grid', gap: '0.35rem', fontWeight: 700 }}><span>Ticketing system <span aria-hidden="true">*</span></span><select aria-label="Ticketing system" required value={providerId} onChange={(event) => updateProvider(event.target.value)}>{listSelectableProviders().map((item) => <option key={item.providerId} value={item.providerId}>{item.label}</option>)}</select></label>
          <ConnectionFields settings={settings} setSettings={setSettings} storedSecrets={storedSecrets} editing replacePrivateKey={replacePrivateKey} onReplaceKey={() => { setReplacePrivateKey(true); setSettings((current) => ({ ...current, [key]: '' })); }} />
        </div>
        <footer style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', alignItems: 'center', padding: '1rem 1.5rem', borderTop: '1px solid var(--border-color)' }}>
          <div><button className="btn-secondary" type="button" onClick={testConnection} disabled={validating}>{validating ? 'Testing connection...' : 'Test Connection'}</button>{validationResult && <p role="status" style={{ margin: '0.5rem 0 0', color: validationResult.ok === false ? '#B42318' : '#15803D' }}>{validationResult.message || (validationResult.ok ? 'Connection test succeeded.' : 'Connection test failed.')}</p>}</div>
          <div><button className="btn-primary" type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save Settings'}</button>{saveMessage && <p role="status" style={{ margin: '0.5rem 0 0', color: /unable|invalid|enter/i.test(saveMessage) ? '#B42318' : '#15803D' }}>{saveMessage}</p>}</div>
        </footer>
      </section>
    </form>
  </div>;
}

export default Connection;
