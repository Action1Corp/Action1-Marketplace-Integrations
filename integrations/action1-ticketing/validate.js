const { createProviderDispatcher } = require('./providerRegistry');
const { PROVIDER_UI_DEFINITIONS, buildProviderSettingKey, readSettings } = require('./providerSettings');
const { createMarketplaceRunLogger } = require('./runtimeLogging');

async function validate(context, request = {}, dependencies = {}) {
  const dispatcher = dependencies.dispatcher || createProviderDispatcher(dependencies.registry);
  const definitions = dependencies.definitions || PROVIDER_UI_DEFINITIONS;
  const payload = request.payload && typeof request.payload === 'object' && !Array.isArray(request.payload) ? request.payload : {};
  const providerId = String(request.providerId || payload.providerId || '').trim();
  const runtimeLogger = createMarketplaceRunLogger({
    run: request.run || null,
    context,
    integrationId: 'action1-ticketing',
    env: context?.env || process.env
  });
  const operationLogger = request?.diagnostics?.logger || runtimeLogger;
  const log = async (level, event, details = {}) => {
    if (!operationLogger || typeof operationLogger[level] !== 'function') return;
    try { await operationLogger[level](event, { event, providerId, ...details }); } catch {}
  };
  const definition = definitions[providerId];
  if (!definition || definition.available !== true) {
    return { ok: false, message: 'The requested ticketing system is not available in this version.' };
  }

  const draft = request.settings && typeof request.settings === 'object'
    ? request.settings
    : payload.settings && typeof payload.settings === 'object'
      ? payload.settings
      : {};
  const keys = definition.fields.map((field) => buildProviderSettingKey(providerId, field.key));
  const saved = await readSettings(context, keys);
  const effective = {};
  for (const field of definition.fields) {
    const key = buildProviderSettingKey(providerId, field.key);
    const draftValue = draft[key];
    const isStoredMask = field.type === 'secret' && (draftValue === '***' || draft._secretModes?.[key] === 'stored');
    const isOmitted = field.type === 'secret' && !Object.prototype.hasOwnProperty.call(draft, key);
    effective[key] = isStoredMask || isOmitted ? saved[key] : draftValue;
  }
  const present = (field) => Boolean(String(effective[buildProviderSettingKey(providerId, field)] ?? '').trim());
  await log('info', 'ConnectWise Test Connection started', {
    apiRegion: effective[buildProviderSettingKey(providerId, 'ApiRegion')] || '',
    credentialsPresent: {
      companyId: present('CompanyId'),
      publicApiKey: present('PublicApiKey'),
      privateApiKey: present('PrivateApiKey')
    }
  });

  try {
    const configuration = await dispatcher.invoke({
      providerId,
      operation: 'validateConfiguration',
      input: { settings: effective, mode: 'test-connection' },
      transport: context?.http,
      logger: operationLogger
    });
    if (!configuration.ok) {
      await log('warn', 'ConnectWise Test Connection failed', {
        failedProbe: null,
        category: 'validation',
        explanation: 'Required connection settings are missing or invalid.'
      });
      return { ok: false, message: 'Check the required ticketing connection settings.', errors: configuration.errors };
    }
    const result = await dispatcher.invoke({
      providerId,
      operation: 'testConnection',
      input: { settings: effective },
      transport: context?.http,
      logger: operationLogger
    });
    await log(result.ok ? 'info' : 'warn', `ConnectWise Test Connection ${result.ok ? 'succeeded' : 'failed'}`, {
      category: result.ok ? 'success' : classifyConnectionFailure(result.code),
      ...(result.ok ? {} : { explanation: result.message || 'The connection test failed.' })
    });
    return { ok: result.ok, message: result.message || (result.ok ? 'Connection test succeeded.' : 'Connection test failed.') };
  } catch (error) {
    await log('error', 'ConnectWise Test Connection failed', {
      category: classifyConnectionFailure(error?.code),
      explanation: 'The connection test could not be completed.'
    });
    return { ok: false, message: error?.message || 'The ticketing connection could not be tested.' };
  }
}

function classifyConnectionFailure(code) {
  if (code === 'CONNECTWISE_AUTHENTICATION_FAILED') return 'authentication';
  if (code === 'CONNECTWISE_PERMISSION_DENIED') return 'authorization';
  if (code === 'CONNECTWISE_INVALID_PROBE_RESPONSE') return 'unexpected_response';
  if (code === 'CONNECTWISE_TRANSPORT_UNAVAILABLE' || code === 'CONNECTWISE_NETWORK_ERROR') return 'transport';
  if (code === 'CONNECTWISE_SERVICE_ERROR' || code === 'CONNECTWISE_RATE_LIMITED') return 'service';
  return 'validation';
}

module.exports = { validate };
