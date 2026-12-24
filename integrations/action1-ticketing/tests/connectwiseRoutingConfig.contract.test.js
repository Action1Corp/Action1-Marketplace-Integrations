const assert = require('node:assert/strict');
const {
  initializeBoardClosedStatusRules,
  mergeBoardClosedStatusRule,
  normalizeAdditionalRoutings,
  normalizeBoardClosedStatusRules,
  normalizeConnectWiseRoutingSettings,
  parseAdditionalRoutings,
  parseBoardClosedStatusRules
} = require('../connectwiseRoutingConfig');

const PREFIX = 'TicketingProvider_connectwise_psa_';
const route = (overrides = {}) => ({
  boardId: 'board-2', initialStatusId: 'status-2', ticketTypeId: 'type-2', ticketSubtypeId: '',
  ticketItemId: '', priorityId: '', sourceId: '', signals: ['UPDATE', 'VULNERABILITY'], ...overrides
});
const stored = (routes) => JSON.stringify(routes);
const invalidRoute = (overrides) => assert.throws(() => parseAdditionalRoutings(stored([route(overrides)]), 'board-1'));

assert.deepEqual(parseAdditionalRoutings(undefined, 'board-1'), []);
assert.deepEqual(parseAdditionalRoutings('', 'board-1'), []);
assert.deepEqual(parseAdditionalRoutings(stored([route()]), 'board-1')[0].signals, ['VULNERABILITY', 'UPDATE']);
assert.equal(parseAdditionalRoutings(stored([route(), route({ boardId: 'board-3', signals: ['OFFLINE'] }), route({ boardId: 'board-4', signals: ['REBOOT_REQUIRED'] })]), 'board-1').length, 3);
assert.throws(() => parseAdditionalRoutings(stored([route(), route({ boardId: 'board-3', signals: ['OFFLINE'] }), route({ boardId: 'board-4', signals: ['REBOOT_REQUIRED'] }), route({ boardId: 'board-5', signals: ['AUTOMATION_FAILED'] })]), 'board-1'), /connectwise_routing_settings_invalid/);
assert.throws(() => parseAdditionalRoutings(stored([route(), route({ boardId: 'board-3', signals: ['UPDATE'] })]), 'board-1'), /connectwise_routing_settings_invalid/);
assert.throws(() => parseAdditionalRoutings(stored([route({ boardId: 'board-1' })]), 'board-1'), /connectwise_routing_settings_invalid/);
assert.throws(() => parseAdditionalRoutings(stored([route(), route({ boardId: 'board-2', signals: ['OFFLINE'] })]), 'board-1'), /connectwise_routing_settings_invalid/);
invalidRoute({ signals: [] });
invalidRoute({ signals: ['NOT_A_SIGNAL'] });
invalidRoute({ boardId: '' });
invalidRoute({ initialStatusId: '' });
invalidRoute({ ticketTypeId: '' });
assert.throws(() => parseAdditionalRoutings('{', 'board-1'), /connectwise_routing_settings_invalid/);
assert.throws(() => parseAdditionalRoutings(stored([{ ...route(), extra: true }]), 'board-1'), /connectwise_routing_settings_invalid/);
const missingRequiredField = route();
delete missingRequiredField.ticketTypeId;
assert.throws(() => parseAdditionalRoutings(stored([missingRequiredField]), 'board-1'), /connectwise_routing_settings_invalid/);
assert.throws(() => parseAdditionalRoutings(stored([route({ boardId: 'board-3', signals: ['UPDATE', 'UPDATE'] })]), 'board-1'), /connectwise_routing_settings_invalid/);
assert.throws(() => parseAdditionalRoutings(stored([route()]), ''), /connectwise_routing_settings_invalid/, 'a saved Additional Routing requires a configured Default Board');

const rules = { 'board-1': ['4', '5'], 'old-board': ['9'] };
assert.deepEqual(parseBoardClosedStatusRules(JSON.stringify(rules)), rules);
assert.deepEqual(JSON.parse(normalizeBoardClosedStatusRules(JSON.stringify(rules))), rules);
assert.throws(() => parseBoardClosedStatusRules('{'), /connectwise_routing_settings_invalid/);
assert.throws(() => parseBoardClosedStatusRules(JSON.stringify({ 'board-1': '4' })), /connectwise_routing_settings_invalid/);
assert.throws(() => parseBoardClosedStatusRules(JSON.stringify({ 'board-1': ['4', '4'] })), /connectwise_routing_settings_invalid/);
assert.deepEqual(initializeBoardClosedStatusRules('board-1', ['4', '5', '4']), { 'board-1': ['4', '5'] });
assert.deepEqual(initializeBoardClosedStatusRules('', ['4']), {});
assert.deepEqual(mergeBoardClosedStatusRule(rules, 'board-2', ['7']), { ...rules, 'board-2': ['7'] });
assert.deepEqual(mergeBoardClosedStatusRule(rules, 'board-1', ['8']), { 'board-1': ['8'], 'old-board': ['9'] }, 'editing a Board rule retains rules for other Boards');

const oldSettings = {
  [`${PREFIX}ServiceBoardId`]: 'board-1',
  [`${PREFIX}AdditionalClosedStatusIds`]: '4,5'
};
const legacy = normalizeConnectWiseRoutingSettings(oldSettings);
assert.deepEqual(legacy.additionalRoutings, []);
assert.equal(legacy.boardClosedStatusRules, null, 'absence remains distinguishable for legacy runtime classification');
assert.deepEqual(legacy.initializedBoardClosedStatusRules, { 'board-1': ['4', '5'] }, 'initialization is deterministic from Default Board and legacy IDs');
const explicit = normalizeConnectWiseRoutingSettings({
  ...oldSettings,
  [`${PREFIX}AdditionalRoutings`]: stored([route()]),
  [`${PREFIX}BoardClosedStatusRules`]: JSON.stringify({ 'board-1': ['4', '5'], 'board-2': ['7'] })
});
assert.equal(explicit.additionalRoutings.length, 1);
assert.deepEqual(explicit.initializedBoardClosedStatusRules, { 'board-1': ['4', '5'], 'board-2': ['7'] });

const exactLengthRoute = route({ boardId: '' });
const baseLength = JSON.stringify([exactLengthRoute]).length;
exactLengthRoute.boardId = 'x'.repeat(4096 - baseLength);
const exactValue = JSON.stringify([exactLengthRoute]);
assert.equal(exactValue.length, 4096);
assert.equal(normalizeAdditionalRoutings(exactValue, 'board-1').length, 4096, 'the package setting boundary is accepted');
assert.throws(() => normalizeAdditionalRoutings(`${exactValue} `, 'board-1'), /connectwise_routing_settings_invalid/, 'oversize serialized values are rejected');
assert.throws(() => normalizeBoardClosedStatusRules(JSON.stringify({ ['x'.repeat(4090)]: [] })), /connectwise_routing_settings_invalid/);

console.log('ConnectWise routing configuration contract tests passed.');
