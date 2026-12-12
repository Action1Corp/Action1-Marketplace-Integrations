import { useEffect, useMemo, useState } from 'react';
import { UI_PROVIDER_REGISTRY, listSelectableProviders } from './providerRegistry';
import { buildConnectionPayload, cancelConnectionSecretReplacement, hasUnsavedConnectionChanges, resolveConnectionFooterFeedback, saveConnectionSettings } from './connectionState.mjs';
import { buildConnectionSettingsPayload } from './settingsSavePayload.mjs';

const MASK = '***';
const page = { width: '100%', maxWidth: 880, margin: '0 auto', display: 'grid', gap: 16, color: '#1f1f1f', fontFamily: 'Arial, Helvetica, sans-serif' };
const title = { margin: 0, fontSize: 26, lineHeight: 1.2, fontWeight: 700 };
const description = { margin: 0, color: '#595959', fontSize: 14, lineHeight: 1.5 };
const headerTitle = { margin: 0, fontSize: 16, lineHeight: 1.3, fontWeight: 700 };
const headerDescription = { margin: 0, color: '#595959', fontSize: 13, lineHeight: 1.5 };

function Connection({ integration }) {
  const [settings, setSettings] = useState({});
  const [savedSettings, setSavedSettings] = useState({});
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
      setSavedSettings(next);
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
      await saveConnectionSettings(fetch, payload);
      const next = { ...settings, ...payload };
      if (secretKeys.size && payload[[...secretKeys][0]]) {
        const key = [...secretKeys][0]; next[key] = MASK; setStoredSecrets((current) => ({ ...current, [key]: true }));
      }
      setSettings(next); setSavedSettings(next); setReplacePrivateKey(false); setSaveMessage('Connection settings saved successfully.');
    } catch (error) { setSaveMessage(error?.message || 'Unable to save connection settings.'); }
    finally { setSaving(false); }
  };

  if (loading) return <div style={{ padding: '2rem' }}>Loading connection...</div>;
  if (!provider) return <div style={{ padding: '2rem' }}>This ticketing system is not available in this package version.</div>;
  const ConnectionFields = provider.ConnectionFields;
  const key = 'TicketingProvider_connectwise_psa_PrivateApiKey';
  const hasUnsavedChanges = hasUnsavedConnectionChanges({
    settings,
    savedSettings,
    provider,
    sensitiveSettingKeys: secretKeys,
    customServerKey: 'TicketingProvider_connectwise_psa_CustomServer'
  });
  const footerFeedback = resolveConnectionFooterFeedback({ saveMessage, hasUnsavedChanges });
  return <div style={page}>
    <header style={{ display: 'grid', gap: 6 }}><h1 className="page-title" style={title}>Connection</h1><p style={description}>Select a ticketing system and configure the connection used to create and manage tickets from Action1.</p></header>
    <form onSubmit={save} style={{ minWidth: 0 }}>
      <section className="glass-panel" style={{ padding: 0, overflow: 'hidden', background: '#fff', border: '1px solid #dcdcdc', borderRadius: 10 }}>
        <div style={{ padding: '20px 24px', borderBottom: '1px solid #ececec', display: 'grid', gap: 14 }}>
          <div style={{ display: 'grid', gap: 4 }}><h2 style={headerTitle}>Ticketing system</h2><p style={headerDescription}>Choose a ticketing system to configure its connection settings.</p></div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0, flexWrap: 'wrap' }}>
            <div aria-hidden="true" style={{ flex: '0 0 auto', width: 40, height: 40, borderRadius: 8, background: '#eef2fa', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#0b3a8f', pointerEvents: 'none' }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false"><path d="M4 7h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4z"/><path d="M10 7v12" strokeDasharray="2 2"/></svg>
            </div>
            <div style={{ position: 'relative', width: '100%', maxWidth: 420, minWidth: 0 }}>
              <label htmlFor="connection-provider" style={{ position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap', border: 0 }}>Ticketing system</label>
              <select id="connection-provider" aria-label="Ticketing system" required value={providerId} onChange={(event) => updateProvider(event.target.value)} style={{ width: '100%', height: 40, boxSizing: 'border-box', appearance: 'none', padding: '0 36px 0 12px', border: '1px solid #c9cdd3', borderRadius: 6, background: '#fff', color: '#1f1f1f', fontSize: 14, fontWeight: 700 }}>
                {listSelectableProviders().map((item) => <option key={item.providerId} value={item.providerId}>{item.label}</option>)}
              </select>
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#595959" strokeWidth="2" strokeLinecap="round" style={{ position: 'absolute', right: 12, top: 12, pointerEvents: 'none' }}><path d="m6 9 6 6 6-6"/></svg>
            </div>
          </div>
        </div>
        <div style={{ padding: '20px 24px 24px', display: 'grid', gap: 18 }}>
          <div style={{ display: 'grid', gap: 4 }}>
            <h2 style={headerTitle}>{provider.connectionTitle || `${provider.label} API`}</h2>
            <p style={headerDescription}>{provider.connectionDescription || `Enter the API credentials required to connect to ${provider.label}.`}</p>
          </div>
          <ConnectionFields
            settings={settings}
            setSettings={setSettings}
            storedSecrets={storedSecrets}
            editing
            replacePrivateKey={replacePrivateKey}
            onReplaceKey={() => { setReplacePrivateKey(true); setSettings((current) => ({ ...current, [key]: '' })); }}
            onCancelReplace={() => {
              setReplacePrivateKey(false);
              setSettings((current) => cancelConnectionSecretReplacement(current, key, Boolean(storedSecrets[key])));
            }}
          />
        </div>
        <style>{`@media (max-width: 900px) { .action1-ticketing-connection-footer { flex-wrap: wrap !important; } .action1-ticketing-connection-footer-group { flex-basis: 100%; } .action1-ticketing-connection-save-group { justify-content: flex-end; } }`}</style>
        <footer className="action1-ticketing-connection-footer" style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', flexWrap: 'nowrap', padding: '14px 24px', borderTop: '1px solid #ececec', background: '#fafafa' }}>
          <div className="action1-ticketing-connection-footer-group" style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            <button className="btn-secondary" type="button" onClick={testConnection} disabled={validating}>{validating ? 'Testing connection...' : 'Test Connection'}</button>
            {validationResult && <p role="status" style={{ margin: 0, color: validationResult.ok === false ? '#B42318' : '#15803D', fontSize: 13 }}>{validationResult.message || (validationResult.ok ? 'Connection test succeeded.' : 'Connection test failed.')}</p>}
          </div>
          <div className="action1-ticketing-connection-footer-group action1-ticketing-connection-save-group" style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 12, minWidth: 0 }}>
            {footerFeedback.showUnsavedChanges && <span style={{ color: '#595959', fontSize: 13 }}>Unsaved changes</span>}
            {footerFeedback.saveMessage && <p role="status" style={{ margin: 0, color: footerFeedback.isError ? '#B42318' : '#15803D', fontSize: 13 }}>{footerFeedback.saveMessage}</p>}
            <button className="btn-primary" type="submit" disabled={saving || !hasUnsavedChanges}>{saving ? 'Saving...' : 'Save Settings'}</button>
          </div>
        </footer>
      </section>
    </form>
  </div>;
}

export default Connection;
