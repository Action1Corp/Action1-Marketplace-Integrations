import React, { useEffect, useRef, useState } from 'react';

const PREFIX = 'TicketingProvider_connectwise_psa_';
const fields = [
  ['ServiceBoardId', 'Service Board', 'service-boards', true],
  ['InitialStatusId', 'Initial Ticket Status', 'board-statuses', true],
  ['TicketTypeId', 'Ticket Type', 'board-types', true],
  ['TicketSubtypeId', 'Ticket Subtype', 'board-subtypes', false],
  ['TicketItemId', 'Ticket Item', 'board-items', false],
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

export function commitRoutingFieldChange({ settings, field, value, associations, setSettings, onRefresh }) {
  const change = applyRoutingFieldChange(settings, field, value, associations);
  setSettings(change.nextSettings);
  if (change.refreshDiscovery) onRefresh?.(change.nextSettings, { silent: true });
  return change;
}

export default function ConnectWiseRoutingFields({ settings = {}, setSettings, discoveryState = {}, onRefresh }) {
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
    commitRoutingFieldChange({ settings, field, value, associations, setSettings, onRefresh });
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
        if (id && !options.some((option) => String(option.id) === id)) options.push({ id, label: `${id} (unavailable)`, metadata: { inactive: true } });
      }
    }
    return options;
  };

    const controlStyle = { width: '100%', height: 36, boxSizing: 'border-box', border: '1px solid #c9cdd3', borderRadius: 6, background: '#fff', padding: '0 10px', color: '#1f1f1f' };
    const selectedStatuses = valueOf(settings, 'AdditionalClosedStatusIds').split(',').filter(Boolean);
    const statusOptions = optionsFor(null, 'board-statuses');
    const updateSetting = (key, value) => setSettings({ ...settings, [key]: value });
    return <section aria-label="Ticket Configuration" className="action1-ticketing-routing-fields" style={{ display: 'grid', gap: 12 }}>
    <style>{`@media (max-width: 680px) { .action1-ticketing-routing-row { grid-template-columns: minmax(0, 1fr) !important; gap: 6px !important; } .action1-ticketing-routing-behaviors { grid-template-columns: minmax(0, 1fr) !important; } }`}</style>
    {fields.map(([field, label, kind, required]) => {
      const parentRequired = (kind.startsWith('board-') && kind !== 'service-boards') || kind === 'type-subtype-item-associations';
      const dependencyMissing = (parentRequired && !selectedBoard) || (['board-subtypes', 'board-items'].includes(kind) && !selectedType);
      const options = optionsFor(field, kind);
      const hasAvailableOptions = options.some((option) => option.metadata?.inactive !== true);
      const emptyResults = discoveryState.loaded && !discoveryState.loading && !discoveryState.error && !dependencyMissing && !hasAvailableOptions;
      const disabled = discoveryState.loading || Boolean(discoveryState.error) || dependencyMissing || emptyResults;
      const current = valueOf(settings, field);
      const stale = current && !options.some((option) => String(option.id) === current);
      return <div key={field} className="action1-ticketing-routing-row" style={{ display: 'grid', gridTemplateColumns: '200px minmax(0, 400px) minmax(0, 1fr)', alignItems: 'center', gap: 16 }}>
        <label htmlFor={`cw-${field}`}>{label}{required ? ' *' : ''}</label>
        <select id={`cw-${field}`} aria-label={label} required={required} disabled={disabled} value={current} onChange={(event) => handleFieldChange(field, event.target.value)} style={{ ...controlStyle, background: disabled ? '#f5f5f5' : '#fff', color: disabled ? '#888' : '#1f1f1f' }}>
          <option value="">{emptyResults ? 'No options returned' : required ? `Select ${label.toLowerCase()}` : discoveryState.error ? 'Unavailable' : 'Optional'}</option>
          {stale && !emptyResults ? <option value={current} disabled>{current} (unavailable — choose another)</option> : null}
          {options.map((option) => <option key={option.id} value={option.id} disabled={option.metadata?.inactive === true}>{option.label}</option>)}
        </select>
      </div>;
    })}
    <div className="action1-ticketing-routing-row" style={{ display: 'grid', gridTemplateColumns: '200px minmax(0, 400px) minmax(0, 1fr)', alignItems: 'start', gap: 16 }}>
      <label htmlFor="cw-closed-status-trigger">Additional closed statuses</label>
      <div ref={statusesRef} style={{ position: 'relative' }}>
        <button id="cw-closed-status-trigger" type="button" aria-label="Additional closed statuses" aria-haspopup="listbox" aria-expanded={statusesOpen} disabled={!selectedBoard || discoveryState.loading} onClick={() => setStatusesOpen((open) => !open)} style={{ ...controlStyle, textAlign: 'left', cursor: 'pointer', background: selectedBoard && !discoveryState.loading ? '#fff' : '#f5f5f5' }}>
          {selectedStatuses.length ? statusOptions.filter((option) => selectedStatuses.includes(String(option.id))).map((option) => option.label).join(', ') || selectedStatuses.join(', ') : 'None selected'} <span aria-hidden="true" style={{ float: 'right' }}>⌄</span>
        </button>
        {statusesOpen && <div role="listbox" aria-label="Additional closed statuses" aria-multiselectable="true" style={{ position: 'absolute', zIndex: 20, top: 'calc(100% + 4px)', left: 0, right: 0, maxHeight: 220, overflowY: 'auto', background: '#fff', border: '1px solid #c9cdd3', borderRadius: 6, boxShadow: '0 8px 20px #0002', padding: 6 }}>
          {statusOptions.map((option) => { const checked = selectedStatuses.includes(String(option.id)); return <label key={option.id} role="option" aria-selected={checked} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 4px' }}><input type="checkbox" checked={checked} disabled={option.metadata?.inactive === true && !checked} onChange={(event) => { const next = new Set(selectedStatuses); if (event.target.checked) next.add(String(option.id)); else next.delete(String(option.id)); updateSetting(`${PREFIX}AdditionalClosedStatusIds`, [...next].join(',')); }} />{option.label}</label>; })}
        </div>}
      </div>
    </div>
    <div className="action1-ticketing-routing-behaviors" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 16, marginTop: 8 }}>
    <section role="group" aria-labelledby="connectwise-content-mode-heading" style={{ background: '#fbfbfc', border: '1px solid #dcdcdc', borderRadius: 8, padding: 16, minWidth: 0 }}>
      <h3 id="connectwise-content-mode-heading" style={{ margin: '0 0 10px', fontSize: 14 }}>Ticket content update mode</h3>
      {[
        ['replace-original-description', 'Replace Original Description'],
        ['append-new-note', 'Append New Note']
      ].map(([value, label]) => <label key={value} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', margin: '0.5rem 0' }}>
        <input
          type="radio"
          name="connectwise-ticket-content-update-mode"
          value={value}
          checked={valueOf(settings, 'TicketContentUpdateMode') === value}
          onChange={() => setSettings({ ...settings, [`${PREFIX}TicketContentUpdateMode`]: value })}
        />
        {label}
      </label>)}
      <small style={{ display: 'block', marginTop: 8, color: '#595959' }}>{valueOf(settings, 'TicketContentUpdateMode') === 'append-new-note' ? 'Adds an internal note visible to ConnectWise technicians. Customer Portal visibility is not verified.' : 'The ticket description is updated with the latest signal details.'}</small>
    </section>
    <section role="group" aria-labelledby="connectwise-open-ticket-heading" style={{ background: '#fbfbfc', border: '1px solid #dcdcdc', borderRadius: 8, padding: 16, minWidth: 0 }}>
      <h3 id="connectwise-open-ticket-heading" style={{ margin: '0 0 10px', fontSize: 14 }}>Existing open ticket behavior</h3>
      {['update_existing_open', 'skip_existing_open'].map((value) => <label key={value} style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}><input type="radio" name="cfg-open-behavior" value={value} checked={(settings.TicketingExistingOpenTicketBehavior || 'update_existing_open') === value} onChange={() => updateSetting('TicketingExistingOpenTicketBehavior', value)} />{value === 'update_existing_open' ? 'Update existing open tickets' : 'Skip updating existing open tickets'}</label>)}
      <small style={{ display: 'block', marginTop: 8, color: '#595959' }}>{(settings.TicketingExistingOpenTicketBehavior || 'update_existing_open') === 'update_existing_open' ? 'Keep linked open tickets current when the Action1 signal details change.' : 'Create tickets initially, but do not modify linked open tickets after creation.'}</small>
    </section>
    </div>
    {discoveryState.error ? <p role="alert">{discoveryState.error}</p> : null}
    {discoveryState.loading ? <p role="status">Loading ConnectWise options…</p> : null}
  </section>;
}
