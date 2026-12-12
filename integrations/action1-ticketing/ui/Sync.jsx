import { useEffect, useState } from 'react';
import { buildHistoryRows } from '../historyViewModel.mjs';
import { INITIAL_PROVIDER_ID, resolveUiProvider } from './providerRegistry.js';
import { deriveSyncCurrentStatus, isRunNowDisabled, isSchedulerDraftDirty } from './syncUiState.mjs';

const SYNC_ACTION_ID = 'sync';
const DEFAULT_INTERVAL_HOURS = '24';
const SUPPORTED_INTERVAL_OPTIONS = [
  { value: '3', label: 'Every 3 hours' },
  { value: '6', label: 'Every 6 hours' },
  { value: '12', label: 'Every 12 hours' },
  { value: '24', label: 'Every 24 hours' }
];
const TOTAL_METRICS = [
  { key: 'created', label: 'Created' },
  { key: 'updated', label: 'Updated' },
  { key: 'skipped', label: 'Skipped' },
  { key: 'failed', label: 'Failed' }
];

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
    lineHeight: 1.5
  },
  card: {
    padding: 0,
    border: '1px solid #dcdcdc',
    borderRadius: 10,
    background: '#fff',
    overflow: 'hidden'
  },
  sectionTitle: {
    margin: 0,
    fontSize: '1.125rem',
    fontWeight: 700,
    lineHeight: 1.25
  },
  sectionSubtitle: {
    margin: '4px 0 0',
    color: '#595959',
    fontSize: 13,
    lineHeight: 1.5
  },
  cardHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flexWrap: 'wrap',
    padding: '18px 24px',
    borderBottom: '1px solid #ececec'
  },
  headerActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap'
  },
  statusStrip: {
    display: 'grid',
    gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
    borderBottom: '1px solid #ececec'
  },
  statusCell: {
    display: 'grid',
    alignContent: 'start',
    justifyItems: 'start',
    gap: 6,
    minWidth: 0,
    padding: '14px 24px'
  },
  statusLabel: {
    color: '#595959',
    fontSize: 12
  },
  statusValue: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 8,
    minHeight: 24,
    color: '#1f1f1f',
    fontSize: 14,
    lineHeight: '24px'
  },
  statusDot: {
    width: 8,
    height: 8,
    flex: '0 0 8px',
    borderRadius: '50%'
  },
  ghostButton: {
    height: 34,
    padding: '0 10px',
    border: '1px solid transparent',
    borderRadius: 6,
    background: 'transparent',
    color: '#0b3a8f',
    font: '600 13px Arial, Helvetica, sans-serif',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    whiteSpace: 'nowrap',
    cursor: 'pointer'
  },
  primaryButton: {
    height: 40,
    padding: '0 16px',
    border: '1px solid #0b3a8f',
    borderRadius: 6,
    background: '#0b3a8f',
    color: '#fff',
    font: '600 14px Arial, Helvetica, sans-serif',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    whiteSpace: 'nowrap',
    cursor: 'pointer'
  },
  cap: {
    margin: 0,
    color: '#595959',
    fontSize: 12,
    fontWeight: 700,
    letterSpacing: '.04em',
    textTransform: 'uppercase'
  },
  pill: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 24,
    padding: '0 10px',
    borderRadius: 999,
    fontSize: 12,
    fontWeight: 700,
    whiteSpace: 'nowrap',
    border: '1px solid transparent'
  },
  lastRunLayout: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) minmax(320px, 420px)',
    gap: 24,
    alignItems: 'stretch'
  },
  contentSection: {
    padding: '18px 24px 22px',
    display: 'flex',
    flexDirection: 'column',
    gap: 14
  },
  keyValueList: {
    display: 'grid',
    gap: 10,
    alignContent: 'start'
  },
  keyValueRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    color: '#1f1f1f',
    fontSize: 14
  },
  keyLabel: {
    color: '#334155'
  },
  totalsPanel: {
    border: '1px solid #ececec',
    borderRadius: 8,
    background: '#fafafa',
    padding: 0,
    display: 'block'
  },
  totalsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
    gap: 0
  },
  totalCell: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 4,
    padding: '12px 16px',
    borderLeft: '1px solid #ececec'
  },
  totalLabel: {
    color: '#595959',
    fontSize: 12
  },
  totalValue: {
    color: '#1f1f1f',
    fontSize: 24,
    fontWeight: 700,
    lineHeight: 1
  },
  schedulerBody: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) minmax(240px, 280px)',
    alignItems: 'start',
    gap: 24,
    padding: '18px 24px 20px'
  },
  schedulerControls: {
    display: 'grid',
    gap: 16,
    minWidth: 0
  },
  schedulerFields: {
    display: 'flex',
    alignItems: 'center',
    gap: 16,
    flexWrap: 'wrap'
  },
  schedulerStatusPanel: {
    display: 'grid',
    gridTemplateColumns: 'auto minmax(0, 1fr)',
    gap: '10px 16px',
    padding: '12px 16px',
    border: '1px solid #ececec',
    borderRadius: 8,
    background: '#fafafa'
  },
  schedulerFooter: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 12,
    flexWrap: 'wrap',
    padding: '14px 24px',
    borderTop: '1px solid #ececec',
    background: '#fafafa'
  },
  inlineLabel: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.55rem',
    fontWeight: 600,
    color: '#1f1f1f'
  },
  fieldLabel: {
    fontWeight: 700,
    color: '#0F172A',
    fontSize: '0.92rem'
  },
  select: {
    width: '100%',
    maxWidth: 240,
    height: 36,
    padding: '0 10px',
    border: '1px solid #c9ccd1',
    borderRadius: 6,
    background: '#fff',
    color: '#1f1f1f',
    font: '14px Arial, Helvetica, sans-serif'
  },
  message: {
    padding: '0.85rem 0.95rem',
    borderRadius: 8,
    fontSize: '0.9rem',
    lineHeight: 1.5
  },
  helperText: {
    color: '#595959',
    fontSize: 12,
    lineHeight: 1.5
  }
};

function scheduleKey(integration) {
  return `CronSchedule_${integration}`;
}

function timezoneKey(integration) {
  return `CronTimezone_${integration}`;
}

function browserTimezone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

function normalizeRunStatus(rawStatus) {
  const value = String(rawStatus || '').trim().toLowerCase();

  if (!value) {
    return 'Not started';
  }
  if (value === 'running' || value === 'in progress') {
    return 'Running';
  }
  if (value === 'completed' || value === 'success' || value === 'succeeded') {
    return 'Completed';
  }
  if (value === 'interrupted') {
    return 'Interrupted';
  }
  if (value === 'failed' || value === 'error') {
    return 'Failed';
  }

  return String(rawStatus || '').trim() || 'Not started';
}

function statusTone(status) {
  if (status === 'Completed') return { background: '#DCFCE7', color: '#166534' };
  if (status === 'Running') return { background: '#DBEAFE', color: '#1D4ED8' };
  if (status === 'Interrupted') return { background: '#FEF3C7', color: '#92400E' };
  if (status === 'Failed') return { background: '#FEE2E2', color: '#B91C1C' };
  return { background: '#F1F5F9', color: '#334155', borderColor: '#E2E8F0' };
}

function formatDateTime(value) {
  if (!value) {
    return 'Not yet recorded';
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return 'Not yet recorded';
  }

  return parsed.toLocaleString();
}

function parseSchedule(cron) {
  const normalized = String(cron || '').trim();
  if (!normalized) {
    return {
      enabled: false,
      intervalHours: DEFAULT_INTERVAL_HOURS,
      label: 'Disabled',
      cron: '',
      custom: false
    };
  }

  const parts = normalized.split(/\s+/);
  if (parts.length !== 5) {
    return {
      enabled: true,
      intervalHours: 'custom',
      label: 'Enabled, custom Marketplace schedule',
      cron: normalized,
      custom: true
    };
  }

  const [minute, hour, dayOfMonth, month, dayOfWeek] = parts;
  const numericHour = /^\d+$/.test(hour);

  if (minute === '0' && dayOfMonth === '*' && month === '*' && dayOfWeek === '*') {
    if (/^\*\/(3|6|12)$/.test(hour)) {
      const intervalHours = hour.slice(2);
      return {
        enabled: true,
        intervalHours,
        label: `Enabled, every ${intervalHours} hours`,
        cron: normalized,
        custom: false
      };
    }

    if (numericHour) {
      return {
        enabled: true,
        intervalHours: DEFAULT_INTERVAL_HOURS,
        label: 'Enabled, every 24 hours',
        cron: normalized,
        custom: false
      };
    }
  }

  return {
    enabled: true,
    intervalHours: 'custom',
    label: 'Enabled, custom Marketplace schedule',
    cron: normalized,
    custom: true
  };
}

function buildScheduleCron(enabled, intervalHours, existingCron) {
  if (!enabled) {
    return '';
  }
  if (intervalHours === '3') {
    return '0 */3 * * *';
  }
  if (intervalHours === '6') {
    return '0 */6 * * *';
  }
  if (intervalHours === '12') {
    return '0 */12 * * *';
  }
  if (intervalHours === 'custom') {
    return String(existingCron || '').trim();
  }
  return '0 2 * * *';
}

function computeNextRun(schedule) {
  if (!schedule?.enabled) {
    return 'Not scheduled';
  }
  if (schedule.custom) {
    return 'Managed by the Marketplace cron schedule';
  }

  const now = new Date();
  const nextRun = new Date(now);
  nextRun.setSeconds(0, 0);

  if (schedule.intervalHours === '24') {
    nextRun.setHours(2, 0, 0, 0);
    if (nextRun <= now) {
      nextRun.setDate(nextRun.getDate() + 1);
    }
    return nextRun.toLocaleString();
  }

  const interval = Number(schedule.intervalHours);
  if (!Number.isFinite(interval) || interval <= 0) {
    return 'Managed by the Marketplace cron schedule';
  }

  nextRun.setMinutes(0, 0, 0);
  const currentHour = nextRun.getHours();
  const currentBucket = Math.floor(currentHour / interval) * interval;
  nextRun.setHours(currentBucket, 0, 0, 0);

  if (nextRun <= now) {
    nextRun.setHours(nextRun.getHours() + interval);
  }

  return nextRun.toLocaleString();
}

function extractTotals(details) {
  const defaults = { created: 0, updated: 0, skipped: 0, failed: 0 };
  const text = String(details || '').trim();
  if (!text) {
    return defaults;
  }

  try {
    const parsed = JSON.parse(text);
    const summary = parsed?.summary || parsed?.details?.summary || parsed;

    if (summary && typeof summary === 'object') {
      return {
        created: Number(summary.created || 0),
        updated: Number(summary.updated || 0),
        skipped: Number(summary.skipped || 0),
        failed: Number(summary.failed || 0)
      };
    }
  } catch (error) {
    // The current sync stub writes plain text details, so JSON parsing is best-effort only.
  }

  const readCount = (label) => {
    const match = text.match(new RegExp(`${label}\\s*[:=]\\s*(\\d+)`, 'i'));
    return match ? Number(match[1]) : 0;
  };

  return {
    created: readCount('created'),
    updated: readCount('updated'),
    skipped: readCount('skipped'),
    failed: readCount('failed')
  };
}

function providerLabel(providerId) {
  return resolveUiProvider(providerId)?.label || 'Unavailable ticketing system';
}

function Sync({ integration }) {
  const [meta, setMeta] = useState(null);
  const [historyRows, setHistoryRows] = useState([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [activeProviderId, setActiveProviderId] = useState(INITIAL_PROVIDER_ID);
  const [savedSchedule, setSavedSchedule] = useState(parseSchedule(''));
  const [savedScheduleTimezone, setSavedScheduleTimezone] = useState(browserTimezone());
  const [schedulerDraft, setSchedulerDraft] = useState({
    enabled: false,
    intervalHours: DEFAULT_INTERVAL_HOURS,
    timezone: browserTimezone(),
    existingCron: '',
    custom: false
  });
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [runMessage, setRunMessage] = useState('');
  const [schedulerMessage, setSchedulerMessage] = useState('');
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [refreshingScheduler, setRefreshingScheduler] = useState(false);
  const [runningSync, setRunningSync] = useState(false);
  const [savingScheduler, setSavingScheduler] = useState(false);

  const syncRows = historyRows.filter((row) => {
    const actionId = String(row?.action_id || '').trim().toLowerCase();
    const actionLabel = String(row?.action_label || '').trim().toLowerCase();
    return actionId === SYNC_ACTION_ID || actionLabel === 'sync';
  });
  const latestRun = syncRows[0] || null;
  const lastFinishedRun = syncRows.find((row) => normalizeRunStatus(row?.status) !== 'Running') || null;
  const currentStatus = deriveSyncCurrentStatus({ historyLoaded, latestRun });
  const runTotals = extractTotals(lastFinishedRun?.details);
  const latestRunProvider = lastFinishedRun
    ? buildHistoryRows([lastFinishedRun])[0]?.providerLabel || 'Provider not recorded'
    : 'Provider not recorded';
  const scheduleStatusText = savedSchedule.label;
  const supportsSync = meta?.operations?.sync !== false;
  const schedulerDraftDirty = isSchedulerDraftDirty({ draft: schedulerDraft, saved: savedSchedule, savedTimezone: savedScheduleTimezone });
  const runNowDisabled = isRunNowDisabled({ supportsSync, historyLoaded, currentStatus, runningSync });

  const loadPage = async (mode = 'initial') => {
    const isStatusRefresh = mode === 'status';
    const isSchedulerRefresh = mode === 'scheduler';

    if (mode === 'initial') {
      setLoading(true);
    }
    if (isStatusRefresh) {
      setRefreshingStatus(true);
    }
    if (isSchedulerRefresh) {
      setRefreshingScheduler(true);
    }

    try {
      setPageError('');

      const [metaResponse, settingsResponse, historyResponse] = await Promise.all([
        fetch(`/api/marketplace/${integration}`),
        fetch('/api/settings'),
        fetch(`/api/history?integration=${integration}&page=1&pageSize=20`)
      ]);

      const metaJson = await metaResponse.json().catch(() => ({}));
      const settingsJson = await settingsResponse.json().catch(() => ({}));
      const historyJson = await historyResponse.json().catch(() => ({}));

      if (!metaResponse.ok) {
        throw new Error(metaJson?.error || 'Unable to load Sync metadata.');
      }
      if (!settingsResponse.ok) {
        throw new Error(settingsJson?.error || 'Unable to load Marketplace scheduler settings.');
      }
      if (!historyResponse.ok) {
        throw new Error(historyJson?.error || 'Unable to load Marketplace sync history.');
      }

      const nextRows = Array.isArray(historyJson?.rows) ? historyJson.rows : [];
      const settings = settingsJson?.settings || {};
      const parsedSchedule = parseSchedule(settings[scheduleKey(integration)]);
      const resolvedTimezone = settings[timezoneKey(integration)] || browserTimezone();

      setMeta(metaJson);
      setHistoryRows(nextRows);
      setHistoryLoaded(true);
      const activeProvider = String(settings.TicketingActiveProvider || INITIAL_PROVIDER_ID);
      setActiveProviderId(activeProvider);
      if (mode === 'initial' || isSchedulerRefresh) {
        setSavedSchedule(parsedSchedule);
        setSavedScheduleTimezone(resolvedTimezone);
        setSchedulerDraft({
          enabled: parsedSchedule.enabled,
          intervalHours: parsedSchedule.intervalHours,
          timezone: resolvedTimezone,
          existingCron: parsedSchedule.cron,
          custom: parsedSchedule.custom
        });
      }
    } catch (error) {
      setHistoryLoaded(false);
      setPageError(error?.message || 'Unable to load the Action1 Ticketing Sync page.');
    } finally {
      setLoading(false);
      setRefreshingStatus(false);
      setRefreshingScheduler(false);
    }
  };

  useEffect(() => {
    const load = async () => {
      await loadPage('initial');
    };

    load();
  }, [integration]);

  const refreshStatus = async () => {
    setRunMessage('');
    await loadPage('status');
  };

  const refreshSchedulerStatus = async () => {
    if (schedulerDraftDirty) return;
    setSchedulerMessage('');
    await loadPage('scheduler');
  };

  const runNow = async () => {
    setRunningSync(true);
    setRunMessage('');

    try {
      const response = await fetch(`/api/integrations/${integration}/actions/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await response.json().catch(() => ({}));

      setRunMessage(data?.message || (response.ok ? 'Sync started.' : 'Unable to start Action1 Ticketing sync.'));
      await loadPage('status');
    } catch (error) {
      setRunMessage(error?.message || 'Unable to start Action1 Ticketing sync.');
    } finally {
      setRunningSync(false);
    }
  };

  const saveSchedulerSettings = async () => {
    setSavingScheduler(true);
    setSchedulerMessage('');

    const nextCron = !schedulerDraft.enabled
      ? ''
      : schedulerDraft.intervalHours === savedSchedule.intervalHours && savedSchedule.cron
        ? savedSchedule.cron
        : buildScheduleCron(schedulerDraft.enabled, schedulerDraft.intervalHours, schedulerDraft.existingCron);

    try {
      const response = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          _integration: integration,
          [scheduleKey(integration)]: nextCron,
          [timezoneKey(integration)]: schedulerDraft.timezone || browserTimezone()
        })
      });

      if (!response.ok) {
        throw new Error('Unable to save Action1 Ticketing scheduler settings.');
      }

      const saved = parseSchedule(nextCron);
      const savedTimezone = schedulerDraft.timezone || browserTimezone();
      setSavedSchedule(saved);
      setSavedScheduleTimezone(savedTimezone);
      setSchedulerDraft({
        enabled: saved.enabled,
        intervalHours: saved.intervalHours,
        timezone: savedTimezone,
        existingCron: saved.cron,
        custom: saved.custom
      });
      setSchedulerMessage('Scheduler settings saved.');
      await loadPage('scheduler');
    } catch (error) {
      setSchedulerMessage(error?.message || 'Unable to save Action1 Ticketing scheduler settings.');
    } finally {
      setSavingScheduler(false);
    }
  };

  if (loading) {
    return <div style={{ padding: '2rem' }}>Loading sync...</div>;
  }

  const currentStatusTone = statusTone(currentStatus);
  const resultStatus = normalizeRunStatus(lastFinishedRun?.status);
  const resultTone = statusTone(resultStatus);
  const scheduleTone = statusTone(savedSchedule.enabled ? 'Completed' : 'Not started');
  const scheduleOptions = schedulerDraft.custom
    ? SUPPORTED_INTERVAL_OPTIONS.concat([{ value: 'custom', label: 'Custom Marketplace schedule' }])
    : SUPPORTED_INTERVAL_OPTIONS;
  const updateSchedulerDraft = (update) => {
    setSchedulerMessage('');
    setSchedulerDraft((current) => ({ ...current, ...update }));
  };

  return (
    <div style={styles.page}>
      <style>{`.action1-ticketing-sync-ghost-button:hover { background: #eef2fa !important; } .action1-ticketing-sync-ghost-button:disabled { opacity: .45; cursor: default; } .action1-ticketing-sync-primary-button:disabled { opacity: .45; cursor: default; } @media (max-width: 760px) { .action1-ticketing-sync-status-strip { grid-template-columns: minmax(0, 1fr) !important; } .action1-ticketing-sync-status-cell { border-left: 0 !important; } .action1-ticketing-sync-status-cell + .action1-ticketing-sync-status-cell { border-top: 1px solid #ececec; } .action1-ticketing-sync-last-run { grid-template-columns: minmax(0, 1fr) !important; } .action1-ticketing-sync-scheduler-body { grid-template-columns: minmax(0, 1fr) !important; } } @media (max-width: 540px) { .action1-ticketing-sync-totals-grid { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; row-gap: 12px; } .action1-ticketing-sync-totals-cell:nth-child(3) { border-left: 0 !important; } .action1-ticketing-sync-card-header { align-items: flex-start !important; flex-direction: column; } .action1-ticketing-sync-header-actions { width: 100%; justify-content: flex-start; } .action1-ticketing-sync-card-header, .action1-ticketing-sync-content, .action1-ticketing-sync-scheduler-body, .action1-ticketing-sync-scheduler-footer { padding-left: 16px !important; padding-right: 16px !important; } }`}</style>
      <div style={styles.header}>
        <h1 className="page-title" style={styles.title}>Sync</h1>
        <p style={styles.description}>
          Run synchronization, review the latest sync outcome, and manage the Marketplace schedule for this integration.
        </p>
      </div>

      {pageError && (
        <div style={{ ...styles.message, background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C' }}>
          {pageError}
        </div>
      )}

      <div className="glass-panel" style={styles.card}>
        <div className="action1-ticketing-sync-card-header" style={styles.cardHeader}>
          <div>
            <h2 style={styles.sectionTitle}>Sync status</h2>
            <p style={styles.sectionSubtitle}>Run now starts or continues the single active job.</p>
          </div>
          <div className="action1-ticketing-sync-header-actions" style={styles.headerActions}>
            <button className="action1-ticketing-sync-ghost-button" style={styles.ghostButton} type="button" onClick={refreshStatus} disabled={refreshingStatus}>
              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.4M21 4v5h-5" /></svg>
              {refreshingStatus ? 'Refreshing...' : 'Refresh status'}
            </button>
            <button className="action1-ticketing-sync-primary-button" style={styles.primaryButton} type="button" onClick={runNow} disabled={runNowDisabled}>
              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="#fff"><path d="M7 5l12 7-12 7z" /></svg>
              {runningSync ? 'Running...' : 'Run now'}
            </button>
          </div>
        </div>

        <div className="action1-ticketing-sync-status-strip" style={styles.statusStrip}>
          <div className="action1-ticketing-sync-status-cell" style={styles.statusCell}>
            <span style={styles.statusLabel}>Current status</span>
            {currentStatus === 'Idle' ? (
              <span style={styles.statusValue}><span aria-hidden="true" style={{ ...styles.statusDot, background: '#9a9a9a' }} />Idle <span style={{ color: '#595959' }}>· no active job</span></span>
            ) : (
              <span style={{ ...styles.statusValue, color: currentStatusTone.color }}><span aria-hidden="true" style={{ ...styles.statusDot, background: currentStatus === 'Running' ? '#0b3a8f' : currentStatus === 'Unavailable' ? '#b45309' : '#9a9a9a' }} />{currentStatus}</span>
            )}
          </div>
          <div className="action1-ticketing-sync-status-cell" style={{ ...styles.statusCell, borderLeft: '1px solid #ececec' }}>
            <span style={styles.statusLabel}>Active ticketing system</span>
            <span style={{ fontSize: 14, color: '#1f1f1f' }}>{providerLabel(activeProviderId)}</span>
          </div>
          <div className="action1-ticketing-sync-status-cell" style={{ ...styles.statusCell, borderLeft: '1px solid #ececec' }}>
            <span style={styles.statusLabel}>Scheduled sync</span>
            <span style={styles.statusValue}><span aria-hidden="true" style={{ ...styles.statusDot, background: savedSchedule.enabled ? '#2e8b47' : '#9a9a9a' }} />{scheduleStatusText}</span>
          </div>
        </div>

        <div className="action1-ticketing-sync-content" style={styles.contentSection}>
          <h3 style={styles.cap}>LAST COMPLETED RUN</h3>
          <div className="action1-ticketing-sync-last-run" style={styles.lastRunLayout}>
            <div style={styles.keyValueList}>
              <div style={styles.keyValueRow}>
                <span style={styles.keyLabel}>Finished:</span>
                <span>{formatDateTime(lastFinishedRun?.timestamp)}</span>
              </div>
              <div style={styles.keyValueRow}>
                <span style={styles.keyLabel}>Result:</span>
                <span style={{ ...styles.pill, ...resultTone }}>{resultStatus}</span>
              </div>
              <div style={styles.keyValueRow}>
                <span style={styles.keyLabel}>Provider:</span>
                <span>{latestRunProvider}</span>
              </div>
            </div>
            <div className="action1-ticketing-sync-totals-panel" style={styles.totalsPanel}>
              <div className="action1-ticketing-sync-totals-grid" style={styles.totalsGrid}>
              {TOTAL_METRICS.map((metric, index) => (
                <div
                  key={metric.key}
                  className="action1-ticketing-sync-totals-cell"
                  style={{
                    ...styles.totalCell,
                    borderLeft: index === 0 ? 0 : styles.totalCell.borderLeft
                  }}
                >
                  <span style={styles.totalLabel}>{metric.label}</span>
                  <span style={styles.totalValue}>{Number(runTotals[metric.key] || 0).toLocaleString()}</span>
                </div>
              ))}
              </div>
            </div>
          </div>
          {runMessage && (
            <div role="status" style={{ ...styles.message, background: runMessage.toLowerCase().includes('unable') ? '#FEF2F2' : '#F8FAFC', border: `1px solid ${runMessage.toLowerCase().includes('unable') ? '#FECACA' : '#E2E8F0'}`, color: runMessage.toLowerCase().includes('unable') ? '#B91C1C' : '#334155' }}>
              {runMessage}
            </div>
          )}
        </div>
      </div>

      <div className="glass-panel" style={styles.card}>
        <div className="action1-ticketing-sync-card-header action1-ticketing-sync-scheduler-header" style={styles.cardHeader}>
          <div>
            <h2 style={styles.sectionTitle}>Scheduler</h2>
            <p style={styles.sectionSubtitle}>
              Manage the Marketplace schedule used for Action1 Ticketing synchronization. Scheduled runs use the ticketing system active when the run starts.
            </p>
            <button className="action1-ticketing-sync-ghost-button" style={{ ...styles.ghostButton, marginTop: 8 }} type="button" onClick={refreshSchedulerStatus} disabled={refreshingScheduler || schedulerDraftDirty} title={schedulerDraftDirty ? 'Save or revert scheduler changes before refreshing.' : undefined}>
              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.4M21 4v5h-5" /></svg>
              {refreshingScheduler ? 'Refreshing...' : 'Refresh scheduler status'}
            </button>
          </div>
        </div>

        <div className="action1-ticketing-sync-scheduler-body" style={styles.schedulerBody}>
          <div style={styles.schedulerControls}>
            <label style={styles.inlineLabel}>
              <input
                type="checkbox"
                checked={schedulerDraft.enabled}
                onChange={(event) => updateSchedulerDraft({ enabled: event.target.checked })}
              />
              <span>Enable scheduled sync</span>
            </label>

            <div style={styles.schedulerFields}>
              <label style={{ ...styles.fieldLabel, width: 110 }} htmlFor="action1-ticketing-sync-interval">Run interval</label>
              <select
                id="action1-ticketing-sync-interval"
                style={styles.select}
                value={schedulerDraft.intervalHours}
                onChange={(event) => updateSchedulerDraft({ intervalHours: event.target.value })}
              >
                {scheduleOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
              {schedulerDraft.custom && (
                <div style={styles.helperText}>
                  A custom Marketplace cron schedule is already saved. Choosing one of the supported intervals will replace it.
                </div>
              )}
            </div>
          </div>

          <dl className="action1-ticketing-sync-scheduler-status" style={styles.schedulerStatusPanel}>
            <dt style={{ margin: 0, color: '#595959', fontSize: 13 }}>Status</dt>
            <dd style={{ margin: 0, color: '#1f1f1f', fontSize: 14 }}>{scheduleStatusText}</dd>
            <dt style={{ margin: 0, color: '#595959', fontSize: 13 }}>Next run</dt>
            <dd style={{ margin: 0, color: '#1f1f1f', fontSize: 14 }}>{computeNextRun(savedSchedule)}</dd>
          </dl>
        </div>

        <div className="action1-ticketing-sync-scheduler-footer" style={styles.schedulerFooter}>
          {schedulerDraftDirty && <span style={{ fontSize: 13, color: '#595959' }}>Unsaved changes</span>}
          {!schedulerDraftDirty && schedulerMessage && <span role="status" style={{ fontSize: 13, color: schedulerMessage.toLowerCase().includes('unable') ? '#B91C1C' : '#166534' }}>{schedulerMessage}</span>}
          <button className="btn-primary" type="button" onClick={saveSchedulerSettings} disabled={savingScheduler || !schedulerDraftDirty}>
            {savingScheduler ? 'Saving...' : 'Save scheduler settings'}
          </button>
        </div>

        {schedulerMessage && schedulerDraftDirty && schedulerMessage.toLowerCase().includes('unable') && (
          <div role="alert" style={{ ...styles.message, margin: '0 24px 16px', background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C' }}>
            {schedulerMessage}
          </div>
        )}

      </div>
    </div>
  );
}

export default Sync;
