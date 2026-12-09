const { validate } = require('./validate');
const { discover } = require('./discoverSettingsOptions');
const {
  deleteHaloOrgClientMapping,
  discoverAction1MappingOptions,
  discoverHaloMappingOptions,
  previewAutoMatch,
  applyAutoMatch,
  listHaloOrgClientMappings,
  saveHaloOrgClientMapping
} = require('./mappingActions');
const { runTicketingSync } = require('./syncAction');
const { activateProvider } = require('./activateProvider');
const { saveProviderSettingsAction } = require('./saveProviderSettings');
const { completeAction, createActionDiagnostics, emit, failureCategory } = require('./runtimeDiagnostics');

function instrumentAction(operation, handler) {
  return async (context, request = {}) => {
    const diagnostics = createActionDiagnostics(context, request, operation);
    const nextRequest = { ...request, diagnostics };
    await emit(diagnostics.logger, 'info', 'Action started', { operation });
    try {
      const result = await handler(context, nextRequest);
      await completeAction(diagnostics, result);
      return result;
    } catch (error) {
      await emit(diagnostics.logger, 'error', 'Action failed', { operation, category: failureCategory(error), durationMs: Math.max(0, Date.now() - diagnostics.startedAt) });
      throw error;
    }
  };
}

async function validateConfiguration(context, request = {}) {
  const run = request.run || null;
  await run?.appendLog('Starting Action1 Ticketing configuration validation.');
  const result = await validate(context, request);
  await run?.appendLog(result.message);
  return result;
}

async function sync(context, request = {}) {
  return runTicketingSync(context, request);
}

module.exports = {
  actions: {
    'delete-ticketing-org-destination-mapping': deleteHaloOrgClientMapping,
    'discover-action1-mapping-options': discoverAction1MappingOptions,
    'discover-ticketing-mapping-options': discoverHaloMappingOptions,
    'preview-ticketing-mapping-auto-match': previewAutoMatch,
    'apply-ticketing-mapping-auto-match': applyAutoMatch,
    'discover-ticketing-settings-options': instrumentAction('ui-discovery', discover),
    'list-ticketing-org-destination-mappings': listHaloOrgClientMappings,
    'save-ticketing-org-destination-mapping': saveHaloOrgClientMapping,
    'validate-configuration': instrumentAction('test-connection', validateConfiguration),
    'save-provider-settings': instrumentAction('settings-save', saveProviderSettingsAction),
    'activate-provider': activateProvider,
    sync
  }
};
