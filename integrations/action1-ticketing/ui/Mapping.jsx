import { useEffect, useRef, useState } from 'react';
import { INITIAL_PROVIDER_ID, isUiProviderAvailable, resolveUiProvider } from './providerRegistry.js';
import { buildMappingSavePlan, buildOrganizationMappingRows, buildPersistRows, executeMappingSavePlan, isCurrentMappingRequest, mappingOptionsForRow, normalizeMappingRows, paginateMappingRows } from './mappingState.mjs';
import { isEligibleCompanyOption } from './providers/ConnectWiseDestinationMappingFields.jsx';

function Action1OrganizationSelector({ id, label, rowIndex, options, value, disabled, onChange, openKey, setOpenKey }) {
  const open = openKey === id;
  const inputRef = useRef(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const selected = options.find((option) => option.value === value);
  const normalizedQuery = query.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');
  const filtered = options.filter((option) => !normalizedQuery || option.name.toLocaleLowerCase('en-US').replace(/\s+/g, ' ').includes(normalizedQuery));
  useEffect(() => { if (open) inputRef.current?.focus(); }, [open]);
  const selectOption = (option) => {
    onChange(option.value);
    setQuery('');
    setOpenKey(null);
    setActiveIndex(0);
  };
  return (
    <div data-mapping-combobox style={{ position: 'relative', minWidth: 220 }}>
      <input
        ref={inputRef}
        id={id}
        data-map-org={rowIndex}
        type="search"
        role="combobox"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={`${id}-options`}
        aria-activedescendant={open && filtered[activeIndex] ? `${id}-option-${activeIndex}` : undefined}
        placeholder="Search Action1 organizations..."
        value={open ? query : (selected?.name || '')}
        onFocus={() => { setOpenKey(id); setQuery(''); setActiveIndex(0); }}
        onChange={(event) => { setQuery(event.target.value); setOpenKey(id); setActiveIndex(0); }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') { event.preventDefault(); setOpenKey(id); setActiveIndex((index) => Math.min(filtered.length - 1, index + 1)); }
          else if (event.key === 'ArrowUp') { event.preventDefault(); setActiveIndex((index) => Math.max(0, index - 1)); }
          else if (event.key === 'Enter' && open && filtered[activeIndex]) { event.preventDefault(); selectOption(filtered[activeIndex]); }
          else if (event.key === 'Escape') { setOpenKey(null); setQuery(''); }
        }}
        style={styles.input}
        disabled={disabled}
      />
      {open ? (
        <div id={`${id}-options`} role="listbox" aria-label={`${label} options`} style={{ position: 'absolute', zIndex: 5, top: '100%', left: 0, right: 0, maxHeight: 160, overflowY: 'auto', background: '#fff', border: '1px solid var(--border-color)', borderRadius: 6, boxShadow: '0 6px 18px rgba(0,0,0,.14)' }}>
          {filtered.length ? filtered.map((option, index) => (
            <button
              id={`${id}-option-${index}`}
              key={option.value}
              type="button"
              role="option"
              aria-selected={option.value === value}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => selectOption(option)}
              onMouseEnter={() => setActiveIndex(index)}
              style={{ display: 'block', width: '100%', textAlign: 'left', padding: '0.5rem 0.65rem', border: 0, background: index === activeIndex ? '#F3F4F6' : '#fff', cursor: 'pointer' }}
            >{option.name}</button>
          )) : <div role="status" style={{ padding: '0.6rem' }}>No Action1 organizations found.</div>}
        </div>
      ) : null}
    </div>
  );
}

const ACTIONS = {
  list: 'list-ticketing-org-destination-mappings',
  save: 'save-ticketing-org-destination-mapping',
  remove: 'delete-ticketing-org-destination-mapping',
  discoverAction1: 'discover-action1-mapping-options',
  discover: 'discover-ticketing-mapping-options',
  previewAutoMatch: 'preview-ticketing-mapping-auto-match',
  applyAutoMatch: 'apply-ticketing-mapping-auto-match'
};

const EMPTY_ROW = {
  id: null,
  action1OrgId: '',
  action1OrgName: '',
  destinationId: '',
  destinationName: ''
};

const styles = {
  page: {
    width: '100%',
    maxWidth: 960,
    margin: '0 auto',
    display: 'grid',
    gap: '1rem',
    fontFamily: 'Arial, Helvetica, sans-serif'
  },
  header: {
    display: 'grid',
    gap: '0.4rem'
  },
  panel: {
    padding: 0,
    border: '1px solid #dcdcdc',
    borderRadius: 10,
    background: '#fff',
    overflow: 'visible'
  },
  section: {
    padding: '0.35rem 0',
    border: 'none',
    borderRadius: 8,
    background: 'transparent'
  },
  headingRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: '1rem',
    flexWrap: 'wrap',
    marginBottom: '1rem'
  },
  title: {
    margin: 0,
    fontSize: '1.5rem',
    lineHeight: 1.2
  },
  cardTitle: {
    margin: 0,
    fontSize: '1.125rem',
    fontWeight: 600,
    lineHeight: 1.25
  },
  description: {
    margin: '0.35rem 0 0',
    color: '#4B5563',
    fontSize: '0.92rem',
    lineHeight: 1.6,
    maxWidth: 760
  },
  buttonRow: {
    display: 'flex',
    gap: '0.75rem',
    flexWrap: 'wrap'
  },
  statusMessage: {
    margin: 0,
    padding: '0.85rem 0.95rem',
    borderRadius: 8,
    fontSize: '0.92rem',
    lineHeight: 1.5
  },
  input: {
    width: '100%',
    height: 40,
    boxSizing: 'border-box',
    padding: '0 12px',
    border: '1px solid #c8cdd5',
    borderRadius: 6,
    background: '#fff'
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse'
  },
  tableHead: {
    textAlign: 'left',
    padding: '0.7rem 1.4rem',
    borderBottom: '1px solid #ececec',
    background: '#f7f7f8',
    color: '#4B5563',
    fontSize: '0.82rem',
    textTransform: 'uppercase',
    letterSpacing: '0.03em'
  },
  tableCell: {
    padding: '0.55rem 1.4rem',
    borderBottom: '1px solid #ececec',
    verticalAlign: 'middle'
  },
  actionCell: {
    padding: '0.55rem 10px',
    borderBottom: '1px solid #ececec',
    verticalAlign: 'middle',
    whiteSpace: 'nowrap',
    width: 120,
    boxSizing: 'border-box'
  },
  tableButtonRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.75rem',
    marginTop: 0,
    flexWrap: 'wrap'
  },
  tableFeedback: {
    minHeight: 0,
    display: 'flex',
    alignItems: 'center',
    flex: '1 1 240px',
    marginTop: 2
  },
  technicalDetails: {
    marginTop: '0.75rem'
  },
  technicalPre: {
    margin: '0.65rem 0 0',
    padding: '0.85rem',
    borderRadius: 8,
    background: 'rgba(17, 24, 39, 0.92)',
    color: '#E5E7EB',
    overflowX: 'auto',
    fontSize: '0.78rem',
    lineHeight: 1.55
  }
};

function DiagnosticDetails({ diagnostics }) {
  if (!diagnostics) {
    return null;
  }

  return (
    <details style={styles.technicalDetails}>
      <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Technical details</summary>
      <pre style={styles.technicalPre}>{JSON.stringify(diagnostics, null, 2)}</pre>
    </details>
  );
}

function Mapping({ integration }) {
  const [savedMappings, setSavedMappings] = useState([]);
  const [draftRows, setDraftRows] = useState([]);
  const [action1Organizations, setAction1Organizations] = useState([]);
  const [destinationOptions, setDestinationOptions] = useState([]);
  const [destinationQuery, setDestinationQuery] = useState('');
  const [destinationHasMore, setDestinationHasMore] = useState(false);
  const [destinationNextPageToken, setDestinationNextPageToken] = useState(null);
  const [destinationSearchSupported, setDestinationSearchSupported] = useState(false);
  const [destinationPaginationSupported, setDestinationPaginationSupported] = useState(false);
  const [destinationPageComplete, setDestinationPageComplete] = useState(false);
  const [destinationLoading, setDestinationLoading] = useState(false);
  const [organizationSearch, setOrganizationSearch] = useState('');
  const [mappingFilter, setMappingFilter] = useState('Mapped');
  const [mappingPage, setMappingPage] = useState(0);
  const [activeProviderId, setActiveProviderId] = useState(INITIAL_PROVIDER_ID);
  const [settings, setSettings] = useState({});
  const [loading, setLoading] = useState(true);
  const [discovering, setDiscovering] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pageError, setPageError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [action1Error, setAction1Error] = useState('');
  const [destinationError, setDestinationError] = useState('');
  const [action1Diagnostics, setAction1Diagnostics] = useState(null);
  const [destinationDiagnostics, setDestinationDiagnostics] = useState(null);
  const [autoMatchPreview, setAutoMatchPreview] = useState(null);
  const [autoMatchCategory, setAutoMatchCategory] = useState('exact');
  const [selectedAutoMatches, setSelectedAutoMatches] = useState([]);
  const [autoMatchBusy, setAutoMatchBusy] = useState(false);
  const [autoMatchError, setAutoMatchError] = useState('');
  const [autoMatchWarning, setAutoMatchWarning] = useState('');
  const [openCombobox, setOpenCombobox] = useState(null);
  const autoMatchTriggerRef = useRef(null);
  const autoMatchDialogRef = useRef(null);
  const autoMatchWasOpen = useRef(false);
  const savedMappingsRef = useRef(savedMappings);
  const draftRowsRef = useRef(draftRows);
  const requestGeneration = useRef(0);
  const destinationRequestGeneration = useRef(0);
  const destinationSeenTokens = useRef(new Set());
  const destinationContext = useRef({ providerId: activeProviderId, query: '' });
  const activeProviderRef = useRef(activeProviderId);
  const successTimerRef = useRef(null);
  const successGenerationRef = useRef(0);
  activeProviderRef.current = activeProviderId;

  const clearSuccess = () => {
    successGenerationRef.current += 1;
    if (successTimerRef.current !== null) {
      clearTimeout(successTimerRef.current);
      successTimerRef.current = null;
    }
    setSuccessMessage('');
  };

  const showSuccess = (message) => {
    if (successTimerRef.current !== null) clearTimeout(successTimerRef.current);
    const generation = ++successGenerationRef.current;
    setSuccessMessage(message);
    const timer = setTimeout(() => {
      if (successGenerationRef.current === generation) setSuccessMessage('');
      if (successTimerRef.current === timer) successTimerRef.current = null;
    }, 5000);
    successTimerRef.current = timer;
  };

  useEffect(() => () => {
    successGenerationRef.current += 1;
    if (successTimerRef.current !== null) clearTimeout(successTimerRef.current);
  }, []);

  useEffect(() => {
    if (!openCombobox) return undefined;
    const closeOutside = (event) => {
      if (!event.target?.closest?.('[data-mapping-combobox]')) setOpenCombobox(null);
    };
    document.addEventListener('mousedown', closeOutside);
    return () => document.removeEventListener('mousedown', closeOutside);
  }, [openCombobox]);
  useEffect(() => {
    if (autoMatchPreview) autoMatchDialogRef.current?.focus();
    else if (autoMatchWasOpen.current) autoMatchTriggerRef.current?.focus();
    autoMatchWasOpen.current = Boolean(autoMatchPreview);
  }, [Boolean(autoMatchPreview)]);

  const provider = resolveUiProvider(activeProviderId);
  const providerAvailable = isUiProviderAvailable(provider);
  const mappingReady = providerAvailable && typeof provider?.DestinationMappingFields === 'function';
  const availableCompanyCount = destinationOptions.filter(isEligibleCompanyOption).length;

  const syncMappings = (nextMappings) => {
    const normalized = normalizeMappingRows(nextMappings);
    savedMappingsRef.current = normalized;
    draftRowsRef.current = normalized;
    setSavedMappings(normalized);
    setDraftRows(normalized);
  };

  const invokeAction = async (actionId, providerId, body = {}) => {
    const payload = providerId ? { ...body, providerId } : body;
    const response = await fetch(`/api/integrations/${integration}/actions/${actionId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.ok === false) {
      const error = new Error(data?.message || `Unable to run ${actionId}.`);
      error.diagnostics = data?.diagnostics || null;
      throw error;
    }
    return data;
  };

  const requestIsCurrent = (providerId, generation) =>
    isCurrentMappingRequest({ providerId, generation }, { providerId: activeProviderRef.current, generation: requestGeneration.current });

  const loadMappings = async (providerId, generation) => {
    if (!isUiProviderAvailable(resolveUiProvider(providerId))) {
      if (requestIsCurrent(providerId, generation)) {
        setSavedMappings([]);
        setDraftRows([]);
        setPageError(`${resolveUiProvider(providerId)?.label || 'This ticketing system'} is not available in this version. Configure an available provider in Settings.`);
      }
      return;
    }
    try {
      const data = await invokeAction(ACTIONS.list, providerId);
      if (requestIsCurrent(providerId, generation)) {
        setPageError('');
        syncMappings(data?.mappings);
      }
    } catch (error) {
      if (requestIsCurrent(providerId, generation)) setPageError(error?.message || 'Unable to load mapping screen.');
    }
  };

  const loadAction1Organizations = async (providerId, generation) => {
    setAction1Error('');
    setAction1Diagnostics(null);
    try {
      const data = await invokeAction(ACTIONS.discoverAction1, null);
      if (!requestIsCurrent(providerId, generation)) return;
      setAction1Organizations(Array.isArray(data?.action1Organizations) ? data.action1Organizations : []);
    } catch (error) {
      if (!requestIsCurrent(providerId, generation)) return;
      setAction1Diagnostics(error?.diagnostics || null);
      setAction1Error(error?.message || 'Unable to load Action1 organization options.');
    }
  };

  const loadDestinationOptions = async (providerId, generation, query = '', continuationToken = null, append = false) => {
    const destinationGeneration = ++destinationRequestGeneration.current;
    const normalizedQuery = String(query || '').trim().replace(/\s+/g, ' ');
    if (!append) {
      destinationContext.current = { providerId, query: normalizedQuery };
      destinationSeenTokens.current = new Set();
      setDestinationQuery(String(query || ''));
      setDestinationOptions([]);
      setDestinationNextPageToken(null);
      setDestinationHasMore(false);
      setDestinationSearchSupported(false);
      setDestinationPaginationSupported(false);
      setDestinationPageComplete(false);
    } else if (destinationContext.current.providerId !== providerId || destinationContext.current.query !== normalizedQuery) {
      return;
    }
    setDestinationError('');
    setDestinationDiagnostics(null);
    setDestinationLoading(true);
    const selected = resolveUiProvider(providerId);
    if (!isUiProviderAvailable(selected)) {
      if (requestIsCurrent(providerId, generation)) {
        setDestinationOptions([]);
        setDestinationError(`${selected?.label || 'This ticketing system'} is unavailable. Configure an implemented provider in Settings.`);
      }
      if (destinationGeneration === destinationRequestGeneration.current) setDestinationLoading(false);
      return;
    }
    try {
      const data = await invokeAction(ACTIONS.discover, providerId, { query: normalizedQuery, pageSize: 50, continuationToken });
      if (!requestIsCurrent(providerId, generation) || destinationGeneration !== destinationRequestGeneration.current || destinationContext.current.providerId !== providerId || destinationContext.current.query !== normalizedQuery) return;
      const incoming = Array.isArray(data?.destinationOptions) ? data.destinationOptions : [];
      if (append && continuationToken) destinationSeenTokens.current.add(continuationToken);
      if (data?.nextPageToken && destinationSeenTokens.current.has(data.nextPageToken)) {
        setDestinationHasMore(false);
        setDestinationNextPageToken(null);
        setDestinationError('The provider returned a repeated destination page. Refresh Discovery and try again.');
        return;
      }
      if (data?.nextPageToken) destinationSeenTokens.current.add(data.nextPageToken);
      setDestinationOptions((current) => {
        const merged = append ? [...current] : [];
        const indexes = new Map(merged.map((option, index) => [String(option.id), index]));
        for (const option of incoming) {
          const key = String(option.id);
          if (indexes.has(key)) merged[indexes.get(key)] = option;
          else { indexes.set(key, merged.length); merged.push(option); }
        }
        return merged;
      });
      setDestinationHasMore(data?.hasMore === true);
      setDestinationNextPageToken(data?.hasMore === true ? data.nextPageToken : null);
      setDestinationSearchSupported(data?.searchSupported === true);
      setDestinationPaginationSupported(data?.paginationSupported === true);
      setDestinationPageComplete(data?.complete === true);
    } catch (error) {
      if (!requestIsCurrent(providerId, generation) || destinationGeneration !== destinationRequestGeneration.current || destinationContext.current.providerId !== providerId || destinationContext.current.query !== normalizedQuery) return;
      setDestinationDiagnostics(error?.diagnostics || null);
      setDestinationError(error?.message || 'Unable to load destination options.');
    } finally {
      if (destinationGeneration === destinationRequestGeneration.current) setDestinationLoading(false);
    }
  };

  const searchDestinationOptions = (query) => loadDestinationOptions(activeProviderRef.current, requestGeneration.current, query, null, false);
  const loadMoreDestinationOptions = () => {
    if (!destinationHasMore || !destinationNextPageToken || destinationLoading) return;
    return loadDestinationOptions(activeProviderRef.current, requestGeneration.current, destinationQuery, destinationNextPageToken, true);
  };

  const refreshDiscovery = async (providerId = activeProviderRef.current, generation = null) => {
    const currentGeneration = generation ?? ++requestGeneration.current;
    if (!requestIsCurrent(providerId, currentGeneration)) return;
    setDiscovering(true);
    await Promise.allSettled([
      loadAction1Organizations(providerId, currentGeneration),
      loadDestinationOptions(providerId, currentGeneration)
    ]);
    if (requestIsCurrent(providerId, currentGeneration)) setDiscovering(false);
  };

  const loadActiveProviderView = async (providerId) => {
    const generation = ++requestGeneration.current;
    activeProviderRef.current = providerId;
    setActiveProviderId(providerId);
    setLoading(true);
    setPageError('');
    clearSuccess();
    setSaveError('');
    await Promise.all([
      loadMappings(providerId, generation),
      refreshDiscovery(providerId, generation)
    ]);
    if (requestIsCurrent(providerId, generation)) setLoading(false);
  };

  useEffect(() => {
    let cancelled = false;
    const initialize = async () => {
      setLoading(true);
      try {
        const response = await fetch('/api/settings');
        const data = await response.json().catch(() => ({}));
        if (cancelled) return;
        const nextSettings = data.settings || {};
        const active = String(nextSettings.TicketingActiveProvider || 'connectwise-psa');
        setSettings(nextSettings);
        setActiveProviderId(active);
        await loadActiveProviderView(active);
      } catch (error) {
        if (!cancelled) {
          const providerId = 'connectwise-psa';
          setPageError(error?.message || 'Unable to load active ticketing system settings.');
          await loadActiveProviderView(providerId);
        }
      }
    };
    initialize();
    return () => {
      cancelled = true;
      requestGeneration.current += 1;
    };
  }, [integration]);

  const updateRow = (rowIndex, valueKey, nameKey, nextValue, nextName) => {
    const next = draftRowsRef.current.map((row, index) => index === rowIndex
      ? { ...row, [valueKey]: nextValue, [nameKey]: nextName }
      : row);
    draftRowsRef.current = next;
    setDraftRows(next);
    clearSuccess();
    setSaveError('');
  };

  const addMappingRow = () => {
    const next = [{ ...EMPTY_ROW, addMappingDraft: true }, ...draftRowsRef.current];
    draftRowsRef.current = next;
    setDraftRows(next);
    setOrganizationSearch('');
    setMappingPage(0);
    setOpenCombobox('map-org-0');
    clearSuccess();
    setSaveError('');
  };

  const removeDraftRow = (rowIndex) => {
    const next = draftRowsRef.current.filter((_, index) => index !== rowIndex);
    draftRowsRef.current = next;
    setDraftRows(next);
    clearSuccess();
    setSaveError('');
  };

  const updateProjectedRow = (projectedRow, valueKey, nameKey, nextValue, nextName) => {
    if (projectedRow.draftIndex !== null) {
      updateRow(projectedRow.draftIndex, valueKey, nameKey, nextValue, nextName);
      return;
    }
    if (valueKey !== 'destinationId' || !projectedRow.action1OrgId) return;
    const current = draftRowsRef.current;
    const existingIndex = current.findIndex((row) => row.action1OrgId === projectedRow.action1OrgId);
      const updated = { ...EMPTY_ROW, action1OrgId: projectedRow.action1OrgId, action1OrgName: projectedRow.action1OrgName, destinationId: nextValue, destinationName: nextName };
    const next = existingIndex >= 0
        ? current.map((row, index) => index === existingIndex ? { ...row, ...updated } : row)
        : current.concat(updated);
    draftRowsRef.current = next;
    setDraftRows(next);
    clearSuccess();
    setSaveError('');
  };

  const openAutoMatchPreview = async () => {
    setAutoMatchBusy(true);
    setAutoMatchError('');
    clearSuccess();
    setAutoMatchWarning('');
    try {
      const providerId = activeProviderRef.current;
      const data = await invokeAction(ACTIONS.previewAutoMatch, providerId, { payload: { draftRows: draftRowsRef.current, providerId } });
      if (data.complete && activeProviderRef.current !== data.providerId) throw new Error('The active ticketing system changed. Refresh Mapping and run Auto Match again.');
      setAutoMatchPreview(data);
      setAutoMatchCategory('exact');
      setSelectedAutoMatches(data.complete ? data.exactMatches.map((item) => item.action1OrgId) : []);
    } catch (error) {
      setAutoMatchPreview(null);
      setAutoMatchError(error?.message || 'Unable to preview Auto Match.');
    } finally { setAutoMatchBusy(false); }
  };

  const applyAutoMatches = async () => {
    if (!autoMatchPreview?.complete || !selectedAutoMatches.length) return;
    setAutoMatchBusy(true);
    setAutoMatchError('');
    try {
      const matches = autoMatchPreview.exactMatches.filter((item) => selectedAutoMatches.includes(item.action1OrgId));
      const providerId = activeProviderRef.current;
      const data = await invokeAction(ACTIONS.applyAutoMatch, providerId, { payload: { matches, draftRows: draftRowsRef.current, providerId } });
      if (!data.complete && data.applied === undefined) throw new Error(data.message || 'Auto Match could not be completed.');
      if (data.mappings) {
        const normalizedSaved = normalizeMappingRows(data.mappings);
        const appliedBySource = new Map((data.appliedMappings || []).map((row) => [row.action1OrgId, row]));
        const currentDraft = draftRowsRef.current;
        const previousSavedIds = new Set(savedMappingsRef.current.map((row) => row.id));
        const nextDraft = currentDraft.map((row) => {
          const applied = appliedBySource.get(row.action1OrgId);
          const previewItem = matches.find((item) => item.action1OrgId === row.action1OrgId);
          if (applied && previewItem?.draftSnapshot && JSON.stringify(row) === JSON.stringify(previewItem.draftSnapshot)) return applied;
          return row;
        });
        for (const row of data.appliedMappings || []) {
          if (!nextDraft.some((item) => item.action1OrgId === row.action1OrgId)) nextDraft.push(row);
        }
        for (const row of normalizedSaved) {
          if (!previousSavedIds.has(row.id) && !nextDraft.some((item) => item.action1OrgId === row.action1OrgId)) nextDraft.push(row);
        }
        savedMappingsRef.current = normalizedSaved;
        draftRowsRef.current = nextDraft;
        setSavedMappings(normalizedSaved);
        setDraftRows(nextDraft);
      }
      if (data.failed || data.skipped) {
        setAutoMatchWarning(data.message || `Applied ${data.applied || 0} matches; skipped ${data.skipped || 0}; failed ${data.failed || 0}.`);
      } else {
        showSuccess(`${Number(data.applied || 0)} mappings added`);
      }
      setAutoMatchPreview(null);
    } catch (error) {
      setAutoMatchError(error?.message || 'Unable to apply Auto Match.');
    } finally { setAutoMatchBusy(false); }
  };

  const saveMappings = async () => {
    if (!providerAvailable) return;
    setSaving(true);
    clearSuccess();
    setSaveError('');
    setAutoMatchWarning('');
    try {
      const { errors, persistRows } = buildPersistRows(draftRows, action1Organizations, destinationOptions);
      if (errors.length) throw new Error(errors.join(' '));
      const plan = buildMappingSavePlan(savedMappings, persistRows);
      await executeMappingSavePlan(plan, {
        delete: (id) => invokeAction(ACTIONS.remove, activeProviderId, { payload: { id } }),
        save: (row) => invokeAction(ACTIONS.save, activeProviderId, { payload: {
          ...(row.id !== null ? { id: row.id } : {}),
          action1OrgId: row.action1OrgId,
          action1OrgName: row.action1OrgName,
          destinationId: row.destinationId,
          destinationName: row.destinationName,
          enabled: true
        } })
      });
      const data = await invokeAction(ACTIONS.list, activeProviderId);
      syncMappings(data?.mappings);
      showSuccess('Changes saved');
    } catch (error) {
      setSaveError(error?.message || 'Unable to save mappings.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div style={{ padding: '2rem' }}>Loading mapping...</div>;
  }

  const activeProviderSettings = Object.fromEntries(
    (provider?.mappingSettingKeys || provider?.settingKeys || []).map((key) => [key, settings[key] ?? ''])
  );
  const DestinationFields = provider?.DestinationMappingFields;
  const projectedRows = buildOrganizationMappingRows(action1Organizations, draftRows, { filter: mappingFilter, search: organizationSearch });
  const page = paginateMappingRows(projectedRows, mappingPage, 10);
  const mappedOrganizationIds = new Set(draftRows.filter((row) => row.action1OrgId && row.destinationId).map((row) => row.action1OrgId));
  const mappedCount = action1Organizations.filter((organization) => mappedOrganizationIds.has(String(organization.id ?? organization.value ?? ''))).length;
  const unmappedCount = Math.max(0, action1Organizations.length - mappedCount);
  const dirtyPlan = buildMappingSavePlan(savedMappings, buildPersistRows(draftRows, action1Organizations, destinationOptions).persistRows);
  const hasIncompleteDraft = draftRows.some((row) => !row.action1OrgId || !row.destinationId);
  const hasUnsavedChanges = dirtyPlan.deletes.length > 0 || dirtyPlan.saves.length > 0 || hasIncompleteDraft;

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 className="page-title" style={styles.title}>Mapping</h1>
        <p style={styles.description}>
          Map Action1 organizations to the active ticketing system so qualifying tickets use the correct destination organization.
        </p>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, padding: '0 0 2px', color: '#374151', fontSize: 13 }}>
        <div aria-label="Discovery metadata">Active ticketing system: <strong>{provider?.label || activeProviderId}</strong><span style={{ margin: '0 8px', color: '#a3a3a3' }}>·</span><strong>{action1Organizations.length}</strong> Action1 organizations<span style={{ margin: '0 8px', color: '#a3a3a3' }}>·</span><strong>{availableCompanyCount}</strong> available companies</div>
        <button className="btn-secondary" type="button" aria-label="Refresh Discovery" onClick={() => refreshDiscovery()} disabled={discovering} style={{ border: 0, background: 'transparent', color: '#0b3a8f' }}>
          <span aria-hidden="true">⟳</span> {discovering ? 'Refreshing discovery...' : 'Refresh discovery'}
        </button>
      </div>

      {pageError && (
        <div style={{ ...styles.statusMessage, background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C' }}>
          {pageError}
        </div>
      )}
      {action1Error && (
        <div style={{ ...styles.statusMessage, background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E' }}>
          {action1Error}
          {action1Diagnostics ? <DiagnosticDetails diagnostics={action1Diagnostics} /> : null}
        </div>
      )}
      {destinationError && (
        <div style={{ ...styles.statusMessage, background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E' }}>
          {destinationError}
          {destinationDiagnostics ? <DiagnosticDetails diagnostics={destinationDiagnostics} /> : null}
        </div>
      )}
      {autoMatchError && !autoMatchPreview && <div role="alert" style={{ ...styles.statusMessage, background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C' }}>{autoMatchError}</div>}

      <div className="glass-panel" style={styles.panel}>
        <div style={{ padding: '18px 24px 0' }}>
          <div>
            <h2 style={styles.cardTitle}>Organization Mapping</h2>
            <p style={styles.description}>Choose a destination customer for each Action1 organization.</p>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '14px 24px 16px' }}>
          <div role="tablist" aria-label="Mapping status filter" style={{ display: 'flex', gap: 2, padding: 4, borderRadius: 8, background: '#f0f1f3' }}>
            {[
              ['Mapped', mappedCount], ['Unmapped', unmappedCount], ['All', action1Organizations.length]
            ].map(([filter, count]) => <button key={filter} type="button" role="tab" aria-selected={mappingFilter === filter} onClick={() => { setMappingFilter(filter); setMappingPage(0); }} style={{ padding: '7px 10px', border: 0, borderRadius: 6, background: mappingFilter === filter ? '#fff' : 'transparent', color: mappingFilter === filter ? '#0b3a8f' : '#374151', fontWeight: mappingFilter === filter ? 700 : 500, boxShadow: mappingFilter === filter ? '0 1px 3px rgba(0,0,0,.16)' : 'none', cursor: 'pointer', whiteSpace: 'nowrap' }}>{filter} <span style={{ display: 'inline-flex', minWidth: 20, height: 20, boxSizing: 'border-box', alignItems: 'center', justifyContent: 'center', padding: '0 5px', marginLeft: 4, borderRadius: 10, background: mappingFilter === filter ? '#0b3a8f' : '#e2e4e8', color: mappingFilter === filter ? '#fff' : '#3d3d3d', fontSize: 12 }}>{count}</span></button>)}
          </div>
          <div style={{ flex: '1 1 240px', minWidth: 180, position: 'relative' }}>
            <span aria-hidden="true" style={{ position: 'absolute', left: 12, top: 10, color: '#5b6470' }}>⌕</span>
            <input
              type="search"
              aria-label="Search organizations"
              placeholder="Search organizations..."
              value={organizationSearch}
              onChange={(event) => { setOrganizationSearch(event.target.value); setMappingPage(0); }}
              style={{ ...styles.input, paddingLeft: 36, width: '100%' }}
            />
          </div>
          <div style={{ ...styles.buttonRow, marginLeft: 'auto', gap: 8 }}>
            <button ref={autoMatchTriggerRef} className="btn-secondary" type="button" onClick={openAutoMatchPreview} disabled={!mappingReady || loading || discovering || saving || autoMatchBusy} style={{ borderColor: '#0b3a8f', color: '#0b3a8f' }}><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z"/><path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"/></svg> Auto Match</button>
            <button className="btn-primary" type="button" onClick={addMappingRow} disabled={!mappingReady}>+ Add Mapping</button>
          </div>
        </div>
        <div style={styles.section}>
          <table style={{ ...styles.table, tableLayout: 'fixed' }}>
            <thead>
              <tr>
                <th style={styles.tableHead}>Action1 Organization</th>
                <th style={styles.tableHead}>Destination Customer</th>
                <th style={{ ...styles.tableHead, width: 120, boxSizing: 'border-box', padding: '0.7rem 10px' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {page.rows.length === 0 ? (
                <tr><td style={styles.tableCell} colSpan={3}>{action1Organizations.length ? 'No organizations match the current search and filter.' : 'No Action1 organizations are available.'}</td></tr>
              ) : page.rows.map((projectedRow, visibleIndex) => {
                const { row, draftIndex } = projectedRow;
                const rowIndex = draftIndex ?? -1;
                const sourceOptions = draftIndex === null ? [] : mappingOptionsForRow(
                  action1Organizations,
                  draftRows,
                  draftIndex,
                  'action1OrgId',
                  'action1OrgName'
                );
                const destinationRowOptions = mappingOptionsForRow(
                  destinationOptions,
                  draftRows,
                  rowIndex,
                  'destinationId',
                  'destinationName'
                );
                const destinationFieldOptions = destinationRowOptions.map((option) => ({
                  id: option.value,
                  value: option.value,
                  name: option.name,
                  label: option.label,
                  ...(option.metadata ? { metadata: option.metadata } : {}),
                  ...(option.destinationEligibility ? { destinationEligibility: option.destinationEligibility } : {})
                }));
                const selectedDestinationOption = destinationFieldOptions.find((option) => String(option.id) === String(row.destinationId)) || null;
                const destinationResultOptions = destinationFieldOptions.filter((option) => destinationOptions.some((current) => String(current.id) === String(option.id)));
                const hasIncompleteMapping = draftIndex !== null && (!row.action1OrgId || !row.destinationId);

                return (
                  <tr key={projectedRow.key} data-mapping-row={projectedRow.kind}>
                    <td style={{ ...styles.tableCell, verticalAlign: hasIncompleteMapping ? 'top' : styles.tableCell.verticalAlign }}>
                      {projectedRow.kind === 'blank-draft' ? (
                        <>
                          <Action1OrganizationSelector
                            id={`map-org-${rowIndex}`}
                            label={`Action1 Organization row ${visibleIndex + 1}`}
                            rowIndex={rowIndex}
                            options={sourceOptions}
                            value={row.action1OrgId}
                            disabled={sourceOptions.length === 0 || Boolean(action1Error)}
                            openKey={openCombobox}
                            setOpenKey={setOpenCombobox}
                            onChange={(value) => {
                              const selected = sourceOptions.find((option) => option.value === value);
                              updateRow(rowIndex, 'action1OrgId', 'action1OrgName', value, selected?.name || '');
                            }}
                          />
                          {!row.action1OrgId || !row.destinationId ? <div style={{ ...styles.description, fontSize: '0.78rem' }}>{row.action1OrgId ? 'Incomplete mapping' : 'Incomplete draft row'}</div> : null}
                        </>
                      ) : (
                        <>
                          <span>{projectedRow.action1OrgName}</span>
                          {draftIndex !== null && (!row.action1OrgId || !row.destinationId) ? <div style={{ ...styles.description, fontSize: '0.78rem' }}>Incomplete mapping</div> : null}
                        </>
                      )}
                    </td>
                    <td style={{ ...styles.tableCell, verticalAlign: hasIncompleteMapping ? 'top' : styles.tableCell.verticalAlign }}>
                      {DestinationFields ? (
                        <DestinationFields
                          providerId={activeProviderId}
                          providerLabel={provider?.label}
                          settings={activeProviderSettings}
                          row={{ ...row, action1OrgId: projectedRow.action1OrgId, action1OrgName: projectedRow.action1OrgName }}
                          rowIndex={visibleIndex}
                          options={destinationResultOptions}
                          selectedOption={selectedDestinationOption}
                          loading={discovering}
                          destinationLoading={destinationLoading}
                          error={destinationError}
                          disabled={saving}
                          searchQuery={destinationQuery}
                          hasMore={destinationHasMore}
                          nextPageToken={destinationNextPageToken}
                          searchSupported={destinationSearchSupported}
                          paginationSupported={destinationPaginationSupported}
                          complete={destinationPageComplete}
                          onSearch={searchDestinationOptions}
                          onLoadMore={loadMoreDestinationOptions}
                          openKey={openCombobox}
                          setOpenKey={setOpenCombobox}
                          onChange={(id, name) => updateProjectedRow(projectedRow, 'destinationId', 'destinationName', id, name)}
                          onRefresh={() => refreshDiscovery()}
                        />
                      ) : (
                        <span>
                          {providerAvailable
                            ? 'Destination mapping is unavailable for this provider.'
                            : 'Destination selection is unavailable until this ticketing system is implemented.'}
                        </span>
                      )}
                    </td>
                    <td style={styles.actionCell}>
                      {draftIndex !== null ? (
                        <button
                          className="btn-secondary"
                          type="button"
                          data-map-remove={rowIndex}
                          aria-label={`Remove mapping row ${visibleIndex + 1}`}
                          onClick={() => removeDraftRow(rowIndex)}
                        >Remove</button>
                        ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div style={{ ...styles.tableButtonRow, padding: '13px 24px', borderTop: '1px solid #ececec', background: '#fafafa' }}>
          <div aria-live="polite">{page.total ? `Showing ${page.start}–${page.end} of ${page.total}` : 'Showing 0–0 of 0'}</div>
          <button className="btn-secondary" type="button" onClick={() => setMappingPage((current) => Math.max(0, current - 1))} disabled={page.page <= 0}>
            Previous
          </button>
          <button className="btn-secondary" type="button" onClick={() => setMappingPage((current) => Math.min(page.pageCount - 1, current + 1))} disabled={page.page >= page.pageCount - 1}>
            Next
          </button>
          <span style={{ marginLeft: 'auto', color: hasUnsavedChanges ? '#555' : '#777', fontSize: 13 }} aria-live="polite">{hasUnsavedChanges ? 'Unsaved changes' : ''}</span>
          <button
            className="btn-primary"
            type="button"
            onClick={saveMappings}
            disabled={!mappingReady || saving || !hasUnsavedChanges || Boolean(action1Error) || Boolean(destinationError)}
          >
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
          <div style={{ ...styles.tableFeedback, flexBasis: '100%', minHeight: 0 }} data-save-feedback>
            {successMessage && (
              <div data-mapping-success role="status" style={{ display: 'flex', alignItems: 'center', gap: 7, color: '#166534', fontSize: 14, lineHeight: 1.4 }}>
                <span aria-hidden="true" style={{ width: 7, height: 7, flex: '0 0 7px', borderRadius: '50%', background: '#16A34A' }} />
                <span>{successMessage}</span>
              </div>
            )}
            {autoMatchWarning && <div role="status" style={{ ...styles.statusMessage, width: '100%', background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E' }}>{autoMatchWarning}</div>}
            {saveError && (
              <div style={{ ...styles.statusMessage, width: '100%', background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C' }}>
                {saveError}
              </div>
            )}
          </div>
        </div>
      </div>
      {autoMatchPreview ? (
        <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !autoMatchBusy) setAutoMatchPreview(null); }} style={{ position: 'fixed', inset: 0, zIndex: 20, display: 'grid', placeItems: 'center', padding: '1rem', background: 'rgba(20, 26, 38, 0.48)' }}>
          <section ref={autoMatchDialogRef} tabIndex={-1} onKeyDown={(event) => {
            if (event.key === 'Escape' && !autoMatchBusy) { event.preventDefault(); setAutoMatchPreview(null); return; }
            if (event.key !== 'Tab') return;
            const focusable = Array.from(autoMatchDialogRef.current?.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex="0"]') || []);
            if (!focusable.length) return;
            const first = focusable[0], last = focusable[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
          }} role="dialog" aria-modal="true" aria-labelledby="auto-match-title" className="glass-panel" style={{ ...styles.panel, width: 'min(640px, 100%)', maxHeight: 'min(80vh, 620px)', display: 'flex', flexDirection: 'column', background: '#fff', boxShadow: '0 18px 55px rgba(0,0,0,.22)' }}>
            <div style={{ padding: '20px 24px 14px', borderBottom: '1px solid #ececec' }}>
              <div style={{ ...styles.headingRow, alignItems: 'flex-start', marginBottom: 8 }}>
                <div><h2 id="auto-match-title" style={styles.cardTitle}>Auto match organizations</h2><p style={{ ...styles.description, marginTop: 3 }}>{autoMatchPreview.analyzedCount} Action1 organizations</p></div>
              </div>
              {autoMatchPreview.complete ? <div role="tablist" aria-label="Auto Match results" style={{ display: 'inline-flex', gap: 2, padding: 4, borderRadius: 8, background: '#f0f1f3' }}>
                {[
                  ['exact', 'Exact matches', autoMatchPreview.counts?.exact || 0], ['unmatched', 'Unmatched', autoMatchPreview.counts?.unmatched || 0], ['ambiguous', 'Ambiguous', autoMatchPreview.counts?.ambiguous || 0]
                ].map(([key, label, count]) => <button key={key} type="button" role="tab" aria-selected={autoMatchCategory === key} onClick={() => setAutoMatchCategory(key)} style={{ border: 0, borderRadius: 6, padding: '7px 10px', background: autoMatchCategory === key ? '#fff' : 'transparent', color: autoMatchCategory === key ? '#0b3a8f' : '#374151', fontWeight: autoMatchCategory === key ? 700 : 500, boxShadow: autoMatchCategory === key ? '0 1px 3px rgba(0,0,0,.16)' : 'none' }}>{label} <span style={{ display: 'inline-flex', minWidth: 20, justifyContent: 'center', padding: '1px 5px', marginLeft: 3, borderRadius: 10, background: autoMatchCategory === key ? '#0b3a8f' : '#e2e4e8', color: autoMatchCategory === key ? '#fff' : '#3d3d3d', fontSize: 12 }}>{count}</span></button>)}
              </div> : null}
            </div>
            {!autoMatchPreview.complete ? <div role="alert" style={{ ...styles.statusMessage, margin: 20, background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E' }}>{autoMatchPreview.message || 'Destination discovery is incomplete. Apply is unavailable.'}</div> : null}
            {autoMatchPreview.complete ? <>
              <div role="tabpanel" style={{ display: 'grid', gap: 0, minHeight: 230, overflowY: 'auto' }}>
                {(autoMatchPreview[autoMatchCategory === 'exact' ? 'exactMatches' : autoMatchCategory] || []).map((item) => <div key={`${autoMatchCategory}-${item.action1OrgId}`} style={{ display: 'grid', gridTemplateColumns: autoMatchCategory === 'exact' ? '24px minmax(0,1fr) 24px minmax(0,1fr)' : 'minmax(0,1fr) minmax(0,1fr)', gap: 8, alignItems: 'center', padding: '12px 24px', borderBottom: '1px solid #ececec' }}>
                  {autoMatchCategory === 'exact' ? <input type="checkbox" aria-label={`Select ${item.action1OrgName}`} data-auto-match-source={item.action1OrgId} checked={selectedAutoMatches.includes(item.action1OrgId)} onChange={(event) => setSelectedAutoMatches((current) => event.target.checked ? [...new Set([...current, item.action1OrgId])] : current.filter((id) => id !== item.action1OrgId))} /> : null}
                  <span>{item.action1OrgName}</span>{autoMatchCategory === 'exact' ? <span aria-hidden="true" style={{ color: '#0b3a8f' }}>→</span> : null}<span style={{ color: autoMatchCategory === 'exact' ? '#1f1f1f' : '#666' }}>{autoMatchCategory === 'exact' ? item.destinationName : item.reason || (autoMatchCategory === 'ambiguous' ? 'Review possible matches' : 'No matching company')}</span>
                </div>)}
                {(autoMatchPreview[autoMatchCategory === 'exact' ? 'exactMatches' : autoMatchCategory] || []).length === 0 ? <div role="status" style={{ display: 'grid', placeItems: 'center', minHeight: 220, padding: 24, textAlign: 'center' }}><div><span aria-hidden="true" style={{ display: 'grid', placeItems: 'center', width: 44, height: 44, margin: '0 auto 10px', borderRadius: 22, background: '#eef2fa', color: '#0b3a8f', fontSize: 22 }}>⌕</span><strong>No {autoMatchCategory === 'exact' ? 'exact matches' : autoMatchCategory === 'ambiguous' ? 'ambiguous matches' : 'unmatched organizations'}</strong></div></div> : null}
              </div>
            </> : null}
            {autoMatchError && <p role="alert" style={{ color: '#B91C1C' }}>{autoMatchError}</p>}
            <div style={{ padding: '14px 24px', borderTop: '1px solid #ececec', background: '#fafafa', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 10, marginTop: 'auto' }}>
              <span style={{ marginRight: 'auto', color: '#666', fontSize: 12 }}>Applying matches saves them immediately.</span>
              <button type="button" className="btn-secondary" onClick={() => setAutoMatchPreview(null)} disabled={autoMatchBusy}>Cancel</button>
              <button type="button" className="btn-primary" onClick={applyAutoMatches} disabled={!autoMatchPreview.complete || autoMatchBusy || selectedAutoMatches.length === 0}>{autoMatchBusy ? 'Applying...' : `Apply Matches (${selectedAutoMatches.length})`}</button>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
export default Mapping;
