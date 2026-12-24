const assert = require('assert');
const { buildProviderSettingKey, getOwnedSettingKeys, filterSettingsForOwner } = require('../providerSettings');

function run() {
  const providers = {
    alpha: { fields: [{ key: 'ClientId' }, { key: 'ClientSecret', type: 'secret' }], accountSelectors: ['Tenant'] },
    beta: { fields: [{ key: 'ClientId' }, { key: 'Route' }] }
  };
  assert.strictEqual(buildProviderSettingKey('alpha', 'ClientId'), 'TicketingProvider_alpha_ClientId');
  assert.notStrictEqual(buildProviderSettingKey('alpha', 'ClientId'), buildProviderSettingKey('beta', 'ClientId'));
  const alphaKeys = getOwnedSettingKeys('alpha', providers);
  const input = {
    TicketingOfflineEnabled: 'false', TicketingActiveProvider: 'beta',
    TicketingProvider_alpha_ClientId: 'a', TicketingProvider_beta_ClientId: 'b',
    unrelated: 'x'
  };
  assert.deepStrictEqual(filterSettingsForOwner(input, 'alpha', providers), {
    TicketingOfflineEnabled: 'false', TicketingProvider_alpha_ClientId: 'a'
  });
  assert(alphaKeys.includes('TicketingProvider_alpha_ClientSecret'));

  const connectwiseKeys = getOwnedSettingKeys('connectwise-psa');
  assert(connectwiseKeys.includes('TicketingProvider_connectwise_psa_AdditionalRoutings'));
  assert(connectwiseKeys.includes('TicketingProvider_connectwise_psa_BoardClosedStatusRules'));
  const owned = filterSettingsForOwner({
    TicketingProvider_connectwise_psa_AdditionalRoutings: '[]',
    TicketingProvider_connectwise_psa_BoardClosedStatusRules: '{}',
    TicketingProvider_other_provider_AdditionalRoutings: '[]'
  }, 'connectwise-psa');
  assert.deepStrictEqual(owned, {
    TicketingProvider_connectwise_psa_AdditionalRoutings: '[]',
    TicketingProvider_connectwise_psa_BoardClosedStatusRules: '{}'
  }, 'new routing settings remain provider-owned');
}

run();
