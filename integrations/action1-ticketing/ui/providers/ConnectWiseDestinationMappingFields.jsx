import React, { useEffect, useRef, useState } from 'react';

export function isEligibleCompanyOption(option) {
  return option?.metadata?.eligible === true && option?.metadata?.eligibilityKnown === true;
}

export default function ConnectWiseDestinationMappingFields({
  row = {}, rowIndex = 0, options = [], selectedOption, destinationLoading = false, error = '', disabled = false,
  searchQuery = '', hasMore = false, searchSupported = true, destinationError, onSearch, onLoadMore, onChange,
  openKey, setOpenKey
}) {
  const [query, setQuery] = useState(searchQuery);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const key = `destination:${row.action1OrgId || rowIndex}`;
  const listboxId = `connectwise-companies-${String(row.action1OrgId || rowIndex).replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const open = openKey === key;
  useEffect(() => {
    if (open) setQuery('');
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const closeOutside = (event) => { if (!rootRef.current?.contains(event.target)) setOpenKey(null); };
    document.addEventListener('mousedown', closeOutside);
    return () => document.removeEventListener('mousedown', closeOutside);
  }, [open, setOpenKey]);
  const selected = selectedOption || options.find((option) => String(option.id ?? option.value) === String(row.destinationId)) || null;
  const selectedMetadata = selected?.metadata || selected?.destinationEligibility || {};
  const statusText = selectedMetadata.eligibilityKnown === false
    ? 'Eligibility could not be verified; ticket writes are blocked.'
    : selectedMetadata.eligible === false ? (selectedMetadata.eligibilityReason || 'This company cannot receive tickets.') : '';
  const eligibleOptions = options.filter(isEligibleCompanyOption);
  const filteredOptions = eligibleOptions.filter((option) => !query.trim() || `${option.name || option.label}`.toLocaleLowerCase('en-US').includes(query.trim().toLocaleLowerCase('en-US')));
  const choose = (option) => { onChange?.(String(option.id ?? option.value), option.name || option.label); setQuery(''); setOpenKey(null); triggerRef.current?.focus(); };
  return <div ref={rootRef} data-mapping-combobox style={{ position: 'relative', width: '100%', minWidth: 0 }}>
    <button ref={triggerRef} type="button" role="combobox" aria-label={`ConnectWise company for ${row.action1OrgName || 'organization'}`} aria-haspopup="listbox" aria-expanded={open} aria-controls={listboxId} disabled={disabled} onClick={() => setOpenKey(open ? null : key)} style={{ width: '100%', height: 40, padding: '0 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, textAlign: 'left', background: '#fff', border: '1px solid #c8cdd5', borderRadius: 6, color: selected ? '#1f1f1f' : '#757575', cursor: disabled ? 'not-allowed' : 'pointer' }}>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{selected?.name || selected?.label || 'Select company'}</span><span aria-hidden="true">⌄</span>
    </button>
    {open ? <div data-combobox-popup style={{ position: 'absolute', zIndex: 50, top: 'calc(100% + 4px)', left: 0, right: 0, background: '#fff', border: '1px solid #c8cdd5', borderRadius: 6, boxShadow: '0 6px 18px rgba(0,0,0,.14)', padding: 6 }}>
      <input autoFocus type="search" role="searchbox" aria-label={`Search ConnectWise companies for ${row.action1OrgName || 'organization'}`} value={query} disabled={disabled} placeholder="Search companies..." onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') setOpenKey(null); if (event.key === 'ArrowDown' && filteredOptions.length) { event.preventDefault(); rootRef.current?.querySelector('[role="option"]')?.focus(); } }} style={{ width: '100%', height: 40, padding: '0 10px', boxSizing: 'border-box', border: '1px solid #c8cdd5', borderRadius: 6 }} />
      <div id={listboxId} role="listbox" aria-label="ConnectWise companies" style={{ maxHeight: 220, overflowY: 'auto', marginTop: 4 }}>
        {filteredOptions.map((option, index) => { const value = String(option.id ?? option.value); const isSelected = value === String(row.destinationId || ''); return <button key={value} type="button" role="option" aria-selected={isSelected} onClick={() => choose(option)} onKeyDown={(event) => {
          const optionButtons = Array.from(rootRef.current?.querySelectorAll('[role="option"]') || []);
          if (event.key === 'Escape') { event.preventDefault(); setOpenKey(null); triggerRef.current?.focus(); }
          else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); const offset = event.key === 'ArrowDown' ? 1 : -1; optionButtons[(index + offset + optionButtons.length) % optionButtons.length]?.focus(); }
          else if (event.key === 'Home') { event.preventDefault(); optionButtons[0]?.focus(); }
          else if (event.key === 'End') { event.preventDefault(); optionButtons[optionButtons.length - 1]?.focus(); }
        }} style={{ width: '100%', minHeight: 36, padding: '7px 9px', display: 'flex', justifyContent: 'space-between', textAlign: 'left', border: 0, borderRadius: 4, background: isSelected ? '#eef2fa' : '#fff', color: '#1f1f1f', cursor: 'pointer' }}>{option.label || option.name}{isSelected ? <span aria-hidden="true">✓</span> : null}</button>; })}
        {!filteredOptions.length && !destinationLoading ? <div role="status" style={{ padding: 10, color: '#666' }}>No eligible companies found.</div> : null}
      </div>
      {destinationLoading ? <small role="status">Loading companies…</small> : null}
      {hasMore ? <button type="button" disabled={disabled || destinationLoading} onClick={() => onLoadMore?.()}>{destinationLoading ? 'Loading…' : 'Load more companies'}</button> : null}
      {!searchSupported && !eligibleOptions.length && !destinationLoading ? <small>Company search is unavailable.</small> : null}
    </div> : null}
    {statusText ? <small role="status">{statusText}</small> : null}
    {error || destinationError ? <small role="alert">{error || destinationError}</small> : null}
  </div>;
}
