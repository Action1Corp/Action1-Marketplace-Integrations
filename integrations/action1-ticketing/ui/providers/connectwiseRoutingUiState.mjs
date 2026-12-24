export const PREFIX = 'TicketingProvider_connectwise_psa_';
export const ROUTES_KEY = `${PREFIX}AdditionalRoutings`;
export const RULES_KEY = `${PREFIX}BoardClosedStatusRules`;
export const LEGACY_CLOSED_KEY = `${PREFIX}AdditionalClosedStatusIds`;
export const BOARD_KEY = `${PREFIX}ServiceBoardId`;
export const SIGNALS = Object.freeze(['OFFLINE', 'REBOOT_REQUIRED', 'AUTOMATION_FAILED', 'VULNERABILITY', 'UPDATE']);
export const SIGNAL_LABELS = Object.freeze({ OFFLINE: 'Endpoint offline', REBOOT_REQUIRED: 'Reboot required', AUTOMATION_FAILED: 'Automation failures', VULNERABILITY: 'Vulnerabilities', UPDATE: 'Missing updates' });
const fields = ['boardId', 'initialStatusId', 'ticketTypeId', 'ticketSubtypeId', 'ticketItemId', 'priorityId', 'sourceId', 'signals'];
const blankRoute = () => ({ boardId: '', initialStatusId: '', ticketTypeId: '', ticketSubtypeId: '', ticketItemId: '', priorityId: '', sourceId: '', signals: [] });

export function readRoutes(settings = {}) {
  const value = settings[ROUTES_KEY];
  if (!value) return [];
  const parsed = JSON.parse(value);
  if (!Array.isArray(parsed) || parsed.length > 3) throw new Error('Additional Routings must contain no more than three routes.');
  return parsed.map((route) => {
    if (!route || typeof route !== 'object' || Object.keys(route).some((key) => !fields.includes(key))) throw new Error('An Additional Routing has an unsupported structure.');
    return { ...blankRoute(), ...route, signals: Array.isArray(route.signals) ? route.signals : [] };
  });
}

export function serializeRoutes(routes, settings = {}) {
  const complete = routes.filter((route) => route.boardId || route.signals.length || route.initialStatusId || route.ticketTypeId);
  if (complete.length > 3) throw new Error('No more than three Additional Routings are allowed.');
  const assignments = new Set();
  const boards = new Set([String(settings[BOARD_KEY] || '')].filter(Boolean));
  for (const route of complete) {
    if (!route.boardId || !route.initialStatusId || !route.ticketTypeId || !route.signals.length) throw new Error('Complete each Additional Routing with a Service Board, Initial Ticket Status, Ticket Type, and at least one signal.');
    if (boards.has(route.boardId)) throw new Error('Each routing must use a different Service Board.');
    boards.add(route.boardId);
    for (const signal of route.signals) {
      if (!SIGNALS.includes(signal) || assignments.has(signal)) throw new Error('Each signal can be assigned to only one Additional Routing.');
      assignments.add(signal);
    }
  }
  const value = complete.length ? JSON.stringify(complete) : '';
  if (value.length > 4096) throw new Error('Additional Routings exceed the 4096-character settings limit.');
  return value;
}

export function withRouteSettings(settings, route) {
  const next = { ...settings };
  for (const field of fields.slice(0, 7)) next[`${PREFIX}${({ boardId: 'ServiceBoardId', initialStatusId: 'InitialStatusId', ticketTypeId: 'TicketTypeId', ticketSubtypeId: 'TicketSubtypeId', ticketItemId: 'TicketItemId', priorityId: 'PriorityId', sourceId: 'SourceId' })[field]}`] = route[field];
  let rules = {};
  try { rules = settings[RULES_KEY] ? JSON.parse(settings[RULES_KEY]) : {}; } catch { rules = {}; }
  next[LEGACY_CLOSED_KEY] = (rules[route.boardId] || []).join(',');
  return next;
}

export function updateRouteFromSettings(route, settings) {
  return { ...route, boardId: settings[`${PREFIX}ServiceBoardId`] || '', initialStatusId: settings[`${PREFIX}InitialStatusId`] || '', ticketTypeId: settings[`${PREFIX}TicketTypeId`] || '', ticketSubtypeId: settings[`${PREFIX}TicketSubtypeId`] || '', ticketItemId: settings[`${PREFIX}TicketItemId`] || '', priorityId: settings[`${PREFIX}PriorityId`] || '', sourceId: settings[`${PREFIX}SourceId`] || '' };
}

export function initializeRules(settings, savedSettings = settings, boardId = settings[BOARD_KEY]) {
  const current = settings[RULES_KEY];
  let rules;
  if (current) rules = parseRules(current);
  else {
    const savedBoard = String(savedSettings[BOARD_KEY] || '');
    const ids = String(savedSettings[LEGACY_CLOSED_KEY] || '').split(',').map((id) => id.trim()).filter(Boolean);
    rules = savedBoard ? { [savedBoard]: [...new Set(ids)] } : {};
  }
  const key = String(boardId || '');
  if (key && !Object.hasOwn(rules, key)) rules = { ...rules, [key]: [] };
  const serialized = JSON.stringify(rules);
  if (serialized.length > 4096) throw new Error('Board closed status rules exceed the 4096-character settings limit.');
  return { ...settings, [RULES_KEY]: serialized };
}

export function updateBoardStatuses(settings, savedSettings, boardId, statusIds, isDefault = false) {
  const initialized = initializeRules(settings, savedSettings, boardId);
  const rules = { ...parseRules(initialized[RULES_KEY]), [boardId]: [...new Set(statusIds)] };
  const serialized = JSON.stringify(rules);
  if (serialized.length > 4096) throw new Error('Board closed status rules exceed the 4096-character settings limit.');
  return { ...initialized, [RULES_KEY]: serialized, ...(isDefault ? { [LEGACY_CLOSED_KEY]: statusIds.join(',') } : {}) };
}

export function validateConnectWiseRoutingSettings(settings, savedSettings = settings) {
  const routesValue = settings[ROUTES_KEY] || '';
  const routes = JSON.parse(routesValue || '[]');
  if (!Array.isArray(routes) || routes.length > 3) throw new Error('Additional Routings must be a valid list of no more than three routes.');
  const boards = new Set([String(settings[BOARD_KEY] || '')].filter(Boolean));
  const signals = new Set();
  for (const route of routes) {
    if (!route || typeof route !== 'object' || Object.keys(route).some((key) => !fields.includes(key))) throw new Error('An Additional Routing has an unsupported structure.');
    if (fields.some((key) => !Object.hasOwn(route, key))) throw new Error('An Additional Routing is missing required routing fields.');
    if (fields.slice(0, 7).some((key) => typeof route[key] !== 'string') || !Array.isArray(route.signals)) throw new Error('An Additional Routing contains invalid field values.');
    if (!route.boardId || !route.initialStatusId || !route.ticketTypeId || !Array.isArray(route.signals) || !route.signals.length) throw new Error('Complete each Additional Routing with a Service Board, Initial Ticket Status, Ticket Type, and at least one signal.');
    if (boards.has(route.boardId)) throw new Error('Each routing must use a different Service Board.');
    boards.add(route.boardId);
    for (const signal of route.signals) {
      if (!SIGNALS.includes(signal) || signals.has(signal)) throw new Error('Each signal can be assigned to only one Additional Routing.');
      signals.add(signal);
    }
  }
  const rulesValue = settings[RULES_KEY];
  if (rulesValue) parseRules(rulesValue);
  else if (routes.length && savedSettings[BOARD_KEY]) initializeRules(settings, savedSettings, savedSettings[BOARD_KEY]);
  if (typeof routesValue !== 'string' || routesValue.length > 4096 || typeof rulesValue === 'string' && rulesValue.length > 4096) throw new Error('Routing settings exceed the 4096-character settings limit.');
  return true;
}

function parseRules(value) {
  const rules = JSON.parse(value || '{}');
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) throw new Error('Board closed status rules must be a valid object.');
  for (const [board, statuses] of Object.entries(rules)) if (!board || !Array.isArray(statuses) || statuses.some((id) => typeof id !== 'string' || !id.trim())) throw new Error('Board closed status rules contain an invalid entry.');
  return rules;
}

export function newRoute() { return blankRoute(); }

export function resolveRoutingOptionLabel(options, id, noun, { loading = false, loaded = false } = {}) {
  if (!id) return 'Not configured';
  const option = (Array.isArray(options) ? options : []).find((item) => String(item.id) === String(id));
  if (option?.label) return option.label;
  if (loading) return `Loading ${noun}…`;
  return loaded ? `${noun} unavailable` : `${noun} not loaded`;
}

export function createDiscoveryFingerprint(settings, providerId, connectionKeys = [], boardOverride = '') {
  return JSON.stringify({
    providerId,
    connection: connectionKeys.map((key) => [key, settings?.[key] || '']),
    boardId: boardOverride || settings?.[BOARD_KEY] || '',
    // ConnectWise returns all types and associations for the board. Type edits
    // only filter those choices locally and do not start a replacement request.
    ticketTypeId: providerId === 'connectwise-psa' ? undefined : settings?.[`${PREFIX}TicketTypeId`] || ''
  });
}

export function beginDiscoveryEpoch(defaultCounter, routeCounters, boardId = '') {
  if (!boardId) return { kind: 'default', id: ++defaultCounter.current };
  const id = (routeCounters.current.get(boardId) || 0) + 1;
  routeCounters.current.set(boardId, id);
  return { kind: 'board', boardId, id };
}

export function isDiscoveryEpochCurrent(epoch, defaultCounter, routeCounters, activeProviderId, requestProviderId) {
  if (!epoch || activeProviderId !== requestProviderId) return false;
  return epoch.kind === 'board'
    ? routeCounters.current.get(epoch.boardId) === epoch.id
    : defaultCounter.current === epoch.id;
}
