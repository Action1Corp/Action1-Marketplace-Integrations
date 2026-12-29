import { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import ChainWizard from './ChainWizard.jsx';
import { createApi } from './api.js';
import css from './wizard.css?inline';

const stateLabels = { enabled: 'Enabled', disabled: 'Disabled', draft: 'Draft' };
const manualSigningWarning = 'No ETP passphrase is saved. Each batch will wait until you choose Sign Batch in the Dashboard and enter your passphrase.';

export default function Chains({ integration }) {
  const [chains, setChains] = useState([]);
  const [editing, setEditing] = useState(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState('');
  const [confirmation, setConfirmation] = useState(null);
  const [queued, setQueued] = useState(null);
  const signingWarning = useRef(null);
  const deleting = confirmation?.action === 'delete';
  const enabling = confirmation?.action === 'enable';
  const manualSigning = Boolean(confirmation?.manualSigning);

  useEffect(() => {
    if (!manualSigning) return undefined;
    const dialog = signingWarning.current;
    dialog.showModal();
    return () => dialog.close();
  }, [manualSigning]);

  useEffect(() => {
    const request = new AbortController();
    setLoading(true);
    setError('');
    createApi(integration)('list-chains', undefined, request.signal)
      .then(result => setChains(result.chains))
      .catch(failure => { if (!request.signal.aborted) setError(failure.message); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [integration, reload]);

  function openWizard(chain) {
    setMessage('');
    setActionError('');
    setQueued(null);
    setConfirmation(null);
    setEditing(chain);
  }

  function saved(chain) {
    setChains(current => [chain, ...current.filter(item => item.id !== chain.id)]);
    setEditing(null);
    setMessage(chain.state === 'draft' ? 'Chain draft saved.' : 'Chain saved.');
  }

  async function execute(action, chain) {
    setBusy(chain.id);
    setActionError('');
    setMessage('');
    setQueued(null);
    try {
      const invoke = createApi(integration);
      if (action === 'run') {
        const result = await invoke('run-chain-now', { chainId: chain.id });
        setQueued({ chainId: chain.id, runId: result.runId });
      } else if (action === 'delete') {
        await invoke('delete-chain', { chainId: chain.id });
        setChains(current => current.filter(item => item.id !== chain.id));
        setMessage('Chain deleted.');
      } else {
        const result = await invoke('set-chain-enabled', { chainId: chain.id, enabled: chain.state !== 'enabled' });
        setMessage(result.enabled ? 'Chain enabled.' : 'Chain disabled.');
        setReload(value => value + 1);
      }
    } catch (failure) {
      setActionError(failure.message);
    } finally {
      setConfirmation(null);
      setBusy('');
    }
  }

  async function requestActivation(action, chain) {
    setBusy(chain.id);
    setActionError('');
    try {
      const { manualSigning } = await createApi(integration)('get-chain-signing-requirement');
      if (manualSigning || action === 'run') setConfirmation({ action, chain, manualSigning });
      else await execute(action, chain);
    } catch (failure) {
      setActionError(failure.message);
    } finally {
      setBusy('');
    }
  }

  const confirmationLabel = deleting ? 'Confirm Delete Chain' : enabling ? 'Confirm Enable Chain' : 'Confirm Run Now';
  const confirmationContent = confirmation && <>
    <div>
      <strong>{deleting ? `Delete ${confirmation.chain.name}?`
        : enabling ? `Enable ${confirmation.chain.name}?` : `Run ${confirmation.chain.name} now?`}</strong>
      {!enabling && <p className="chain-hint">{deleting
        ? 'This removes the chain from Chains and the Dashboard and stops future scheduled runs.'
        : `Action1 will run this chain against its saved endpoint scope in ${confirmation.chain.organizationName}.`}</p>}
      {manualSigning && <p className="chain-notice" id="chain-signing-warning-text">{manualSigningWarning}</p>}
    </div>
    <div className="chain-row-actions">
      <button type="button" disabled={Boolean(busy)} onClick={() => setConfirmation(null)}>Cancel</button>
      <button type="button" disabled={Boolean(busy)} className={deleting ? 'chain-danger' : 'chain-primary'}
        onClick={() => execute(confirmation.action, confirmation.chain)}>
        {busy ? (deleting ? 'Deleting…' : enabling ? 'Enabling…' : 'Queuing…') : deleting ? 'Confirm Delete' : confirmationLabel}
      </button>
    </div>
  </>;

  return <div className="a1-chain">
    <style>{css}</style>
    {editing ? <ChainWizard integration={integration} createApi={createApi} chain={editing}
      onCancel={() => { setEditing(null); setReload(value => value + 1); }} onSaved={saved} /> :
      <section className="chain-card">
        <header className="chain-toolbar">
          <div>
            <h2>Chains</h2>
            <p className="chain-hint">Configure the order, targets, and schedule for your Action1 automations.</p>
          </div>
          <button className="chain-primary" type="button" disabled={Boolean(busy)} onClick={() => openWizard({})}>
            <Plus size={15} aria-hidden="true" /> New Chain
          </button>
        </header>
        {message && <p role="status" className="chain-notice">{message}</p>}
        {actionError && <p className="chain-notice chain-error" role="alert">{actionError}</p>}
        {queued && <p className="chain-notice" role="status">
          Run queued. <a href={'/apps/' + encodeURIComponent(integration) + '/dashboard?' + new URLSearchParams({
            chain: queued.chainId, run: queued.runId
          })}>View Run</a>
        </p>}
        {manualSigning ? <dialog className="chain-signing-warning" ref={signingWarning} aria-label={confirmationLabel}
          aria-describedby="chain-signing-warning-text" onCancel={event => {
            event.preventDefault();
            if (!busy) setConfirmation(null);
          }}>{confirmationContent}</dialog> : confirmation &&
          <div className="chain-notice chain-toolbar" role="group" aria-label={confirmationLabel}>{confirmationContent}</div>}
        {error ? <div className="chain-notice chain-error" role="alert">
          {error} <button type="button" className="chain-link" onClick={() => setReload(value => value + 1)}>Try again</button>
        </div> : loading ? <p role="status">Loading chains…</p> : chains.length === 0 ?
          <p className="chain-empty">No chains yet.</p> :
          <div className="chain-table-wrap"><table className="chain-table">
            <thead><tr><th>Name</th><th>Organization</th><th>Steps</th><th>Status</th><th>Next Run</th><th>Actions</th></tr></thead>
            <tbody>{chains.map(chain => <tr key={chain.id}>
              <td><button type="button" className="chain-link" disabled={Boolean(busy)} onClick={() => openWizard(chain)}>{chain.name}</button></td>
              <td>{chain.organizationName}</td><td>{chain.steps.length}</td>
              <td><span className="chain-badge chain-status" data-status={chain.state}>{stateLabels[chain.state]}</span></td>
              <td>{chain.nextRunAt ? new Date(chain.nextRunAt).toLocaleString() : '—'}</td>
              <td><div className="chain-row-actions">
                <button type="button" disabled={Boolean(busy || confirmation)}
                  onClick={() => chain.state === 'enabled' ? execute('enable', chain) : requestActivation('enable', chain)}>
                  {chain.state === 'enabled' ? 'Disable Chain' : 'Enable Chain'}</button>
                {chain.state === 'enabled' && <button type="button" disabled={Boolean(busy || confirmation)}
                  onClick={() => requestActivation('run', chain)}>Run Now</button>}
                <button type="button" disabled={Boolean(busy || confirmation)}
                  onClick={() => { setActionError(''); setConfirmation({ action: 'delete', chain }); }}>Delete Chain</button>
              </div></td>
            </tr>)}</tbody>
          </table></div>}
      </section>}
  </div>;
}
