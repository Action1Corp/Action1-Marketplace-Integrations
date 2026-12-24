import React, { useEffect, useRef, useState } from 'react';
import { initializeRules, newRoute, readRoutes, resolveRoutingOptionLabel, ROUTES_KEY, RULES_KEY, SIGNALS, SIGNAL_LABELS, updateBoardStatuses, updateRouteFromSettings, validateConnectWiseRoutingSettings, withRouteSettings } from './connectwiseRoutingUiState.mjs';

const PREFIX = 'TicketingProvider_connectwise_psa_';
const fields = [
  ['ServiceBoardId', 'Service board', 'service-boards', true],
  ['InitialStatusId', 'Initial ticket status', 'board-statuses', true],
  ['TicketTypeId', 'Ticket type', 'board-types', true],
  ['TicketSubtypeId', 'Ticket subtype', 'board-subtypes', false],
  ['TicketItemId', 'Ticket item', 'board-items', false],
  ['PriorityId', 'Priority', 'priorities', false],
  ['SourceId', 'Source', 'sources', false]
];
const valueOf = (settings, field) => String(settings?.[`${PREFIX}${field}`] || (field === 'TicketContentUpdateMode' ? 'replace-original-description' : ''));

export function compatibleOptions(associations, typeId, subtypeId, kind) {
  const rows = (Array.isArray(associations) ? associations : []).map((option) => option.metadata || {});
  if (!rows.length) return [];
  const matching = rows.filter((row) => String(row.typeId || '') === String(typeId || '')
    && (kind === 'board-subtypes' || (subtypeId ? String(row.subtypeId || '') === String(subtypeId) : !row.subtypeId)));
  const ids = new Set(matching.map((row) => String(kind === 'board-subtypes' ? row.subtypeId : row.itemId || '')).filter(Boolean));
  return [...ids];
}

export function applyBoardSelection(settings, boardId) {
  const next = { ...settings, [`${PREFIX}ServiceBoardId`]: boardId };
  for (const field of ['InitialStatusId', 'TicketTypeId', 'TicketSubtypeId', 'TicketItemId', 'AdditionalClosedStatusIds']) next[`${PREFIX}${field}`] = '';
  return next;
}

export function applyTypeSelection(settings, typeId, associations) {
  const next = { ...settings, [`${PREFIX}TicketTypeId`]: typeId };
  const oldSubtype = valueOf(settings, 'TicketSubtypeId');
  const validSubtypes = compatibleOptions(associations, typeId, '', 'board-subtypes');
  const nextSubtype = oldSubtype && validSubtypes.includes(oldSubtype) ? oldSubtype : '';
  if (oldSubtype && !nextSubtype) next[`${PREFIX}TicketSubtypeId`] = '';
  const validItems = compatibleOptions(associations, typeId, nextSubtype, 'board-items');
  const itemId = valueOf(settings, 'TicketItemId');
  if (itemId && !validItems.includes(itemId)) next[`${PREFIX}TicketItemId`] = '';
  if (!associations.length) { next[`${PREFIX}TicketSubtypeId`] = ''; next[`${PREFIX}TicketItemId`] = ''; }
  return next;
}

export function applySubtypeSelection(settings, subtypeId, associations) {
  const next = { ...settings, [`${PREFIX}TicketSubtypeId`]: subtypeId };
  const typeId = valueOf(settings, 'TicketTypeId');
  const itemId = valueOf(settings, 'TicketItemId');
  const validItems = compatibleOptions(associations, typeId, subtypeId, 'board-items');
  if (itemId && !validItems.includes(itemId)) next[`${PREFIX}TicketItemId`] = '';
  if (!associations.length) next[`${PREFIX}TicketItemId`] = '';
  return next;
}

export function applyRoutingFieldChange(settings, field, value, associations = []) {
  if (field === 'ServiceBoardId') return { nextSettings: applyBoardSelection(settings, value), refreshDiscovery: true };
  if (field === 'TicketTypeId') return { nextSettings: applyTypeSelection(settings, value, associations), refreshDiscovery: false };
  if (field === 'TicketSubtypeId') return { nextSettings: applySubtypeSelection(settings, value, associations), refreshDiscovery: false };
  return { nextSettings: { ...settings, [`${PREFIX}${field}`]: value }, refreshDiscovery: false };
}

export function commitRoutingFieldChange({ settings, field, value, associations, setSettings, onRefresh, routeId = 'default' }) {
  const change = applyRoutingFieldChange(settings, field, value, associations);
  setSettings(change.nextSettings);
    if (change.refreshDiscovery) onRefresh?.(change.nextSettings, { silent: true, ...(routeId === 'default' ? {} : { discoveryBoardId: valueOf(change.nextSettings, 'ServiceBoardId') }) });
  return change;
}

export function getConnectWiseSignalLabel(signal) {
  return SIGNAL_LABELS[signal] || signal;
}

const routingStyles = `
  .cw-routing-config {
    box-sizing:border-box; width:100%; max-width:880px; margin:0 auto; padding:0 24px 24px;
    font:16px Arial,Helvetica,sans-serif; color:#1f1f1f; background:#fff; border:1px solid #dcdcdc; border-radius:10px;
  }
  .cw-routing-config .cw-header, .cw-routing-config .cw-actions, .cw-routing-config .cw-remove {
    display:flex; align-items:center; gap:12px; flex-wrap:wrap; font-size:13px; color:#595959;
  }
  .cw-routing-config .cw-header { justify-content:space-between; padding:18px 0 14px; border-bottom:1px solid #ececec; margin-bottom:16px }
  .cw-routing-config .cw-title { display:flex; align-items:baseline; gap:10px; flex-wrap:wrap; min-width:0 }
  .cw-routing-config h2 { margin:0; font:700 18px Arial,Helvetica,sans-serif; color:#1f1f1f }
  .cw-routing-config .cw-header p { margin:4px 0 0; font:inherit; color:inherit }
  .cw-routing-config .cw-action {
    box-sizing:border-box; height:32px; padding:0 8px; border-radius:6px; font:600 13px Arial,Helvetica,sans-serif;
    cursor:pointer; display:inline-flex; align-items:center; gap:8px; white-space:nowrap; background:transparent;
    color:#0b3a8f; border:1px solid transparent;
  }
  .cw-routing-config .cw-actions { margin-top:12px }
  .cw-routing-config .cw-actions button { background:transparent; border-color:transparent }
  .cw-routing-config .cw-actions button:enabled:hover { background:#eef2fa }
  .cw-routing-config .cw-action:focus-visible { outline:2px solid #0b3a8f; outline-offset:2px }
  .cw-routing-config select option { color:#1f1f1f }
  .cw-routing-config select option:disabled, .cw-routing-config select option[value=""] { color:#757575 }
  .cw-routing-config .cw-field[aria-invalid=true] { border-color:#b3261e }
  .cw-routing-config .cw-field-error { display:block; color:#b3261e; font-size:13px; margin-top:5px }
  .cw-routing-config .cw-picker[aria-invalid=true] .cw-options { outline:1px solid #b3261e; outline-offset:3px; border-radius:4px }
  .cw-routing-config .cw-picker .cw-field-error { grid-column:1/-1 }
  .cw-routing-config .cw-row:has([aria-invalid=true]) { align-items:baseline }
  .cw-routing-config .cw-remove { justify-content:space-between; margin-top:4px; padding-top:12px; border-top:1px solid #f0f0f0; font-size:12px }
  .cw-routing-config .cw-remove button { padding:0 10px; color:#b3261e }
  .cw-routing-config .cw-action:hover { background:#eef2fa }
  .cw-routing-config .cw-action:disabled { opacity:.45; cursor:default }
  @keyframes cw-routing-spin { to { transform:rotate(360deg) } }
  .cw-routing-config .cw-header button:disabled svg { animation:cw-routing-spin .8s linear infinite }
  .cw-routing-config .cw-routes { display:flex; flex-direction:column; gap:10px }
  .cw-routing-config .cw-route-card { border:1px solid #dcdcdc; border-radius:8px; background:#fff }
  .cw-routing-config .is-expanded { border-color:#0b3a8f; box-shadow:0 0 0 1px #0b3a8f }
  .cw-routing-config .cw-route-summary {
    box-sizing:border-box; display:flex; align-items:flex-start; gap:12px; width:100%; padding:12px 16px; border:0; background:transparent;
    text-align:left; cursor:pointer; font:14px Arial,Helvetica,sans-serif; color:#1f1f1f; border-radius:8px;
  }
  .cw-routing-config .cw-route-summary:hover { background:#fafbfd }
  .cw-routing-config .cw-route-summary svg { flex:none; margin-top:3px; color:#595959 }
  .cw-routing-config .cw-route-summary[aria-expanded=true] svg { transform:rotate(90deg) }
  .cw-routing-config .cw-heading { flex:1 1 auto; min-width:0; display:flex; flex-direction:column; gap:6px }
  .cw-routing-config .cw-summary-line { display:flex; align-items:baseline; justify-content:space-between; gap:12px; flex-wrap:wrap; font-size:13px; color:#595959 }
  .cw-routing-config .cw-title strong { font-weight:600; font-size:16px; color:#1f1f1f }
  .cw-routing-config .cw-default { font-size:12px; font-weight:700; letter-spacing:.04em; text-transform:uppercase }
  .cw-routing-config .cw-warning { font-size:13px; color:#8a4b00 }
  .cw-routing-config .cw-signals { display:flex; align-items:center; gap:4px 14px; flex-wrap:wrap; font-size:13px; line-height:20px }
  .cw-routing-config .cw-signals > span:first-child { color:#757575; width:56px; flex:none }
  .cw-routing-config .cw-chip { display:inline-flex; align-items:center; gap:6px }
  .cw-routing-config .cw-chip::before { content:''; width:6px; height:6px; border-radius:3px; background:#0b3a8f }
  .cw-routing-config .cw-route-editor { border-top:1px solid #ececec; padding:16px; display:flex; flex-direction:column; gap:12px }
  .cw-routing-config .cw-row { display:flex; align-items:center; gap:8px 16px; flex-wrap:wrap }
  .cw-routing-config .cw-row > label, .cw-routing-config .cw-row > legend { flex:0 0 180px; font:14px Arial,Helvetica,sans-serif; color:#3d3d3d; margin:0; padding:0 }
  .cw-routing-config .cw-control { position:relative; flex:0 1 400px; min-width:min(220px,100%) }
  .cw-routing-config .cw-control > svg { position:absolute; right:10px; top:11px; pointer-events:none; color:#757575 }
  .cw-routing-config .cw-field {
    box-sizing:border-box; width:100%; height:36px; padding:0 30px 0 10px; border:1px solid #c9ccd1; border-radius:6px;
    background:#fff; font:14px Arial,Helvetica,sans-serif; color:#1f1f1f; appearance:none; opacity:1;
  }
  .cw-routing-config .cw-field:focus { outline:none; border-color:#0b3a8f; box-shadow:0 0 0 3px rgba(11,58,143,.15) }
  .cw-routing-config .cw-field:disabled { cursor:default }
  .cw-routing-config .cw-control button { text-align:left; cursor:pointer; padding-right:10px; display:flex; align-items:center; gap:8px; justify-content:space-between }
  .cw-routing-config .cw-control button:disabled { cursor:default }
  .cw-routing-config .cw-control button span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
  .cw-routing-config .cw-control button svg { flex:none; color:#757575 }
  .cw-routing-config .cw-title .cw-empty, .cw-routing-config .cw-empty { color:#757575 }
  .cw-routing-config .cw-list {
    position:absolute; top:40px; left:0; right:0; z-index:30; max-height:240px; overflow-y:auto; background:#fff;
    border:1px solid #dcdcdc; border-radius:8px; box-shadow:0 8px 24px rgba(0,0,0,.12); padding:4px 0;
  }
  .cw-routing-config .cw-list label { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:8px 12px; font-size:14px; cursor:pointer }
  .cw-routing-config .cw-list label:hover { background:#eef2fa }
  .cw-routing-config .cw-picker { margin:0 0 4px; padding:0; border:0; min-width:0; align-items:flex-start }
  .cw-routing-config .cw-picker > legend { float:left; width:180px; line-height:26px }
  .cw-routing-config .cw-options { flex:1 1 400px; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:2px 16px }
  .cw-routing-config input { width:16px; height:16px; margin:0; accent-color:#0b3a8f; flex:none }
  .cw-routing-config .cw-options label, .cw-routing-config .cw-global-card label {
    display:flex; align-items:center; gap:10px; font:14px Arial,Helvetica,sans-serif; color:#1f1f1f; cursor:pointer; min-height:26px; margin:0;
  }
  .cw-routing-config .cw-options label.cw-taken, .cw-routing-config .cw-none { color:#9a9a9a; cursor:default }
  .cw-routing-config .cw-options small { font-size:12px; color:#9a9a9a }
  .cw-routing-config .cw-global-settings { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:16px; margin-top:24px }
  .cw-routing-config .cw-global-card { border:1px solid #dcdcdc; border-radius:8px; background:#fbfbfc; padding:16px; min-width:0; display:flex; flex-direction:column; gap:8px }
  .cw-routing-config h4 { margin:0 0 2px; font:700 14px Arial,Helvetica,sans-serif; color:#1f1f1f }
  .cw-routing-config .cw-global-card small { margin:2px 0 0 26px; font-size:12px; line-height:1.45; color:#595959 }
  .cw-routing-config .cw-route-editor p { margin:0; color:#595959; font-size:13px }
  .cw-routing-config .cw-route-editor [role=alert] { color:#b3261e }
  @media (max-width:680px) {
    .cw-routing-config .cw-global-settings, .cw-routing-config .cw-options { grid-template-columns:1fr }
  }
`;

function Icon({ path, size = 14, strokeWidth = 2 }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>;
}

function RouteSummary({ isDefault, open, onClick, boardName, status, type, signals }) {
  const warning = !boardName || !status || !type ? 'Choose a service board, status and type'
    : !isDefault && !signals.length ? 'Select at least one signal' : '';
  const labels = isDefault && signals.length === SIGNALS.length ? ['All signals'] : signals.map(getConnectWiseSignalLabel);
  return <button type="button" aria-expanded={open} className="cw-route-summary" onClick={onClick}>
    <Icon size={16} path="M9 6l6 6-6 6" />
    <span className="cw-heading">
      <span className="cw-summary-line">
        <span className="cw-title">
          <strong className={boardName ? '' : 'cw-empty'}>{boardName || 'No service board selected'}</strong>
          {isDefault && <span className="cw-default">Default</span>}
        </span>
        <span>{[status, type].filter(Boolean).join(' · ')}</span>
      </span>
      {warning && <span className="cw-warning">{warning}</span>}
      <span className="cw-signals">
        <span>Signals</span>
        {labels.length ? labels.map((label) => <span className="cw-chip" key={label}>{label}</span>)
          : <span className="cw-none">{isDefault ? 'None — all signals use additional routings' : 'None selected yet'}</span>}
      </span>
    </span>
  </button>;
}

function requiredErrors(settings, discovery, boardDiscovery, signals, submitting = false) {
  const errors = {};
  if (signals && !signals.length) errors.signals = 'Select at least one signal.';
  const board = valueOf(settings, 'ServiceBoardId');
  for (const [field, , kind, required] of fields) {
    if (!required) continue;
    const isBoard = field === 'ServiceBoardId';
    const state = isBoard ? boardDiscovery : discovery;
    const value = valueOf(settings, field);
    const label = { ServiceBoardId: 'a service board', InitialStatusId: 'an initial ticket status', TicketTypeId: 'a ticket type' }[field];
    const options = (state?.data?.optionsByKind?.[kind] || []).filter(option =>
      !option.metadata?.inactive && (kind !== 'board-statuses' || !option.metadata?.closedStatus));
    if (state?.loaded && !state.loading && !state.error && (board || isBoard) && !options.length) {
      errors[field] = isBoard ? 'No service boards are available.' : field === 'InitialStatusId'
        ? 'No initial statuses are available. Choose another board.'
        : 'No ticket types are available. Choose another board.';
    } else if (!value.trim()) {
      errors[field] = `Select ${label}.`;
    } else if (state?.error) {
      errors[field] = 'Retry discovery to verify this selection.';
    } else if (!state?.loaded || state.loading) {
      if (submitting) errors[field] = 'Wait for discovery to finish before saving.';
    } else if (!options.some(option => String(option.id) === value)) {
      errors[field] = 'This selection is unavailable. Choose another option.';
    }
  }
  return errors;
}

function FieldError({ id, message }) {
  return message ? <span className="cw-field-error" id={id} tabIndex={-1} role="alert">{message}</span> : null;
}

function RoutingEditor({ errors, touch, settings = {}, setSettings, discoveryState = {}, onRefresh, routeId = 'default', blockedBoardIds = [] }) {
  const [statusesOpen, setStatusesOpen] = useState(false);
  const statusesRef = useRef(null);
  useEffect(() => {
    if (!statusesOpen) return undefined;
    const closeOutside = (event) => { if (!statusesRef.current?.contains(event.target)) setStatusesOpen(false); };
    const closeEscape = (event) => { if (event.key === 'Escape') setStatusesOpen(false); };
    document.addEventListener('mousedown', closeOutside);
    document.addEventListener('keydown', closeEscape);
    return () => { document.removeEventListener('mousedown', closeOutside); document.removeEventListener('keydown', closeEscape); };
  }, [statusesOpen]);
  const data = discoveryState.data?.optionsByKind || {};
  const selectedBoard = valueOf(settings, 'ServiceBoardId');
  const selectedType = valueOf(settings, 'TicketTypeId');
  const selectedSubtype = valueOf(settings, 'TicketSubtypeId');
  const associations = data['type-subtype-item-associations'] || [];

  const handleFieldChange = (field, value) => {
    commitRoutingFieldChange({ settings, field, value, associations, setSettings, onRefresh, routeId });
  };
  const optionsFor = (field, kind) => {
    let options = Array.isArray(data[kind]) ? data[kind] : [];
    if (kind === 'board-subtypes' && selectedType) {
      const allowed = new Set(compatibleOptions(associations, selectedType, '', kind));
      options = options.filter((option) => allowed.has(String(option.id)));
    }
    if (kind === 'board-items' && selectedType) {
      const allowed = new Set(compatibleOptions(associations, selectedType, selectedSubtype, kind));
      options = options.filter((option) => allowed.has(String(option.id)));
    }
    if (kind === 'board-statuses') {
      const selectedIds = field === 'InitialStatusId'
        ? [valueOf(settings, 'InitialStatusId')]
        : field === null ? valueOf(settings, 'AdditionalClosedStatusIds').split(',').filter(Boolean) : [];
      options = options.filter((option) => option.metadata?.closedStatus !== true && (option.metadata?.inactive !== true || selectedIds.includes(String(option.id))));
      for (const id of selectedIds) {
        if (id && !options.some((option) => String(option.id) === id)) options.push({ id, label: discoveryState.loading ? 'Loading…' : 'Saved status unavailable', metadata: { inactive: true } });
      }
    }
    return options;
  };

  const selectedStatuses = valueOf(settings, 'AdditionalClosedStatusIds').split(',').filter(Boolean);
  const statusOptions = optionsFor(null, 'board-statuses');
  const updateSetting = (key, value) => setSettings({ ...settings, [key]: value });
  return <>
    {fields.map(([field, label, kind, required]) => {
      const parentRequired = (kind.startsWith('board-') && kind !== 'service-boards') || kind === 'type-subtype-item-associations';
      const dependencyMissing = (parentRequired && !selectedBoard) || (['board-subtypes', 'board-items'].includes(kind) && !selectedType);
      const options = optionsFor(field, kind);
      const hasAvailableOptions = options.some((option) => option.metadata?.inactive !== true);
      const emptyResults = discoveryState.loaded && !discoveryState.loading && !discoveryState.error && !dependencyMissing && !hasAvailableOptions;
      const disabled = discoveryState.loading || Boolean(discoveryState.error) || dependencyMissing || emptyResults;
      const current = valueOf(settings, field);
      const stale = current && !options.some((option) => String(option.id) === current);
      const errorId = `cw-${routeId}-${field}-error`;
      const placeholder = { ServiceBoardId: 'Select service board', InitialStatusId: 'Select status', TicketTypeId: 'Select type' }[field];
      return <div key={field} className="cw-row">
        <label htmlFor={`cw-${routeId}-${field}`}>{label}{required ? ' *' : ''}</label>
        <div className="cw-control">
          <select id={`cw-${routeId}-${field}`} aria-label={label} aria-required={required || undefined} disabled={disabled}
            aria-invalid={errors[field] ? true : undefined} aria-describedby={errors[field] ? errorId : undefined}
            value={current} onBlur={() => required && touch(field)}
            onChange={(event) => { if (required) touch(field); handleFieldChange(field, event.target.value); }}
            className={current && !stale && !options.find(option => String(option.id) === current)?.metadata?.inactive ? 'cw-field' : 'cw-field cw-empty'}>
            <option value="">{emptyResults ? 'No options returned' : discoveryState.error ? 'Unavailable' : placeholder || 'Optional'}</option>
            {stale && !emptyResults ? <option value={current} disabled>{discoveryState.loading ? 'Loading…' : `${label} unavailable (saved selection — choose another)`}</option> : null}
            {options.map((option) => {
              const blocked = field === 'ServiceBoardId' && blockedBoardIds.map(String).includes(String(option.id)) && String(option.id) !== current;
              const owner = routeId !== 'default' && String(option.id) === String(blockedBoardIds[0]) ? 'default routing' : 'another routing';
              return <option key={option.id} value={option.id} disabled={option.metadata?.inactive === true || blocked}>
                {option.label}{blocked ? ' — used by ' + owner : ''}
              </option>;
            })}
          </select>
          <Icon path="M6 9l6 6 6-6" />
          <FieldError id={errorId} message={errors[field]} />
        </div>
      </div>;
    })}
    <div className="cw-row">
      <label htmlFor={`cw-${routeId}-closed-status-trigger`}>Additional closed statuses</label>
      <div ref={statusesRef} className="cw-control">
        <button id={`cw-${routeId}-closed-status-trigger`} type="button" aria-label="Additional closed statuses" aria-haspopup="listbox" aria-expanded={statusesOpen} disabled={!selectedBoard || discoveryState.loading} onClick={() => setStatusesOpen((open) => !open)} className="cw-field">
          <span className={selectedStatuses.length ? '' : 'cw-empty'}>
            {selectedStatuses.length ? statusOptions.filter((option) => selectedStatuses.includes(String(option.id))).map((option) => option.label).join(', ') || 'Saved closed status unavailable' : 'None selected'}
          </span>
          <Icon path="M6 9l6 6 6-6" />
        </button>
        {statusesOpen && <div role="listbox" aria-label="Additional closed statuses" aria-multiselectable="true" className="cw-list">
          {statusOptions.map((option) => {
            const checked = selectedStatuses.includes(String(option.id));
            return <label key={option.id} role="option" aria-selected={checked}>
              <span>{option.label}</span>
              <input type="checkbox" checked={checked} disabled={option.metadata?.inactive === true && !checked} onChange={(event) => {
                const next = new Set(selectedStatuses);
                if (event.target.checked) next.add(String(option.id));
                else next.delete(String(option.id));
                updateSetting(`${PREFIX}AdditionalClosedStatusIds`, [...next].join(','));
              }} />
            </label>;
          })}
        </div>}
      </div>
    </div>
    {discoveryState.error ? <p role="alert">{discoveryState.error}</p> : null}
    {discoveryState.error && selectedBoard ? <button className="cw-action" type="button" onClick={() => onRefresh?.(settings, { silent: true })}>Retry discovery</button> : null}
    {discoveryState.loading ? <p role="status">Loading ConnectWise options…</p> : null}
  </>;
}

export default function ConnectWiseRoutingFields({ validationRef, settings = {}, savedSettings = settings, setSettings, discoveryState = {}, onRefresh }) {
  const [expanded, setExpanded] = useState(null);
  const [defaultExpanded, setDefaultExpanded] = useState(!savedSettings.TicketingProvider_connectwise_psa_ServiceBoardId);
  const [routeDiscovery, setRouteDiscovery] = useState({});
  const routeDiscoveryEpochs = useRef(new Map());
  let routes = [];
  let parseError = '';
  try { routes = readRoutes(settings); } catch (error) { parseError = error.message; }
  const saveRoutes = (next) => setSettings((current) => ({ ...current, [ROUTES_KEY]: JSON.stringify(next) }));
  const [drafts, setDrafts] = useState([]);
  const [touched, setTouched] = useState({});
  const [focusTarget, setFocusTarget] = useState(null);
  const [validationMessage, setValidationMessage] = useState('');
  useEffect(() => {
    setDrafts([]);
    setTouched({});
    setValidationMessage('');
  }, [savedSettings]);

  const collectErrors = submitting => {
    const result = { default: requiredErrors(settings, discoveryState, discoveryState, null, submitting || touched.default?.all) };
    routes.forEach((route, index) => {
      const id = `additional-${index}`;
      result[id] = requiredErrors(withRouteSettings(settings, route), routeDiscovery[route.boardId], discoveryState, route.signals, submitting || touched[id]?.all);
    });
    return result;
  };
  const errors = collectErrors(false);
  const visibleErrors = id => Object.fromEntries(Object.entries(errors[id]).filter(([key]) => touched[id]?.all || touched[id]?.[key]));
  const touch = id => field => setTouched(previous => ({ ...previous, [id]: { ...previous[id], [field]: true } }));

  React.useImperativeHandle(validationRef, () => () => {
    const errors = collectErrors(true);
    setTouched(Object.fromEntries(Object.keys(errors).map(id => [id, { all: true }])));
    setValidationMessage('');
    const invalid = Object.keys(errors).find(id => Object.keys(errors[id]).length);
    if (invalid) {
      setDefaultExpanded(invalid === 'default');
      setExpanded(invalid === 'default' ? null : Number(invalid.split('-')[1]));
      setFocusTarget({ id: `cw-${invalid}-${Object.keys(errors[invalid])[0]}` });
      return false;
    }
    try {
      return validateConnectWiseRoutingSettings(settings, savedSettings);
    } catch (error) {
      setValidationMessage(error instanceof SyntaxError ? 'Invalid routing settings.' : error.message);
      setFocusTarget({ id: 'cw-routing-validation' });
      return false;
    }
  });

  useEffect(() => {
    if (!focusTarget || typeof document === 'undefined') return;
    const field = document.getElementById(focusTarget.id);
    const target = field?.querySelector('input:enabled') || (field?.disabled ? document.getElementById(focusTarget.id + '-error') : field);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'center' });
  }, [focusTarget]);

  const addRoute = () => {
    const index = routes.length;
    const next = routes.map((_, i) => drafts[i] || null);
    next[index] = { rules: settings[RULES_KEY], boards: new Set(), routes: settings[ROUTES_KEY] };
    setDrafts(next);
    saveRoutes([...routes, newRoute()]);
    setExpanded(index);
    setDefaultExpanded(false);
  };

  const removeRoute = index => {
    const remaining = routes.filter((_, i) => i !== index);
    const draft = drafts[index];
    const next = { ...settings, [ROUTES_KEY]: JSON.stringify(remaining) };
    if (draft) {
      // Undo only this draft's changes. Other editors may have changed since Add.
      if (!remaining.length && !draft.routes) next[ROUTES_KEY] = draft.routes;
      const before = JSON.parse(draft.rules || '{}');
      const rules = JSON.parse(settings[RULES_KEY] || '{}');
      for (const board of draft.boards) {
        if (board === valueOf(settings, 'ServiceBoardId') || remaining.some(row => row.boardId === board)) continue;
        if (Object.hasOwn(before, board)) rules[board] = before[board];
        else delete rules[board];
      }
      if (draft.boards.size) {
        const baseline = draft.rules || initializeRules(savedSettings, savedSettings)[RULES_KEY];
        next[RULES_KEY] = JSON.stringify(rules) === baseline ? draft.rules : JSON.stringify(rules);
      }
    }
    setSettings(next);
    setDrafts(current => current.filter((_, i) => i !== index));
    setTouched(current => {
      const nextTouched = { ...current };
      for (let i = index; i < routes.length; i++) nextTouched[`additional-${i}`] = current[`additional-${i + 1}`];
      return nextTouched;
    });
    setValidationMessage('');
    setExpanded(null);
  };
  const defaultConfigured = Boolean(savedSettings.TicketingProvider_connectwise_psa_ServiceBoardId && savedSettings.TicketingProvider_connectwise_psa_InitialStatusId && savedSettings.TicketingProvider_connectwise_psa_TicketTypeId);
  const boards = discoveryState.data?.optionsByKind?.['service-boards'] || [];
  const used = new Set([settings.TicketingProvider_connectwise_psa_ServiceBoardId, ...routes.map((route) => route.boardId)].filter(Boolean));
  const assigned = new Set(routes.flatMap((route) => route.signals));
  const allAssigned = assigned.size >= SIGNALS.length;
  const incomplete = routes.some((route) => !route.boardId || !route.initialStatusId || !route.ticketTypeId || !route.signals.length);
  const availableBoard = boards.some(board => !used.has(String(board.id)) && board.metadata?.inactive !== true);
  const updateDefault = (next) => {
    let value = next;
    const oldBoard = settings.TicketingProvider_connectwise_psa_ServiceBoardId;
    const newBoard = next.TicketingProvider_connectwise_psa_ServiceBoardId;
    if (newBoard && newBoard !== oldBoard) value = initializeRules(value, savedSettings, newBoard);
    else if (newBoard && !value.TicketingProvider_connectwise_psa_BoardClosedStatusRules) value = initializeRules(value, savedSettings, newBoard);
    const closed = String(value.TicketingProvider_connectwise_psa_AdditionalClosedStatusIds || '').split(',').filter(Boolean);
    if (newBoard && (newBoard === oldBoard || !oldBoard && !settings.TicketingProvider_connectwise_psa_BoardClosedStatusRules)) value = updateBoardStatuses(value, savedSettings, newBoard, closed, true);
    setSettings(value);
  };
  const updateAdditional = (index, route, editorSettings) => {
    let nextRoute = updateRouteFromSettings(route, editorSettings);
    const newBoard = nextRoute.boardId;
    const oldBoard = route.boardId;
    if (newBoard && drafts[index]) {
      setDrafts(current => current.map((draft, i) => i === index
        ? { ...draft, boards: new Set([...draft.boards, newBoard]) } : draft));
    }
    if (newBoard && newBoard !== oldBoard) nextRoute = { ...nextRoute, initialStatusId: '', ticketTypeId: '', ticketSubtypeId: '', ticketItemId: '', priorityId: '', sourceId: '' };
    const nextRoutes = routes.map((row, rowIndex) => rowIndex === index ? nextRoute : row);
    let nextSettings = { ...settings, [ROUTES_KEY]: JSON.stringify(nextRoutes) };
    if (newBoard) nextSettings = initializeRules(nextSettings, savedSettings, newBoard);
    const closed = String(editorSettings.TicketingProvider_connectwise_psa_AdditionalClosedStatusIds || '').split(',').filter(Boolean);
    if (newBoard && newBoard === oldBoard) nextSettings = updateBoardStatuses(nextSettings, savedSettings, newBoard, closed);
    setSettings(nextSettings);
  };
  const refreshRoute = async (snapshot) => {
    // The selected board belongs to the new snapshot, even before React re-renders.
    const boardId = valueOf(snapshot, 'ServiceBoardId');
    if (!boardId) return;
    const requestId = (routeDiscoveryEpochs.current.get(boardId) || 0) + 1;
    routeDiscoveryEpochs.current.set(boardId, requestId);
    const update = (patch) => {
      if (routeDiscoveryEpochs.current.get(boardId) !== requestId) return;
      setRouteDiscovery(current => ({ ...current, [boardId]: { ...current[boardId], ...patch } }));
    };
    update({ loading: true, loaded: false, error: '' });
    try {
      const data = await onRefresh(snapshot, { silent: true, discoveryBoardId: boardId });
      if (!data) throw new Error('Unable to load ConnectWise options. Retry discovery.');
      update({ loading: false, loaded: true, data });
    } catch (error) {
      update({ loading: false, error: error?.message || 'Unable to load ConnectWise options. Retry discovery.' });
    }
  };

  // Saved cards start collapsed. Start each board once, including under Strict Mode.
  useEffect(() => {
    for (const route of routes) {
      if (route.boardId && !routeDiscoveryEpochs.current.has(route.boardId)) {
        refreshRoute(withRouteSettings(settings, route));
      }
    }
  }, [settings[ROUTES_KEY]]);

  const refreshConfiguration = () => {
    onRefresh(settings);
    for (const route of routes) {
      if (route.boardId) refreshRoute(withRouteSettings(settings, route));
    }
  };

  const addHint = !defaultConfigured ? 'Save the default routing before adding another.'
    : routes.length >= 3 ? 'Maximum of 3 additional routings reached.'
    : allAssigned ? 'All signals are already assigned.'
    : incomplete ? 'Finish configuring the current routing first.'
    : !availableBoard ? 'No additional service boards are available.' : '';
  const defaultOptions = discoveryState.data?.optionsByKind || {};
  const defaultSummary = (id) => id && resolveRoutingOptionLabel(boards, id, 'Service Board', discoveryState);
  const statusId = valueOf(settings, 'InitialStatusId');
  const typeId = valueOf(settings, 'TicketTypeId');
  return <section className="cw-routing-config" aria-label="ConnectWise Ticket Routing">
    <style>{routingStyles}</style>
    <header className="cw-header">
      <div>
        <div className="cw-title"><h2>Ticket routing</h2><span>ConnectWise PSA</span></div>
        <p>Every signal goes to the default service board unless you route it elsewhere.</p>
      </div>
      <button className="cw-action" type="button" onClick={refreshConfiguration} disabled={discoveryState.loading}>
        <Icon path="M21 12a9 9 0 1 1-2.6-6.4M21 4v5h-5" />Refresh configuration
      </button>
    </header>
    <FieldError id="cw-routing-validation" message={validationMessage} />
    <div className="cw-routes">
      <section className={defaultExpanded ? 'cw-route-card is-expanded' : 'cw-route-card'} aria-label="Default Routing">
        <RouteSummary isDefault open={defaultExpanded}
          boardName={defaultSummary(valueOf(settings, 'ServiceBoardId'))}
          status={statusId && resolveRoutingOptionLabel(defaultOptions['board-statuses'], statusId, 'Status', discoveryState)}
          type={typeId && resolveRoutingOptionLabel(defaultOptions['board-types'], typeId, 'Type', discoveryState)}
          signals={SIGNALS.filter((signal) => !assigned.has(signal))}
          onClick={() => { setDefaultExpanded((value) => !value); setExpanded(null); }} />
        {defaultExpanded && <div className="cw-route-editor">
          <RoutingEditor errors={visibleErrors('default')} touch={touch('default')} routeId="default" settings={settings} setSettings={updateDefault} discoveryState={discoveryState} onRefresh={onRefresh} blockedBoardIds={routes.map((route) => route.boardId)} />
        </div>}
      </section>
      {parseError && <p role="alert">{parseError}</p>}
      {routes.map((route, index) => {
        const routeId = `additional-${index}`;
        const routeErrors = visibleErrors(routeId);
        const signalId = `cw-${routeId}-signals`;
        const routeSettings = withRouteSettings(settings, route);
        const open = expanded === index;
        const setRouteSettings = (next) => updateAdditional(index, route, next);
        const boardName = defaultSummary(route.boardId);
        const routeDiscoveryState = routeDiscovery[route.boardId] || { loading: Boolean(route.boardId), loaded: false };
        // Only global choices may be shared before board-specific discovery finishes.
        const routeData = {
          'service-boards': boards, priorities: defaultOptions.priorities, sources: defaultOptions.sources,
          ...routeDiscoveryState.data?.optionsByKind
        };
        const routeStatuses = routeData['board-statuses'] || [];
        const routeTypes = routeData['board-types'] || [];
        const displayName = (rows, id, noun, loading) => resolveRoutingOptionLabel(rows, id, noun, { loading, loaded: routeDiscoveryState.loaded });
        return <section key={`${route.boardId}-${index}`} className={`cw-route-card${open ? ' is-expanded' : ''}`} aria-label={`Additional Routing ${index + 1}`}>
          <RouteSummary open={open} boardName={boardName} signals={route.signals}
            status={route.initialStatusId && displayName(routeStatuses, route.initialStatusId, 'Status', routeDiscoveryState.loading)}
            type={route.ticketTypeId && displayName(routeTypes, route.ticketTypeId, 'Type', routeDiscoveryState.loading)}
            onClick={() => { setExpanded(open ? null : index); setDefaultExpanded(false); }} />
          {open && <div className="cw-route-editor">
            <fieldset className="cw-row cw-picker" id={signalId} tabIndex={-1}
              aria-invalid={routeErrors.signals ? true : undefined} aria-describedby={routeErrors.signals ? signalId + '-error' : undefined}
              onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) touch(routeId)('signals'); }}>
              <legend>Signals *</legend>
              <div className="cw-options">
                {SIGNALS.map((signal) => {
                  const owner = routes.find((other) => other !== route && other.signals.includes(signal));
                  return <label key={signal} className={owner ? 'cw-taken' : ''}>
                    <input type="checkbox" checked={route.signals.includes(signal)} disabled={Boolean(owner)} onChange={(event) => {
                      touch(routeId)('signals');
                      const nextSignals = event.target.checked ? [...route.signals, signal] : route.signals.filter((item) => item !== signal);
                      saveRoutes(routes.map((item, itemIndex) => itemIndex === index ? { ...item, signals: nextSignals } : item));
                    }} />
                    <span>{getConnectWiseSignalLabel(signal)}{owner && <small> (used in {defaultSummary(owner.boardId) || 'another routing'})</small>}</span>
                  </label>;
                })}
                <FieldError id={signalId + '-error'} message={routeErrors.signals} />
              </div>
            </fieldset>
            <RoutingEditor routeId={routeId} errors={routeErrors} touch={touch(routeId)} settings={routeSettings} setSettings={setRouteSettings} discoveryState={{ ...routeDiscoveryState, data: { optionsByKind: routeData } }} onRefresh={refreshRoute} blockedBoardIds={[settings.TicketingProvider_connectwise_psa_ServiceBoardId, ...routes.filter((_, itemIndex) => itemIndex !== index).map((item) => item.boardId)]} />
            <div className="cw-remove">
              <span>{!drafts[index] && 'Removing this routing returns its signals to the default routing.'}</span>
              <button className="cw-action" type="button" onClick={() => removeRoute(index)}>
                <Icon path="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />{drafts[index] ? 'Cancel routing' : 'Remove routing'}
              </button>
            </div>
          </div>}
        </section>;
      })}
    </div>
    <div className="cw-actions">
      <button className="cw-action" type="button" disabled={Boolean(addHint || parseError)} onClick={addRoute}>
        <Icon strokeWidth={2.5} path="M12 5v14M5 12h14" />Add routing
      </button>
      {addHint && <span>{addHint}</span>}
    </div>
    <div className="cw-global-settings">
      <section className="cw-global-card" role="group" aria-labelledby="cw-content-mode-heading">
        <h4 id="cw-content-mode-heading">Ticket content update mode</h4>
        {[['replace-original-description', 'Replace original description'], ['append-new-note', 'Append new note']].map(([value, label]) => <label key={value}><input type="radio" name="connectwise-ticket-content-update-mode" checked={(settings.TicketingProvider_connectwise_psa_TicketContentUpdateMode || 'replace-original-description') === value} onChange={() => setSettings({ ...settings, TicketingProvider_connectwise_psa_TicketContentUpdateMode: value })} /> {label}</label>)}
        <small>{settings.TicketingProvider_connectwise_psa_TicketContentUpdateMode === 'append-new-note' ? 'Adds an internal note visible to ConnectWise technicians. Customer Portal visibility is not verified.' : 'The ticket description is updated with the latest signal details.'}</small>
      </section>
      <section className="cw-global-card" role="group" aria-labelledby="cw-open-ticket-heading">
        <h4 id="cw-open-ticket-heading">Existing open ticket behavior</h4>
        {[['update_existing_open', 'Update existing open tickets'], ['skip_existing_open', 'Skip updating existing open tickets']].map(([value, label]) => <label key={value}><input type="radio" name="cfg-open-behavior" checked={(settings.TicketingExistingOpenTicketBehavior || 'update_existing_open') === value} onChange={() => setSettings({ ...settings, TicketingExistingOpenTicketBehavior: value })} /> {label}</label>)}
        <small>{(settings.TicketingExistingOpenTicketBehavior || 'update_existing_open') === 'update_existing_open' ? 'Keep linked open tickets current when the Action1 signal details change.' : 'Create tickets initially, but do not modify linked open tickets after creation.'}</small>
      </section>
    </div>
  </section>;
}
