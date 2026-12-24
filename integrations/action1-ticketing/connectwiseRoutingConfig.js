const MAX_ADDITIONAL_ROUTINGS = 3;
const MAX_SETTING_LENGTH = 4096;
const CANONICAL_SIGNALS = Object.freeze([
  'OFFLINE', 'REBOOT_REQUIRED', 'AUTOMATION_FAILED', 'VULNERABILITY', 'UPDATE'
]);
const SIGNAL_SET = new Set(CANONICAL_SIGNALS);
const ROUTE_FIELDS = Object.freeze([
  'boardId', 'initialStatusId', 'ticketTypeId', 'ticketSubtypeId', 'ticketItemId', 'priorityId', 'sourceId', 'signals'
]);

function invalid(reason) {
  throw Object.assign(new Error('connectwise_routing_settings_invalid'), {
    code: 'connectwise_routing_settings_invalid',
    reason
  });
}

function parseJsonSetting(value, settingName) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > MAX_SETTING_LENGTH) invalid(`${settingName}_size_or_type`);
  let parsed;
  try { parsed = JSON.parse(value); } catch { invalid(`${settingName}_json`); }
  return parsed;
}

function id(value, field, required = false) {
  if (typeof value !== 'string') invalid(`${field}_type`);
  const normalized = value.trim();
  if (required && !normalized) invalid(`${field}_required`);
  return normalized;
}

function parseAdditionalRoutings(value, defaultBoardId = '') {
  const parsed = parseJsonSetting(value, 'additional_routings');
  if (parsed === null) return [];
  if (!Array.isArray(parsed)) invalid('additional_routings_shape');
  if (parsed.length > MAX_ADDITIONAL_ROUTINGS) invalid('additional_routings_limit');

  const defaultBoard = String(defaultBoardId ?? '').trim();
  if (parsed.length && !defaultBoard) invalid('default_board_required');
  const boards = new Set(defaultBoard ? [defaultBoard] : []);
  const assignedSignals = new Set();
  return parsed.map((record) => {
    if (!record || typeof record !== 'object' || Array.isArray(record)) invalid('route_shape');
    const keys = Object.keys(record);
    if (keys.some((key) => !ROUTE_FIELDS.includes(key))) invalid('route_unknown_field');
    for (const field of ROUTE_FIELDS) if (!Object.prototype.hasOwnProperty.call(record, field)) invalid(`route_missing_${field}`);

    const route = {
      boardId: id(record.boardId, 'board_id', true),
      initialStatusId: id(record.initialStatusId, 'initial_status_id', true),
      ticketTypeId: id(record.ticketTypeId, 'ticket_type_id', true),
      ticketSubtypeId: id(record.ticketSubtypeId, 'ticket_subtype_id'),
      ticketItemId: id(record.ticketItemId, 'ticket_item_id'),
      priorityId: id(record.priorityId, 'priority_id'),
      sourceId: id(record.sourceId, 'source_id'),
      signals: record.signals
    };
    if (boards.has(route.boardId)) invalid('duplicate_board');
    boards.add(route.boardId);
    if (!Array.isArray(route.signals) || route.signals.length === 0) invalid('signals_required');
    const localSignals = new Set();
    for (const signal of route.signals) {
      if (typeof signal !== 'string' || !SIGNAL_SET.has(signal)) invalid('unknown_signal');
      if (localSignals.has(signal) || assignedSignals.has(signal)) invalid('duplicate_signal');
      localSignals.add(signal);
      assignedSignals.add(signal);
    }
    return { ...route, signals: CANONICAL_SIGNALS.filter((signal) => localSignals.has(signal)) };
  });
}

function parseBoardClosedStatusRules(value) {
  const parsed = parseJsonSetting(value, 'board_closed_status_rules');
  if (parsed === null) return null;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) invalid('board_rules_shape');
  const rules = {};
  for (const [rawBoardId, rawStatusIds] of Object.entries(parsed)) {
    const boardId = rawBoardId.trim();
    if (!boardId || boardId !== rawBoardId || !Array.isArray(rawStatusIds)) invalid('board_rule_entry');
    const statuses = [];
    const seen = new Set();
    for (const rawStatusId of rawStatusIds) {
      const statusId = id(rawStatusId, 'closed_status_id', true);
      if (seen.has(statusId)) invalid('duplicate_closed_status');
      seen.add(statusId);
      statuses.push(statusId);
    }
    rules[boardId] = statuses;
  }
  return rules;
}

function serializeSetting(value, settingName) {
  const serialized = JSON.stringify(value);
  if (serialized.length > MAX_SETTING_LENGTH) invalid(`${settingName}_size`);
  return serialized;
}

function normalizeAdditionalRoutings(value, defaultBoardId = '') {
  const routes = parseAdditionalRoutings(value, defaultBoardId);
  return routes.length ? serializeSetting(routes, 'additional_routings') : '';
}

function normalizeBoardClosedStatusRules(value) {
  const rules = parseBoardClosedStatusRules(value);
  return rules === null ? '' : serializeSetting(rules, 'board_closed_status_rules');
}

function initializeBoardClosedStatusRules(defaultBoardId, legacyClosedStatusIds) {
  const boardId = String(defaultBoardId ?? '').trim();
  if (!boardId) return {};
  if (!Array.isArray(legacyClosedStatusIds)) invalid('legacy_closed_status_ids_shape');
  const statuses = [];
  const seen = new Set();
  for (const rawStatusId of legacyClosedStatusIds) {
    const statusId = id(rawStatusId, 'closed_status_id', true);
    if (!seen.has(statusId)) { seen.add(statusId); statuses.push(statusId); }
  }
  const rules = { [boardId]: statuses };
  serializeSetting(rules, 'board_closed_status_rules');
  return rules;
}

function mergeBoardClosedStatusRule(existingRules, boardId, closedStatusIds) {
  const current = existingRules === null ? {} : parseBoardClosedStatusRules(JSON.stringify(existingRules));
  const normalizedBoardId = String(boardId ?? '').trim();
  if (!normalizedBoardId) invalid('board_id_required');
  if (!Array.isArray(closedStatusIds)) invalid('closed_status_ids_shape');
  const statuses = [];
  const seen = new Set();
  for (const rawStatusId of closedStatusIds) {
    const statusId = id(rawStatusId, 'closed_status_id', true);
    if (!seen.has(statusId)) { seen.add(statusId); statuses.push(statusId); }
  }
  const merged = { ...current, [normalizedBoardId]: statuses };
  serializeSetting(merged, 'board_closed_status_rules');
  return merged;
}

function normalizeConnectWiseRoutingSettings(settings = {}) {
  const source = settings && typeof settings === 'object' ? settings : {};
  const prefix = 'TicketingProvider_connectwise_psa_';
  const boardId = String(source[`${prefix}ServiceBoardId`] ?? '').trim();
  const legacyClosedStatusIds = String(source[`${prefix}AdditionalClosedStatusIds`] ?? '')
    .split(',').map((value) => value.trim()).filter(Boolean);
  if (source[`${prefix}AdditionalRoutings`] && !boardId) invalid('default_board_required');
  const additionalRoutings = parseAdditionalRoutings(source[`${prefix}AdditionalRoutings`], boardId);
  const boardClosedStatusRules = parseBoardClosedStatusRules(source[`${prefix}BoardClosedStatusRules`]);
  return {
    additionalRoutings,
    boardClosedStatusRules,
    legacyClosedStatusIds,
    initializedBoardClosedStatusRules: boardClosedStatusRules === null
      ? initializeBoardClosedStatusRules(boardId, legacyClosedStatusIds)
      : boardClosedStatusRules
  };
}

function resolveAdditionalRouting(signalType, settings = {}) {
  const normalizedSignalType = String(signalType ?? '').trim();
  if (!SIGNAL_SET.has(normalizedSignalType)) return null;
  const source = settings && typeof settings === 'object' ? settings : {};
  const prefix = 'TicketingProvider_connectwise_psa_';
  const defaultBoardId = source[`${prefix}ServiceBoardId`] ?? '';
  const additionalRoutings = parseAdditionalRoutings(source[`${prefix}AdditionalRoutings`], defaultBoardId);
  return additionalRoutings.find((route) => route.signals.includes(normalizedSignalType)) || null;
}

module.exports = {
  CANONICAL_SIGNALS,
  MAX_ADDITIONAL_ROUTINGS,
  MAX_SETTING_LENGTH,
  initializeBoardClosedStatusRules,
  mergeBoardClosedStatusRule,
  normalizeAdditionalRoutings,
  normalizeBoardClosedStatusRules,
  normalizeConnectWiseRoutingSettings,
  parseAdditionalRoutings,
  parseBoardClosedStatusRules,
  resolveAdditionalRouting
};
