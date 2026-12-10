const assert = require('assert');

const { loadRuntimeConfig } = require('../runtimeConfig');
const { runStage4CandidatePipeline } = require('../stage4CandidatePipeline');
const { buildProviderSettingKey } = require('../providerSettings');

const providerKey = (name) => buildProviderSettingKey('connectwise-psa', name);

async function loadConfiguredRuntime() {
  const settings = {
    TicketingActiveProvider: 'connectwise-psa',
    TicketingExistingOpenTicketBehavior: 'update_existing_open',
    TicketingOfflineEnabled: 'false',
    TicketingRebootRequiredEnabled: 'true',
    TicketingRebootRequiredAgeThresholdEnabled: 'false',
    TicketingAutomationFailedEnabled: 'false',
    TicketingVulnerabilitySeverities: '',
    TicketingUpdateSeverities: '',
    [providerKey('ApiRegion')]: 'NA',
    [providerKey('CompanyId')]: 'example-company',
    [providerKey('PublicApiKey')]: 'synthetic-public-key',
    [providerKey('PrivateApiKey')]: 'synthetic-private-key',
    [providerKey('ServiceBoardId')]: 'board-1',
    [providerKey('InitialStatusId')]: 'status-1',
    [providerKey('TicketTypeId')]: 'type-1'
  };
  const context = {
    settings: { all: async (keys) => Object.fromEntries(keys.filter((key) => key in settings).map((key) => [key, settings[key]])) },
    db: { all: async () => [{
      id: 17,
      provider_id: 'connectwise-psa',
      action1_org_id: 'org-1',
      action1_org_name: 'Contoso Manufacturing',
      destination_id: '12',
      destination_name: 'Contoso Manufacturing PSA',
      enabled: 1
    }] }
  };
  return loadRuntimeConfig(context);
}

async function run() {
  const config = await loadConfiguredRuntime();
  assert.strictEqual(config.providerId, 'connectwise-psa');
  assert.strictEqual(config.providerSettings[providerKey('ServiceBoardId')], 'board-1');
  assert.strictEqual(config.providerSettings[providerKey('InitialStatusId')], 'status-1');
  assert.strictEqual(config.providerSettings[providerKey('TicketTypeId')], 'type-1');
  assert.strictEqual(config.ticketDestination.ticketTypeId, '', 'provider routing must not be copied into legacy shared/Halo fields');
  assert.deepStrictEqual(config.ticketDestination.closedStatusIds, [], 'provider status configuration must not be required by candidate qualification');

  const qualifying = runStage4CandidatePipeline({
    config,
    action1Organizations: [{ id: 'org-1', name: 'Contoso Manufacturing' }],
    action1EndpointsByOrg: { 'org-1': [{ id: 'endpoint-1', reboot_required: true }] },
    now: '2026-12-09T12:00:00Z'
  });
  assert.deepStrictEqual(qualifying.summary.skippedByReason, {}, 'valid ConnectWise provider config must not be rejected by shared candidate config validation');
  assert.strictEqual(qualifying.candidates.length, 1, 'a qualifying endpoint should produce one candidate');
  assert.strictEqual(qualifying.candidates[0].signal.type, 'REBOOT_REQUIRED');
  assert.strictEqual(qualifying.candidates[0].identity.key, '17|endpoint-1|REBOOT_REQUIRED');
  assert.strictEqual(qualifying.candidates[0].routing.destinationId, '12', 'candidate routing should carry the provider-neutral mapped destination');
  assert.strictEqual(Object.hasOwn(qualifying.candidates[0].routing, 'haloClientId'), false, 'shared candidate routing must not require Halo-specific naming');

  const nonqualifying = runStage4CandidatePipeline({
    config,
    action1Organizations: [{ id: 'org-1', name: 'Contoso Manufacturing' }],
    action1EndpointsByOrg: { 'org-1': [{ id: 'endpoint-2', reboot_required: false }] },
    now: '2026-12-09T12:00:00Z'
  });
  assert.strictEqual(nonqualifying.candidates.length, 0, 'nonqualifying endpoints must remain excluded');
  assert.strictEqual(nonqualifying.skipped[0].detail, 'reboot_not_required');

  const invalidProviderRoute = { ...config, providerSettings: {} };
  const candidateDespiteProviderRouteAbsence = runStage4CandidatePipeline({
    config: invalidProviderRoute,
    action1Organizations: [{ id: 'org-1', name: 'Contoso Manufacturing' }],
    action1EndpointsByOrg: { 'org-1': [{ id: 'endpoint-3', reboot_required: true }] },
    now: '2026-12-09T12:00:00Z'
  });
  assert.strictEqual(candidateDespiteProviderRouteAbsence.candidates.length, 1, 'candidate qualification is provider-neutral; provider preflight remains responsible for blocking writes');
}

run().catch((error) => {
  process.stderr.write(`${error.stack || error}\n`);
  process.exitCode = 1;
});
