import React from 'react';

const PREFIX = 'TicketingProvider_connectwise_psa_';
const SECRET_MASK = '***';

function ConnectWiseConnectionFields({ settings = {}, setSettings, storedSecrets = {}, editing = false, replacePrivateKey = false, onReplaceKey, onCancelReplace }) {
  const value = (field) => String(settings[`${PREFIX}${field}`] ?? '');
  const update = (field, nextValue) => setSettings((current) => ({ ...current, [`${PREFIX}${field}`]: nextValue }));
  const region = value('ApiRegion');
  const common = { width: '100%', height: 40, boxSizing: 'border-box', padding: '0 10px', border: '1px solid #c9cdd3', borderRadius: 6, background: '#fff', color: '#1f1f1f', fontSize: 14 };
  const fieldStyle = { display: 'grid', gap: 6, alignContent: 'start', minWidth: 0, color: '#1f1f1f', fontSize: 13, fontWeight: 400 };
  const field = (label, control, style = {}) => <div className={style.gridColumn ? 'action1-ticketing-private-key-field' : undefined} style={{ ...fieldStyle, ...style }}><span>{label} <span style={{ color: '#595959' }} aria-hidden="true">*</span></span>{control}</div>;
  const privateKey = `${PREFIX}PrivateApiKey`;
  const hasStoredPrivateKey = Boolean(storedSecrets[privateKey]) || value('PrivateApiKey') === SECRET_MASK;
  const regionControl = <select aria-label="API Region / Server" required value={region} onChange={(event) => update('ApiRegion', event.target.value)} style={common}>
    <option value="">Select a server</option><option value="NA">North America</option><option value="EU">Europe</option><option value="AU">Australia</option><option value="CUSTOM">Custom server</option>
  </select>;
  const customServerControl = <input aria-label="Custom HTTPS Server" type="text" required placeholder="https://psa.example.com" value={value('CustomServer')} onChange={(event) => update('CustomServer', event.target.value)} style={common} />;
  const companyControl = <input aria-label="PSA Company ID" required value={value('CompanyId')} onChange={(event) => update('CompanyId', event.target.value)} style={common} />;
  const publicKeyControl = <input aria-label="Public API Key" required value={value('PublicApiKey')} onChange={(event) => update('PublicApiKey', event.target.value)} style={common} />;
  const privateKeyControl = editing && hasStoredPrivateKey && !replacePrivateKey
    ? <div style={{ minHeight: 40, boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', padding: '0.65rem 0.75rem', border: '1px solid #D1D5DB', borderRadius: 7, background: '#fff', fontWeight: 400 }}>
      <span style={{ color: '#526173' }}>⌑&nbsp; Saved and hidden</span>
      <button type="button" onClick={onReplaceKey} style={{ border: 0, background: 'transparent', color: '#0645AD', fontWeight: 700, cursor: 'pointer' }}>Replace key</button>
    </div>
    : editing && hasStoredPrivateKey && replacePrivateKey
      ? <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <input aria-label="Private API Key" type="password" autoComplete="new-password" required={!hasStoredPrivateKey} value={value('PrivateApiKey') === SECRET_MASK ? '' : value('PrivateApiKey')} onChange={(event) => update('PrivateApiKey', event.target.value)} style={{ ...common, flex: '1 1 auto', minWidth: 0 }} />
        <button type="button" onClick={onCancelReplace} style={{ minHeight: 40, padding: '0 12px', border: '1px solid #c9cdd3', borderRadius: 6, background: '#fff', color: '#0b3a8f', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>Cancel</button>
      </div>
      : <input aria-label="Private API Key" type="password" autoComplete="new-password" required={!hasStoredPrivateKey} value={value('PrivateApiKey') === SECRET_MASK ? '' : value('PrivateApiKey')} onChange={(event) => update('PrivateApiKey', event.target.value)} style={common} />;
  return <div style={{ display: 'grid', gap: 12, marginTop: 18 }}>
    <style>{`@media (max-width: 900px) { .action1-ticketing-connection-fields-grid { grid-template-columns: minmax(0, 1fr) !important; } .action1-ticketing-private-key-field { grid-column: auto !important; } }`}</style>
    <div className="action1-ticketing-connection-fields-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '18px 20px' }}>
      {field('API Region / Server', regionControl)}
      {region === 'CUSTOM' ? field('Custom HTTPS Server', customServerControl) : field('PSA Company ID', companyControl)}
      {region === 'CUSTOM' ? field('PSA Company ID', companyControl) : null}
      {field('Public API Key', publicKeyControl)}
      {field('Private API Key', privateKeyControl, { gridColumn: '1 / -1' })}
    </div>
    <p style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6, color: '#595959', fontSize: 12 }}><svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#595959" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>API credentials are stored securely by Marketplace.</p>
  </div>;
}

export default ConnectWiseConnectionFields;
