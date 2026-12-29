import { Fragment, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, RefreshCw, Trash2 } from 'lucide-react';
import { describeSchedule, normalizeSchedule, scheduleForEditing } from '../schedule.mjs';
import { continuationLabels as outcomes } from '../runStatus.mjs';
import ChainSchedule, { browserTimezone } from './ChainSchedule.jsx';

const pages = ['Details & Target', 'Automations', 'Schedule', 'Review'];
const emptyTargets = { groups: [], endpoints: [] };

function useDiscovery(invoke, action, organizationId, resource, enabled = true) {
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!enabled) return undefined;
    const request = new AbortController();
    const payload = organizationId ? { organizationId, resource } : undefined;
    invoke(action, payload, request.signal)
      .then(data => {
        if (!request.signal.aborted) setResult({ organizationId, retry, data });
      })
      .catch(error => {
        if (!request.signal.aborted) {
          setResult(previous => ({
            organizationId, retry, error: error.message,
            data: previous?.organizationId === organizationId ? previous.data : undefined
          }));
        }
      });
    return () => request.abort();
  }, [invoke, action, organizationId, resource, enabled, retry]);
  const current = result?.organizationId === organizationId ? result : null;
  const loading = enabled && current?.retry !== retry;
  return { data: current?.data, error: loading ? '' : current?.error, loading, reload: () => setRetry(value => value + 1) };
}

function RefreshButton({ label, request }) {
  return <button type="button" disabled={request.loading} onClick={request.reload}>
    <RefreshCw size={14} aria-hidden="true" />{label}
  </button>;
}

function DiscoveryNotice({ request, label }) {
  if (request.loading) return <p className="chain-hint" role="status">{request.data ? 'Refreshing' : 'Loading'} {label}…</p>;
  if (!request.error) return null;
  return <div className="chain-notice chain-error" role="alert">
    {request.error}{request.data && ' Showing the last loaded list.'}
  </div>;
}

function TargetPicker({ label, items, selected, onChange }) {
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const selectedIds = new Set(selected);
  const names = new Map(items.map(item => [item.id, item.name]));
  const matches = items.filter(item => !selectedIds.has(item.id) && item.name.toLowerCase().includes(query));
  return <fieldset className="chain-picker">
    <legend>{label}</legend>
    <input type="search" aria-label={'Search ' + label} placeholder={'Search ' + label.toLowerCase()}
      value={search} onChange={event => setSearch(event.target.value)} />
    <div className="chain-picker-options">
      {selected.map(id => <label className="chain-option" key={id}>
        <input type="checkbox" checked onChange={() => onChange(selected.filter(item => item !== id))} />
        {names.get(id) || 'Unavailable (' + id + ')'}
      </label>)}
      {matches.slice(0, 100).map(item => <label className="chain-option" key={item.id}>
        <input type="checkbox" checked={false} onChange={() => onChange([...selected, item.id])} />{item.name}
      </label>)}
      {!selected.length && !matches.length && <p className="chain-hint">No matches.</p>}
    </div>
    <p className="chain-hint">{selected.length} selected{matches.length > 100 && '. Refine your search to show more.'}</p>
  </fieldset>;
}

function initialDraft(chain) {
  return {
    name: '', organizationId: '', organizationName: '', scope: 'all', groupIds: [], endpointIds: [],
    ...chain,
    schedule: scheduleForEditing(chain.schedule, browserTimezone()),
    steps: (chain.steps || []).map((step, index) => ({ continueOn: 'success', delayMinutes: 0, ...step, key: index }))
  };
}

function stepProblem(page, draft, organizations, targets, automations) {
  if (page === 0) {
    if (!draft.name.trim()) return 'Enter a chain name.';
    if (!organizations.some(item => item.id === draft.organizationId)) return 'Choose an Action1 organization.';
    if (draft.scope === 'selected') {
      if (!targets) return 'Load the organization’s endpoints and endpoint groups to continue.';
      if (!draft.groupIds.length && !draft.endpointIds.length) return 'Select an endpoint group or endpoint.';
      if (draft.groupIds.some(id => !targets.groups.some(item => item.id === id)) ||
          draft.endpointIds.some(id => !targets.endpoints.some(item => item.id === id))) {
        return 'Remove unavailable targets before continuing.';
      }
    }
  }
  if (page === 1) {
    if (!automations) return 'Load the organization’s automations to continue.';
    if (draft.steps.length < 2) return 'Add at least two automations.';
    if (draft.steps.some(step => !automations.some(item => item.id === step.automationId))) {
      return 'Remove unavailable automations before continuing.';
    }
    if (draft.steps.slice(0, -1).some(step => !/^\d+$/.test(String(step.delayMinutes)) ||
      !Number.isSafeInteger(Number(step.delayMinutes)))) return 'Enter delays in whole minutes or use 0 for no delay.';
  }
  if (page === 2) {
    try {
      normalizeSchedule(draft.schedule);
    } catch (error) {
      return error.message;
    }
  }
  return '';
}

export default function ChainWizard({ integration, createApi, chain, onCancel, onSaved }) {
  const [invoke] = useState(() => createApi(integration));
  const [draft, setDraft] = useState(() => initialDraft(chain));
  const [page, setPage] = useState(0);
  const [selectedAutomation, setSelectedAutomation] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const nextKey = useRef(draft.steps.length);
  const organizationRequest = useDiscovery(invoke, 'list-organizations');
  const targetRequest = useDiscovery(invoke, 'list-organization-resources', draft.organizationId,
    'targets', Boolean(draft.organizationId && draft.scope === 'selected'));
  const automationRequest = useDiscovery(invoke, 'list-organization-resources', draft.organizationId,
    'automations', Boolean(draft.organizationId && page >= 1));
  const organizations = organizationRequest.data?.organizations || [];
  const targets = targetRequest.data || emptyTargets;
  const automations = automationRequest.data?.automations || [];
  const selectedOrganization = organizations.find(item => item.id === draft.organizationId);
  const automationNames = new Map(automations.map(item => [item.id, item.name]));
  const scheduleReview = page === 3 ? describeSchedule(normalizeSchedule(draft.schedule)) : null;
  const refreshing = page === 0 ? organizationRequest.loading || targetRequest.loading
    : page === 1 ? automationRequest.loading : false;

  function edit(change) {
    setDraft(current => ({ ...current, ...change }));
    setError('');
  }

  function movePage(next) {
    setPage(next);
    setError('');
  }

  function addAutomation() {
    const automationName = automationNames.get(selectedAutomation);
    if (!automationName) return;
    edit({ steps: [...draft.steps, {
      key: nextKey.current++, automationId: selectedAutomation, automationName, continueOn: 'success', delayMinutes: 0
    }] });
    setSelectedAutomation('');
  }

  function moveAutomation(index, offset) {
    const steps = [...draft.steps];
    const [step] = steps.splice(index, 1);
    steps.splice(index + offset, 0, step);
    edit({ steps });
  }

  function changeStep(key, change) {
    edit({ steps: draft.steps.map(step => step.key === key ? { ...step, ...change } : step) });
  }

  async function submit(event) {
    event.preventDefault();
    if (saving || refreshing) return;
    const problem = stepProblem(page, draft, organizations, targetRequest.data, automationRequest.data?.automations);
    if (problem) return setError(problem);
    if (page < pages.length - 1) return movePage(page + 1);
    for (let index = 0; index < pages.length - 1; index += 1) {
      const issue = stepProblem(index, draft, organizations, targetRequest.data, automationRequest.data?.automations);
      if (issue) {
        setPage(index);
        return setError(issue);
      }
    }
    setSaving(true);
    setError('');
    try {
      const steps = draft.steps.map(({ key, ...step }) => ({ ...step, automationName: automationNames.get(step.automationId) }));
      const schedule = normalizeSchedule(draft.schedule);
      const result = await invoke('save-chain', { draft: { ...draft, organizationName: selectedOrganization.name, steps, schedule } });
      onSaved(result.chain);
    } catch (failure) {
      setError(failure.message);
      setSaving(false);
    }
  }

  return <form className="chain-card" onSubmit={submit}>
    <h2>{chain.id ? 'Edit Chain' : 'New Chain'}</h2>
    <nav className="chain-stepper" aria-label="Chain setup steps">
      {pages.map((label, index) => <Fragment key={label}>
        {index > 0 && <span className="chain-step-divider" aria-hidden="true" />}
        <button type="button" className="chain-step" aria-current={index === page ? 'step' : undefined}
          data-complete={index < page} disabled={index >= page || saving} onClick={() => movePage(index)}>
          <span className="chain-step-number" aria-hidden="true">{index < page ? <Check size={13} /> : index + 1}</span>{label}
        </button>
      </Fragment>)}
    </nav>
    {error && <p role="alert" className="chain-notice chain-error">{error}</p>}
    {page === 0 && <>
      <div className="chain-toolbar">
        <h3>Chain Details</h3>
        <RefreshButton label="Refresh Organizations" request={organizationRequest} />
      </div>
      <div className="chain-grid">
        <label className="chain-field">Chain Name<input type="text" value={draft.name} maxLength={120}
          onChange={event => edit({ name: event.target.value })} /></label>
        <label className="chain-field">Organization<select value={draft.organizationId} disabled={organizationRequest.loading}
          onChange={event => {
            setSelectedAutomation('');
            const organization = organizations.find(item => item.id === event.target.value);
            edit({ organizationId: organization?.id || '', organizationName: organization?.name || '',
              groupIds: [], endpointIds: [], steps: [] });
          }}>
          <option value="">Select an organization</option>
          {draft.organizationId && !selectedOrganization &&
            <option value={draft.organizationId} disabled>{draft.organizationName || draft.organizationId} (Unavailable)</option>}
          {organizations.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
        </select></label>
      </div>
      <DiscoveryNotice request={organizationRequest} label="organizations" />
      {draft.organizationId && <section className="chain-section">
        <div className="chain-toolbar">
          <h3>Select Endpoints</h3>
          {draft.scope === 'selected' && <RefreshButton label="Refresh Endpoints & Groups" request={targetRequest} />}
        </div>
        <div className="chain-radio-grid">
          {[['all', 'All endpoints'], ['selected', 'Selected endpoints and groups']].map(([value, label]) =>
            <label key={value} className={draft.scope === value ? 'chain-radio chain-selected' : 'chain-radio'}>
              <input type="radio" name="chain-scope" checked={draft.scope === value} onChange={() => edit({ scope: value })} />{label}
            </label>)}
        </div>
        {draft.scope === 'selected' && <DiscoveryNotice request={targetRequest} label="endpoints and endpoint groups" />}
        <p className="chain-hint">Each new run uses the latest managed endpoints and endpoint group members from Action1.</p>
        {draft.scope === 'selected' && targetRequest.data && <div className="chain-grid">
          <TargetPicker key={draft.organizationId + '-groups'} label="Endpoint Groups" items={targets.groups}
            selected={draft.groupIds} onChange={groupIds => edit({ groupIds })} />
          <TargetPicker key={draft.organizationId + '-endpoints'} label="Endpoints" items={targets.endpoints}
            selected={draft.endpointIds} onChange={endpointIds => edit({ endpointIds })} />
        </div>}
      </section>}
    </>}
    {page === 1 && <>
      <div className="chain-toolbar">
        <h3>Choose and Order Automations</h3>
        <RefreshButton label="Refresh Automations" request={automationRequest} />
      </div>
      <p className="chain-hint">Select existing Action1 automations. Each endpoint continues based on its own result.</p>
      <DiscoveryNotice request={automationRequest} label="automations" />
      <div className="chain-add">
        <label className="chain-field">Automation<select value={automationNames.has(selectedAutomation) ? selectedAutomation : ''}
          disabled={automationRequest.loading || !automations.length} onChange={event => setSelectedAutomation(event.target.value)}>
          <option value="">Select an automation</option>
          {automations.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
        </select></label>
        <button type="button" disabled={automationRequest.loading || !automationNames.has(selectedAutomation)}
          onClick={addAutomation}>Add Automation</button>
      </div>
      {automationRequest.data && !automationRequest.loading && !automations.length &&
        <p className="chain-hint">No saved automations in this organization.</p>}
      <ol className="chain-automation-list">{draft.steps.map((step, index) => <li key={step.key} className="chain-automation">
        <div className="chain-toolbar">
          <strong>{index + 1}. {automationNames.get(step.automationId) || step.automationName +
            (automationRequest.data ? ' (Unavailable)' : '')}</strong>
          <div className="chain-row-actions">
            <button type="button" aria-label={'Move step ' + (index + 1) + ' up'} disabled={index === 0}
              onClick={() => moveAutomation(index, -1)}><ArrowUp size={15} /></button>
            <button type="button" aria-label={'Move step ' + (index + 1) + ' down'} disabled={index === draft.steps.length - 1}
              onClick={() => moveAutomation(index, 1)}><ArrowDown size={15} /></button>
            <button type="button" aria-label={'Remove step ' + (index + 1)}
              onClick={() => edit({ steps: draft.steps.filter(item => item.key !== step.key) })}><Trash2 size={15} /></button>
          </div>
        </div>
        {index < draft.steps.length - 1 && <div className="chain-grid chain-transition">
          <label className="chain-field">Continue On<select value={step.continueOn}
            onChange={event => changeStep(step.key, { continueOn: event.target.value })}>
            {Object.entries(outcomes).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select></label>
          <label className="chain-field">Delay (Minutes)<input type="number" min="0" step="1" value={step.delayMinutes}
            onChange={event => changeStep(step.key, { delayMinutes: event.target.value })} /></label>
        </div>}
      </li>)}</ol>
    </>}
    {page === 2 && <ChainSchedule schedule={draft.schedule} onChange={schedule => edit({ schedule })} />}
    {page === 3 && <>
      <h3>Review</h3>
      <dl className="chain-summary">
        <dt>Chain Name</dt><dd>{draft.name}</dd>
        <dt>Organization</dt><dd>{selectedOrganization?.name}</dd>
        <dt>Endpoint Scope</dt><dd>{draft.scope === 'all' ? 'All endpoints' : [
          ...targets.groups.filter(item => draft.groupIds.includes(item.id)).map(item => item.name),
          ...targets.endpoints.filter(item => draft.endpointIds.includes(item.id)).map(item => item.name)
        ].join(', ')}</dd>
        <dt>Schedule</dt><dd>{scheduleReview.summary}</dd>
        {scheduleReview.deadline && <><dt>Completion Deadline</dt><dd>{scheduleReview.deadline}</dd></>}
      </dl>
      <ol className="chain-review-steps">{draft.steps.map((step, index) => <li key={step.key}>
        <strong>{automationNames.get(step.automationId) || step.automationName}</strong>
        {index < draft.steps.length - 1 && <span className="chain-hint">
          {outcomes[step.continueOn]} · {step.delayMinutes ? step.delayMinutes + ' min delay' : 'No delay'}
        </span>}
      </li>)}</ol>
      {(!chain.state || chain.state === 'draft') && <p className="chain-notice">Save the draft, then enable the chain from Chains.</p>}
    </>}
    <footer className="chain-footer">
      <button type="button" onClick={onCancel} disabled={saving}>Cancel</button>
      <span />
      {page > 0 && <button type="button" disabled={saving} onClick={() => movePage(page - 1)}>Back</button>}
      <button type="submit" className="chain-primary" disabled={saving || refreshing}>{page < pages.length - 1 ? 'Next' :
        saving ? 'Saving…' : chain.state && chain.state !== 'draft' ? 'Save Changes' : 'Save Draft'}</button>
    </footer>
  </form>;
}
