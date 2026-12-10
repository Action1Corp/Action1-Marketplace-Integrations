import React from 'react';

const PREFIX = 'TicketingProvider_connectwise_psa_';
const SECRET_MASK = '***';

function ConnectWiseConnectionFields({ settings = {}, setSettings, storedSecrets = {}, editing = false, replacePrivateKey = false, onReplaceKey }) {
  const value = (field) => String(settings[`${PREFIX}${field}`] ?? '');
  const update = (field, nextValue) => setSettings((current) => ({ ...current, [`${PREFIX}${field}`]: nextValue }));
  const region = value('ApiRegion');
  const common = { width: '100%', boxSizing: 'border-box', minHeight: 40, padding: '0.65rem 0.75rem', border: '1px solid #C7CED8', borderRadius: 7, background: '#fff', fontSize: '0.92rem' };
  const fieldStyle = { display: 'grid', gap: '0.35rem', fontWeight: 700 };
  const field = (label, control) => <label style={fieldStyle}><span>{label} <span aria-hidden="true">*</span></span>{control}</label>;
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
    : <input aria-label="Private API Key" type="password" autoComplete="new-password" required={!hasStoredPrivateKey} value={value('PrivateApiKey') === SECRET_MASK ? '' : value('PrivateApiKey')} onChange={(event) => update('PrivateApiKey', event.target.value)} style={common} />;
  return <div style={{ display: 'grid', gap: '1rem', marginTop: '1rem' }}>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1rem' }}>
      {field('API Region / Server', regionControl)}
      {region === 'CUSTOM' ? field('Custom HTTPS Server', customServerControl) : field('PSA Company ID', companyControl)}
    </div>
    {region === 'CUSTOM' ? <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1rem' }}>{field('PSA Company ID', companyControl)}{field('Public API Key', publicKeyControl)}</div> : field('Public API Key', publicKeyControl)}
    {field('Private API Key', privateKeyControl)}
    <p style={{ margin: '-0.45rem 0 0', color: '#526173', fontSize: '0.85rem' }}>♧&nbsp; API credentials are stored securely by Marketplace.</p>
  </div>;
}

export default ConnectWiseConnectionFields;
