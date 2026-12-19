import { Fragment, useEffect, useState } from 'react';
import { buildHistoryRows } from '../historyViewModel.mjs';
import { resolveUiProvider } from './providerRegistry.js';

const HISTORY_PAGE_SIZE = 30;

const styles = {
  page: {
    width: '100%',
    maxWidth: 960,
    margin: '0 auto',
    display: 'grid',
    gap: 16,
    fontFamily: 'Arial, Helvetica, sans-serif',
    color: '#1f1f1f'
  },
  header: {
    display: 'grid',
    gap: '0.35rem'
  },
  title: {
    margin: 0,
    fontSize: 26,
    lineHeight: 1.2
  },
  description: {
    margin: 0,
    color: '#595959',
    fontSize: 14,
    lineHeight: 1.5,
    maxWidth: 760
  },
  card: {
    padding: 0,
    border: '1px solid #dcdcdc',
    borderRadius: 10,
    background: '#fff',
    overflow: 'hidden'
  },
  headingRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    flexWrap: 'wrap',
    padding: '18px 24px'
  },
  headingGroup: {
    display: 'flex',
    alignItems: 'baseline',
    gap: 10,
    flexWrap: 'wrap'
  },
  cardMeta: {
    margin: 0,
    color: '#595959',
    fontSize: 13,
    lineHeight: 1.5
  },
  refreshButton: {
    boxSizing: 'border-box',
    height: 34,
    padding: '0 10px',
    borderRadius: 6,
    font: '600 13px Arial, Helvetica, sans-serif',
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 8,
    whiteSpace: 'nowrap',
    background: 'transparent',
    color: '#0b3a8f',
    border: '1px solid transparent'
  },
  tableWrap: {
    width: '100%',
    overflowX: 'auto',
    borderTop: '1px solid #ececec'
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    tableLayout: 'auto'
  },
  tableHead: {
    textAlign: 'left',
    padding: '9px 12px',
    borderTop: '1px solid #ececec',
    borderBottom: '1px solid #ececec',
    background: '#f7f7f8',
    color: '#595959',
    fontSize: 12,
    fontWeight: 700,
    textTransform: 'uppercase',
    letterSpacing: '.04em',
    whiteSpace: 'nowrap'
  },
  tableCell: {
    height: 44,
    boxSizing: 'border-box',
    padding: '0 12px',
    borderBottom: '1px solid #ececec',
    verticalAlign: 'middle',
    fontSize: 14,
    color: '#1f1f1f',
    whiteSpace: 'nowrap'
  },
  startedCell: {
    paddingLeft: 24,
    fontVariantNumeric: 'tabular-nums'
  },
  providerCell: {
    color: '#595959'
  },
  numericHead: {
    textAlign: 'right',
    fontVariantNumeric: 'tabular-nums',
    width: 88
  },
  numericCell: {
    textAlign: 'right',
    fontVariantNumeric: 'tabular-nums'
  },
  finalCell: {
    paddingRight: 24
  },
  resultText: {
    fontWeight: 500
  },
  emptyState: {
    color: '#6B7280',
    fontSize: '0.92rem',
    lineHeight: 1.6
  },
  message: {
    padding: '0.85rem 0.95rem',
    borderRadius: 8,
    fontSize: '0.9rem',
    lineHeight: 1.5
  }
};

function resultTone(result) {
  if (result === 'Completed') return { color: '#1e6b34', fontWeight: 600 };
  if (result === 'Warning') return { color: '#92400E', fontWeight: 600 };
  if (result === 'Running') return { color: '#1D4ED8', fontWeight: 600 };
  if (result === 'Interrupted') return { color: '#92400E' };
  if (result === 'Failed') return { color: '#B91C1C' };
  return { color: '#334155' };
}

function History({ integration }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const loadHistory = async (mode = 'initial') => {
    if (mode === 'initial') {
      setLoading(true);
    } else {
      setRefreshing(true);
    }

    try {
      setError('');

      const response = await fetch(`/api/history?integration=${integration}&page=1&pageSize=${HISTORY_PAGE_SIZE}`);
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data?.error || 'Unable to load Action1 Ticketing history.');
      }

      setRows(Array.isArray(data?.rows) ? data.rows : []);
    } catch (nextError) {
      setError(nextError?.message || 'Unable to load Action1 Ticketing history.');
      setRows([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadHistory('initial');
  }, [integration]);

  if (loading) {
    return <div style={{ padding: '2rem' }}>Loading history...</div>;
  }

  const recentRuns = buildHistoryRows(rows).slice(0, HISTORY_PAGE_SIZE);

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 className="page-title" style={styles.title}>History</h1>
        <p style={styles.description}>
          Review recent Action1 Ticketing synchronization runs and Marketplace action results.
        </p>
      </div>

      {error && (
        <div style={{ ...styles.message, background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C' }}>
          {error}
        </div>
      )}

      <div className="glass-panel" style={styles.card}>
        <div style={styles.headingRow}>
          <div style={styles.headingGroup}>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, lineHeight: 1.25 }}>Recent runs</h2>
            <span style={styles.cardMeta}>Latest 30 runs</span>
          </div>
          <button className="action1-ticketing-history-refresh" style={styles.refreshButton} type="button" onClick={() => loadHistory('refresh')} disabled={refreshing}>
            <svg className={refreshing ? 'action1-ticketing-history-spin' : undefined} aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.4M21 4v5h-5" /></svg>
            {refreshing ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        {recentRuns.length === 0 ? (
          <div style={{ ...styles.emptyState, padding: '16px 24px', borderTop: '1px solid #ececec' }}>No Action1 Ticketing runs have been recorded yet.</div>
        ) : (
          <div style={styles.tableWrap}>
            <table className="action1-ticketing-history-table" style={styles.table}>
              <thead>
                <tr style={{ background: '#f7f7f8' }}>
                  <th scope="col" style={{ ...styles.tableHead, textAlign: 'left', paddingLeft: 24 }}>Started</th>
                  <th scope="col" style={{ ...styles.tableHead, textAlign: 'left' }}>Ticketing system</th>
                  <th scope="col" style={{ ...styles.tableHead, textAlign: 'left' }}>Result</th>
                  <th scope="col" style={{ ...styles.tableHead, ...styles.numericHead }}>Created</th>
                  <th scope="col" style={{ ...styles.tableHead, ...styles.numericHead }}>Updated</th>
                  <th scope="col" style={{ ...styles.tableHead, ...styles.numericHead }}>Skipped</th>
                  <th scope="col" style={{ ...styles.tableHead, ...styles.numericHead, paddingRight: 24 }}>Failed</th>
                </tr>
              </thead>
              <tbody>
                {recentRuns.map((row) => (
                  <Fragment key={row.id ?? `${row.started}-${row.result}`}>
                  <tr className="action1-ticketing-history-row" style={{ borderBottom: '1px solid #ececec' }}>
                    <td style={{ ...styles.tableCell, ...styles.startedCell }}>{row.started}</td>
                    <td style={{ ...styles.tableCell, ...styles.providerCell }}>{row.providerLabel !== 'Provider not recorded' ? row.providerLabel : resolveUiProvider(row.providerId)?.label || row.providerLabel}</td>
                    <td style={styles.tableCell}>
                      <span style={{ ...styles.resultText, ...resultTone(row.result) }}>{row.result}</span>
                    </td>
                    {['created', 'updated', 'skipped', 'failed'].map((metric) => {
                      const count = Number(row[metric] || 0);
                      return <td key={metric} style={{ ...styles.tableCell, ...styles.numericCell, ...(metric === 'failed' ? styles.finalCell : {}), color: count === 0 ? '#9a9a9a' : '#1f1f1f', fontWeight: 400 }}>{count.toLocaleString()}</td>;
                    })}
                  </tr>
                  {row.failureDetails?.length ? (
                    <tr key={`${row.id}-failure-details`}>
                      <td colSpan={7} style={{ ...styles.tableCell, height: 'auto', whiteSpace: 'normal', padding: '0 24px 12px' }}>
                        <details>
                          <summary style={{ cursor: 'pointer', fontWeight: 400 }}>Failure details</summary>
                          <div style={{ display: 'grid', gap: 10, paddingTop: 10 }}>
                            {row.failureDetails.slice(0, 3).map((failure, failureIndex) => (
                              <div key={`${failure.status || 'unknown'}-${failure.field || failure.stage || failure.category}-${failureIndex}`} style={{ display: 'grid', gap: 3 }}>
                                {failure.kind === 'action1' ? <>
                                  <div>{failure.organization} · {({ ENDPOINTS: 'Endpoints', VULNERABILITY: 'Vulnerabilities', UPDATE: 'Missing Updates', AUTOMATION_FAILED: 'Automation Failures', COLLECTION: 'Collection' })[failure.stage]}</div>
                                  <div>Action1 API{failure.status ? ` · HTTP ${failure.status}` : ''}</div>
                                  <div>Collection failed</div>
                                </> : failure.message ? <>
                                  <div>ConnectWise PSA · HTTP {failure.status}</div>
                                  <div>{failure.message}</div>
                                  <div>{failure.count} {failure.count === 1 ? 'ticket failed' : 'tickets failed'}</div>
                                </> : <div>{failure.status ? `ConnectWise PSA rejected the request (HTTP ${failure.status}).` : 'ConnectWise PSA rejected the request.'}</div>}
                              </div>
                            ))}
                            {row.failureDetailsRemaining > 0 && <div>{row.failureDetailsRemaining} more failure reasons</div>}
                          </div>
                        </details>
                      </td>
                    </tr>
                  ) : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <style>{`.action1-ticketing-history-refresh:hover { background: #eef2fa !important; } .action1-ticketing-history-refresh:disabled { opacity: .45; cursor: default; } .action1-ticketing-history-row:hover { background: #fafbfd; } @keyframes action1-ticketing-history-spin { to { transform: rotate(360deg); } } .action1-ticketing-history-spin { animation: action1-ticketing-history-spin .8s linear infinite; } @media (max-width: 760px) { .action1-ticketing-history-table { min-width: 760px; } }`}</style>
    </div>
  );
}

export default History;
