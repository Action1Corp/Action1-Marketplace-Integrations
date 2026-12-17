import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { createInMemoryTicketingDb } = require('./fixtures/inMemoryTicketingDb');
const { createDbMappingStore } = require('../mappingStore');
const { createDbCorrelationStore } = require('../correlationStore');
const { createDbSignalWatermarkStore } = require('../signalWatermarkStore');
const { createMappingActionHandlers } = require('../mappingActions');
const { createProviderDispatcher } = require('../providerRegistry');

const reactInternals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;

function createHookHarness(component) {
  const slots = [];
  const initialized = [];
  const effects = [];
  const childScopes = new Map();
  let cursor = 0;
  let effectCursor = 0;
  const dispatcher = {
    useState(initial) {
      const slot = cursor++;
      if (!initialized[slot]) {
        slots[slot] = typeof initial === 'function' ? initial() : initial;
        initialized[slot] = true;
      }
      return [slots[slot], (next) => {
        slots[slot] = typeof next === 'function' ? next(slots[slot]) : next;
      }];
    },
    useRef(initial) {
      const slot = cursor++;
      if (!initialized[slot]) {
        slots[slot] = { current: initial };
        initialized[slot] = true;
      }
      return slots[slot];
    },
    useEffect(effect, dependencies) {
      const slot = effectCursor++;
      const previous = effects[slot];
      const changed = !previous || !dependencies || !previous.dependencies || dependencies.length !== previous.dependencies.length || dependencies.some((value, index) => value !== previous.dependencies[index]);
      if (changed) {
        if (previous?.cleanup) invoke(previous.cleanup);
        effects[slot] = { effect, dependencies, started: false, cleanup: null };
      }
    }
  };

  function invoke(fn) {
    const previous = reactInternals.ReactCurrentDispatcher.current;
    reactInternals.ReactCurrentDispatcher.current = dispatcher;
    try { return fn(); } finally { reactInternals.ReactCurrentDispatcher.current = previous; }
  }

  return {
    render(props) {
      cursor = 0;
      effectCursor = 0;
      const tree = invoke(() => component(props));
      return tree;
    },
    async startEffects() {
      for (const entry of effects) {
        if (entry && !entry.started) {
          entry.started = true;
          entry.cleanup = invoke(() => entry.effect()) || null;
        }
      }
    },
    unmount() {
      for (const entry of effects.slice().reverse()) {
        if (entry?.cleanup) invoke(entry.cleanup);
      }
    },
    invoke,
    invokeComponent(key, fn) {
      if (!childScopes.has(key)) {
        const child = { slots: [], initialized: [], cursor: 0 };
        childScopes.set(key, child);
      }
      const child = childScopes.get(key);
      child.cursor = 0;
      const previous = reactInternals.ReactCurrentDispatcher.current;
      reactInternals.ReactCurrentDispatcher.current = {
        useState(initial) {
          const slot = child.cursor++;
          if (!child.initialized[slot]) { child.slots[slot] = typeof initial === 'function' ? initial() : initial; child.initialized[slot] = true; }
          return [child.slots[slot], (next) => { child.slots[slot] = typeof next === 'function' ? next(child.slots[slot]) : next; }];
        },
        useRef(initial) {
          const slot = child.cursor++;
          if (!child.initialized[slot]) { child.slots[slot] = { current: initial }; child.initialized[slot] = true; }
          return child.slots[slot];
        },
        useEffect() { child.cursor += 1; }
      };
      try { return fn(); } finally { reactInternals.ReactCurrentDispatcher.current = previous; }
    }
  };
}

function expandComponents(renderer, element, path = 'root') {
  if (Array.isArray(element)) return element.map((child, index) => expandComponents(renderer, child, `${path}.${index}`));
  if (!React.isValidElement(element)) return element;
  if (typeof element.type === 'function') {
    const key = `${path}:${element.key || element.type.name || 'component'}`;
    return expandComponents(renderer, renderer.invokeComponent(key, () => element.type(element.props)), key);
  }
  const children = element.props?.children;
  if (Array.isArray(children)) return React.cloneElement(element, {}, ...children.map((child, index) => expandComponents(renderer, child, `${path}.${index}`)));
  if (React.isValidElement(children)) return React.cloneElement(element, {}, expandComponents(renderer, children, `${path}.0`));
  return element;
}

function flatten(element, output = []) {
  if (Array.isArray(element)) {
    for (const child of element) flatten(child, output);
  } else if (React.isValidElement(element)) {
    output.push(element);
    flatten(element.props?.children, output);
  }
  return output;
}

function textOf(element) {
  if (Array.isArray(element)) return element.map(textOf).join('');
  if (!React.isValidElement(element)) return String(element ?? '');
  return textOf(element.props?.children);
}

function createSyntheticUiRegistrySource() {
  return `
    import React from 'react';
    export const UI_PROVIDER_REGISTRY = globalThis.__mappingTestProviderUiRegistry;
    export function isUiProviderAvailable(provider) { return provider?.available === true && provider.contractMajor === 1; }
    export function resolveUiProvider(providerId) { return UI_PROVIDER_REGISTRY[providerId] || null; }
  `;
}

function testDestinationFields(providerId) {
  return function DestinationMappingFields(props) {
    globalThis.__mappingDestinationFieldProps.push({ providerId, ...props });
    const [open, setOpen] = React.useState(false);
    const selected = props.selectedOption;
    return React.createElement('div', { 'data-provider-destination': providerId },
      React.createElement('button', { type: 'button', 'aria-label': providerId + ' destination row ' + (props.rowIndex + 1), disabled: props.disabled, onClick: () => setOpen(!open) }, selected?.name || selected?.label || 'Select customer'),
      open ? React.createElement('div', null,
        React.createElement('input', { type: 'search', 'aria-label': providerId + ' customer search', placeholder: 'Search customers...', value: props.searchQuery, onChange: (event) => props.onSearch(event.target.value) }),
        props.destinationLoading ? React.createElement('div', { role: 'status' }, 'Loading customers...') : null,
        props.error ? React.createElement('div', { role: 'alert' }, props.error, React.createElement('button', { type: 'button', onClick: props.onRefresh }, 'Refresh customers')) : null,
        props.options.map((option) => React.createElement('button', { type: 'button', key: option.id, role: 'option', onClick: () => { props.onChange(option.id, option.name || option.label); setOpen(false); } }, option.name || option.label)),
        props.hasMore ? React.createElement('button', { type: 'button', onClick: props.onLoadMore, disabled: props.destinationLoading }, 'Load More') : null,
        !props.destinationLoading && !props.options.length ? React.createElement('div', { role: 'status' }, 'No customers found.') : null,
        !props.hasMore && props.complete ? React.createElement('div', { role: 'status' }, 'End of customer list.') : null,
        !props.hasMore && !props.complete && !props.destinationLoading ? React.createElement('div', { role: 'status' }, 'The provider could not confirm the full customer directory.') : null,
        props.searchSupported === false && props.searchQuery ? React.createElement('div', { role: 'status' }, 'Full-directory search is unavailable.') : null
      ) : null
    );
  };
}

const testUiProviderRegistry = {
  'connectwise-psa': Object.freeze({ providerId: 'connectwise-psa', label: 'ConnectWise PSA', contractMajor: 1, available: false, configured: false, settingKeys: [], DestinationMappingFields: null }),
  'provider-a': { providerId: 'provider-a', label: 'Provider A', contractMajor: 1, available: true, configured: true, settingKeys: [], DestinationMappingFields: testDestinationFields('provider-a') },
  'provider-b': { providerId: 'provider-b', label: 'Provider B', contractMajor: 1, available: true, configured: true, settingKeys: [], DestinationMappingFields: testDestinationFields('provider-b') }
};
globalThis.__mappingTestProviderUiRegistry = testUiProviderRegistry;

const uiRegistryPlugin = {
  name: 'action1-mapping-test-provider-ui',
  enforce: 'pre',
  resolveId(source, importer) {
    if (source === './providerRegistry.js' && importer?.replace(/\\/g, '/').endsWith('/ui/Mapping.jsx')) return '\0mapping-test-provider-registry';
    return null;
  },
  load(id) { return id === '\0mapping-test-provider-registry' ? createSyntheticUiRegistrySource() : null; }
};
const uiServer = await createServer({
  configFile: false,
  root: process.cwd(),
  plugins: [react(), uiRegistryPlugin],
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom'
});
const uiModule = await uiServer.ssrLoadModule('/integrations/action1-ticketing/ui/index.jsx');
const ConnectWiseDestinationMappingFields = (await uiServer.ssrLoadModule('/integrations/action1-ticketing/ui/providers/ConnectWiseDestinationMappingFields.jsx')).default;

async function testConnectWiseDestinationComboboxInteraction() {
  const originalDocument = globalThis.document;
  const documentListeners = new Map();
  globalThis.document = {
    addEventListener(name, handler) { documentListeners.set(name, handler); },
    removeEventListener(name) { documentListeners.delete(name); }
  };
  const changes = [];
  const searches = [];
  const options = [
    { id: 'eligible-1', name: 'Northwind One', label: 'Northwind One', metadata: { eligible: true, eligibilityKnown: true } },
    { id: 'eligible-2', name: 'Southwind Two', label: 'Southwind Two', metadata: { eligible: true, eligibilityKnown: true } },
    { id: 'ineligible', name: 'Northwind Blocked', label: 'Northwind Blocked', metadata: { eligible: false, eligibilityKnown: true } },
    { id: 'unknown', name: 'Northwind Unknown', label: 'Northwind Unknown', metadata: { eligible: false, eligibilityKnown: false } }
  ];
  const component = () => {
    const [openKey, setOpenKey] = React.useState(null);
    const [selectedOption, setSelectedOption] = React.useState(null);
    const shared = {
      options, selectedOption, destinationLoading: false, searchQuery: '', hasMore: false,
      searchSupported: true, openKey, setOpenKey,
      onSearch: (query) => searches.push(query), onChange: (id, name) => { changes.push([id, name]); setSelectedOption({ id, name }); }
    };
    return React.createElement('div', null,
      ConnectWiseDestinationMappingFields({
      row: { action1OrgId: 'org-1', action1OrgName: 'Acme', destinationId: selectedOption?.id || '' }, rowIndex: 0, options,
      ...shared
      }),
      ConnectWiseDestinationMappingFields({ row: { action1OrgId: 'org-2', action1OrgName: 'Beta' }, rowIndex: 1, ...shared })
    );
  };
  const renderer = createHookHarness(component);
  const render = () => {
    const tree = renderer.render();
    return { tree, elements: flatten(tree), html: renderToStaticMarkup(tree) };
  };
  try {
    let view = render();
    await renderer.startEffects();
    let trigger = view.elements.find((element) => element.type === 'button' && element.props.role === 'combobox' && element.props['aria-label'].includes('Acme'));
    assert(trigger && trigger.props['aria-expanded'] === false, 'company selector starts as one closed combobox');
    await trigger.props.onClick();
    view = render();
    await renderer.startEffects();
    const secondTrigger = view.elements.find((element) => element.type === 'button' && element.props.role === 'combobox' && element.props['aria-label'].includes('Beta'));
    await secondTrigger.props.onClick();
    view = render();
    await renderer.startEffects();
    assert.equal(view.elements.find((element) => element.type === 'button' && element.props.role === 'combobox' && element.props['aria-label'].includes('Acme')).props['aria-expanded'], false, 'opening a second row closes the first combobox');
    assert.equal(view.elements.find((element) => element.type === 'button' && element.props.role === 'combobox' && element.props['aria-label'].includes('Beta')).props['aria-expanded'], true);
    const search = view.elements.find((element) => element.type === 'input' && element.props.role === 'searchbox');
    assert(search, 'opening the trigger reveals an inline searchbox');
    const dropdown = view.elements.find((element) => element.props['data-combobox-popup']);
    assert.equal(dropdown.props.style.position, 'absolute');
    assert.equal(dropdown.props.style.top, 'calc(100% + 4px)');
    assert.equal(dropdown.props.style.left, 0);
    assert.equal(dropdown.props.style.right, 0, 'dropdown spans the trigger width');
    await search.props.onChange({ target: { value: 'nOrThWiNd' } });
    view = render();
    await renderer.startEffects();
    assert.deepEqual(searches, [], 'search uses loaded options without a discovery request');
    assert.equal(view.elements.find((element) => element.props['data-mapping-combobox'])?.props['data-mapping-combobox'], true, 'the parent outside-click handler can identify the combobox boundary');
    assert.deepEqual(view.elements.filter((element) => element.props.role === 'option').map((element) => textOf(element).trim()), ['Northwind One'], 'only known eligible options are selectable');
    const outside = documentListeners.get('mousedown');
    outside?.({ target: {} });
    view = render();
    await renderer.startEffects();
    assert.equal(view.elements.find((element) => element.type === 'button' && element.props.role === 'combobox' && element.props['aria-label'].includes('Beta')).props['aria-expanded'], false, 'outside click closes the combobox without changing selection');
    assert.deepEqual(changes, []);

    trigger = view.elements.find((element) => element.type === 'button' && element.props.role === 'combobox' && element.props['aria-label'].includes('Beta'));
    await trigger.props.onClick();
    view = render();
    await renderer.startEffects();
    const firstOption = view.elements.find((element) => element.props.role === 'option' && textOf(element).trim() === 'Northwind One');
    await firstOption.props.onClick();
    assert.deepEqual(changes, [['eligible-1', 'Northwind One']], 'selecting an eligible company updates the draft mapping value');
    view = render();
    assert.match(view.html, /Northwind One/);
    assert.equal(view.elements.find((element) => element.type === 'button' && element.props.role === 'combobox' && element.props['aria-label'].includes('Beta')).props['aria-expanded'], false);
  } finally {
    renderer.unmount();
    if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument;
  }
}

function syntheticProvider(providerId, discover) {
  return {
    providerId,
    label: providerId,
    contractMajor: 1,
    adapter: {
      validateConfiguration: async () => ({ ok: true, errors: [] }),
      testConnection: async () => ({ ok: true }),
      discover: async ({ input }) => {
        const result = await discover(input);
        if (Array.isArray(result)) return { options: result, hasMore: false, nextPageToken: null, complete: true, searchSupported: true, paginationSupported: true };
        return result;
      },
      prepareTicket: async () => ({ payload: {}, comparisonValue: '', comparisonVersion: '1' }),
      getTicket: async () => ({ state: 'missing', confirmed: true }),
      createTicket: async () => ({ externalTicketRef: { id: 'fixture' } }),
      updateTicket: async () => ({ ok: true })
    }
  };
}

function makeResponse(payload, ok = true) {
  return { ok, status: ok ? 200 : 400, async json() { return payload; } };
}

async function makeHarness(fixture = {}) {
  const { context, tables } = createInMemoryTicketingDb();
  const calls = [];
  const testFieldProps = [];
  const state = {
    activeProviderId: fixture.activeProviderId || 'provider-a',
    action1Organizations: fixture.action1Organizations || [{ id: 'org-1', name: 'Acme' }, { id: 'org-2', name: 'Beta' }, { id: 'org-6', name: 'Sixth' }],
    destinationOptions: fixture.destinationOptions || [{ id: 'dest-1', label: 'Acme Destination' }, { id: 'dest-new', label: 'New Destination' }, { id: 'dest-6', label: 'Sixth Destination' }],
    discovery: fixture.discovery || {},
    settings: fixture.settings || {}
  };
  context.settings = { async get(key) { return key === 'TicketingActiveProvider' ? state.activeProviderId : (state.settings[key] || ''); }, async all() { return { ...state.settings, TicketingActiveProvider: state.activeProviderId }; } };
  const registry = Object.fromEntries(['provider-a', 'provider-b'].map((providerId) => [providerId, syntheticProvider(providerId, async (input) => {
    const value = state.discovery[providerId];
    if (typeof value === 'function') return value(input);
    if (value instanceof Error) throw value;
    return value || state.destinationOptions;
  })]));
  const definitions = Object.fromEntries(Object.keys(registry).map((providerId) => [providerId, {
    providerId, label: providerId, available: true, fields: [], accountSelectors: []
  }]));
  const handlers = createMappingActionHandlers({ registry, definitions, dispatcher: createProviderDispatcher(registry), loadAction1Organizations: async () => state.action1Organizations });
  const actionHandlers = {
    'list-ticketing-org-destination-mappings': handlers.listHaloOrgClientMappings,
    'save-ticketing-org-destination-mapping': handlers.saveHaloOrgClientMapping,
    'delete-ticketing-org-destination-mapping': handlers.deleteHaloOrgClientMapping,
    'discover-ticketing-mapping-options': handlers.discoverHaloMappingOptions,
    'preview-ticketing-mapping-auto-match': handlers.previewAutoMatch,
    'apply-ticketing-mapping-auto-match': handlers.applyAutoMatch
  };
  const outstanding = [];
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  globalThis.__mappingDestinationFieldProps = testFieldProps;
  globalThis.window = { confirm: () => true };
  globalThis.fetch = (url, options = {}) => {
    const request = (async () => {
      if (url === '/api/settings') return makeResponse({ settings: { TicketingActiveProvider: state.activeProviderId, ...state.settings } });
      const actionId = String(url).split('/').at(-1);
      const payload = options.body ? JSON.parse(options.body) : {};
      calls.push({ actionId, payload });
      if (actionId === 'discover-action1-mapping-options') return makeResponse({ ok: true, action1Organizations: state.action1Organizations });
      if (fixture.failAction === actionId) return makeResponse({ ok: false, message: 'Synthetic save failure.' }, false);
      const handler = actionHandlers[actionId];
      if (!handler) throw new Error(`Unexpected mapping UI request: ${actionId}`);
      // Match the Marketplace route/action boundary for Auto Match operations.
      // The route passes req.body.payload as request.payload to the handler.
      const request = actionId === 'preview-ticketing-mapping-auto-match' || actionId === 'apply-ticketing-mapping-auto-match'
        ? { payload: payload.payload || {} }
        : payload;
      const result = await handler(context, request);
      return makeResponse(result, result.ok !== false);
    })();
    outstanding.push(request);
    return request;
  };

  let component;
  let hookRenderer;
  let closed = false;
  async function settle() {
    for (let pass = 0; pass < 10; pass += 1) {
      const pending = outstanding.splice(0);
      if (pending.length) await Promise.all(pending);
      await Promise.resolve();
    }
  }
  async function mount() {
    component = uiModule.views.mapping;
    hookRenderer = createHookHarness(component);
    hookRenderer.render({ integration: 'action1-ticketing' });
    await hookRenderer.startEffects();
    await settle();
    return view();
  }
  async function remount() {
    hookRenderer?.unmount();
    hookRenderer = createHookHarness(component);
    hookRenderer.render({ integration: 'action1-ticketing' });
    await hookRenderer.startEffects();
    await settle();
    return view();
  }
  function view() {
    const tree = hookRenderer.render({ integration: 'action1-ticketing' });
    const expanded = expandComponents(hookRenderer, tree);
    return { tree: expanded, elements: flatten(expanded), html: renderToStaticMarkup(expanded) };
  }
  function find(predicate, message) {
    const match = view().elements.find(predicate);
    assert(match, message);
    return match;
  }
  function button(label) {
    return find((element) => element.type === 'button' && (textOf(element).trim() === label || element.props['aria-label'] === label), `Expected visible ${label} button`);
  }
  function filterTab(label) {
    return find((element) => element.type === 'button' && element.props.role === 'tab' && textOf(element).trim().startsWith(label), `Expected ${label} filter tab`);
  }
  function select(label) {
    return find((element) => element.type === 'select' && (
      element.props['aria-label'] === label ||
      textOf(element.props.children).includes(label) ||
      (label === 'Ticketing System' && textOf(element.props.children).includes('Provider A') && textOf(element.props.children).includes('Provider B'))
    ), `Expected visible ${label} selector`);
  }
  async function click(label) {
    const element = button(label);
    await element.props.onClick();
    await settle();
    return view();
  }
  async function change(element, value) {
    await element.props.onChange({ target: { value } });
    await settle();
    return view();
  }
  async function close() {
    if (closed) return;
    closed = true;
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) delete globalThis.window; else globalThis.window = originalWindow;
    delete globalThis.__mappingDestinationFieldProps;
  }

  return { calls, context, tables, state, testFieldProps, mount, remount, view, button, select, filterTab, click, change, settle, unmount() { hookRenderer?.unmount(); }, close, discardOutstandingForTest() { outstanding.length = 0; } };
}

async function seedMapping(harness, providerId = 'provider-a', overrides = {}) {
  const store = createDbMappingStore(harness.context, providerId);
  const mapping = await store.save({
    action1OrgId: 'org-1', action1OrgName: 'Acme', destinationId: 'dest-1', destinationName: 'Acme Destination', ...overrides
  });
  const correlations = createDbCorrelationStore(harness.context, providerId);
  const watermarks = createDbSignalWatermarkStore(harness.context, providerId);
  await correlations.upsertEndpointCorrelation({ orgLinkId: String(mapping.id), endpointId: 'endpoint-1', signalType: 'OFFLINE', linkedTicketId: `ticket-${providerId}`, payloadHash: 'hash' });
  await correlations.upsertGroupedCorrelation({ orgLinkId: String(mapping.id), signalType: 'VULNERABILITY', issueKey: 'CVE-1', linkedTicketId: `group-${providerId}`, payloadHash: 'group-hash' });
  await watermarks.upsertWatermark({ orgLinkId: String(mapping.id), signalType: 'AUTOMATION_FAILED', watermarkValue: `watermark-${providerId}` });
  return { mapping, correlations, watermarks };
}

async function testMappingUsesOnlyTheActiveProviderAndRestoresAcrossActivation() {
  const harness = await makeHarness({ activeProviderId: 'provider-a' });
  try {
    const mappingA = await seedMapping(harness, 'provider-a');
    const mappingB = await seedMapping(harness, 'provider-b', { action1OrgId: 'org-b', action1OrgName: 'Beta', destinationId: 'dest-b', destinationName: 'Beta Destination' });
    const initial = await harness.mount();
    assert.match(initial.html, /Organization Mapping/);
    assert.match(initial.html, /Active ticketing system:[\s\S]*Provider A/);
    assert.doesNotMatch(initial.html, /Ticketing System/);
    assert.equal(initial.elements.some((element) => element.type === 'select' && /Provider A|Provider B/.test(textOf(element.props.children))), false, 'Mapping renders no provider selector');
    assert.match(initial.html, /provider-a destination row 1/);
    assert.match(initial.html, /Acme/);
    assert.doesNotMatch(initial.html, /Beta Destination/);
    assert.equal(harness.testFieldProps.at(-1).providerId, 'provider-a');
    const activeDestination = harness.testFieldProps.find((props) => props.providerId === 'provider-a' && props.row.action1OrgId === 'org-1');
    assert.equal(activeDestination.row.action1OrgId, 'org-1');
    assert.equal(activeDestination.options[0].id, 'dest-1');
    assert.equal(typeof activeDestination.onChange, 'function');

    activeDestination.onChange('dest-new', 'New destination');
    harness.state.activeProviderId = 'provider-b';
    const staleWrite = await harness.click('Save Changes');
    assert.match(staleWrite.html, /active ticketing system changed/i, 'stale A page receives a safe ownership rejection after B is activated');
    assert.equal((await createDbMappingStore(harness.context, 'provider-a').getById(mappingA.mapping.id)).destinationId, 'dest-1', 'stale page cannot change the old provider mapping');
    assert.equal((await createDbMappingStore(harness.context, 'provider-b').getById(mappingB.mapping.id)).destinationName, 'Beta Destination', 'stale page cannot change the new provider mapping');

    const switched = await harness.remount();
    assert.match(switched.html, /Active ticketing system:[\s\S]*Provider B/);
    assert.match(switched.html, /provider-b destination row 1/);
    assert.match(switched.html, /Beta Destination/);
    assert.doesNotMatch(switched.html, /provider-a destination row 1/);
    assert.equal(harness.testFieldProps.at(-1).providerId, 'provider-b');
    assert(harness.calls.some((call) => call.actionId === 'list-ticketing-org-destination-mappings' && call.payload.providerId === 'provider-b'));

    harness.state.activeProviderId = 'provider-a';
    const returned = await harness.remount();
    assert.match(returned.html, /Active ticketing system:[\s\S]*Provider A/);
    assert.match(returned.html, /provider-a destination row 1/);
    assert.doesNotMatch(returned.html, /Beta Destination/);
    assert.equal((await createDbMappingStore(harness.context, 'provider-a').getById(mappingA.mapping.id)).destinationName, 'Acme Destination');
    assert.equal((await createDbMappingStore(harness.context, 'provider-b').getById(mappingB.mapping.id)).destinationName, 'Beta Destination');
    assert.equal((await mappingA.correlations.getEndpointCorrelation(String(mappingA.mapping.id), 'endpoint-1', 'OFFLINE')).linkedTicketId, 'ticket-provider-a');
    assert.equal((await mappingB.correlations.getEndpointCorrelation(String(mappingB.mapping.id), 'endpoint-1', 'OFFLINE')).linkedTicketId, 'ticket-provider-b');
    assert.equal((await mappingA.correlations.getGroupedCorrelation(String(mappingA.mapping.id), 'VULNERABILITY', 'CVE-1')).linkedTicketId, 'group-provider-a');
    assert.equal((await mappingB.correlations.getGroupedCorrelation(String(mappingB.mapping.id), 'VULNERABILITY', 'CVE-1')).linkedTicketId, 'group-provider-b');
    assert.equal((await mappingA.watermarks.getWatermark(String(mappingA.mapping.id), 'AUTOMATION_FAILED')).watermarkValue, 'watermark-provider-a');
    assert.equal((await mappingB.watermarks.getWatermark(String(mappingB.mapping.id), 'AUTOMATION_FAILED')).watermarkValue, 'watermark-provider-b');
  } finally { await harness.close(); }
}

async function testM1OrganizationRowsPaginationAndDraftProjection() {
  const organizations = Array.from({ length: 501 }, (_, index) => ({ id: `org-${index + 1}`, name: `Organization ${index + 1}` }));
  const harness = await makeHarness({ action1Organizations: organizations });
  try {
    const seeded = await seedMapping(harness, 'provider-a', { action1OrgName: 'Organization 1' });
    const initial = await harness.mount();
    assert.equal(harness.filterTab('Mapped').props['aria-selected'], true, 'Mapped is the default filter');
    assert.equal(textOf(harness.filterTab('Mapped')).trim(), 'Mapped 1');
    assert.equal(textOf(harness.filterTab('Unmapped')).trim(), 'Unmapped 500');
    assert.equal(textOf(harness.filterTab('All')).trim(), 'All 501');
    assert.equal(harness.button('Save Changes').props.disabled, true, 'Save Changes is disabled before edits');
    await harness.filterTab('All').props.onClick();
    await harness.settle();
    const allRows = harness.view();
    assert.match(initial.html, /Search organizations/);
    assert.match(allRows.html, /Showing 1–10 of 501/);
    assert.equal(allRows.elements.filter((element) => element.type === 'tr').length, 11, 'renders only 10 body rows plus one header row');
    assert(allRows.elements.some((element) => element.type === 'button' && textOf(element).includes('Auto Match') && !element.props.disabled), 'Auto Match is available after M3');

    const destinationSearch = initial.elements.find((element) => element.type === 'input' && element.props.type === 'search');
    await harness.change(destinationSearch, '  acme   destination ');
    assert.match(harness.view().html, /Organization 1/);
    assert.match(harness.view().html, /Showing 1–1 of 1/, 'search also matches the selected destination label');
    const clearDestinationSearch = harness.view().elements.find((element) => element.type === 'input' && element.props.type === 'search');
    await harness.change(clearDestinationSearch, '');

    await harness.click('Next');
    assert.match(harness.view().html, /Showing 11–20 of 501/);
    await harness.click('Next');
    assert.match(harness.view().html, /Showing 21–30 of 501/);
    const lastPage = await (async () => {
      let rendered;
      for (let index = 3; index < 51; index += 1) rendered = await harness.click('Next');
      return rendered || harness.view();
    })();
    assert.match(lastPage.html, /Showing 501–501 of 501/);
    assert.match(lastPage.html, /Organization 501/);

    const sourceSearch = lastPage.elements.find((element) => element.type === 'input' && element.props.type === 'search');
    assert(sourceSearch, 'organization search is a rendered control');
    await harness.change(sourceSearch, '  organization   501 ');
    const searched = harness.view();
    assert.match(searched.html, /Showing 1–1 of 1/);
    assert.match(searched.html, /Organization 501/);

    await harness.filterTab('Unmapped').props.onClick();
    await harness.settle();
    assert.match(harness.view().html, /Organization 501/);
    assert.doesNotMatch(harness.view().html, /Acme Destination/);

    const destinationProps = harness.testFieldProps.find((props) => props.row.action1OrgId === 'org-501');
    assert(destinationProps, 'an unmapped organization row has a direct destination selector');
    destinationProps.onChange('dest-new', 'Organization 501 Destination');
    const reactiveCounts = harness.view();
    assert.equal(textOf(harness.filterTab('Mapped')).trim(), 'Mapped 2', 'mapped count reacts to an unsaved assignment');
    assert.equal(textOf(harness.filterTab('Unmapped')).trim(), 'Unmapped 499', 'unmapped count reacts to an unsaved assignment');
    assert.equal(harness.button('Save Changes').props.disabled, false, 'Save Changes enables when a draft differs');
    assert.doesNotMatch(harness.view().html, /Organization 501/, 'a completed draft moves from Unmapped to Mapped without losing its state');
    await harness.filterTab('Mapped').props.onClick();
    await harness.settle();
    assert(harness.view().html.includes('New Destination'), 'direct unmapped selection uses its discovered label in the draft projection');
    assert.equal(harness.calls.filter((call) => call.actionId === 'save-ticketing-org-destination-mapping').length, 0, 'draft selection does not auto-save');

    await harness.click('+ Add Mapping');
    assert(harness.view().html.includes('Add Mapping'), 'blank-row action remains available in the toolbar');
    assert.match(harness.view().html, /Incomplete draft row/, 'new blank draft rows remain visible and identifiable before selection');
    assert(harness.view().elements.some((element) => element.type === 'input' && element.props.role === 'combobox' && /^Action1 Organization row/.test(element.props['aria-label'] || '')), 'blank row exposes a searchable Action1 selector');
    assert(harness.view().elements.some((element) => element.type === 'button' && /destination row/i.test(element.props['aria-label'] || '')), 'blank row exposes a destination selector');

    const blankSource = harness.view().elements.find((element) => element.type === 'input' && element.props.role === 'combobox' && /^Action1 Organization row/.test(element.props['aria-label'] || ''));
    await harness.change(blankSource, 'Organization 2');
    const organizationOption = harness.view().elements.find((element) => element.props.role === 'option' && textOf(element).trim() === 'Organization 2');
    await organizationOption.props.onClick();
    const updatedSearch = harness.view().elements.find((element) => element.type === 'input' && element.props.type === 'search');
    await harness.change(updatedSearch, 'Organization 2');
    assert.match(harness.view().html, /Incomplete mapping/, 'a partially completed organization row remains visible with its validation state');
    const incompleteRow = harness.view().elements.find((element) => element.type === 'tr' && element.props['data-mapping-row'] === 'blank-draft');
    assert.equal(incompleteRow.props.children[0].props.style.verticalAlign, 'top', 'incomplete draft organization cell aligns from the top');
    assert.equal(incompleteRow.props.children[1].props.style.verticalAlign, 'top', 'incomplete draft destination cell aligns from the same top edge');
    const organizationTwoDestination = harness.testFieldProps.filter((props) => props.row.action1OrgId === 'org-2').at(-1);
    organizationTwoDestination.onChange('dest-6', 'Sixth Destination');
    const resetSearch = harness.view().elements.find((element) => element.type === 'input' && element.props.type === 'search');
    await harness.change(resetSearch, '');

    const firstSavedRowRemove = harness.view().elements.find((element) => element.type === 'button' && element.props['data-map-remove'] === 1);
    await firstSavedRowRemove.props.onClick();
    await harness.settle();
    await harness.filterTab('Unmapped').props.onClick();
    await harness.settle();
    const searchForRemovedOrganization = harness.view().elements.find((element) => element.type === 'input' && element.props.type === 'search');
    await harness.change(searchForRemovedOrganization, 'Organization 1');
    assert.match(harness.view().html, /Organization 1/);
    assert.match(harness.view().html, /Select customer/);

    const save = harness.button('Save Changes');
    await save.props.onClick();
    await harness.settle();
    assert.equal((await createDbMappingStore(harness.context, 'provider-a').getByAction1OrgId('org-501')).destinationId, 'dest-new', 'Save persists a directly selected unmapped organization using ordinary mapping storage');
    assert.equal((await createDbMappingStore(harness.context, 'provider-a').getByAction1OrgId('org-2')).destinationId, 'dest-6', 'Save includes an addition created through the blank row even after search/navigation');
    assert.equal(await createDbMappingStore(harness.context, 'provider-a').getById(seeded.mapping.id), null, 'Save includes the off-page saved mapping deletion');
    assert.match(harness.view().html, /Changes saved/, 'success appears only after persistence and authoritative reload');
    assert.equal(harness.button('Save Changes').props.disabled, true, 'successful persistence clears dirty state');
  } finally { await harness.close(); }
}

async function testM2SearchableAction1SelectorAndDestinationPagination() {
  const allDestinations = Array.from({ length: 1105 }, (_, index) => ({ id: `customer-${index + 1}`, label: `Customer ${index + 1}` }));
  const harness = await makeHarness({
    action1Organizations: [{ id: 'org-a', name: 'Acme Corporation' }, { id: 'org-b', name: 'Contoso' }, { id: 'org-c', name: 'Other' }],
    destinationOptions: allDestinations,
    discovery: {
      'provider-a': (input) => {
        const query = input.query || '';
        const matches = allDestinations.filter((option) => option.label.toLowerCase().includes(query.toLowerCase()));
        const offset = input.continuationToken ? Number(input.continuationToken.replace('offset:', '')) : 0;
        const options = matches.slice(offset, offset + input.pageSize);
        const nextOffset = offset + options.length;
        const hasMore = nextOffset < matches.length;
        return { options, hasMore, nextPageToken: hasMore ? `offset:${nextOffset}` : null, complete: !hasMore, searchSupported: true, paginationSupported: true };
      }
    }
  });
  try {
    const initial = await harness.mount();
    await harness.filterTab('All').props.onClick();
    await harness.settle();
    harness.view();
    assert.equal(harness.calls.find((call) => call.actionId === 'discover-ticketing-mapping-options').payload.pageSize, 50, 'the UI requests a bounded initial page of 50');
    assert.equal(harness.testFieldProps.at(-1).options.filter((option) => option.id.startsWith('customer-')).length, 50);

    await harness.click('+ Add Mapping');
    let source = harness.view().elements.filter((element) => element.type === 'input' && element.props.role === 'combobox').at(-1);
    await harness.change(source, '  acme   corp ');
    let filteredOptions = harness.view().elements.filter((element) => element.props.role === 'option' && textOf(element).trim());
    assert.deepEqual(filteredOptions.map((element) => textOf(element).trim()), ['Acme Corporation'], 'the Action1 selector searches locally and tolerates case and repeated whitespace');
    source = harness.view().elements.filter((element) => element.type === 'input' && element.props.role === 'combobox').at(-1);
    await source.props.onKeyDown({ key: 'ArrowDown', preventDefault() {} });
    source = harness.view().elements.filter((element) => element.type === 'input' && element.props.role === 'combobox').at(-1);
    await source.props.onKeyDown({ key: 'Enter', preventDefault() {} });
    assert.match(harness.view().html, /Acme Corporation/, 'keyboard selection retains the selected source label in the draft row');
    await harness.click('+ Add Mapping');
    source = harness.view().elements.find((element) => element.type === 'input' && element.props.role === 'combobox');
    await harness.change(source, 'Acme');
    assert.equal(harness.view().elements.filter((element) => element.props.role === 'option' && textOf(element).trim() === 'Acme Corporation').length, 0, 'an Action1 organization already selected in another draft row is unavailable');

    const trigger = harness.view().elements.find((element) => element.type === 'button' && element.props['aria-label'] === 'provider-a destination row 1');
    await trigger.props.onClick();
    let customerSearch = harness.view().elements.find((element) => element.type === 'input' && element.props['aria-label'] === 'provider-a customer search');
    await harness.change(customerSearch, 'Customer 1001');
    let result = harness.view();
    assert(result.elements.some((element) => element.props.role === 'option' && textOf(element).trim() === 'Customer 1001'), 'server-side search reaches a customer beyond the initial 50 and first 500');
    assert.equal(harness.calls.filter((call) => call.actionId === 'discover-ticketing-mapping-options').at(-1).payload.query, 'Customer 1001');
    await result.elements.find((element) => element.props.role === 'option' && textOf(element).trim() === 'Customer 1001').props.onClick();
    assert.match(harness.view().html, /Customer 1001/, 'the chosen customer is shown as the draft value');

    await harness.view().elements.find((element) => element.type === 'button' && element.props['aria-label'] === 'provider-a destination row 1').props.onClick();
    customerSearch = harness.view().elements.find((element) => element.type === 'input' && element.props['aria-label'] === 'provider-a customer search');
    await harness.change(customerSearch, '');
    harness.view();
    assert.equal(harness.testFieldProps.find((props) => props.row.destinationId === 'customer-1001')?.selectedOption?.id, 'customer-1001', 'the selected customer remains available when it is outside the active result page');
    for (let page = 0; page < 11; page += 1) {
      const loadMore = harness.view().elements.find((element) => element.type === 'button' && textOf(element).trim() === 'Load More');
      assert(loadMore, `Load More is available for page ${page + 1}`);
      await loadMore.props.onClick();
      await harness.settle();
    }
    harness.view();
    const latestFieldProps = harness.testFieldProps.at(-1);
    const loadedIds = latestFieldProps.options.map((option) => option.id);
    assert(loadedIds.includes('customer-600'), 'Load More traverses beyond the first 500 destination records');
    assert.equal(new Set(loadedIds).size, loadedIds.length, 'loaded destination options remain deduplicated by stable ID');
    assert(loadedFieldComplete(harness), 'the final explicit page state remains available to the selector');
    assert(harness.calls.filter((call) => call.actionId === 'discover-ticketing-mapping-options').every((call) => call.payload.pageSize === 50), 'every UI discovery request stays bounded');
    assert.equal(harness.calls.some((call) => call.actionId === 'save-ticketing-org-destination-mapping'), false, 'search and page loading remain read-only');

    const emptySearch = harness.testFieldProps.at(-1).onSearch;
    await emptySearch('not in directory');
    const emptyView = harness.view();
    assert.match(emptyView.html, /No customers found/);
    assert.doesNotMatch(emptyView.html, /Load More/);
  } finally { await harness.close(); }
}

async function testSaveFailureRetainsDraftAndDoesNotClaimSuccess() {
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const scheduledTimers = [];
  globalThis.setTimeout = (callback, delay) => { scheduledTimers.push({ callback, delay }); return scheduledTimers.length; };
  globalThis.clearTimeout = () => {};
  const harness = await makeHarness({ failAction: 'save-ticketing-org-destination-mapping', destinationOptions: [{ id: 'dest-1', label: 'Refreshed Acme Destination' }] });
  try {
    const { mapping } = await seedMapping(harness);
    await harness.mount();
    assert.equal(harness.button('Save Changes').props.disabled, false, 'a refreshed discovered label is recognized as an update');
    await harness.click('Save Changes');
    const view = harness.view();
    assert.match(view.html, /Synthetic save failure/);
    assert.equal(scheduledTimers.length, 0, 'failure feedback does not schedule automatic dismissal');
    assert.doesNotMatch(view.html, /Changes saved/, 'failed persistence never shows success');
    assert.match(view.html, /Unsaved changes/, 'failed persistence retains dirty state');
    assert.equal(harness.button('Save Changes').props.disabled, false, 'failed persistence leaves retry enabled');
    assert.equal((await createDbMappingStore(harness.context, 'provider-a').getById(mapping.id)).destinationName, 'Acme Destination', 'failed persistence does not change the saved mapping');
  } finally {
    await harness.close();
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
}

function loadedFieldComplete(harness) {
  return harness.testFieldProps.at(-1)?.complete === false || harness.testFieldProps.at(-1)?.hasMore === true;
}

async function testM2OutOfOrderDestinationSearchIsIgnored() {
  let resolveAcme;
  let resolveContoso;
  const acmePage = new Promise((resolve) => { resolveAcme = resolve; });
  const contosoPage = new Promise((resolve) => { resolveContoso = resolve; });
  const harness = await makeHarness({ discovery: {
    'provider-a': (input) => input.query === 'Acme' ? acmePage : input.query === 'Contoso' ? contosoPage : [{ id: 'initial', label: 'Initial Customer' }]
  } });
  try {
    await harness.mount();
    await harness.filterTab('All').props.onClick();
    harness.view();
    await harness.view().elements.find((element) => element.type === 'button' && element.props['aria-label'] === 'provider-a destination row 1').props.onClick();
    const props = harness.testFieldProps.find((item) => item.row.action1OrgId === 'org-1');
    const acmeRequest = props.onSearch('Acme');
    const contosoRequest = props.onSearch('Contoso');
    await Promise.resolve();
    assert.match(harness.view().html, /Loading customers/, 'destination searching displays an in-progress state');
    resolveContoso({ options: [{ id: 'contoso', label: 'Contoso Customer' }], hasMore: false, nextPageToken: null, complete: true, searchSupported: true, paginationSupported: true });
    await contosoRequest;
    harness.view();
    resolveAcme({ options: [{ id: 'acme', label: 'Acme Customer' }], hasMore: false, nextPageToken: null, complete: true, searchSupported: true, paginationSupported: true });
    await acmeRequest;
    await harness.settle();
    const current = harness.view();
    assert.match(current.html, /Contoso Customer/);
    assert.doesNotMatch(current.html, /Acme Customer/, 'an older search response cannot replace the current query results');
    assert.equal(harness.testFieldProps.filter((item) => item.row.action1OrgId === 'org-1').at(-1).searchQuery, 'Contoso');
  } finally {
    resolveAcme?.({ options: [], hasMore: false, nextPageToken: null, complete: true, searchSupported: true, paginationSupported: true });
    resolveContoso?.({ options: [], hasMore: false, nextPageToken: null, complete: true, searchSupported: true, paginationSupported: true });
    await harness.close();
  }
}

async function testM2UnsupportedDirectoryCapabilitiesStayExplicit() {
  const harness = await makeHarness({ discovery: {
    'provider-a': (input) => ({ options: [{ id: 'limited-1', label: `Limited ${input.query || 'Customer'}` }], hasMore: false, nextPageToken: null, complete: false, searchSupported: false, paginationSupported: false })
  } });
  try {
    await harness.mount();
    await harness.filterTab('All').props.onClick();
    harness.view();
    const destinationTrigger = harness.view().elements.find((element) => element.type === 'button' && element.props['aria-label'] === 'provider-a destination row 1');
    await destinationTrigger.props.onClick();
    const search = harness.view().elements.find((element) => element.type === 'input' && element.props['aria-label'] === 'provider-a customer search');
    await harness.change(search, 'Query Across Directory');
    const view = harness.view();
    assert.match(view.html, /Full-directory search is unavailable/);
    assert.match(view.html, /could not confirm the full customer directory/);
    assert.doesNotMatch(view.html, /Load More/);
    assert.equal(harness.calls.filter((call) => call.actionId === 'discover-ticketing-mapping-options').at(-1).payload.query, 'Query Across Directory', 'the query is sent to the provider rather than filtered against loaded browser options');
    assert.equal(harness.calls.some((call) => call.actionId === 'save-ticketing-org-destination-mapping'), false);
  } finally { await harness.close(); }
}

async function testM3PreviewSelectionCancelAndApplyPreserveOtherDrafts() {
  const harness = await makeHarness({
    action1Organizations: [{ id: 'org-acme', name: 'Acme' }, { id: 'org-contoso', name: 'Contoso' }, { id: 'org-blank', name: 'Unmatched' }],
    destinationOptions: [{ id: 'dest-acme', label: ' acme ' }, { id: 'dest-contoso', label: 'Contoso' }]
  });
  try {
    await harness.mount();
    await harness.click('+ Add Mapping');
    const unrelatedDraft = harness.view().elements.filter((element) => element.type === 'input' && element.props.role === 'combobox').at(-1);
    await harness.change(unrelatedDraft, 'No organization selected');
    await harness.click('Auto Match');
    let view = harness.view();
    assert.match(view.html, /Auto match organizations/);
    assert.match(view.html, /3 Action1 organizations/);
    assert.doesNotMatch(view.html, /loaded .*companies/);
    const autoMatchDialog = view.elements.find((element) => element.type === 'section' && element.props.role === 'dialog');
    assert.equal(textOf(autoMatchDialog.props.children).includes('3 Action1 organizations'), true);
    assert.equal(textOf(view.elements.find((element) => element.type === 'p' && textOf(element).includes('Action1 organizations') && textOf(element).startsWith('3 '))), '3 Action1 organizations');
    const previewCall = harness.calls.find((call) => call.actionId === 'preview-ticketing-mapping-auto-match');
    assert.equal(previewCall.payload.payload.providerId, 'provider-a', 'Preview preserves provider scope inside the Marketplace payload');
    assert.equal(Array.isArray(previewCall.payload.payload.draftRows), true, 'Preview sends draft rows inside the Marketplace payload');
    assert.match(view.html, /Exact matches[\s\S]*2/);
    assert.match(view.html, /Unmatched[\s\S]*1/);
    assert.match(view.html, /Ambiguous[\s\S]*0/);
    assert.match(view.html, /aria-modal="true"/);
    assert.equal(view.elements.some((element) => element.type === 'button' && element.props['aria-label'] === 'Close Auto Match preview'), false, 'Auto Match has no separate close icon button');
    assert.equal(view.elements.some((element) => element.type === 'button' && textOf(element).trim() === '×'), false, 'Auto Match does not render a replacement close control');
    const exactTab = view.elements.find((element) => element.type === 'button' && textOf(element).includes('Exact matches'));
    await exactTab.props.onClick();
    const checks = harness.view().elements.filter((element) => element.type === 'input' && element.props.type === 'checkbox' && element.props['data-auto-match-source']);
    assert.equal(checks.length, 2);
    assert(checks.every((element) => element.props.checked), 'eligible exact matches are selected by default');
    await checks[0].props.onChange({ target: { checked: false } });
    view = harness.view();
    assert.match(view.html, /Apply Matches \(1\)/, 'the action count follows individual deselection');
    await harness.button('Cancel').props.onClick();
    await harness.settle();
    assert.doesNotMatch(harness.view().html, /Auto match organizations/);
    assert.equal(harness.calls.some((call) => call.actionId === 'save-ticketing-org-destination-mapping'), false, 'Cancel makes no Mapping writes');
    assert.equal(harness.tables.get('action1_ticketing_org_client_mappings')?.length || 0, 0);

    await harness.click('Auto Match');
    const dialog = harness.view().elements.find((element) => element.type === 'section' && element.props.role === 'dialog');
    await dialog.props.onKeyDown({ key: 'Escape', preventDefault() {} });
    await harness.settle();
    assert.doesNotMatch(harness.view().html, /Auto match organizations/, 'Escape continues to close the dialog without applying');
    assert.equal(harness.tables.get('action1_ticketing_org_client_mappings')?.length || 0, 0);

    await harness.click('Auto Match');
    view = harness.view();
    const exactChecks = view.elements.filter((element) => element.type === 'input' && element.props.type === 'checkbox' && element.props['data-auto-match-source']);
    const applyButton = harness.view().elements.find((element) => element.type === 'button' && textOf(element).trim() === 'Apply Matches (2)');
    assert(applyButton, 'reopening Preview performs a fresh read-only assessment and selects exact matches');
    await exactChecks[1].props.onChange({ target: { checked: false } });
    await harness.button('Apply Matches (1)').props.onClick();
    await harness.settle();
    const applyCall = harness.calls.find((call) => call.actionId === 'apply-ticketing-mapping-auto-match');
    assert.equal(applyCall.payload.payload.providerId, 'provider-a', 'Apply preserves the active provider in the Marketplace payload');
    assert.equal(applyCall.payload.payload.matches.length, 1, 'Apply sends the selected single candidate in the payload');
    view = harness.view();
    assert.match(view.html, /1 mappings added/);
    assert.doesNotMatch(view.html, /Auto match organizations/);
    const saved = await createDbMappingStore(harness.context, 'provider-a').list();
    assert.equal(saved.length, 1);
    assert.equal(saved[0].action1OrgId, 'org-acme');
    assert.match(view.html, /Incomplete draft row/, 'unrelated Add Mapping draft work survives authoritative reload after Apply');
    assert.equal(harness.calls.some((call) => call.actionId === 'save-ticketing-org-destination-mapping'), false, 'Apply uses its dedicated server action and never calls manual CRUD saves');
  } finally { await harness.close(); }
}

async function testConnectWiseAvailableCompanyCountTracksLoadedEligibility() {
  const firstPage = [
    { id: 'eligible-one', label: 'Eligible One', metadata: { eligible: true, eligibilityKnown: true } },
    { id: 'blocked', label: 'Blocked', metadata: { eligible: false, eligibilityKnown: true } },
    { id: 'unknown', label: 'Unknown', metadata: { eligible: false, eligibilityKnown: false } }
  ];
  const harness = await makeHarness({
    action1Organizations: [{ id: 'org-one', name: 'One' }],
    discovery: {
      'provider-a': (input) => input.continuationToken
        ? { options: [{ id: 'eligible-two', label: 'Eligible Two', metadata: { eligible: true, eligibilityKnown: true } }, { id: 'unknown-two', label: 'Unknown Two', metadata: { eligible: false, eligibilityKnown: false } }], hasMore: false, nextPageToken: null, complete: false, searchSupported: true, paginationSupported: true }
        : { options: firstPage, hasMore: true, nextPageToken: 'offset:next', complete: false, searchSupported: true, paginationSupported: true }
    }
  });
  try {
    await harness.mount();
    assert.match(harness.view().html, /<strong>1<\/strong> available companies/);
    assert.doesNotMatch(harness.view().html, /<strong>3<\/strong> available companies/);
    assert.doesNotMatch(harness.view().html, /companies loaded/);
    await harness.click('+ Add Mapping');
    await harness.testFieldProps.at(-1).onLoadMore();
    await harness.settle();
    assert.match(harness.view().html, /<strong>2<\/strong> available companies/, 'the count recalculates after another destination page loads');
  } finally { await harness.close(); }
}

async function testM3ApplyMultipleMatchesUsesMarketplacePayloadAndPersistsAll() {
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const timers = new Map();
  let nextTimerId = 1;
  globalThis.setTimeout = (callback, delay) => {
    const id = nextTimerId++;
    timers.set(id, { callback, delay, cleared: false });
    return id;
  };
  globalThis.clearTimeout = (id) => { if (timers.has(id)) timers.get(id).cleared = true; };
  const harness = await makeHarness({
    action1Organizations: [{ id: 'org-one', name: 'One' }, { id: 'org-two', name: 'Two' }],
    destinationOptions: [{ id: 'dest-one', label: 'One' }, { id: 'dest-two', label: 'Two' }]
  });
  try {
    await harness.mount();
    await harness.click('Auto Match');
    const previewCall = harness.calls.find((call) => call.actionId === 'preview-ticketing-mapping-auto-match');
    assert.equal(previewCall.payload.payload.providerId, 'provider-a');
    assert.deepEqual(previewCall.payload.payload.draftRows, []);
    await harness.button('Apply Matches (2)').props.onClick();
    await harness.settle();
    const applyCall = harness.calls.find((call) => call.actionId === 'apply-ticketing-mapping-auto-match');
    assert.equal(applyCall.payload.payload.providerId, 'provider-a');
    assert.equal(applyCall.payload.payload.matches.length, 2);
    const saved = await createDbMappingStore(harness.context, 'provider-a').list();
    assert.deepEqual(saved.map((row) => row.action1OrgId).sort(), ['org-one', 'org-two']);
    let view = harness.view();
    assert.match(view.html, /2 mappings added/);
    assert.equal(view.elements.filter((element) => element.props?.['data-mapping-success']).length, 1, 'Auto Match shows one shared success message');
    const firstTimer = nextTimerId - 1;
    assert.equal(timers.get(firstTimer).delay, 5000, 'Auto Match success expires after five seconds');

    const organizationOne = harness.testFieldProps.find((props) => props.row.action1OrgId === 'org-one');
    organizationOne.onChange('dest-one', 'One renamed');
    await harness.click('Save Changes');
    view = harness.view();
    assert.match(view.html, /Changes saved/);
    assert.doesNotMatch(view.html, /2 mappings added/, 'manual Save replaces prior Auto Match success');
    assert.equal(view.elements.filter((element) => element.props?.['data-mapping-success']).length, 1, 'only one success status remains visible');
    const secondTimer = nextTimerId - 1;
    assert.notEqual(firstTimer, secondTimer);
    assert.equal(timers.get(firstTimer).cleared, true, 'new success clears the prior timer');
    assert.equal(timers.get(secondTimer).delay, 5000, 'manual Save success expires after five seconds');

    harness.testFieldProps.filter((props) => props.row.action1OrgId === 'org-one').at(-1).onChange('dest-one', 'One renamed again');
    await harness.click('Save Changes');
    const thirdTimer = nextTimerId - 1;
    assert.equal(timers.get(secondTimer).cleared, true, 'repeated success replaces the pending timer');
    timers.get(secondTimer).callback();
    assert.match(harness.view().html, /Changes saved/, 'a stale timer cannot clear a newer success with the same message');
    timers.get(thirdTimer).callback();
    assert.doesNotMatch(harness.view().html, /Changes saved/, 'success automatically dismisses after five seconds');
    harness.testFieldProps.filter((props) => props.row.action1OrgId === 'org-one').at(-1).onChange('dest-one', 'One renamed once more');
    await harness.click('Save Changes');
    const activeTimer = nextTimerId - 1;
    harness.unmount();
    assert.equal(timers.get(activeTimer).cleared, true, 'unmount clears the active success timer');
    await harness.close();
  } finally {
    await harness.close();
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
}

async function testM3IncompletePreviewAndProviderDriftDisableWrites() {
  const harness = await makeHarness({
    action1Organizations: [{ id: 'org-one', name: 'One' }],
    destinationOptions: [{ id: 'dest-one', label: 'One' }],
    discovery: { 'provider-a': () => ({ options: [{ id: 'dest-one', label: 'One' }], hasMore: false, nextPageToken: null, complete: false, searchSupported: true, paginationSupported: false }) }
  });
  try {
    await harness.mount();
    await harness.click('Auto Match');
    let view = harness.view();
    assert.match(view.html, /incomplete/i);
    const apply = view.elements.find((element) => element.type === 'button' && /Apply Matches/.test(textOf(element)));
    assert(apply.props.disabled, 'incomplete discovery disables Apply');
    await harness.button('Cancel').props.onClick();
    await harness.settle();

    harness.state.discovery = {};
    await harness.click('Auto Match');
    view = harness.view();
    harness.state.activeProviderId = 'provider-b';
    await harness.button('Apply Matches (1)').props.onClick();
    await harness.settle();
    assert.match(harness.view().html, /active ticketing system changed/i);
    assert.equal(harness.tables.get('action1_ticketing_org_client_mappings')?.length || 0, 0, 'provider drift between Preview and Apply writes no mappings');
  } finally { await harness.close(); }
}

async function testLabelOnlyRenameRefreshAndSixthMappingPreserveTracking() {
  const harness = await makeHarness({
    action1Organizations: Array.from({ length: 6 }, (_, index) => ({ id: `org-${index + 1}`, name: `Organization ${index + 1}` })),
    destinationOptions: Array.from({ length: 6 }, (_, index) => ({ id: `dest-${index + 1}`, label: index === 2 ? 'Renamed destination' : `Destination ${index + 1}` }))
  });
  try {
    const store = createDbMappingStore(harness.context, 'provider-a');
    const rows = [];
    for (let index = 0; index < 5; index += 1) rows.push(await store.save({ action1OrgId: `org-${index + 1}`, action1OrgName: `Organization ${index + 1}`, destinationId: `dest-${index + 1}`, destinationName: `Destination ${index + 1}` }));
    const trackedRow = rows[2];
    const correlations = createDbCorrelationStore(harness.context, 'provider-a');
    const watermarks = createDbSignalWatermarkStore(harness.context, 'provider-a');
    await correlations.upsertEndpointCorrelation({ orgLinkId: String(trackedRow.id), endpointId: 'endpoint-1', signalType: 'OFFLINE', linkedTicketId: 'ticket-stable', payloadHash: 'hash' });
    await correlations.upsertGroupedCorrelation({ orgLinkId: String(trackedRow.id), signalType: 'VULNERABILITY', issueKey: 'CVE-1', linkedTicketId: 'group-stable', payloadHash: 'group-hash' });
    await watermarks.upsertWatermark({ orgLinkId: String(trackedRow.id), signalType: 'AUTOMATION_FAILED', watermarkValue: 'checkpoint-stable' });

    await harness.mount();
    await harness.click('Refresh Discovery');
    assert.equal(harness.calls.filter((call) => call.actionId === 'save-ticketing-org-destination-mapping').length, 0, 'Refresh Discovery alone is read-only');
    await harness.click('+ Add Mapping');
    const sourceSelector = harness.view().elements.find((element) => element.type === 'input' && element.props.role === 'combobox' && element.props['aria-label'] === 'Action1 Organization row 1');
    await harness.change(sourceSelector, 'Organization 6');
    await harness.view().elements.find((element) => element.props.role === 'option' && textOf(element).trim() === 'Organization 6').props.onClick();
    await harness.view().elements.find((element) => element.type === 'button' && element.props['aria-label'] === 'provider-a destination row 1').props.onClick();
    await harness.view().elements.find((element) => element.props.role === 'option' && textOf(element).trim() === 'Destination 6').props.onClick();
    await harness.click('Save Changes');

    const saved = await store.list();
    assert.equal(saved.length, 6);
    assert.deepEqual(saved.slice(0, 5).map((row) => row.id), rows.map((row) => row.id), 'all five relationship IDs remain stable');
    assert.equal(saved[2].action1OrgName, 'Organization 3');
    assert.equal(saved[2].destinationName, 'Renamed destination');
    const writes = harness.calls.filter((call) => call.actionId === 'save-ticketing-org-destination-mapping');
    assert.deepEqual(writes.map((call) => call.payload.payload.id ?? null), [null, trackedRow.id], 'Save inserts the top draft and updates the renamed relationship under its ID');
    assert.equal(await correlations.getEndpointCorrelation(String(trackedRow.id), 'endpoint-1', 'OFFLINE').then((row) => row.linkedTicketId), 'ticket-stable');
    assert.equal(await correlations.getGroupedCorrelation(String(trackedRow.id), 'VULNERABILITY', 'CVE-1').then((row) => row.linkedTicketId), 'group-stable');
    assert.equal(await watermarks.getWatermark(String(trackedRow.id), 'AUTOMATION_FAILED').then((row) => row.watermarkValue), 'checkpoint-stable');
  } finally { await harness.close(); }
}

async function testAction1RenameAndBothLabelChangesThroughUi() {
  const harness = await makeHarness({
    action1Organizations: [{ id: 'org-1', name: 'Acme renamed' }],
    destinationOptions: [{ id: 'dest-1', label: 'Destination renamed' }]
  });
  try {
    const seeded = await seedMapping(harness);
    await harness.mount();
    await harness.click('Refresh Discovery');
    await harness.click('Save Changes');
    const current = await createDbMappingStore(harness.context, 'provider-a').getById(seeded.mapping.id);
    assert.equal(current.id, seeded.mapping.id);
    assert.equal(current.action1OrgName, 'Acme renamed');
    assert.equal(current.destinationName, 'Destination renamed');
    assert.equal((await seeded.correlations.getEndpointCorrelation(String(current.id), 'endpoint-1', 'OFFLINE')).linkedTicketId, 'ticket-provider-a');
    assert.equal((await seeded.correlations.getGroupedCorrelation(String(current.id), 'VULNERABILITY', 'CVE-1')).linkedTicketId, 'group-provider-a');
    assert.equal((await seeded.watermarks.getWatermark(String(current.id), 'AUTOMATION_FAILED')).watermarkValue, 'watermark-provider-a');
    const writes = harness.calls.filter((call) => call.actionId === 'save-ticketing-org-destination-mapping');
    assert.deepEqual(writes.map((call) => call.payload.payload.id), [seeded.mapping.id], 'source and destination label changes update the same relationship');
  } finally { await harness.close(); }
}

async function testRelationshipChangesUseRemoveCreateWithoutTrackingTransfer() {
  for (const changedSide of ['destination', 'action1']) {
    const harness = await makeHarness();
    try {
      const seeded = await seedMapping(harness);
      harness.state.destinationOptions = [{ id: 'dest-new', label: 'Replacement destination' }];
      await harness.mount();
      if (changedSide === 'destination') {
        await harness.view().elements.find((element) => element.type === 'button' && element.props['aria-label'] === 'provider-a destination row 1').props.onClick();
        await harness.view().elements.find((element) => element.props.role === 'option' && textOf(element).trim() === 'Replacement destination').props.onClick();
      } else {
        const remove = harness.view().elements.find((element) => element.type === 'button' && element.props['data-map-remove'] !== undefined);
        await remove.props.onClick();
        await harness.settle();
        await harness.click('+ Add Mapping');
        const blankSource = harness.view().elements.find((element) => element.type === 'input' && element.props.role === 'combobox' && /^Action1 Organization row/.test(element.props['aria-label'] || ''));
        await harness.change(blankSource, 'Beta');
        await harness.view().elements.find((element) => element.props.role === 'option' && textOf(element).trim() === 'Beta').props.onClick();
        harness.view();
        const replacementDestination = harness.testFieldProps.find((props) => props.row.action1OrgId === 'org-2');
        replacementDestination.onChange('dest-new', 'Replacement destination');
      }
      await harness.click('Save Changes');
      const actions = harness.calls.filter((call) => ['delete-ticketing-org-destination-mapping', 'save-ticketing-org-destination-mapping'].includes(call.actionId));
      assert.deepEqual(actions.map((call) => call.actionId), ['delete-ticketing-org-destination-mapping', 'save-ticketing-org-destination-mapping']);
      assert.equal(actions[0].payload.payload.id, seeded.mapping.id);
      assert.equal(actions[1].payload.payload.id, undefined, 'replacement insert has no old row ID');
      const currentRows = await createDbMappingStore(harness.context, 'provider-a').list();
      assert.equal(currentRows.length, 1);
      assert.notEqual(currentRows[0].id, seeded.mapping.id);
      assert.equal(await seeded.correlations.getEndpointCorrelation(String(currentRows[0].id), 'endpoint-1', 'OFFLINE'), null);
      assert.equal(await seeded.correlations.getGroupedCorrelation(String(currentRows[0].id), 'VULNERABILITY', 'CVE-1'), null);
      assert.equal(await seeded.watermarks.getWatermark(String(currentRows[0].id), 'AUTOMATION_FAILED'), null);
      assert.equal((await seeded.correlations.getEndpointCorrelation(String(seeded.mapping.id), 'endpoint-1', 'OFFLINE')).linkedTicketId, 'ticket-provider-a');
      assert.equal((await seeded.correlations.getGroupedCorrelation(String(seeded.mapping.id), 'VULNERABILITY', 'CVE-1')).linkedTicketId, 'group-provider-a');
      assert.equal((await seeded.watermarks.getWatermark(String(seeded.mapping.id), 'AUTOMATION_FAILED')).watermarkValue, 'watermark-provider-a');
    } finally { await harness.close(); }
  }
}

async function testDiscoveryFailureRetainsSavedSelectionAndStaleProviderResponseIsIgnored() {
  {
    const harness = await makeHarness({ discovery: { 'provider-a': new Error('Synthetic discovery unavailable.') } });
    try {
      const seeded = await seedMapping(harness);
      const loaded = await harness.mount();
      assert.match(loaded.html, /could not complete this operation/i, 'provider failures are shown through the bounded safe error message');
      const destination = harness.view().elements.find((element) => element.type === 'button' && element.props['aria-label'] === 'provider-a destination row 1');
      assert.match(renderToStaticMarkup(destination), /Acme Destination/);
      await destination.props.onClick();
      assert(harness.view().elements.some((element) => element.type === 'div' && element.props.role === 'alert'), 'the destination panel exposes a clear failure state while retaining the selected value');
      assert.equal(seeded.mapping.destinationName, 'Acme Destination');
    } finally { await harness.close(); }
  }

  {
    let releaseOldDiscovery;
    let discoveryCount = 0;
    const delayed = new Promise((resolve) => { releaseOldDiscovery = resolve; });
    const harness = await makeHarness({
      discovery: {
        'provider-a': async () => {
          discoveryCount += 1;
          return discoveryCount === 1 ? [{ id: 'dest-1', label: 'A initial' }] : delayed;
        },
        'provider-b': [{ id: 'b-dest', label: 'B destination' }]
      }
    });
    try {
      await harness.mount();
      const staleRefresh = harness.button('Refresh Discovery').props.onClick();
      await Promise.resolve();
      // The in-flight A discovery is intentionally held; let provider B's fresh requests settle independently.
      harness.discardOutstandingForTest();
      harness.state.activeProviderId = 'provider-b';
      await harness.remount();
      await harness.click('+ Add Mapping');
      assert.match(harness.view().html, /provider-b destination row 1/);
      releaseOldDiscovery([{ id: 'stale-a', label: 'Stale A destination' }]);
      await staleRefresh;
      await harness.settle();
      assert.doesNotMatch(harness.view().html, /Stale A destination/);
      assert.match(harness.view().html, /Active ticketing system:[\s\S]*Provider B/);
    } finally {
      releaseOldDiscovery?.([]);
      await harness.close();
    }
  }
}

async function testActualBackendIdentityGuardProviderIsolationAndUnavailableProductionUi() {
  {
    const harness = await makeHarness();
    try {
      const seededA = await seedMapping(harness, 'provider-a');
      const seededB = await seedMapping(harness, 'provider-b');
      const availableHandlers = createMappingActionHandlers({
        registry: { 'provider-a': syntheticProvider('provider-a', async () => []), 'provider-b': syntheticProvider('provider-b', async () => []) },
        definitions: { 'provider-a': { providerId: 'provider-a', label: 'A', available: true, fields: [], accountSelectors: [] }, 'provider-b': { providerId: 'provider-b', label: 'B', available: true, fields: [], accountSelectors: [] } }
      });
      const attempted = await availableHandlers.saveHaloOrgClientMapping(harness.context, {
        providerId: 'provider-a',
        payload: { id: seededA.mapping.id, action1OrgId: 'org-1', action1OrgName: 'Acme', destinationId: 'changed-in-place', destinationName: 'Invalid' }
      });
      assert.equal(attempted.ok, false);
      assert.match(attempted.message, /identity cannot be changed/i);
      assert.equal((await createDbMappingStore(harness.context, 'provider-a').getById(seededA.mapping.id)).destinationId, 'dest-1');

      const providerBId = seededB.mapping.id;
      assert.equal((await availableHandlers.listHaloOrgClientMappings(harness.context, { providerId: 'provider-a' })).mappings.some((row) => row.id === providerBId), false);
      const crossUpdate = await availableHandlers.saveHaloOrgClientMapping(harness.context, { providerId: 'provider-a', payload: { id: providerBId, action1OrgId: 'org-b-new', action1OrgName: 'B', destinationId: 'dest-b-new', destinationName: 'B' } });
      assert.equal(crossUpdate.ok, false);
      const crossDelete = await availableHandlers.deleteHaloOrgClientMapping(harness.context, { providerId: 'provider-a', payload: { id: providerBId } });
      assert.equal(crossDelete.deleted, false);
      assert.equal((await createDbMappingStore(harness.context, 'provider-b').getById(providerBId)).destinationId, 'dest-1');
      assert.equal((await seededB.correlations.getEndpointCorrelation(String(providerBId), 'endpoint-1', 'OFFLINE')).linkedTicketId, 'ticket-provider-b');
    } finally { await harness.close(); }
  }

  // Remove only the test-injected A/B descriptors and render the production-equivalent unavailable state.
  delete testUiProviderRegistry['provider-a'];
  delete testUiProviderRegistry['provider-b'];
  const harness = await makeHarness({ activeProviderId: 'connectwise-psa' });
  try {
    const rendered = await harness.mount();
    const html = rendered.html;
    assert.match(html, /ConnectWise PSA is not available in this version/);
    assert.match(html, /Configure an available provider in Settings/);
    assert.match(html, /ConnectWise PSA is unavailable\. Configure an implemented provider in Settings/);
  } finally {
    await harness.close();
  }
}

async function testRenderedSyncAndHistoryProviderAttribution() {
  const originalFetch = globalThis.fetch;
  const fetchCalls = [];
  let historyRows = [
    {
      id: 501,
      timestamp: '2026-11-19T10:00:00.000Z',
      status: 'completed',
      action_id: 'sync',
      action_label: 'Sync',
      details: JSON.stringify({ providerId: 'provider-a', providerLabel: 'Provider A', summary: { created: 2, updated: 1, skipped: 3, failed: 0 } }),
      assets_processed: 7
    },
    { id: 500, timestamp: '2026-11-18T10:00:00.000Z', status: 'failed', action_id: 'sync', details: '12:00:00 - providerId: connectwise-psa\n12:00:01 - CONNECTWISE_CREATE_FAILURES_BEGIN\n[{"status":400,"category":"validation","field":"board","message":"Cannot find default team for board specified","count":1}]\nCONNECTWISE_CREATE_FAILURES_END\ncreated: 0\nupdated: 0\nskipped: 0\nfailed: 1' }
  ];
  const recordedHistoryRows = historyRows.slice();
  let savedSchedulerSettings = { TicketingActiveProvider: 'connectwise-psa', 'CronSchedule_action1-ticketing': '', 'CronTimezone_action1-ticketing': 'UTC' };
  let failHistoryRequest = false;
  let failSchedulerSave = false;
  globalThis.fetch = (url, options = {}) => {
    const request = { url: String(url), options };
    fetchCalls.push(request);
    let payload;
    if (request.url.startsWith('/api/marketplace/')) payload = { operations: { sync: true } };
    else if (request.url === '/api/settings' && request.options.method === 'POST') {
      if (failSchedulerSave) return Promise.resolve(makeResponse({ error: 'Unable to save scheduler settings.' }, false));
      savedSchedulerSettings = { ...savedSchedulerSettings, ...JSON.parse(request.options.body) };
      payload = { ok: true };
    }
    else if (request.url === '/api/settings') payload = { settings: savedSchedulerSettings };
    else if (request.url.startsWith('/api/history?') && failHistoryRequest) return Promise.resolve(makeResponse({}, false, 'History unavailable'));
    else if (request.url.startsWith('/api/history?')) payload = { rows: historyRows };
    else if (request.url.endsWith('/actions/sync')) payload = { message: 'ConnectWise PSA is not available in this version.' };
    else throw new Error(`Unexpected Sync/History request ${request.url}`);
    return Promise.resolve(makeResponse(payload));
  };

  try {
    const syncRenderer = createHookHarness(uiModule.views.dashboard);
    const initialSyncTree = syncRenderer.render({ integration: 'action1-ticketing' });
    assert.match(renderToStaticMarkup(expandComponents(syncRenderer, initialSyncTree)), /Loading sync/);
    await syncRenderer.startEffects();
    await new Promise((resolve) => setImmediate(resolve));
    const syncTree = syncRenderer.render({ integration: 'action1-ticketing' });
    let syncHtml = renderToStaticMarkup(expandComponents(syncRenderer, syncTree));
    assert.match(syncHtml, /Active ticketing system/);
    assert.match(syncHtml, /ConnectWise PSA/);
    assert.match(syncHtml, /Current status[\s\S]*Idle/, 'a terminal latest run should derive Idle as the current execution status');
    assert.match(syncHtml, /Result:[\s\S]*Completed/, 'the last terminal outcome should remain visible separately');
    assert.match(syncHtml, /Sync status[\s\S]*Refresh status[\s\S]*Run now/, 'run actions should appear in the Sync status header');
    assert.match(syncHtml, /action1-ticketing-sync-ghost-button[\s\S]*Refresh status/, 'status refresh should use the compact ghost action');
    assert.match(syncHtml, /action1-ticketing-sync-primary-button[\s\S]*Run now/, 'Run now should use the compact primary action');
    assert.match(syncHtml, /Idle[\s\S]*· no active job/, 'Idle should use the neutral text-and-dot status presentation');
    assert.match(syncHtml, /Scheduled sync[\s\S]*Disabled/, 'disabled scheduling should retain its status text beside a dot indicator');
    assert.match(syncHtml, /LAST COMPLETED RUN/, 'the last run label should use the compact uppercase hierarchy');
    assert.doesNotMatch(syncHtml, />Totals<\/h3>/, 'the four-column totals panel should not have a duplicate heading');
    assert.match(syncHtml, /action1-ticketing-sync-ghost-button[\s\S]*Refresh scheduler status/, 'scheduler refresh should use the same compact ghost action');
    assert.doesNotMatch(syncHtml, /Provider:/, 'rendered Sync page should not repeat provider attribution in Last Completed Run');
    assert.match(syncHtml, /Scheduled runs use the ticketing system active when the run starts\./);
    assert.match(syncHtml, /Created[\s\S]*2/);
    assert.match(syncHtml, /Updated[\s\S]*1/);
    assert.match(syncHtml, /Skipped[\s\S]*3/);
    assert.match(syncHtml, /Failed[\s\S]*0/);
    const interval = flatten(syncTree).find((element) => element.type === 'select' && element.props.id === 'action1-ticketing-sync-interval');
    const enabledSchedule = flatten(syncTree).find((element) => element.type === 'input' && element.props.type === 'checkbox');
    assert.equal(interval.props.value, '24', 'first-use Sync UI retains the disabled schedule 24-hour default');
    assert.equal(enabledSchedule.props.checked, false, 'first-use schedule remains disabled');
    const initialSaveButton = flatten(syncTree).find((element) => element.type === 'button' && textOf(element).trim() === 'Save scheduler settings');
    const initialSchedulerRefresh = flatten(syncTree).find((element) => element.type === 'button' && textOf(element).trim() === 'Refresh scheduler status');
    assert.equal(initialSaveButton.props.disabled, true, 'scheduler Save is disabled when the saved values are unchanged');
    assert.equal(initialSchedulerRefresh.props.disabled, false, 'scheduler refresh is available when the draft is clean');
    syncRenderer.invoke(() => interval.props.onChange({ target: { value: '6' } }));
    syncRenderer.invoke(() => enabledSchedule.props.onChange({ target: { checked: true } }));
    const editedSyncTree = syncRenderer.render({ integration: 'action1-ticketing' });
    const saveSchedule = flatten(editedSyncTree).find((element) => element.type === 'button' && textOf(element).trim() === 'Save scheduler settings');
    const blockedSchedulerRefresh = flatten(editedSyncTree).find((element) => element.type === 'button' && textOf(element).trim() === 'Refresh scheduler status');
    assert.equal(saveSchedule.props.disabled, false, 'scheduler Save becomes enabled after a meaningful draft change');
    assert.equal(blockedSchedulerRefresh.props.disabled, true, 'scheduler refresh is disabled while unsaved changes exist');
    await syncRenderer.invoke(() => saveSchedule.props.onClick());
    const scheduleSave = fetchCalls.find((call) => call.url === '/api/settings' && call.options.method === 'POST');
    const scheduleBody = JSON.parse(scheduleSave.options.body);
    assert.equal(scheduleBody['CronSchedule_action1-ticketing'], '0 */6 * * *', 'rendered scheduler saves the selected Marketplace recurrence');
    assert.equal(scheduleBody['CronTimezone_action1-ticketing'], 'UTC', 'rendered scheduler preserves the saved timezone');
    const savedSyncTree = syncRenderer.render({ integration: 'action1-ticketing' });
    const savedSchedulerSave = flatten(savedSyncTree).find((element) => element.type === 'button' && textOf(element).trim() === 'Save scheduler settings');
    assert.equal(savedSchedulerSave.props.disabled, true, 'scheduler Save returns to disabled after successful persistence');

    const savedInterval = flatten(savedSyncTree).find((element) => element.type === 'select' && element.props.id === 'action1-ticketing-sync-interval');
    syncRenderer.invoke(() => savedInterval.props.onChange({ target: { value: '12' } }));
    const dirtyBeforeStatusRefresh = syncRenderer.render({ integration: 'action1-ticketing' });
    assert.equal(flatten(dirtyBeforeStatusRefresh).find((element) => element.type === 'button' && textOf(element).trim() === 'Refresh scheduler status').props.disabled, true);
    await syncRenderer.invoke(() => flatten(dirtyBeforeStatusRefresh).find((element) => element.type === 'button' && textOf(element).trim() === 'Refresh status').props.onClick());
    const dirtyAfterStatusRefresh = syncRenderer.render({ integration: 'action1-ticketing' });
    assert.equal(flatten(dirtyAfterStatusRefresh).find((element) => element.type === 'select' && element.props.id === 'action1-ticketing-sync-interval').props.value, '12', 'status refresh must preserve an unsaved scheduler draft');
    failSchedulerSave = true;
    await syncRenderer.invoke(() => flatten(dirtyAfterStatusRefresh).find((element) => element.type === 'button' && textOf(element).trim() === 'Save scheduler settings').props.onClick());
    const failedSaveTree = syncRenderer.render({ integration: 'action1-ticketing' });
    const failedSaveHtml = renderToStaticMarkup(expandComponents(syncRenderer, failedSaveTree));
    assert.match(failedSaveHtml, /Unable to save Action1 Ticketing scheduler settings/);
    assert.equal(flatten(failedSaveTree).find((element) => element.type === 'select' && element.props.id === 'action1-ticketing-sync-interval').props.value, '12', 'failed Save preserves the scheduler draft');
    assert.equal(flatten(failedSaveTree).find((element) => element.type === 'button' && textOf(element).trim() === 'Save scheduler settings').props.disabled, false, 'failed Save leaves retry available');
    failSchedulerSave = false;

    const runButton = flatten(syncTree).find((element) => element.type === 'button' && textOf(element).trim() === 'Run now');
    assert(runButton, 'rendered Sync page exposes the Run now action');
    await syncRenderer.invoke(() => runButton.props.onClick());
    syncHtml = renderToStaticMarkup(expandComponents(syncRenderer, syncRenderer.render({ integration: 'action1-ticketing' })));
    assert(fetchCalls.some((call) => call.url.endsWith('/actions/sync') && call.options.method === 'POST'), 'Run now dispatches through the declared sync action boundary');
    assert.match(syncHtml, /ConnectWise PSA is not available in this version/);

    historyRows = [{ id: 502, timestamp: '2026-11-20T10:00:00.000Z', status: 'Running', action_id: 'sync', action_label: 'Sync', details: '' }, ...historyRows];
    const runningRenderer = createHookHarness(uiModule.views.dashboard);
    runningRenderer.render({ integration: 'action1-ticketing' });
    await runningRenderer.startEffects();
    await new Promise((resolve) => setImmediate(resolve));
    const runningTree = runningRenderer.render({ integration: 'action1-ticketing' });
    const runningHtml = renderToStaticMarkup(expandComponents(runningRenderer, runningTree));
    assert.match(runningHtml, /Current status[\s\S]*Running/);
    assert.match(runningHtml, /Result:[\s\S]*Completed/, 'active Running state must not hide the previous terminal outcome');
    assert.equal(flatten(runningTree).find((element) => element.type === 'button' && textOf(element).trim() === 'Run now').props.disabled, true, 'Run now is disabled while the latest Sync is active');

    historyRows = [];
    const emptyRenderer = createHookHarness(uiModule.views.dashboard);
    emptyRenderer.render({ integration: 'action1-ticketing' });
    await emptyRenderer.startEffects();
    await new Promise((resolve) => setImmediate(resolve));
    const emptyTree = emptyRenderer.render({ integration: 'action1-ticketing' });
    const emptyHtml = renderToStaticMarkup(expandComponents(emptyRenderer, emptyTree));
    assert.match(emptyHtml, /Current status[\s\S]*Not started/);
    assert.match(emptyHtml, /Finished:[\s\S]*Not yet recorded/);
    assert.match(emptyHtml, /Created[\s\S]*0/);
    assert.equal(flatten(emptyTree).find((element) => element.type === 'button' && textOf(element).trim() === 'Run now').props.disabled, false);

    failHistoryRequest = true;
    const unavailableRenderer = createHookHarness(uiModule.views.dashboard);
    unavailableRenderer.render({ integration: 'action1-ticketing' });
    await unavailableRenderer.startEffects();
    await new Promise((resolve) => setImmediate(resolve));
    const unavailableTree = unavailableRenderer.render({ integration: 'action1-ticketing' });
    const unavailableHtml = renderToStaticMarkup(expandComponents(unavailableRenderer, unavailableTree));
    assert.match(unavailableHtml, /Current status[\s\S]*Unavailable/);
    assert.doesNotMatch(unavailableHtml, /Current status[\s\S]*Idle/);
    assert.equal(flatten(unavailableTree).find((element) => element.type === 'button' && textOf(element).trim() === 'Run now').props.disabled, true);

    failHistoryRequest = false;
    historyRows = [
      { id: 503, timestamp: '2026-11-20T10:00:00.000Z', status: 'running', action_id: 'sync', details: '' },
      { id: 504, timestamp: '2026-11-20T09:00:00.000Z', status: 'interrupted', action_id: 'sync', details: '' },
      ...recordedHistoryRows
    ];
    const historyRenderer = createHookHarness(uiModule.views.history);
    const initialHistoryTree = historyRenderer.render({ integration: 'action1-ticketing' });
    assert.match(renderToStaticMarkup(expandComponents(historyRenderer, initialHistoryTree)), /Loading history/);
    await historyRenderer.startEffects();
    await new Promise((resolve) => setImmediate(resolve));
    const historyHtml = renderToStaticMarkup(expandComponents(historyRenderer, historyRenderer.render({ integration: 'action1-ticketing' })));
    assert.match(historyHtml, /Provider A/);
    assert.match(historyHtml, /Provider not recorded/);
    assert.equal((historyHtml.match(/<th(?=[\s>])/g) || []).length, 7, 'rendered History keeps the seven listed data columns including Ticketing system');
    assert.match(historyHtml, /Running/);
    assert.match(historyHtml, /Interrupted/);
    assert.match(historyHtml, /color:#1D4ED8/, 'Running records should use the active status color');
    assert.match(historyHtml, /color:#92400E/, 'Interrupted records should use the warning status color');
    assert.match(historyHtml, /Ticketing system[\s\S]*Provider A/);
    assert.match(historyHtml, /Failure details/);
    assert.match(historyHtml, /Cannot find default team for board specified/);
    assert.match(historyHtml, /<summary[^>]*font-weight:400[^>]*>Failure details<\/summary>/, 'History renders the expandable diagnostic label at normal weight');
    assert.match(historyHtml, /<td[^>]*>[^<]*<\/td><td[^>]*>Provider A<\/td>/, 'provider should occupy the dedicated cell after the timestamp cell');
    assert.match(historyHtml, /class="action1-ticketing-history-refresh"[\s\S]*height:34px[\s\S]*Refresh/);
    assert.match(historyHtml, /color:#9a9a9a[^>]*>0<\/td>/, 'zero counters should use muted text');
    assert.match(historyHtml, /color:#1f1f1f[^>]*font-weight:400[^>]*>2<\/td>/, 'nonzero counters should use normal-weight primary text');
    assert.match(historyHtml, /Refresh/);
    assert.match(historyHtml, /2[\s\S]*1[\s\S]*3[\s\S]*0/);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

try {
  await testConnectWiseDestinationComboboxInteraction();
  await testM1OrganizationRowsPaginationAndDraftProjection();
  await testM2SearchableAction1SelectorAndDestinationPagination();
  await testSaveFailureRetainsDraftAndDoesNotClaimSuccess();
  await testM2OutOfOrderDestinationSearchIsIgnored();
  await testM2UnsupportedDirectoryCapabilitiesStayExplicit();
  await testM3PreviewSelectionCancelAndApplyPreserveOtherDrafts();
  await testConnectWiseAvailableCompanyCountTracksLoadedEligibility();
  await testM3ApplyMultipleMatchesUsesMarketplacePayloadAndPersistsAll();
  await testM3IncompletePreviewAndProviderDriftDisableWrites();
  await testMappingUsesOnlyTheActiveProviderAndRestoresAcrossActivation();
  await testLabelOnlyRenameRefreshAndSixthMappingPreserveTracking();
  await testAction1RenameAndBothLabelChangesThroughUi();
  await testRelationshipChangesUseRemoveCreateWithoutTrackingTransfer();
  await testDiscoveryFailureRetainsSavedSelectionAndStaleProviderResponseIsIgnored();
  await testActualBackendIdentityGuardProviderIsolationAndUnavailableProductionUi();
  await testRenderedSyncAndHistoryProviderAttribution();
  console.log('Action1 Ticketing rendered Mapping UI and UI/action/store boundary tests passed.');
} finally {
  await uiServer.close();
  delete globalThis.__mappingTestProviderUiRegistry;
}
