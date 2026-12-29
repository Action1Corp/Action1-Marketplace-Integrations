import { Fragment, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, ChevronsUpDown, RefreshCw } from 'lucide-react';
import { continuationLabels, endpointColumns, endpointPageSize, endpointStatuses, normalizeEndpointSort,
  runPageSize, runStatuses } from '../runStatus.mjs';
import { createApi } from './api.js';
import css from './wizard.css?inline';

function useRequest(api, action, payload, refresh, enabled = true) {
  const query = JSON.stringify(payload);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    const request = new AbortController();
    api(action, query ? JSON.parse(query) : undefined, request.signal)
      .then(data => { if (!request.signal.aborted) setResult({ query, refresh, data }); })
      .catch(error => { if (!request.signal.aborted) setResult({ query, refresh, error: error.message }); });
    return () => request.abort();
  }, [api, action, query, refresh, enabled]);
  const sameQuery = result?.query === query ? result : null;
  const current = sameQuery?.refresh === refresh ? sameQuery : null;
  if (!current && sameQuery?.data) return { data: sameQuery.data, previous: sameQuery.data, loading: false };
  return { ...current, previous: result?.data, loading: enabled && !current };
}

function dateLabel(value) {
  if (!value) return '—';
  const iso = typeof value === 'string' ? value
    .replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/, '$1T$2Z')
    .replace(/^(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})$/, '$1T$2:$3:$4Z') : value;
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium', timeStyle: 'short'
  }).format(date) : '—';
}

function Status({ value, labels }) {
  return <span className="chain-badge chain-status" data-status={value}>{labels[value] || value || 'No runs'}</span>;
}

function RequestMessage({ request, message }) {
  if (request.error) return <p className="chain-notice chain-error" role="alert">{request.error}</p>;
  if (request.loading) return <p role="status" className="chain-hint">{message}</p>;
  return null;
}

function Pagination({ page, size, count, onChange }) {
  if (count <= size && page === 1) return null;
  const start = count ? Math.min((page - 1) * size + 1, count) : 0;
  return <div className="chain-pagination">
    <span className="chain-hint">{start}–{Math.min(page * size, count)} of {count}</span>
    <button type="button" disabled={page === 1} onClick={() => onChange(page - 1)}>Previous</button>
    <button type="button" disabled={page * size >= count} onClick={() => onChange(page + 1)}>Next</button>
  </div>;
}

function Runs({ runs, selected, onSelect }) {
  return <div className="chain-table-wrap"><table className="chain-table">
    <thead><tr><th>Started</th><th>Finished</th><th>Trigger</th><th>Status</th><th>Endpoints</th></tr></thead>
    <tbody>{runs.map(run => <tr key={run.id} className="chain-selectable-row" data-selected={run.id === selected}
      onClick={() => { if (run.id !== selected) onSelect(run.id); }}>
      <td><button className="chain-row-control" type="button" aria-pressed={run.id === selected}
        aria-label={'View run started ' + dateLabel(run.startedAt)}>{dateLabel(run.startedAt)}</button></td>
      <td>{dateLabel(run.endedAt)}</td><td>{run.trigger === 'manual' ? 'Run Now' : run.trigger === 'scheduled' ? 'Scheduled' : '—'}</td>
      <td><Status value={run.status} labels={runStatuses} /></td>
      <td>{run.endpointCount}</td>
    </tr>)}</tbody>
  </table></div>;
}

const stepStatuses = { ...endpointStatuses, not_started: 'Not Started', unavailable: 'History Unavailable' };

function Action1Messages({ details, loading, expected, message }) {
  return <>
    {message && <div>{message}</div>}
    {details?.messages.length > 0 && <ul className="chain-diagnostics">
      {details.messages.map((entry, index) => <li key={index}>
        {entry.action && <strong>{entry.action} </strong>}{entry.message}
        {entry.time && <small>{dateLabel(entry.time)}</small>}
      </li>)}
    </ul>}
    {details?.unavailable && <span className="chain-hint">Action1 details unavailable.</span>}
    {expected && !details && loading && <span className="chain-hint">Loading Action1 details…</span>}
    {details && !details.unavailable && !details.messages.length && !message &&
      <span className="chain-hint">No error or warning details returned.</span>}
  </>;
}

function EndpointHistory({ api, chainId, runId, endpoint, refresh }) {
  const [retry, setRetry] = useState(0);
  const selection = { chainId, runId, endpointId: endpoint.id };
  const historyRequest = useRequest(api, 'get-endpoint-history', selection, refresh);
  const history = historyRequest.data;
  const known = history?.steps.flatMap(step => [
    { ...step, key: step.number },
    ...(step.previousAttempts ?? []).map(attempt => ({ ...attempt, key: step.number + ':' + attempt.attempt }))
  ]).filter(attempt => attempt.hasDiagnostics) ?? [];
  const diagnostics = useRequest(api, 'get-endpoint-diagnostics', {
    ...selection, stepRevision: known.map(attempt => [attempt.key, attempt.attempt, attempt.status])
  }, retry, known.length > 0);

  return <div className="chain-endpoint-history" aria-label={'Step history for ' + endpoint.name}>
    <h4>Step History · {endpoint.name}</h4>
    <RequestMessage request={historyRequest} message="Loading step history…" />
    {history && <table className="chain-table" aria-label="Endpoint step history">
      <thead><tr><th>Step</th><th>Status</th><th>Continue On</th><th>Delay</th><th>Last Updated</th><th>Details</th></tr></thead>
      <tbody>{history.steps.map(step => {
        const detail = diagnostics.data?.diagnostics?.[step.number];
        return <tr key={step.number}>
          <td>{step.number}. {step.name}</td><td><Status value={step.status} labels={stepStatuses} /></td>
          <td>{step.transition ? continuationLabels[step.continueOn] || 'Unavailable' : '—'}</td>
          <td>{step.transition ? (step.delayMinutes == null ? 'Unavailable' :
            step.delayMinutes + (step.delayMinutes === 1 ? ' minute' : ' minutes')) : '—'}</td>
          <td>{dateLabel(step.updatedAt)}</td>
          <td>
            {step.attempt > 1 && <div className="chain-hint">Attempt {step.attempt}</div>}
            <Action1Messages details={detail} loading={diagnostics.loading} expected={step.hasDiagnostics} message={step.message} />
            {step.status === 'unavailable' && <span className="chain-hint">This step’s result was not recorded.</span>}
            {step.previousAttempts?.map(attempt => <div key={attempt.attempt} className="chain-prior-attempt">
              <strong>Attempt {attempt.attempt}</strong> <Status value={attempt.status} labels={stepStatuses} />
              <p className="chain-hint">{dateLabel(attempt.updatedAt)}</p>
              <Action1Messages details={diagnostics.data?.diagnostics?.[step.number + ':' + attempt.attempt]}
                loading={diagnostics.loading} expected={attempt.hasDiagnostics} message={attempt.message} />
            </div>)}
          </td>
        </tr>;
      })}</tbody>
    </table>}
    {known.length > 0 && <div className="chain-toolbar chain-diagnostics-footer">
      {diagnostics.error && <p className="chain-hint" role="alert">{diagnostics.error}</p>}
      <button type="button" disabled={diagnostics.loading} onClick={() => setRetry(value => value + 1)}>Refresh Action1 Details</button>
    </div>}
  </div>;
}

export default function Dashboard({ integration }) {
  const api = useMemo(() => createApi(integration), [integration]);
  const [refresh, setRefresh] = useState(0);
  const [chainId, setChainId] = useState(() => new URLSearchParams(window.location.search).get('chain') || '');
  const [selectedRunId, setSelectedRunId] = useState(() => new URLSearchParams(window.location.search).get('run') || '');
  const [runPage, setRunPage] = useState(1);
  const [endpointPage, setEndpointPage] = useState(1);
  const [endpointSort, setEndpointSort] = useState(() => normalizeEndpointSort());
  const [expandedEndpoint, setExpandedEndpoint] = useState(null);
  const [submittingRetry, setSubmittingRetry] = useState(null);
  const [retryNotice, setRetryNotice] = useState(null);
  const [signingBatch, setSigningBatch] = useState(null);
  const [signingNotice, setSigningNotice] = useState(null);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [submittedSearch, setSubmittedSearch] = useState('');

  const dashboard = useRequest(api, 'get-dashboard', undefined, refresh);
  const chains = dashboard.data?.chains ?? [];
  const chain = chains.find(item => item.id === chainId) || chains[0];
  const runRequest = useRequest(api, 'list-chain-runs', { chainId: chain?.id, page: runPage }, refresh, Boolean(chain));
  const runList = runRequest.data;
  const runs = runList?.runs ?? [];
  const run = runs.find(item => item.id === selectedRunId) || runs[0];
  const endpointRequest = useRequest(api, 'get-run-endpoints', {
    chainId: chain?.id, runId: run?.id, page: endpointPage, status, search: submittedSearch, sort: endpointSort
  }, refresh, Boolean(run));
  const results = endpointRequest.data;
  const counts = results?.counts || (endpointRequest.previous?.run.id === run?.id ? endpointRequest.previous?.counts : null);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setRefresh(value => value + 1);
    }, 15_000);
    return () => clearInterval(timer);
  }, []);

  function resetEndpointFilters() {
    setStatus('');
    setSearch('');
    setSubmittedSearch('');
    setEndpointPage(1);
  }

  function selectRun(id) {
    setSelectedRunId(id);
    setExpandedEndpoint(null);
    setRetryNotice(null);
    setSigningNotice(null);
    resetEndpointFilters();
  }

  function selectChain(id) {
    setChainId(id);
    setRunPage(1);
    selectRun('');
  }

  function selectStatus(value) {
    setStatus(value);
    setEndpointPage(1);
  }

  function sortEndpoints(column) {
    setEndpointSort(current => ({
      column, direction: current.column === column
        ? (current.direction === 'asc' ? 'desc' : 'asc')
        : column === 'updatedAt' ? 'desc' : 'asc'
    }));
    setEndpointPage(1);
  }

  async function submitRetry(endpoint) {
    if (submittingRetry || !run || !chain) return;
    const count = results?.retryableCount ?? 0;
    if (!endpoint && !count) return;
    const question = endpoint ? 'Retry ' + endpoint.name + ' starting at Step ' + endpoint.stepNumber + '?'
      : 'Retry ' + count + (count === 1 ? ' failed endpoint in this run?' : ' failed endpoints in this run?') +
        ' Each endpoint will restart at its failed step.';
    if (!window.confirm(question)) return;
    setSubmittingRetry({ endpointId: endpoint?.id });
    setRetryNotice(null);
    try {
      const selection = { chainId: chain.id, runId: run.id };
      const response = endpoint
        ? await api('retry-endpoint', { ...selection, endpointId: endpoint.id })
        : await api('retry-failed-endpoints', selection);
      setRetryNotice({ runId: run.id, message: response.message });
      setRefresh(value => value + 1);
    } catch (error) {
      setRetryNotice({ runId: run.id, message: error.message, error: true });
    } finally {
      setSubmittingRetry(null);
    }
  }

  async function signBatch(batchId) {
    const sign = window.Action1Marketplace?.provisioner?.sign;
    const selection = { chainId: chain.id, runId: run.id, batchId };
    setSigningBatch(batchId);
    setSigningNotice(null);
    try {
      if (typeof sign !== 'function') throw new Error('Marketplace signing is unavailable.');
      const { signingId, digest } = await api('prepare-batch-signing', selection);
      await sign({ integrationId: integration, signingId, digest });
      const result = await api('submit-signed-batch', { ...selection, signingId, digest });
      setSigningNotice({ runId: run.id, message: result.message });
    } catch (error) {
      setSigningNotice({ runId: run.id, error: true, message: error.message });
    } finally {
      setSigningBatch(null);
      setRefresh(value => value + 1);
    }
  }

  return <div className="a1-chain chain-dashboard">
    <style>{css}</style>
    <section className="chain-card">
      <header className="chain-toolbar">
        <h2>Dashboard</h2>
        <button type="button" onClick={() => setRefresh(value => value + 1)}>
          <RefreshCw size={14} aria-hidden="true" /> Refresh
        </button>
      </header>
      <RequestMessage request={dashboard} message="Loading chains…" />
      {!dashboard.loading && !dashboard.error && !chains.length && <p className="chain-empty">
        No chains yet. Create a chain in <a href={'/apps/' + encodeURIComponent(integration) + '/chains'}>Chains</a>.
      </p>}
      {chains.length > 0 && <div className="chain-table-wrap"><table className="chain-table">
        <thead><tr><th>Chain</th><th>Organization</th><th>Steps</th><th>Runs</th><th>Last Run</th><th>Last Run Status</th></tr></thead>
        <tbody>{chains.map(item => <tr key={item.id} className="chain-selectable-row"
          data-selected={item.id === chain?.id} onClick={() => { if (item.id !== chain?.id) selectChain(item.id); }}>
          <td><button type="button" className="chain-row-control" aria-pressed={item.id === chain?.id}
            aria-label={'View runs for ' + item.name}>{item.name}</button></td>
          <td>{item.organizationName}</td><td>{item.stepCount}</td><td>{item.runCount}</td>
          <td>{dateLabel(item.lastRunAt)}</td><td><Status value={item.lastRunStatus} labels={runStatuses} /></td>
        </tr>)}</tbody>
      </table></div>}
    </section>
    {chain && <section className="chain-card">
      <h3>Runs for {chain.name}</h3>
      <RequestMessage request={runRequest} message="Loading runs…" />
      {runList && !runs.length && <p className="chain-hint">No runs recorded for this chain.</p>}
      {runs.length > 0 && <Runs runs={runs} selected={run?.id} onSelect={selectRun} />}
      {runList && <Pagination page={runPage} size={runPageSize} count={runList.total}
        onChange={value => { setRunPage(value); selectRun(''); }} />}
    </section>}
    {run && <section className="chain-card">
      <header className="chain-toolbar">
        <div><h3>Endpoints</h3><p className="chain-hint">Run started {dateLabel(run.startedAt)}</p></div>
        <div className="chain-row-actions">
          <Status value={run.status} labels={runStatuses} />
          <button type="button" disabled={Boolean(submittingRetry) || !results?.retryableCount}
            onClick={() => submitRetry()}>
            {submittingRetry && !submittingRetry.endpointId ? 'Queuing…' : 'Retry All Failed'}
          </button>
        </div>
      </header>
      {run.message && <p className="chain-notice" role="status">{run.message}</p>}
      {signingNotice?.runId === run.id && <p role={signingNotice.error ? 'alert' : 'status'}
        className={'chain-notice' + (signingNotice.error ? ' chain-error' : '')}>{signingNotice.message}</p>}
      {results?.pendingSignatures?.map(batch => <div key={batch.id} className="chain-notice chain-toolbar">
        <span>Step {batch.step} · {batch.endpointCount} {batch.endpointCount === 1 ? 'endpoint' : 'endpoints'} awaiting an ETP signature</span>
        <button type="button" disabled={Boolean(signingBatch)} onClick={() => signBatch(batch.id)}>
          {signingBatch === batch.id ? 'Signing…' : 'Sign Batch'}
        </button>
      </div>)}
      {retryNotice?.runId === run.id && <p role={retryNotice.error ? 'alert' : 'status'}
        className={'chain-notice' + (retryNotice.error ? ' chain-error' : '')}>{retryNotice.message}</p>}
      <RequestMessage request={endpointRequest} message="Loading endpoints…" />
      {counts && <div className="chain-counts" aria-label="Endpoint status counts">
        <button type="button" aria-pressed={!status} onClick={() => selectStatus('')}>
          All <strong>{Object.values(counts).reduce((sum, count) => sum + count, 0)}</strong>
        </button>
        {Object.entries(endpointStatuses).filter(([value]) => counts[value] || value === status)
          .map(([value, label]) => <button type="button" key={value} aria-pressed={status === value}
            onClick={() => selectStatus(value)}>{label} <strong>{counts[value] || 0}</strong></button>)}
      </div>}
      <form className="chain-endpoint-filter" onSubmit={event => {
        event.preventDefault();
        setSubmittedSearch(search);
        setEndpointPage(1);
      }}>
        <input type="search" aria-label="Search Endpoints" placeholder="Search endpoints" maxLength={120} value={search}
          onChange={event => {
            setSearch(event.target.value);
            if (!event.target.value && submittedSearch) {
              setSubmittedSearch('');
              setEndpointPage(1);
            }
          }} />
        <button type="submit">Search</button>
      </form>
      <div className="chain-table-wrap"><table className="chain-table" aria-label="Endpoint results">
        <thead><tr>{Object.entries(endpointColumns).map(([column, label]) => {
          const selected = endpointSort.column === column;
          const ascending = endpointSort.direction === 'asc';
          const SortIcon = !selected ? ChevronsUpDown : ascending ? ArrowUp : ArrowDown;
          return <th key={column} scope="col" aria-sort={selected ? (ascending ? 'ascending' : 'descending') : undefined}>
            <button type="button" className="chain-sort-control" onClick={() => sortEndpoints(column)}>
              {label}<SortIcon size={13} aria-hidden="true" />
            </button>
          </th>;
        })}<th scope="col">Actions</th></tr></thead>
        <tbody>{results?.endpoints.map(endpoint => {
          const expanded = expandedEndpoint?.runId === run.id && expandedEndpoint.endpointId === endpoint.id;
          const Chevron = expanded ? ChevronDown : ChevronRight;
          return <Fragment key={endpoint.id}>
            <tr className="chain-selectable-row" data-selected={expanded}
              onClick={() => setExpandedEndpoint(expanded ? null : { runId: run.id, endpointId: endpoint.id })}>
              <td><button type="button" className="chain-row-control chain-endpoint-control" aria-expanded={expanded}
                aria-label={'View steps for ' + endpoint.name}><Chevron size={14} aria-hidden="true" />{endpoint.name}</button></td>
              <td>{endpoint.stepNumber}. {results.run.stepNames[endpoint.stepNumber - 1] || '—'}</td>
              <td><Status value={endpoint.status} labels={endpointStatuses} /></td><td>{dateLabel(endpoint.updatedAt)}</td>
              <td>{endpoint.retryQueued ? <span className="chain-hint">Retry queued</span> :
                endpoint.canRetry && <button type="button" aria-label={'Retry ' + endpoint.name}
                  disabled={Boolean(submittingRetry)} onClick={event => {
                    event.stopPropagation();
                    submitRetry(endpoint);
                  }}>
                  {submittingRetry?.endpointId === endpoint.id ? 'Queuing…' : 'Retry'}
                </button>}</td>
            </tr>
            {expanded && <tr className="chain-history-row"><td colSpan={Object.keys(endpointColumns).length + 1}>
              <EndpointHistory key={run.id + '/' + endpoint.id} api={api} chainId={chain.id} runId={run.id}
                endpoint={endpoint} refresh={refresh} />
            </td></tr>}
          </Fragment>;
        })}
        {results && !results.endpoints.length && <tr><td colSpan={Object.keys(endpointColumns).length + 1}>
          No matching endpoints for this run.
        </td></tr>}</tbody>
      </table></div>
      {results && <Pagination page={endpointPage} size={endpointPageSize} count={results.total} onChange={setEndpointPage} />}
    </section>}
  </div>;
}
