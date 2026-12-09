import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Save, ShieldCheck, Radio, Database, RefreshCw, ListFilter, BookOpen } from 'lucide-react';
import settingsSchema from './settingsSchema.json';
import pollingPolicy from '../pollingPolicy.json';
import eventTypes from '../eventTypes.json';
import { SECRET_MASK, browserTimezone, groupSettings, scheduleKey, timezoneKey } from './viewToolkit.jsx';
import { dashboardStyles } from './dashboardStyles';
import { screenStyles } from './screenStyles';
import { selectedOrganizationIds, organizationOptions as mergeOrganizationOptions } from './organizationOptions.mjs';

const sensitive = new Set(settingsSchema.filter(s => s.type === 'secret' || s.sensitive).map(s => s.key));
const fieldCopy = {
  SplunkHecUrl: ['HEC event URL', 'Use HTTPS and the /services/collector/event endpoint. Certificate verification stays enabled.'],
  SplunkHecToken: ['HEC token', 'Use a token restricted to your destination index.'],
  SplunkIndex: ['Destination index', 'The index where Splunk will store your audit events.'],
  SplunkOrganizationIds: ['Organizations', 'Uncheck organizations to limit collection. Account-wide activity is always included.'],
  SplunkBackfillHours: ['Initial backfill (hours)', 'First collection only. Default 30 days (720 hours); range 1–720 hours. Existing checkpoints are preserved.'],
  SplunkMaxPending: ['Maximum buffered events', 'Default 10,000; range 1–100,000 whole events. Collection stops at this limit until delivery recovers.']
};

export default function Settings({ integration }) {
  const [meta, setMeta] = useState(null);
  const [settings, setSettings] = useState({});
  const [storedSecrets, setStoredSecrets] = useState({});
  const [notice, setNotice] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [validating, setValidating] = useState(false);
  const [validation, setValidation] = useState(null);
  const [organizations, setOrganizations] = useState([]);
  const [organizationsLoading, setOrganizationsLoading] = useState(true);
  const [organizationMessage, setOrganizationMessage] = useState('');
  const [organizationRevision, setOrganizationRevision] = useState(0);
  const supportsSchedule = Boolean(meta?.operations?.schedule || meta?.operations?.run);
  const supportsValidation = Boolean(meta?.operations?.validate);

  useEffect(() => {
    let active = true;
    setMeta(null); setLoadError(''); setNotice(null); setValidation(null);
    const read = async url => { const r = await fetch(url); if (!r.ok) throw new Error(); return r.json(); };
    Promise.all([read(`/api/marketplace/${integration}`), read('/api/settings')])
      .then(([nextMeta, data]) => {
        if (!active) return;
        const nextSettings = { ...(data.settings || {}) };
        for (const setting of settingsSchema) {
          if (setting.defaultValue != null && (nextSettings[setting.key] == null || nextSettings[setting.key] === '')) nextSettings[setting.key] = setting.defaultValue;
        }
        for (const key of sensitive) if (data.storedSecrets?.[key]) nextSettings[key] = SECRET_MASK;
        if (!nextSettings[timezoneKey(integration)]) nextSettings[timezoneKey(integration)] = browserTimezone();
        setMeta(nextMeta); setSettings(nextSettings); setStoredSecrets(data.storedSecrets || {});
      }).catch(() => { if (active) setLoadError('Unable to load settings. Reload the page to try again.'); });
    return () => { active = false; };
  }, [integration]);

  useEffect(() => {
    let active = true;
    setOrganizationsLoading(true); setOrganizationMessage('');
    fetch(`/api/integrations/${integration}/actions/list-organizations`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
    }).then(async response => {
      const result = await response.json();
      if (!response.ok || result.ok === false) throw new Error(result.message || 'Unable to load organizations. Retry to load the available choices.');
      if (active) { setOrganizations(result.organizations || []); setOrganizationMessage(result.message || ''); }
    }).catch(error => { if (active) setOrganizationMessage(error.message || 'Unable to load organizations. Existing selections have been kept.'); })
      .finally(() => { if (active) setOrganizationsLoading(false); });
    return () => { active = false; };
  }, [integration, organizationRevision]);

  const save = async event => {
    event.preventDefault();
    if (backfillInvalid) { setNotice({ error: true, text: 'Initial backfill must be a whole number from 1 to 720 hours.' }); return; }
    if (bufferInvalid) { setNotice({ error: true, text: 'Maximum buffered events must be a whole number from 1 to 100,000.' }); return; }
    const payload = { _integration: integration };
    for (const setting of settingsSchema) {
      if (sensitive.has(setting.key) && settings[setting.key] === SECRET_MASK) continue;
      payload[setting.key] = setting.type === 'checkbox'
        ? ([true, 'true', '1'].includes(settings[setting.key]) ? 'true' : 'false')
        : (settings[setting.key] ?? '');
    }
    if (supportsSchedule) {
      payload[scheduleKey(integration)] = settings[scheduleKey(integration)] || '';
      payload[timezoneKey(integration)] = settings[timezoneKey(integration)] || browserTimezone();
    }
    setSaving(true); setNotice(null);
    try {
      const r = await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      if (!r.ok) { const result = await r.json().catch(() => ({})); throw new Error(result.error || 'Unable to save settings.'); }
      setNotice({ text: 'Settings saved successfully.' });
    } catch (error) { setNotice({ error: true, text: error.message || 'Unable to save settings. Check your connection and try again.' }); }
    finally { setSaving(false); }
  };
  const validate = async () => {
    setValidating(true); setValidation(null);
    const payload = { integration, _secretModes: {} };
    for (const setting of settingsSchema) {
      if (sensitive.has(setting.key) && settings[setting.key] === SECRET_MASK) payload._secretModes[setting.key] = 'stored';
      else payload[setting.key] = settings[setting.key] ?? '';
    }
    try {
      const r = await fetch('/api/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await r.json();
      setValidation(r.ok ? data[integration] || data : { ok: false, message: data.message || data.error || 'Unable to validate configuration.' });
    } catch { setValidation({ ok: false, message: 'Unable to validate configuration. Check your connection and try again.' }); }
    finally { setValidating(false); }
  };

  const enabled = [true, 'true', '1'].includes(settings.SplunkLiveForwardingEnabled);
  const selectedOrganizations = selectedOrganizationIds(settings.SplunkOrganizationIds);
  const organizationOptions = mergeOrganizationOptions(organizations, selectedOrganizations);
  const allOrganizations = selectedOrganizations.length === 0;
  const selectedEventTypes = String(settings.SplunkEventTypes || '').split(',').map(value => value.trim()).filter(Boolean);
  const eventTypeOptions = [...new Set([...eventTypes, ...selectedEventTypes])];
  const allEventTypes = selectedEventTypes.length === 0;
  const toggleEventType = (type, checked) => {
    const current = allEventTypes ? eventTypeOptions : selectedEventTypes;
    const next = checked ? [...new Set([...current, type])] : current.filter(value => value !== type);
    if (!next.length) { setNotice({ error: true, text: 'Keep at least one event type selected. Pause live forwarding to stop collection.' }); return; }
    setSettings(current => ({ ...current, SplunkEventTypes: next.length === eventTypeOptions.length ? '' : next.sort().join(',') }));
  };
  const toggleOrganization = (id, checked) => {
    const current = allOrganizations ? organizationOptions.map(org => org.id) : selectedOrganizations;
    const next = checked ? [...new Set([...current, id])] : current.filter(value => value !== id);
    if (!next.length) { setNotice({ error: true, text: 'Keep at least one organization selected. Use Select all to include all authorized organizations.' }); return; }
    setSettings(current => ({ ...current, SplunkOrganizationIds: next.sort().join(',') }));
  };
  const backfillValue = settings.SplunkBackfillHours;
  const backfillInvalid = backfillValue != null && backfillValue !== '' && (!Number.isInteger(Number(backfillValue)) || Number(backfillValue) < 1 || Number(backfillValue) > 720);
  const bufferValue = settings.SplunkMaxPending;
  const bufferInvalid = bufferValue != null && bufferValue !== '' && (!Number.isInteger(Number(bufferValue)) || Number(bufferValue) < 1 || Number(bufferValue) > 100000);
  const grouped = groupSettings(settingsSchema);
  return <div className="a1-splunk">
    <style>{dashboardStyles + screenStyles}</style>
    <form onSubmit={save} aria-busy={saving || validating}>
      <header className="sp-heading">
        <div><p className="sp-eyebrow">Splunk integration</p><h1>Integration settings</h1><p className="sp-subtitle">Manage your destination, audit collection and polling schedule.</p></div>
        <div className="sp-actions"><button className="sp-button sp-primary" type="submit" disabled={!meta || saving || validating}><Save size={15} aria-hidden="true" />{saving ? 'Saving…' : 'Save settings'}</button></div>
      </header>
      {loadError && <div className="sp-notice sp-error" role="alert">{loadError}</div>}
      {!meta && !loadError && <div className="sp-panel sp-operations" role="status">Loading settings…</div>}
      {notice && <div className={`sp-notice${notice.error ? ' sp-error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.text}</div>}
      {meta && <>
        <section className="sp-panel sp-status" aria-label="Live forwarding">
          <div className="sp-route"><span className="sp-app-icon"><Radio size={22} aria-hidden="true" /></span><div><h2>Live forwarding</h2><p className="sp-route-detail">Automatically collect Action1 audit events and send them to Splunk.</p></div></div>
          <label className="sp-toggle-label"><input className="sp-toggle" type="checkbox" role="switch" checked={enabled} onChange={event => setSettings(current => ({ ...current, SplunkLiveForwardingEnabled: event.target.checked }))} disabled={saving || validating} /><span>{enabled ? 'Enabled' : 'Paused'}</span></label>
          {supportsSchedule && <div className="sp-forwarding-schedule sp-field"><label htmlFor="splunk-polling">Polling interval</label><select id="splunk-polling" className="sp-input" value={settings[scheduleKey(integration)] ?? pollingPolicy.defaultSchedule} disabled={saving || validating} aria-describedby="splunk-polling-help" onChange={event => setSettings(current => ({ ...current, [scheduleKey(integration)]: event.target.value }))}>{pollingPolicy.options.map(option => <option key={option.cron} value={option.cron}>{option.label}</option>)}<option value="">Manual only</option></select><p className="sp-hint" id="splunk-polling-help">Initial backfill runs continuously until caught up. Then polling defaults to every 15 minutes, with a 5-minute minimum. Manual only disables automatic collection.</p></div>}
        </section>
        {Object.entries(grouped).filter(([name]) => name !== 'Live Forwarding').map(([groupName, fields]) => {
          if (groupName === 'Event Types') return <section key={groupName} className="sp-panel sp-form-section" aria-labelledby="splunk-event-types-title">
            <div className="sp-section-title"><span className="sp-app-icon"><ListFilter size={20} aria-hidden="true" /></span><div><h2 id="splunk-event-types-title">Event types</h2><p className="sp-route-detail">Choose which Action1 audit events to collect.</p></div></div>
            <div className="sp-org-controls sp-event-controls"><span className="sp-hint">{allEventTypes ? 'All event types selected' : `${selectedEventTypes.length} selected`}</span><button className="sp-button" type="button" disabled={saving || validating || allEventTypes} onClick={() => setSettings(current => ({ ...current, SplunkEventTypes: '' }))}>Select all</button></div>
            <div className="sp-event-list" role="group" aria-labelledby="splunk-event-types-title" aria-describedby="splunk-event-types-help">{eventTypeOptions.map(type => <label key={type} className="sp-org-option"><input type="checkbox" checked={allEventTypes || selectedEventTypes.includes(type)} disabled={saving || validating} onChange={event => toggleEventType(type, event.target.checked)} /><span className="sp-org-name">{type}</span></label>)}</div>
            <p className="sp-hint" id="splunk-event-types-help">All types, including GET, are included by default. Changes apply from saved collection progress; events already buffered or in Splunk are kept.</p>
          </section>;
          const destination = groupName === 'Splunk Destination'; const Icon = destination ? ShieldCheck : Database;
          return <section key={groupName} className="sp-panel sp-form-section">
            <div className="sp-section-title"><span className="sp-app-icon"><Icon size={20} aria-hidden="true" /></span><div><h2>{destination ? 'Splunk destination' : 'Audit collection'}</h2><p className="sp-route-detail">{destination ? 'Connect your audit pipeline to Splunk HTTP Event Collector.' : 'Choose organizations, initial history and local buffer limits.'}</p>{destination && <p className="sp-route-detail"><Link className="sp-link" to={`/apps/${integration}/docs`} target="_blank" rel="noopener noreferrer" title="Open setup documentation in a new tab"><BookOpen size={14} aria-hidden="true" />How to configure Splunk</Link></p>}</div></div>
            <div className="sp-fields">{fields.map(setting => {
              const [label, help] = fieldCopy[setting.key] || [setting.label, '']; const id = `${integration}-${setting.key}`;
              return <div className={`sp-field${['SplunkHecUrl','SplunkHecToken','SplunkOrganizationIds'].includes(setting.key) ? ' sp-field-wide' : ''}`} key={setting.key}>
                <label id={`${id}-label`} htmlFor={setting.key === 'SplunkOrganizationIds' ? undefined : id}>{label}{setting.required && <span className="sp-required" aria-label="required"> *</span>}</label>
                {setting.key === 'SplunkOrganizationIds' ? <>
                  <div id={id} className="sp-org-list" role="group" aria-labelledby={`${id}-label`} aria-describedby={`${id}-help`} aria-busy={organizationsLoading}>
                    {organizationOptions.map(org => <label className="sp-org-option" key={org.id}>
                      <input type="checkbox" checked={allOrganizations || selectedOrganizations.includes(org.id)} disabled={saving || validating || organizationsLoading} onChange={event => toggleOrganization(org.id, event.target.checked)} />
                      <span><span className="sp-org-name">{org.name}</span><span className="sp-org-id">{org.id}</span></span>
                    </label>)}
                    {!organizationOptions.length && <p className="sp-hint sp-org-empty">{organizationsLoading ? 'Loading organizations…' : 'No organization choices available. Refresh organizations to try again.'}</p>}
                  </div>
                  <div className="sp-org-controls"><span className="sp-hint">{organizationsLoading ? 'Loading organizations…' : allOrganizations ? 'All authorized organizations selected' : `${selectedOrganizations.length} selected`}</span><button className="sp-button" type="button" disabled={saving || validating || allOrganizations} onClick={() => setSettings(current => ({ ...current, SplunkOrganizationIds: '' }))}>Select all</button><button className="sp-button" type="button" disabled={saving || validating || organizationsLoading} onClick={() => setOrganizationRevision(value => value + 1)}><RefreshCw size={13} aria-hidden="true" />Refresh organizations</button></div>
                  {organizationMessage && <p className="sp-hint" role="status">{organizationMessage}</p>}
                </> : <input id={id} className="sp-input" type={sensitive.has(setting.key) ? 'password' : setting.type === 'url' ? 'url' : setting.type === 'number' ? 'number' : 'text'} min={setting.min} max={setting.max} step={setting.step} aria-invalid={(setting.key === 'SplunkBackfillHours' && backfillInvalid) || (setting.key === 'SplunkMaxPending' && bufferInvalid) ? true : undefined} autoComplete={sensitive.has(setting.key) ? 'new-password' : undefined} value={settings[setting.key] ?? ''} disabled={saving || validating}
                  aria-describedby={`${id}-help`} onFocus={event => { if (settings[setting.key] === SECRET_MASK) event.currentTarget.select(); }} onChange={event => setSettings(current => ({ ...current, [setting.key]: event.target.value }))} />
                }
                {setting.key === 'SplunkBackfillHours' && backfillInvalid && <p className="sp-hint sp-error-text" role="alert">Enter a whole number from 1 to 720 hours.</p>}
                {setting.key === 'SplunkMaxPending' && bufferInvalid && <p className="sp-hint sp-error-text" role="alert">Enter a whole number from 1 to 100,000 events.</p>}
                <p className="sp-hint" id={`${id}-help`}>{help}{storedSecrets[setting.key] && <span className="sp-secret-note"><CheckCircle2 size={12} aria-hidden="true" />Token stored. Leave unchanged to keep the saved value.</span>}</p>
              </div>;
            })}</div>
            {supportsValidation && destination && <div className="sp-validation">
              <button className="sp-button sp-primary" type="button" onClick={validate} disabled={validating || saving}><ShieldCheck size={15} aria-hidden="true" />{validating ? 'Validating…' : 'Validate credentials'}</button>
              <p className="sp-hint">Checks Action1 audit access and configuration. Confirm delivery with a Splunk search.</p>
              {validation && <div className={`sp-notice${validation.ok === false ? ' sp-error' : ''}`} role={validation.ok === false ? 'alert' : 'status'}>{validation.message || 'Validation completed.'}</div>}
            </div>}
          </section>;
        })}
        <footer className="sp-settings-footer"><span className="sp-hint">Changes take effect after saving.</span><button className="sp-button sp-primary" type="submit" disabled={saving || validating}><Save size={15} aria-hidden="true" />{saving ? 'Saving…' : 'Save settings'}</button></footer>
      </>}
    </form>
  </div>;
}
