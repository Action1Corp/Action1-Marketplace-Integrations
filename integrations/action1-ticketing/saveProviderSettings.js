const { saveProviderSettings } = require('./providerSettings');
const { INITIAL_PROVIDER_ID, createProviderDispatcher } = require('./providerRegistry');
const { PROVIDER_UI_DEFINITIONS, buildProviderSettingKey, getOwnedSettingKeys, readSettings } = require('./providerSettings');
const { createMarketplaceRunLogger } = require('./runtimeLogging');
const { emit } = require('./runtimeDiagnostics');

async function saveProviderSettingsAction(context, request = {}) {
  const providerId = request.providerId !== undefined ? request.providerId : request.payload?.providerId;
  const resolvedRequest = { ...request, providerId };
  const runtimeLogger = resolvedRequest?.diagnostics?.logger || createMarketplaceRunLogger({
    run: resolvedRequest?.run || null,
    context,
    integrationId: 'action1-ticketing',
    env: context?.env || process.env
  });
  let operation = 'connection-save';
  if (providerId === INITIAL_PROVIDER_ID) {
    const keys = getOwnedSettingKeys(INITIAL_PROVIDER_ID, PROVIDER_UI_DEFINITIONS);
    const saved = await readSettings(context, keys);
    const draft = resolvedRequest.settings && typeof resolvedRequest.settings === 'object' ? resolvedRequest.settings : {};
    const routeFields = ['ServiceBoardId', 'InitialStatusId', 'TicketTypeId', 'TicketSubtypeId', 'TicketItemId', 'PriorityId', 'SourceId', 'AdditionalClosedStatusIds'];
    const hasRoutingSubmission = routeFields.some((field) => Object.prototype.hasOwnProperty.call(draft, buildProviderSettingKey(INITIAL_PROVIDER_ID, field)));
    operation = resolvedRequest.diagnostics?.operation === 'settings-save'
      ? (hasRoutingSubmission ? 'ticket-configuration-save' : 'page-settings-save')
      : 'connection-save';
    const effective = { ...saved, ...draft };
    const privateKey = buildProviderSettingKey(INITIAL_PROVIDER_ID, 'PrivateApiKey');
    if (draft[privateKey] === '***' || draft._secretModes?.[privateKey] === 'stored' || draft[privateKey] === undefined) effective[privateKey] = saved[privateKey] || '';
    await emit(runtimeLogger, 'info', 'Settings resolution completed', {
      operation,
      providerId,
      savedConnectionResolved: true,
      storedSecretResolved: Boolean(String(effective[privateKey] || '').trim()),
      credentialsPresent: {
        companyId: Boolean(String(effective[buildProviderSettingKey(INITIAL_PROVIDER_ID, 'CompanyId')] || '').trim()),
        publicApiKey: Boolean(String(effective[buildProviderSettingKey(INITIAL_PROVIDER_ID, 'PublicApiKey')] || '').trim()),
        privateApiKey: Boolean(String(effective[privateKey] || '').trim())
      },
      routingSettingsPresent: hasRoutingSubmission
    });
    if (hasRoutingSubmission) {
      const validation = await createProviderDispatcher().invoke({
        providerId: INITIAL_PROVIDER_ID,
        operation: 'validateConfiguration',
        input: { mode: 'settings-save', settings: effective },
        connection: effective,
        transport: context?.http,
        logger: runtimeLogger
      });
      if (!validation.ok) {
        await emit(runtimeLogger, 'warn', 'Settings persistence skipped', { operation, validation: 'failed', writesAttempted: false, category: 'routing-validation' });
        return { ok: false, message: 'One or more ConnectWise Ticket Configuration selections could not be validated. Refresh discovery and review the required fields.' };
      }
      await emit(runtimeLogger, 'info', 'Settings validation completed', { operation, validation: 'passed' });
    }
  }
  const result = await saveProviderSettings(context, resolvedRequest);
  if (!result.ok && !result.partial) {
    const reason = result.code === 'provider_setting_required' ? 'missing_required_value'
      : result.code === 'common_setting_invalid' ? 'invalid_common_setting'
        : result.code === 'provider_setting_invalid' ? 'provider_setting_invalid'
          : result.code === 'ticketing_provider_unavailable' ? 'provider_unavailable' : 'persistence_rejected';
    await emit(runtimeLogger, 'warn', 'Settings persistence rejected', {
      operation,
      status: 'failed',
      category: 'provider_setting_validation',
      ...(result.field ? { field: result.field } : {}),
      reason,
      writesAttempted: false
    });
  }
  await emit(runtimeLogger, result.ok ? 'info' : 'warn', 'Settings persistence completed', {
    operation,
    status: result.ok ? 'succeeded' : 'failed',
    writesStarted: Boolean(result.ok || result.partial),
    writesCompleted: Boolean(result.ok),
    ...(result.partial ? { category: 'partial_persistence' } : {})
  });
  return result;
}

module.exports = { saveProviderSettingsAction };
