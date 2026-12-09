import { Fragment, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, AlertCircle, Clock3, History as HistoryIcon, RefreshCw, X, ChevronDown } from 'lucide-react';
import { PAGE_SIZE } from './viewToolkit.jsx';
import { dashboardStyles } from './dashboardStyles';
import { screenStyles } from './screenStyles';

function RunStatus({ status }) {
  const style = status === 'Success' ? 'sp-success' : status === 'Failed' ? 'sp-failed' : status === 'Running' ? 'sp-running' : 'sp-paused';
  const Icon = status === 'Success' ? CheckCircle2 : status === 'Failed' ? AlertCircle : Clock3;
  return <span className={`sp-badge ${style}`}><Icon size={12} aria-hidden="true" />{status || 'Unknown'}</span>;
}

export default function History({ integration }) {
  const [rows, setRows] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [filter, setFilter] = useState('All statuses');
  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setSelectedId(null);
    fetch(`/api/history?integration=${integration}&page=1&pageSize=${PAGE_SIZE}`)
      .then(r => { if (!r.ok) throw new Error(); return r.json(); })
      .then(data => { if (active) setRows(data.rows || []); })
      .catch(() => { if (active) setError('Unable to load run history. Refresh to try again.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [integration, revision]);
  const visible = rows.filter(row => filter === 'All statuses' || row.status === filter);
  const statuses = [...new Set(rows.map(row => row.status).filter(Boolean))];
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'your local timezone';
  return <div className="a1-splunk" aria-busy={loading}>
    <style>{dashboardStyles + screenStyles}</style>
    <header className="sp-heading">
      <div><p className="sp-eyebrow">Splunk integration</p><h1>Run history</h1><p className="sp-subtitle">Review recent collection runs, connection checks and their details.</p></div>
      <div className="sp-actions"><Link className="sp-button" to={`/apps/${integration}/dashboard`}><ArrowLeft size={15} aria-hidden="true" />Audit pipeline</Link><button className="sp-button" onClick={() => setRevision(v => v + 1)} disabled={loading}><RefreshCw size={15} aria-hidden="true" />{loading ? 'Refreshing…' : 'Refresh'}</button></div>
    </header>
    {error && <div className="sp-notice sp-error" role="alert">{error}</div>}
    <div className="sp-grid">
      {[['Recent runs', rows.length, HistoryIcon, 'Within the latest 50 records'], ['Successful', rows.filter(row => row.status === 'Success').length, CheckCircle2, 'Runs completed successfully'], ['Failed', rows.filter(row => row.status === 'Failed').length, AlertCircle, 'Open details to review the cause']].map(([title, count, Icon, hint]) => <section className="sp-panel sp-metric" aria-label={title} key={title}><p className="sp-label"><Icon size={16} aria-hidden="true" />{title}</p><p className="sp-number">{loading && !rows.length ? '—' : Number(count).toLocaleString()}</p><p className="sp-hint">{hint}</p></section>)}
    </div>
    <section className="sp-panel sp-history-card" aria-label="Recent run records">
      <div className="sp-table-toolbar"><h2>Recent activity</h2><div className="sp-filter"><label htmlFor="splunk-history-status">Status</label><select className="sp-input" id="splunk-history-status" value={filter} onChange={event => { setFilter(event.target.value); setSelectedId(null); }}><option>All statuses</option>{[...new Set([...statuses, ...(filter === 'All statuses' ? [] : [filter])])].map(value => <option key={value}>{value}</option>)}</select></div></div>
      {loading && !rows.length ? <div className="sp-empty" role="status">Loading run history…</div> : !visible.length ? <div className="sp-empty"><HistoryIcon size={28} aria-hidden="true" /><h2>{rows.length ? 'No runs match this status' : error ? 'History is unavailable' : 'No runs yet'}</h2>{rows.length ? 'Choose another status to see recent runs.' : error ? 'Refresh to try again.' : 'Collection and connection-check results will appear here.'}</div> : <div className="sp-table-scroll"><table className="sp-table"><thead><tr><th scope="col">Run</th><th scope="col">Action</th><th scope="col">Started</th><th scope="col">Status</th><th scope="col" className="sp-count">Processed</th><th scope="col"><span className="sp-hint">Details</span></th></tr></thead><tbody>
        {visible.map(row => {
          const id = row.integration_run_id || row.id; const selected = selectedId === row.id;
          const date = new Date(row.timestamp); const valid = Number.isFinite(date.getTime());
          return <Fragment key={row.id}><tr className={selected ? 'sp-row-selected' : undefined}>
            <td className="sp-run-id">#{id}</td><td className="sp-run-name">{row.action_label || 'Integration run'}</td>
            <td>{valid ? <time dateTime={date.toISOString()} title={date.toISOString()}>{date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}<span className="sp-table-date">{date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}</span></time> : 'Unavailable'}</td>
            <td><RunStatus status={row.status} /></td><td className="sp-count">{Number(row.assets_processed || 0).toLocaleString()}</td>
            <td><button className="sp-button" aria-label={`Details for run #${id}`} aria-expanded={selected} aria-controls={`splunk-run-${row.id}`} onClick={() => setSelectedId(selected ? null : row.id)}>Details<ChevronDown size={13} aria-hidden="true" style={{ transform: selected ? 'rotate(180deg)' : undefined }} /></button></td>
          </tr>{selected && <tr><td colSpan={6}><section className="sp-run-detail" id={`splunk-run-${row.id}`} aria-label={`Run #${id} details`}><div className="sp-panel-heading"><h2>Run #{id} details</h2><button className="sp-button" aria-label="Close details" onClick={() => setSelectedId(null)}><X size={14} aria-hidden="true" />Close</button></div><p className="sp-hint">{row.action_label} · {Number(row.assets_processed || 0).toLocaleString()} items processed</p><pre>{row.details || 'No log details recorded.'}</pre></section></td></tr>}</Fragment>;
        })}
      </tbody></table></div>}
      <div className="sp-history-footer">{visible.length} of {rows.length} recent records shown · Latest {PAGE_SIZE} records · Times shown in {timezone}</div>
    </section>
  </div>;
}
