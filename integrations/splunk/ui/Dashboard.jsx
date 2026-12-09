import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, ArrowRight, Check, CheckCircle2, Clock3, Copy, Database, History, MoreHorizontal, RefreshCw, Send, Settings2 } from 'lucide-react';
import { dashboardStyles } from './dashboardStyles';

function dateParts(value) {
  if (value == null) return null;
  const date = new Date(Number(value));
  if (!Number.isFinite(date.getTime())) return null;
  return { iso: date.toISOString(), time: date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }),
    date: date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) };
}

function TimeMetric({ label, value, empty, hint }) {
  const date = dateParts(value);
  return <section className="sp-panel sp-metric" aria-label={label}>
    <p className="sp-label"><Clock3 size={16} aria-hidden="true" />{label}</p>
    <p className="sp-date">{date ? <time dateTime={date.iso} title={date.iso}>{date.time}</time> : empty}</p>
    <p className="sp-hint">{date ? date.date : hint}</p>
  </section>;
}

export default function Dashboard({ integration }) {
  const [status, setStatus] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(true);
  const [checkedAt, setCheckedAt] = useState(null);
  const [copied, setCopied] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const actionsRef = useRef(null);
  const actionsButton = useRef(null);
  const runButton = useRef(null);
  const actionsId = useId();
  useEffect(() => {
    if (!actionsOpen) return;
    runButton.current?.focus();
    const dismiss = event => {
      if (!actionsRef.current?.contains(event.target)) setActionsOpen(false);
    };
    const escape = event => {
      if (event.key === 'Escape') { setActionsOpen(false); actionsButton.current?.focus(); }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape); };
  }, [actionsOpen]);
  const invoke = async id => {
    const response = await fetch(`/api/integrations/${integration}/actions/${id}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
    });
    const result = await response.json();
    if (!response.ok || result.ok === false) throw new Error(result.message || result.error || 'Unable to load pipeline status.');
    return result;
  };
  const loadStatus = async () => {
    const [result, data] = await Promise.all([
      invoke('pipeline-status'),
      fetch('/api/settings').then(response => response.ok ? response.json() : null).catch(() => null)
    ]);
    const index = String(data?.settings?.SplunkIndex || '').trim();
    return { ...result, search_index: /^[A-Za-z0-9_-]+$/.test(index) ? index : null };
  };
  const refresh = async () => {
    setRefreshing(true); setNotice(null); setCopied(false);
    try { setStatus(await loadStatus()); setCheckedAt(Date.now()); }
    catch (error) { setNotice({ error: true, text: error.message }); }
    finally { setRefreshing(false); }
  };
  useEffect(() => {
    let active = true;
    setStatus(null); setRefreshing(true); setNotice(null); setCheckedAt(null); setCopied(false);
    loadStatus().then(result => { if (active) { setStatus(result); setCheckedAt(Date.now()); } })
      .catch(error => { if (active) setNotice({ error: true, text: error.message }); })
      .finally(() => { if (active) setRefreshing(false); });
    return () => { active = false; };
  }, [integration]);
  const run = async () => {
    setActionsOpen(false); actionsButton.current?.focus();
    setBusy(true); setNotice(null);
    try {
      const result = await invoke('sync'); setStatus(current => ({ ...result, search_index: current?.search_index })); setCheckedAt(Date.now());
      setNotice({ text: `Splunk accepted ${(result.accepted || 0).toLocaleString()} events. Search in Splunk to confirm indexing.` });
    } catch (error) {
      setNotice({ error: true, text: error.message });
      // Update queue/error details after failure without rerunning collection.
      try { setStatus(await loadStatus()); setCheckedAt(Date.now()); } catch {}
    } finally { setBusy(false); }
  };
  const searchQuery = status?.search_index
    ? `index="${status.search_index}" sourcetype="action1:audit" source="action1:audit" earliest=0 latest=now action!="GET"\n| dedup event_id\n| sort 0 - _time\n| table _time action outcome original_event.description user organization_name action1_event_id timestamp_utc`
    : '';
  const copySearch = async () => {
    try { await navigator.clipboard.writeText(searchQuery); setCopied(true); }
    catch { setNotice({ error: true, text: 'Copy is unavailable. Select and copy the search below.' }); }
  };
  const enabled = status?.forwarding_enabled === true;
  const oldest = dateParts(status?.oldest_pending_at);
  const lastCheck = dateParts(status?.last_collection_at);
  const checked = dateParts(checkedAt);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'your local timezone';
  return <div className="a1-splunk" aria-busy={busy || refreshing}>
    <style>{dashboardStyles}</style>
    <header className="sp-heading">
      <div><p className="sp-eyebrow">Splunk integration</p><h1>Action1 audit pipeline</h1>
        <p className="sp-subtitle">Collect audit activity from Action1 and send it to Splunk.</p></div>
      <div className="sp-actions">
        <button className="sp-button" onClick={refresh} disabled={busy || refreshing}><RefreshCw size={15} aria-hidden="true" />{refreshing ? 'Refreshing…' : 'Refresh'}</button>
        <div className="sp-overflow" ref={actionsRef} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setActionsOpen(false); }}>
          <button className="sp-button sp-icon-button" ref={actionsButton} aria-label="More actions" aria-expanded={actionsOpen} aria-controls={actionsId} onClick={() => setActionsOpen(open => !open)}><MoreHorizontal size={19} aria-hidden="true" /></button>
          {actionsOpen && <div className="sp-overflow-panel" id={actionsId}>
            <button className="sp-button" ref={runButton} onClick={run} disabled={busy || refreshing || !enabled}><Send size={15} aria-hidden="true" />{busy ? 'Running…' : 'Run now'}</button>
          </div>}
        </div>
      </div>
    </header>
    {notice && <div className={`sp-notice${notice.error ? ' sp-error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.text}</div>}
    <section className="sp-panel sp-status" aria-label="Forwarding status">
      <div className="sp-route"><span className="sp-app-icon"><Activity size={22} aria-hidden="true" /></span><div>
        <div className="sp-route-name"><span>Action1</span><ArrowRight size={15} color="#8492a6" aria-hidden="true" /><span>Splunk</span></div>
        <p className="sp-route-detail">{!status ? 'Waiting for pipeline status.' : enabled ? 'Audit collection is enabled. Delivery status is shown below.' : status.paused_reason || 'Enable live forwarding in Settings to collect events.'}</p>
      </div></div>
      <span className={`sp-badge${!enabled ? ' sp-paused' : ''}`}><span className="sp-dot" />{!status ? 'Status unavailable' : enabled ? 'Forwarding enabled' : 'Forwarding paused'}</span>
    </section>
    <div className="sp-grid sp-dashboard-metrics">
      <section className="sp-panel sp-metric" aria-label="Buffered events">
        <p className="sp-label"><Database size={16} aria-hidden="true" />Buffered events</p>
        <p className="sp-number">{status?.pending == null ? '—' : Number(status.pending).toLocaleString()}</p>
        <p className="sp-hint">{status?.pending === 0 ? <span className="sp-clear"><CheckCircle2 size={13} aria-hidden="true" />No events waiting</span> : status?.pending > 0 ? 'Stored locally, waiting for delivery' : 'Statistics unavailable'}</p>
      </section>
      <TimeMetric label="Last Splunk acceptance" value={status?.last_delivery_at} empty={refreshing && !status ? 'Loading…' : 'No delivery yet'} hint="Appears after Splunk accepts events" />
    </div>
    <section className="sp-panel sp-operations" aria-label="Pipeline details">
      <div className="sp-panel-heading"><h2>Pipeline details</h2><Link className="sp-link" to={`/apps/${integration}/history`}><History size={14} aria-hidden="true" />View run history<ArrowRight size={13} aria-hidden="true" /></Link></div>
      <div className="sp-detail-row"><span className="sp-detail-label">Last successful check</span><span className="sp-detail-value">{lastCheck ? <time dateTime={lastCheck.iso} title={lastCheck.iso}>{lastCheck.date}, {lastCheck.time}</time> : !status ? 'Status unavailable' : 'No successful check yet'}</span></div>
      <div className="sp-detail-row"><span className="sp-detail-label">Oldest buffered event</span><span className="sp-detail-value">{oldest ? <time dateTime={oldest.iso} title={oldest.iso}>{oldest.date}, {oldest.time}</time> : status?.pending === 0 ? 'Queue is empty' : 'Not available'}</span></div>
      {status?.warning && <div className="sp-notice sp-error" role="alert" style={{ margin: '12px 0 0' }}>{status.warning}</div>}
    </section>
    <section className="sp-panel sp-verification" aria-label="Verify events in Splunk">
      <h2>Verify events in Splunk</h2>
      <p>Use this Splunk search to confirm your Action1 audit events are indexed and searchable. The acceptance time above confirms receipt; running this search verifies that you can view the events.</p>
      <ol className="sp-search-instructions">
        <li>Sign in to the Splunk instance configured for this integration and open <strong>Apps → Search &amp; Reporting</strong>.</li>
        <li>Click <strong>Copy search</strong> below, paste it into Splunk’s search box, then click <strong>Search</strong>.</li>
        <li>Open the <strong>Statistics</strong> tab to view the event table.</li>
      </ol>
      <p>Results include all collected history, newest first, with duplicate deliveries and GET requests hidden. Remove <code>action!="GET"</code> to include collected GET events.</p>
      <div className="sp-search"><code>{searchQuery || (status ? 'Check the destination index in Integration settings, then refresh to generate the search.' : 'Loading the configured index…')}</code><button className="sp-button" onClick={copySearch} disabled={!searchQuery}>{copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}{copied ? 'Copied' : 'Copy search'}</button></div>
    </section>
    <footer className="sp-footer"><span>Times shown in {timezone}{checked && <> · Status checked at {checked.time}</>}</span><Link className="sp-link" to={`/apps/${integration}/settings`}><Settings2 size={13} aria-hidden="true" />Integration settings</Link></footer>
  </div>;
}
