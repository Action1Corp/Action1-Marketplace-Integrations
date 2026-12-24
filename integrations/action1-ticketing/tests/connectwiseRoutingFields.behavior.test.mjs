import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, plugins: [react()], server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const { default: RoutingFields, applyBoardSelection, applyTypeSelection, applySubtypeSelection, applyRoutingFieldChange, commitRoutingFieldChange } = await server.ssrLoadModule('/integrations/action1-ticketing/ui/providers/ConnectWiseRoutingFields.jsx');
  const html = renderToStaticMarkup(createElement(RoutingFields, {
    settings: { TicketingProvider_connectwise_psa_ServiceBoardId: '' },
    setSettings() {}, discoveryState: { loading: true, loaded: false, data: { optionsByKind: {} } }
  }));
  for (const label of ['Service board', 'Initial ticket status', 'Ticket type', 'Ticket subtype', 'Ticket item', 'Priority', 'Source', 'Additional closed statuses']) assert.match(html, new RegExp(label));
  assert.match(html, /Service board \*/);
  assert.match(html, /Initial ticket status \*/);
  assert.match(html, /Ticket type \*/);
  const source = fs.readFileSync(path.join(process.cwd(), 'integrations/action1-ticketing/ui/providers/ConnectWiseRoutingFields.jsx'), 'utf8');
  assert.match(source, /role="listbox"/);
  assert.match(source, /aria-multiselectable="true"/);
  assert.match(html, /disabled/);
  assert.match(html, /Ticket content update mode/);
  assert.match(html, /Replace original description/);
  assert.match(html, /Append new note/);
  assert.match(html, /role="group" aria-labelledby="cw-content-mode-heading"/);
  assert.match(html, /role="group" aria-labelledby="cw-open-ticket-heading"/);
  assert.match(html, /All signals/);
  assert.match(html, /Save the default routing before adding another\./);
  assert.doesNotMatch(html, /<h3>Additional Routings/);
  assert.match(html, /Select status/);
  assert.match(html, /Select type/);
  const configured = renderToStaticMarkup(createElement(RoutingFields, {
    savedSettings: {},
    settings: {
      TicketingProvider_connectwise_psa_ServiceBoardId: '10',
      TicketingProvider_connectwise_psa_InitialStatusId: '22',
      TicketingProvider_connectwise_psa_AdditionalClosedStatusIds: '23'
    }, setSettings() {}, discoveryState: { loading: false, loaded: true, data: { optionsByKind: {
      'board-statuses': [
        { id: '20', label: 'New', metadata: { closedStatus: false, inactive: false } },
        { id: '21', label: 'Native Closed', metadata: { closedStatus: true, inactive: false } },
        { id: '22', label: 'Stale Initial', metadata: { closedStatus: false, inactive: true } },
        { id: '23', label: 'Stale Resolved', metadata: { closedStatus: false, inactive: true } }
      ]
    } } }
  }));
  assert.match(configured, /Stale Initial/);
  assert.match(configured, /Stale Resolved/);
  assert.doesNotMatch(configured, /Native Closed/);
  const emptyOptions = renderToStaticMarkup(createElement(RoutingFields, {
    savedSettings: {},
    settings: { TicketingProvider_connectwise_psa_ServiceBoardId: '10', TicketingProvider_connectwise_psa_TicketTypeId: '30' },
    setSettings() {}, discoveryState: { loading: false, loaded: true, data: { optionsByKind: { 'service-boards': [{ id: '10', label: 'Board' }], 'board-statuses': [], 'board-types': [{ id: '30', label: 'Type' }], 'board-subtypes': [], 'board-items': [], priorities: [], sources: [] } } }
  }));
  assert.match(emptyOptions, /No options returned/);
  assert.match(emptyOptions, /aria-label="Ticket subtype" disabled/);
  assert.match(emptyOptions, /aria-label="Ticket item" disabled/);
  assert.match(emptyOptions, /aria-label="Source" disabled/);
  assert.doesNotMatch(emptyOptions, /<small[^>]*>No options returned<\/small>/);
  const emptyRequiredOptions = renderToStaticMarkup(createElement(RoutingFields, {
    savedSettings: {},
    settings: { TicketingProvider_connectwise_psa_ServiceBoardId: '10' },
    setSettings() {}, discoveryState: { loading: false, loaded: true, data: { optionsByKind: {
      'service-boards': [{ id: '10', label: 'Board' }], 'board-statuses': [], 'board-types': [], priorities: [], sources: []
    } } }
  }));
  assert.match(emptyRequiredOptions, /<select[^>]*aria-label="Initial ticket status"[^>]*aria-required="true"[^>]*disabled=""[^>]*>[\s\S]*?<option value="" selected="">No options returned<\/option>/);
  assert.match(emptyRequiredOptions, /<select[^>]*aria-label="Ticket type"[^>]*aria-required="true"[^>]*disabled=""[^>]*>[\s\S]*?<option value="" selected="">No options returned<\/option>/);
  const availableRequiredOptions = renderToStaticMarkup(createElement(RoutingFields, {
    savedSettings: {},
    settings: { TicketingProvider_connectwise_psa_ServiceBoardId: '10' },
    setSettings() {}, discoveryState: { loading: false, loaded: true, data: { optionsByKind: {
      'service-boards': [{ id: '10', label: 'Board' }], 'board-statuses': [{ id: '20', label: 'New' }], 'board-types': [{ id: '30', label: 'Break-fix' }]
    } } }
  }));
  assert.match(availableRequiredOptions, /aria-label="Initial ticket status" aria-required="true"(?! disabled)/);
  assert.match(availableRequiredOptions, /aria-label="Ticket type" aria-required="true"(?! disabled)/);
  const loadingRequiredOptions = renderToStaticMarkup(createElement(RoutingFields, {
    savedSettings: {},
    settings: { TicketingProvider_connectwise_psa_ServiceBoardId: '10' }, setSettings() {},
    discoveryState: { loading: true, loaded: false, data: { optionsByKind: {} } }
  }));
  assert.doesNotMatch(loadingRequiredOptions, /<option value="">No options returned<\/option>/);
  const failedRequiredOptions = renderToStaticMarkup(createElement(RoutingFields, {
    savedSettings: {},
    settings: { TicketingProvider_connectwise_psa_ServiceBoardId: '10' }, setSettings() {},
    discoveryState: { loading: false, loaded: false, error: 'discovery failed', data: { optionsByKind: {} } }
  }));
  assert.doesNotMatch(failedRequiredOptions, /<option value="">No options returned<\/option>/);
  const appendSelected = renderToStaticMarkup(createElement(RoutingFields, {
    settings: { TicketingProvider_connectwise_psa_TicketContentUpdateMode: 'append-new-note' },
    setSettings() {}, discoveryState: { loading: false, loaded: false, data: { optionsByKind: {} } }
  }));
  assert.match(appendSelected, /Append new note/);
  assert.match(appendSelected, /checked/);
  assert.match(appendSelected, /internal note/);
  assert.match(appendSelected, /ConnectWise technicians/);
  assert.match(appendSelected, /Customer Portal visibility is not verified/);
  const routing = {
    TicketingProvider_connectwise_psa_ServiceBoardId: '10', TicketingProvider_connectwise_psa_InitialStatusId: '20',
    TicketingProvider_connectwise_psa_TicketTypeId: '30', TicketingProvider_connectwise_psa_TicketSubtypeId: '31',
    TicketingProvider_connectwise_psa_TicketItemId: '32', TicketingProvider_connectwise_psa_AdditionalClosedStatusIds: '23',
    TicketingProvider_connectwise_psa_PriorityId: '40'
  };
  const changedBoard = applyBoardSelection(routing, '11');
  assert.equal(changedBoard.TicketingProvider_connectwise_psa_ServiceBoardId, '11');
  for (const field of ['InitialStatusId', 'TicketTypeId', 'TicketSubtypeId', 'TicketItemId', 'AdditionalClosedStatusIds']) assert.equal(changedBoard[`TicketingProvider_connectwise_psa_${field}`], '', `${field} is cleared when Board changes`);
  assert.equal(changedBoard.TicketingProvider_connectwise_psa_PriorityId, '40', 'global Priority remains when Board changes');
  const associations = [
    { metadata: { typeId: '30', subtypeId: '31', itemId: '32' } },
    { metadata: { typeId: '30', subtypeId: '31', itemId: '33' } }
  ];
  const compatibleType = applyTypeSelection(routing, '30', associations);
  assert.equal(compatibleType.TicketingProvider_connectwise_psa_TicketSubtypeId, '31', 'compatible subtype is retained on Type change');
  assert.equal(compatibleType.TicketingProvider_connectwise_psa_TicketItemId, '32', 'compatible item is retained on Type change');
  const incompatibleType = applyTypeSelection(routing, '99', associations);
  assert.equal(incompatibleType.TicketingProvider_connectwise_psa_TicketSubtypeId, '');
  assert.equal(incompatibleType.TicketingProvider_connectwise_psa_TicketItemId, '');
  const changedSubtype = applySubtypeSelection(routing, '', associations);
  assert.equal(changedSubtype.TicketingProvider_connectwise_psa_TicketItemId, '', 'Subtype change clears an Item that is associated with another subtype');
  let selectedSettings = routing;
  const refreshCalls = [];
  for (const field of ['InitialStatusId', 'TicketTypeId', 'TicketSubtypeId', 'TicketItemId', 'PriorityId', 'SourceId']) {
    const change = applyRoutingFieldChange(routing, field, `new-${field}`, associations);
    assert.equal(change.refreshDiscovery, false, `${field} selection must remain local`);
    commitRoutingFieldChange({ settings: selectedSettings, field, value: `new-${field}`, associations, setSettings: (next) => { selectedSettings = next; }, onRefresh: (...args) => refreshCalls.push(args) });
  }
  assert.equal(refreshCalls.length, 0, 'Status, Type, Subtype, Item, Priority, and Source changes must not refresh discovery');
  const boardChange = commitRoutingFieldChange({ settings: selectedSettings, field: 'ServiceBoardId', value: '11', associations, setSettings: (next) => { selectedSettings = next; }, onRefresh: (...args) => refreshCalls.push(args) });
  assert.equal(boardChange.refreshDiscovery, true, 'Board selection must refresh board-dependent discovery');
  assert.equal(refreshCalls.length, 1, 'Board selection calls the existing refresh once');
  assert.deepEqual(refreshCalls[0], [boardChange.nextSettings, { silent: true }], 'Default Routing uses the existing global discovery state');
  commitRoutingFieldChange({ settings: routing, field: 'ServiceBoardId', value: '12', associations, setSettings() {}, routeId: 'additional-0', onRefresh: (...args) => refreshCalls.push(args) });
  assert.deepEqual(refreshCalls[1][1], { silent: true, discoveryBoardId: '12' }, 'Additional Routing requests discovery in its own board scope');
  assert.equal(applyRoutingFieldChange(routing, 'TicketTypeId', '99', associations).nextSettings.TicketingProvider_connectwise_psa_TicketSubtypeId, '', 'Type changes clear incompatible Subtype selections');
  assert.equal(applyRoutingFieldChange(routing, 'TicketTypeId', '99', associations).nextSettings.TicketingProvider_connectwise_psa_TicketItemId, '', 'Type changes clear incompatible Item selections');
  assert.equal(applyRoutingFieldChange(routing, 'TicketSubtypeId', '', associations).nextSettings.TicketingProvider_connectwise_psa_TicketItemId, '', 'Subtype changes clear incompatible Item selections');
  // Drive the actual route component across renders, including passive effects.
  const dispatcher = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher;
  const slots = [];
  const pending = [];
  const prefix = 'TicketingProvider_connectwise_psa_';
  const route = (boardId, signal) => ({ boardId, initialStatusId: '1', ticketTypeId: '2', ticketSubtypeId: '', ticketItemId: '', priorityId: '', sourceId: '', signals: [signal] });
  const saved = { ...routing, [prefix + 'AdditionalRoutings']: JSON.stringify([route('11', 'UPDATE'), route('12', 'OFFLINE')]) };
  const dataFor = id => ({ optionsByKind: {
    'service-boards': ['11', '12'].map(id => ({ id, label: 'Board ' + id })),
    'board-statuses': [{ id: '1', label: 'Status ' + id }],
    'board-types': [{ id: '2', label: 'Type ' + id }]
  } });
  const props = {
    validationRef: { current: null },
    setSettings(next) { props.settings = typeof next === 'function' ? next(props.settings) : next; },
    settings: saved, savedSettings: saved, discoveryState: { loaded: true, data: dataFor('default') },
    onRefresh(snapshot, options = {}) {
      const id = options.discoveryBoardId;
      if (id) assert.equal(snapshot[prefix + 'ServiceBoardId'], id);
      return new Promise((resolve, reject) => pending.push({ id, resolve, reject }));
    }
  };
  function render() {
    let index = 0;
    const effects = [];
    const previous = dispatcher.current;
    dispatcher.current = {
      useState(value) {
        const i = index++;
        if (!(i in slots)) slots[i] = value;
        return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }];
      },
      useImperativeHandle(ref, create) { if (ref) ref.current = create(); },
      useRef(value) { return slots[index++] ??= { current: value }; },
      useEffect(fn, deps) {
        const old = slots[index];
        slots[index++] = deps;
        if (!old || !deps || deps.some((v, i) => old[i] !== v)) effects.push(fn);
      }
    };
    let tree;
    try { tree = RoutingFields(props); } finally { dispatcher.current = previous; }
    effects.forEach(fn => fn());
    return tree;
  }
  function find(node, predicate) {
    if (Array.isArray(node)) return node.map(child => find(child, predicate)).find(Boolean);
    if (!node?.props) return;
    return predicate(node) ? node : find(node.props.children, predicate);
  }
  const markup = () => renderToStaticMarkup(render());
  const toggle = id => find(render(), node => node.props.boardName === 'Board ' + id).props.onClick();
  render();
  assert.deepEqual(pending.map(p => p.id), ['11', '12'], 'collapsed saved boards hydrate without a click');
  toggle('11');
  toggle('12');
  assert.equal(pending.length, 2, 'switching pending editors does not duplicate requests');
  pending[1].resolve(dataFor('12'));
  pending[0].reject(new Error('Temporary failure'));
  await new Promise(resolve => setImmediate(resolve));
  assert.match(markup(), /Status 12 · Type 12/);
  toggle('11');
  assert.match(markup(), /Temporary failure/);
  assert.doesNotMatch(markup(), /Loading ConnectWise options/);
  const editor = find(render(), node => node.props.routeId === 'additional-0');
  const retry = editor.props.onRefresh(editor.props.settings, { silent: true });
  assert.equal(pending[2].id, '11');
  pending[2].resolve(dataFor('11'));
  await retry;
  assert.match(markup(), /Status 11 · Type 11/);
  assert.match(markup(), /Status 12 · Type 12/);
  assert.doesNotMatch(markup(), /Temporary failure|Loading ConnectWise options/);
  assert.equal(pending.length, 3, 'resolved boards do not trigger an effect loop');
  const cleared = applyBoardSelection(editor.props.settings, '');
  await editor.props.onRefresh(cleared, { discoveryBoardId: '' });
  assert.equal(pending.length, 3, 'clearing a board never starts Default or old-board discovery');
  const oldRequest = editor.props.onRefresh(editor.props.settings);
  const newRequest = editor.props.onRefresh(editor.props.settings);
  pending[4].resolve(dataFor('11'));
  await newRequest;
  pending[3].reject(new Error('Obsolete failure'));
  await oldRequest;
  assert.doesNotMatch(markup(), /Obsolete failure|Loading ConnectWise options/);
  find(render(), node => node.type === 'button' && React.Children.toArray(node.props.children).includes('Refresh configuration')).props.onClick();
  assert.deepEqual(pending.slice(5).map(p => p.id), [undefined, '11', '12'], 'refresh requests Default and each configured board independently');
  for (const request of pending.slice(5)) request.resolve(dataFor(request.id));
  await new Promise(resolve => setImmediate(resolve));
  assert.doesNotMatch(markup(), /Loading ConnectWise options/);
  const button = label => find(render(), node => node.type === 'button' && React.Children.toArray(node.props.children).includes(label));
  props.discoveryState.data.optionsByKind['service-boards'].push({ id: '10', label: 'Default board' }, { id: '13', label: 'Board 13' });
  props.discoveryState.data.optionsByKind['board-statuses'].push({ id: '20', label: 'New' });
  props.discoveryState.data.optionsByKind['board-types'].push({ id: '30', label: 'Patch' });
  assert.ok(button('Remove routing'), 'persisted route uses Remove');
  button('Add routing').props.onClick();
  assert.ok(button('Cancel routing'), 'unsaved route uses Cancel');
  assert.match(markup(), /Maximum of 3 additional routings reached/);
  assert.doesNotMatch(markup(), /aria-invalid="true"/);
  toggle('11');
  const draft = props.settings;
  assert.equal(props.validationRef.current(), false);
  const invalid = markup();
  assert.match(invalid, /Select at least one signal\./);
  assert.match(invalid, /Select a service board\./);
  assert.match(invalid, /Select an initial ticket status\./);
  assert.match(invalid, /Select a ticket type\./);
  assert.match(invalid, /aria-invalid="true"/);
  assert.equal(props.settings, draft);
  button('Cancel routing').props.onClick();
  assert.equal(props.settings[prefix + 'AdditionalRoutings'], saved[prefix + 'AdditionalRoutings']);
  render();
  assert.equal(props.validationRef.current(), true, 'configured routes can be saved after cancel');
  props.settings = { ...props.settings, [prefix + 'InitialStatusId']: '' };
  render();
  assert.equal(props.validationRef.current(), false);
  assert.match(markup(), /cw-default-InitialStatusId-error/);
  props.settings = saved;
  const boards = props.discoveryState.data.optionsByKind['service-boards'];
  boards.at(-1).metadata = { inactive: true };
  assert.match(markup(), /No additional service boards are available/);
  boards.at(-1).metadata = {};
  button('Add routing').props.onClick();
  const newEditor = find(render(), node => node.props.routeId === 'additional-2');
  const emptyBoard = applyBoardSelection(newEditor.props.settings, '13');
  newEditor.props.setSettings(emptyBoard);
  const discovery = newEditor.props.onRefresh(emptyBoard);
  pending.at(-1).resolve({ optionsByKind: { 'board-statuses': [], 'board-types': [] } });
  await discovery;
  render();
  assert.equal(props.validationRef.current(), false);
  assert.match(markup(), /No initial statuses are available/);
  assert.match(markup(), /No ticket types are available/);
  toggle('11');
  button('Remove routing').props.onClick();
  toggle('12');
  assert.ok(button('Remove routing'), 'persisted route remains persisted after index shift');
  toggle('13');
  assert.ok(button('Cancel routing'), 'draft follows the unsaved card after index shift');
  button('Cancel routing').props.onClick();
  assert.equal(props.settings[prefix + 'BoardClosedStatusRules'], saved[prefix + 'BoardClosedStatusRules']);
  assert.deepEqual(JSON.parse(props.settings[prefix + 'AdditionalRoutings']), [route('12', 'OFFLINE')], 'cancel preserves unrelated removal');
  props.settings = { ...saved, [prefix + 'AdditionalRoutings']: JSON.stringify([{ ...route('11', 'UPDATE'), priorityId: 'x'.repeat(4096) }]) };
  render();
  assert.equal(props.validationRef.current(), false);
  assert.match(markup(), /4096-character settings limit/);
  console.log('ConnectWise routing fields behavior tests passed.');
} finally { await server.close(); }
