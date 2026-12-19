const { loadRuntimeConfig, loadRuntimeSnapshot, loadProviderRuntimeConfig } = require('./runtimeConfig');
const { createAction1Client } = require('./action1Api');
const { createDbCorrelationStore } = require('./correlationStore');
const { createDbSignalWatermarkStore } = require('./signalWatermarkStore');
const { runStage4CandidatePipeline } = require('./stage4CandidatePipeline');
const { createLifecycleRunService } = require('./lifecycleRunService');
const { createProviderDispatcher, resolveProvider, PROVIDER_REGISTRY } = require('./providerRegistry');
const { createMarketplaceRunLogger, LOG_EVENT_TYPES, LOG_LEVELS } = require('./runtimeLogging');

async function runTicketingSync(context, request = {}, dependencies = {}) {
  const run = request.run || null;
  const runStartedAt = Date.now();
  const runLogger = createMarketplaceRunLogger({
    run,
    context,
    integrationId: 'action1-ticketing'
  });

  try {
    await runLogger.info('Loading Action1 Ticketing runtime configuration.');
    const runtimeConfigLoader = dependencies.runtimeConfigLoader;
    let runtimeConfig = runtimeConfigLoader
      ? await runtimeConfigLoader(context)
      : await loadRuntimeSnapshot(context);
    const provider = getRecordedProvider(runtimeConfig.providerId, dependencies.providerRegistry || PROVIDER_REGISTRY);
    const trigger = normalizeTrigger(request?.trigger);
    await runLogger.emit({
      runId: 'action1-ticketing-sync',
      level: LOG_LEVELS.INFO,
      eventType: LOG_EVENT_TYPES.RUN_START,
      message: 'Starting Action1 Ticketing sync.',
      context: { trigger, providerId: provider.providerId, providerLabel: provider.providerLabel }
    });
    const executionPlan = buildSignalExecutionPlan(runtimeConfig);
    runLogger.configure({
      diagnosticLoggingEnabled: runtimeConfig.operationalSafeguards?.enableDebugLogging
    });

    const requiredErrors = validateRuntimeConfig(runtimeConfig);
    await runLogger.info('Action1 Ticketing runtime configuration loaded.', {
      mappedOrganizations: Array.isArray(runtimeConfig.orgClientMappings) ? runtimeConfig.orgClientMappings.length : 0,
      enabledSignals: executionPlan.enabledSignals
    });

    if (executionPlan.enabledSignals.length === 0) {
      const summary = emptySummary();
      const details = buildRunDetails(summary, {
        notes: ['No enabled signals are configured. Nothing to process.'],
        provider
      });
      const durationMs = Date.now() - runStartedAt;

      await runLogger.info('Action1 Ticketing sync completed as a no-op because no signals are enabled.');
      await run?.setAssetsProcessed?.(0);
      await runLogger.emit({
        runId: 'action1-ticketing-sync',
        level: LOG_LEVELS.INFO,
        eventType: LOG_EVENT_TYPES.RUN_END,
        message: 'Action1 Ticketing sync completed as a no-op because no signals are enabled.',
        context: {
          durationMs,
          enabledSignals: executionPlan.enabledSignals,
          candidatesSeen: 0,
          created: 0,
          updated: 0,
          skipped: 0,
          failed: 0
        }
      });

      return {
        ok: true,
        applicationOutcome: 'Completed',
        message: 'Action1 Ticketing sync completed: no signals are enabled.',
        details,
        providerId: provider.providerId,
        providerLabel: provider.providerLabel,
        summary,
        assetsProcessed: 0,
        collection: {
          organizationsSeen: 0,
          orgFailures: 0
        }
      };
    }

    if (!dependencies.providerDispatcher) {
      const activeProvider = resolveProvider(runtimeConfig.providerId);
      if (!activeProvider.ok) {
        await runLogger.warn(activeProvider.error.message);
        await run?.setAssetsProcessed?.(0);
        return createPreflightFailure(activeProvider.error.message, provider);
      }
    }

    if (!runtimeConfigLoader && !runtimeConfig.providerRuntimeLoaded) {
      runtimeConfig = await loadProviderRuntimeConfig(context, runtimeConfig);
    }

    const providerDispatcher = dependencies.providerDispatcher || createProviderDispatcher();

    if (requiredErrors.length > 0) {
      await runLogger.warn(`Sync stopped: ${requiredErrors.join('; ')}`, {
        validationErrors: requiredErrors
      });
      await run?.setAssetsProcessed?.(0);
      return createPreflightFailure(`Action1 Ticketing sync is not ready: ${requiredErrors.join('; ')}`, provider);
    }

    if (!Array.isArray(runtimeConfig.orgClientMappings) || runtimeConfig.orgClientMappings.length === 0) {
      await runLogger.warn('Sync stopped: no Action1 organization to Action1 Ticketing client mappings are configured.');
      await run?.setAssetsProcessed?.(0);
      return createPreflightFailure('Action1 Ticketing sync requires at least one enabled Action1 organization mapping.', provider);
    }

    let providerValidation;
    try {
      providerValidation = await providerDispatcher.invoke({
        providerId: runtimeConfig.providerId,
        operation: 'validateConfiguration',
        input: {
          mode: 'full-provider',
          mappings: runtimeConfig.orgClientMappings.map((row) => ({
            mappingId: row.mappingId,
            action1OrgId: row.action1OrgId,
            action1OrgName: row.action1OrgName,
            destinationId: row.destinationId,
            destinationName: row.destinationName
          }))
        },
        connection: runtimeConfig.providerSettings,
        transport: context?.http,
        logger: runLogger
      });
    } catch (error) {
      const message = error?.code === 'provider_unavailable' || error?.code === 'provider_incompatible'
        ? 'The active ticketing system is not available in this version.'
        : 'The active ticketing system configuration could not be validated.';
      await runLogger.warn(message);
      await run?.setAssetsProcessed?.(0);
      return createPreflightFailure(message, provider);
    }
    if (!providerValidation?.ok) {
      const fields = Array.isArray(providerValidation?.errors) ? providerValidation.errors.map((item) => item.field).filter((field) => /^[a-zA-Z0-9_.-]{1,100}$/.test(String(field || ''))) : [];
      const message = fields.length
        ? `Complete ticketing configuration fields: ${Array.from(new Set(fields)).slice(0, 8).join(', ')}.`
        : 'Complete the active ticketing system configuration in Settings.';
      await runLogger.warn(message);
      await run?.setAssetsProcessed?.(0);
      return createPreflightFailure(message, provider);
    }

    await runLogger.debug('Marketplace mappings loaded.', {
      mappingRows: runtimeConfig.orgClientMappings.map((row) => ({
        mappingId: row.mappingId,
        action1OrgId: row.action1OrgId,
        destinationId: row.destinationId
      }))
    });
    const action1Credentials = await logCredentialAvailability(context, runLogger);
    runtimeConfig.connections.action1.baseUrl = String(action1Credentials?.baseUrl || '').trim();

    const correlationStore = createDbCorrelationStore(context, runtimeConfig.providerId);
    const watermarkStore = createDbSignalWatermarkStore(context, runtimeConfig.providerId);
    const action1Client = createAction1Client({ runLogger });
    await runLogger.info('Starting Action1 collection.', {
      organizations: runtimeConfig.orgClientMappings.length
    });
    const collectionStartedAt = Date.now();
    const collection = await collectMarketplaceDatasets({
      context,
      runLogger,
      runtimeConfig,
      executionPlan,
      action1Client,
      watermarkStore
    });
    await runLogger.info('Action1 collection completed.', {
      durationMs: Date.now() - collectionStartedAt,
      organizationsSeen: collection.action1Organizations.length,
      orgFailures: collection.failures.length
    });

    await runLogger.info('Running candidate pipeline.');
    const pipelineStartedAt = Date.now();
    const pipeline = runStage4CandidatePipeline({
      config: runtimeConfig,
      action1Organizations: collection.action1Organizations,
      action1EndpointsByOrg: collection.action1EndpointsByOrg,
      signalDatasets: collection.signalDatasets,
      enableGroupedAggregation: true,
      now: new Date().toISOString()
    });
    await runLogger.info('Candidate pipeline completed.', {
      durationMs: Date.now() - pipelineStartedAt,
      endpointsSeen: pipeline.summary?.endpointsSeen || 0,
      candidatesBySignalType: pipeline.summary?.candidatesBySignalType || {},
      skippedByReason: pipeline.summary?.skippedByReason || {}
    });

    const eligibilityFailures = [];
    let lifecycleCandidates = pipeline.candidates;
    let pendingWatermarks = collection.pendingWatermarks;
    if (runtimeConfig.providerId === 'connectwise-psa') {
      const ineligibleOrgIds = new Set();
      for (const mapping of runtimeConfig.orgClientMappings) {
        let validation;
        try {
          validation = await providerDispatcher.invoke({
            providerId: runtimeConfig.providerId,
            operation: 'validateConfiguration',
            input: { mode: 'organization-eligibility', mapping: {
              mappingId: mapping.mappingId,
              action1OrgId: mapping.action1OrgId,
              destinationId: mapping.destinationId
            } },
            connection: runtimeConfig.providerSettings,
            transport: context?.http,
            logger: runLogger.child({ action1OrgId: mapping.action1OrgId })
          });
        } catch {
          validation = { ok: false };
        }
        if (!validation?.ok) {
          const action1OrgId = String(mapping.action1OrgId || '').trim();
          ineligibleOrgIds.add(action1OrgId);
          const action1OrgName = String(mapping.action1OrgName || action1OrgId).slice(0, 120);
          const failure = { orgLinkId: mapping.mappingId, action1OrgId, reason: 'connectwise_company_ineligible_or_unknown' };
          eligibilityFailures.push(failure);
          await runLogger.child({ action1OrgId }).warn(`Skipping ticket processing for ${action1OrgName}: the mapped ConnectWise company is ineligible or its eligibility could not be verified.`, { reason: failure.reason });
        }
      }
      if (ineligibleOrgIds.size) {
        ({ candidates: lifecycleCandidates, pendingWatermarks } = filterIneligibleOrganizations(pipeline.candidates, collection.pendingWatermarks, ineligibleOrgIds));
      }
    }

    await runLogger.info('Starting lifecycle execution.', {
      candidatesSeen: Array.isArray(pipeline.candidates) ? pipeline.candidates.length : 0
    });
    const lifecycleStartedAt = Date.now();
    const lifecycleService = createLifecycleRunService({
      providerDispatcher,
      providerId: runtimeConfig.providerId,
      connection: runtimeConfig.providerSettings,
      transport: context?.http,
      correlationStore,
      runLogger
    });
    const lifecycleResult = await lifecycleService.runOnce({
      candidates: lifecycleCandidates,
      config: runtimeConfig,
      runLogger
    });
    await runLogger.info('Lifecycle execution completed.', {
      durationMs: Date.now() - lifecycleStartedAt,
      created: lifecycleResult.summary?.created || 0,
      updated: lifecycleResult.summary?.updated || 0,
      skipped: lifecycleResult.summary?.skipped || 0,
      failed: lifecycleResult.summary?.failed || 0
    });

    await runLogger.debug('Persisting automation-failed watermarks.', {
      pendingWatermarks: collection.pendingWatermarks.length
    });
    await persistPendingWatermarks(watermarkStore, pendingWatermarks, lifecycleResult, lifecycleCandidates);

    const summary = mergeSummaries({
      pipeline,
      lifecycleResult,
      collectionFailures: [...collection.failures, ...eligibilityFailures]
    });
    const applicationOutcome = classifySyncOutcome({ summary, collection, lifecycleResult });
    const assetsProcessed = Number(pipeline.summary?.endpointsSeen || 0);
    const details = buildRunDetails(summary, {
      provider,
      outcome: applicationOutcome,
      notes: buildOrganizationFailureNotes([...collection.failures, ...eligibilityFailures], runtimeConfig.orgClientMappings)
    });
    await appendConnectWiseFailureDetails(run, runtimeConfig.providerId, lifecycleResult.summary?.failureDetails);
    await appendAction1CollectionFailureDetails(run, collection.failures, runtimeConfig.orgClientMappings);
    const durationMs = Date.now() - runStartedAt;

    await run?.setAssetsProcessed?.(assetsProcessed);
    await runLogger.emit({
      runId: 'action1-ticketing-sync',
      level: summary.failed > 0 ? LOG_LEVELS.WARN : LOG_LEVELS.INFO,
      eventType: LOG_EVENT_TYPES.RUN_END,
      message: summary.failed > 0 ? 'Action1 Ticketing sync completed with failures.' : 'Action1 Ticketing sync completed.',
      context: {
        durationMs,
        candidatesSeen: summary.candidatesSeen,
        created: summary.created,
        updated: summary.updated,
        skipped: summary.skipped,
        failed: summary.failed,
        bySignalType: summary.bySignalType
      }
    });

    return {
      ok: summary.failed === 0,
      applicationOutcome,
      message: summary.failed === 0 ? 'Action1 Ticketing sync completed.' : 'Action1 Ticketing sync completed with failures.',
      details,
      providerId: provider.providerId,
      providerLabel: provider.providerLabel,
      summary,
      assetsProcessed,
      collection: {
        organizationsSeen: collection.action1Organizations.length,
        orgFailures: collection.failures.length + eligibilityFailures.length,
        failures: [...collection.failures, ...eligibilityFailures]
      }
    };
  } catch (error) {
    const sanitizedError = sanitizeSyncError(error);
    await runLogger.error('Action1 Ticketing sync failed.', {
      durationMs: Date.now() - runStartedAt,
      error: sanitizedError.message,
      code: sanitizedError.code,
      stack: sanitizedError.stack
    });
    throw error;
  }
}

function getRecordedProvider(providerId, registry) {
  const id = typeof providerId === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(providerId) ? providerId : '';
  const descriptor = id && registry && Object.prototype.hasOwnProperty.call(registry, id) ? registry[id] : null;
  const label = typeof descriptor?.label === 'string' && descriptor.label.trim() && descriptor.label.length <= 80
    ? descriptor.label.trim()
    : '';
  return { providerId: id, providerLabel: label };
}

function normalizeTrigger(trigger) {
  return ['manual', 'scheduled'].includes(String(trigger || '').trim().toLowerCase())
    ? String(trigger).trim().toLowerCase()
    : 'manual';
}

function createPreflightFailure(message, provider) {
  const summary = emptySummary();
  return {
    ok: false,
    applicationOutcome: 'Failed',
    message,
    details: buildRunDetails(summary, { notes: [message], provider }),
    providerId: provider.providerId,
    providerLabel: provider.providerLabel,
    summary,
    assetsProcessed: 0
  };
}

async function collectMarketplaceDatasets(input) {
  const { context, runLogger, runtimeConfig, executionPlan, action1Client, watermarkStore } = input;
  const action1Organizations = [];
  const action1EndpointsByOrg = {};
  const signalDatasets = {
    vulnerabilitiesByEndpoint: {},
    updatesByEndpoint: {},
    automationFailedByEndpoint: {}
  };
  const failures = [];
  const pendingWatermarks = [];
  let successfulSignalStages = 0;

  for (const mapping of runtimeConfig.orgClientMappings) {
    const action1OrgId = String(mapping.action1OrgId || '').trim();
    if (!action1OrgId) continue;
    action1Organizations.push({ id: action1OrgId, name: mapping.action1OrgName || action1OrgId });
    const orgLogger = runLogger.child({
      action1OrgId,
      destinationId: String(mapping.destinationId || '')
    });

    await orgLogger.info(`Collecting Action1 data for ${mapping.action1OrgName || action1OrgId}.`);
    const orgStartedAt = Date.now();
    let endpoints = [];
    let vulnerabilities = [];
    let updates = [];
    let automationFailed = [];
    const automationMeta = {};

    if (executionPlan.collectEndpoints) {
        await orgLogger.debug('Fetching Action1 endpoints.');
        try {
          endpoints = await action1Client.listEndpoints(action1OrgId, { context, runId: `sync-endpoints-${action1OrgId}` });
          action1EndpointsByOrg[action1OrgId] = endpoints;
          if (executionPlan.enabledSignals.some((signal) => ['OFFLINE', 'REBOOT_REQUIRED'].includes(signal))) successfulSignalStages += 1;
          await orgLogger.debug('Action1 endpoints collected.', { endpoints: Array.isArray(endpoints) ? endpoints.length : 0 });
        } catch (error) {
          failures.push(buildCollectionFailure(mapping, 'ENDPOINTS', error));
          await logCollectionFailure(orgLogger, mapping, 'ENDPOINTS', error);
          continue;
        }
    } else {
        await orgLogger.info('Skipping Action1 endpoint collection because no enabled signals require endpoint data.');
    }

    if (executionPlan.collectVulnerability) {
        await orgLogger.debug('Fetching Action1 vulnerabilities.');
      try {
        vulnerabilities = await action1Client.listVulnerabilityFindingsByOrg(action1OrgId, {
          context, runId: `sync-vuln-${action1OrgId}`, filter: runtimeConfig.signalFilters?.vulnerability
        });
        signalDatasets.vulnerabilitiesByEndpoint[action1OrgId] = groupSignalRowsByEndpoint(vulnerabilities);
        successfulSignalStages += 1;
      } catch (error) {
        failures.push(buildCollectionFailure(mapping, 'VULNERABILITY', error));
        await logCollectionFailure(orgLogger, mapping, 'VULNERABILITY', error);
      }
        await orgLogger.debug('Action1 vulnerabilities collected.', {
          rows: Array.isArray(vulnerabilities) ? vulnerabilities.length : 0
        });
    } else {
        await orgLogger.info('Skipping Action1 vulnerability collection because VULNERABILITY is disabled.');
    }

    if (executionPlan.collectUpdate) {
        await orgLogger.debug('Fetching Action1 missing updates.');
      try {
        updates = await action1Client.listMissingUpdatesByOrg(action1OrgId, {
          context, runId: `sync-updates-${action1OrgId}`, filter: runtimeConfig.signalFilters?.update
        });
        signalDatasets.updatesByEndpoint[action1OrgId] = groupSignalRowsByEndpoint(updates);
        successfulSignalStages += 1;
      } catch (error) {
        failures.push(buildCollectionFailure(mapping, 'UPDATE', error));
        await logCollectionFailure(orgLogger, mapping, 'UPDATE', error);
      }
        await orgLogger.debug('Action1 missing updates collected.', {
          rows: Array.isArray(updates) ? updates.length : 0
        });
    } else {
        await orgLogger.info('Skipping Action1 update collection because UPDATE is disabled.');
    }

    if (executionPlan.collectAutomationFailed) {
      try {
        const existingWatermark = await watermarkStore.getAutomationFailedWatermark(mapping.mappingId);
        await orgLogger.debug('Fetching Action1 automation failures.', {
          existingWatermark: existingWatermark?.lastSeenAt || existingWatermark?.watermarkAt || existingWatermark?.watermarkValue || ''
        });
        automationFailed = await action1Client.listAutomationFailuresByOrg(action1OrgId, {
          context,
          runId: `sync-automation-${action1OrgId}`,
          cutoffEndTime: computeAutomationFailedCutoff(runtimeConfig.signalFilters?.automationFailed?.lookbackHours),
          watermarkEndTime: existingWatermark?.lastSeenAt || existingWatermark?.watermarkAt || existingWatermark?.watermarkValue || '',
          meta: automationMeta
        });
        signalDatasets.automationFailedByEndpoint[action1OrgId] = groupSignalRowsByEndpoint(automationFailed);
        successfulSignalStages += 1;
        if (automationMeta.maxSeenEndTime) pendingWatermarks.push({ orgLinkId: mapping.mappingId, action1OrgId, lastSeenAt: automationMeta.maxSeenEndTime, lastInstanceId: automationMeta.lastInstanceId || '' });
        await orgLogger.debug('Action1 automation failures collected.', {
          rows: Array.isArray(automationFailed) ? automationFailed.length : 0,
          instancesSeen: automationMeta.instancesSeen || 0,
          instancesQualified: automationMeta.instancesQualified || 0,
          instancesSkippedOld: automationMeta.instancesSkippedOld || 0
        });
      } catch (error) {
        failures.push(buildCollectionFailure(mapping, 'AUTOMATION_FAILED', error));
        await logCollectionFailure(orgLogger, mapping, 'AUTOMATION_FAILED', error);
      }
    } else {
        await orgLogger.info('Skipping Action1 automation-failed collection because AUTOMATION_FAILED is disabled.');
    }

    await orgLogger.info(`Completed Action1 data collection for ${mapping.action1OrgName || action1OrgId}.`, {
      durationMs: Date.now() - orgStartedAt,
      endpoints: Array.isArray(endpoints) ? endpoints.length : 0,
      vulnerabilityRows: Array.isArray(vulnerabilities) ? vulnerabilities.length : 0,
      updateRows: Array.isArray(updates) ? updates.length : 0,
      automationFailedRows: Array.isArray(automationFailed) ? automationFailed.length : 0
    });
  }

  return {
    action1Organizations,
    action1EndpointsByOrg,
    failures,
    successfulSignalStages,
    pendingWatermarks,
    signalDatasets
  };
}

async function persistPendingWatermarks(watermarkStore, pendingWatermarks, lifecycleResult, candidates = []) {
  if (!lifecycleResult || !Array.isArray(pendingWatermarks) || pendingWatermarks.length === 0) return;
  const safePending = filterPendingWatermarksByLifecycleOutcome(pendingWatermarks, candidates, lifecycleResult);
  for (const pending of safePending) {
    await watermarkStore.upsertAutomationFailedWatermark(pending.orgLinkId, {
      action1OrgId: pending.action1OrgId,
      lastSeenAt: pending.lastSeenAt,
      lastInstanceId: pending.lastInstanceId,
      orgLinkId: pending.orgLinkId
    });
  }
}

function filterPendingWatermarksByLifecycleOutcome(pendingWatermarks, candidates, lifecycleResult) {
  if (!Array.isArray(pendingWatermarks) || !pendingWatermarks.length) return [];
  const automationCandidates = (Array.isArray(candidates) ? candidates : []).filter((candidate) => candidateSignal(candidate) === 'AUTOMATION_FAILED');
  const results = Array.isArray(lifecycleResult?.results) ? lifecycleResult.results : [];
  const candidatesByOrg = new Map();
  for (const candidate of automationCandidates) {
    const orgLinkId = candidateOrgLinkId(candidate);
    if (!orgLinkId) continue;
    if (!candidatesByOrg.has(orgLinkId)) candidatesByOrg.set(orgLinkId, []);
    candidatesByOrg.get(orgLinkId).push(candidateIdentityKey(candidate));
  }
  const resultsByKey = new Map();
  for (const result of results) {
    if (String(result?.signalType || '').toUpperCase() !== 'AUTOMATION_FAILED') continue;
    const key = String(result?.identityKey || '').trim();
    if (!key) return [];
    if (!resultsByKey.has(key)) resultsByKey.set(key, []);
    resultsByKey.get(key).push(result);
  }
  return pendingWatermarks.filter((pending) => {
    const keys = candidatesByOrg.get(String(pending?.orgLinkId || '').trim());
    if (!keys?.length) return true;
    return keys.every((key) => {
      const matched = resultsByKey.get(key);
      if (!key || !matched || matched.length !== 1) return false;
      const action = String(matched[0]?.action || '').toUpperCase();
      const status = String(matched[0]?.status || '').toLowerCase();
      return (status === 'success' && ['CREATE', 'UPDATE'].includes(action)) || (status === 'skipped' && action === 'SKIP');
    });
  });
}

function candidateSignal(candidate) { return String(candidate?.identity?.signalType || candidate?.signal?.type || '').toUpperCase(); }
function candidateOrgLinkId(candidate) { return String(candidate?.identity?.orgLinkId || '').trim(); }
function candidateIdentityKey(candidate) {
  const identity = candidate?.identity || {};
  return String(identity.key || identity.identityKey || (candidate?.ticketModel === 'grouped' && identity.orgLinkId && (candidate?.issueKey || candidate?.grouped?.issueKey)
    ? `${identity.orgLinkId}|${identity.signalType}|${candidate.issueKey || candidate.grouped.issueKey}`
    : identity.orgLinkId && identity.endpointId && identity.signalType ? `${identity.orgLinkId}|${identity.endpointId}|${identity.signalType}` : '')).trim();
}

function mergeSummaries(input) {
  const lifecycleSummary = input.lifecycleResult?.summary || emptySummary();
  const collectionFailures = Array.isArray(input.collectionFailures) ? input.collectionFailures : [];
  const skippedByReason = {
    ...(input.pipeline?.summary?.skippedByReason || {}),
    ...(lifecycleSummary.skippedByReason || {})
  };
  const failuresByReason = { ...(lifecycleSummary.failuresByReason || {}) };
  for (const failure of collectionFailures) {
    failuresByReason[failure.reason] = Number(failuresByReason[failure.reason] || 0) + 1;
  }
  return {
    candidatesSeen: Number(lifecycleSummary.candidatesSeen || 0),
    created: Number(lifecycleSummary.created || 0),
    updated: Number(lifecycleSummary.updated || 0),
    skipped: Number(lifecycleSummary.skipped || 0),
    failed: Number(lifecycleSummary.failed || 0) + collectionFailures.length,
    bySignalType: { ...(lifecycleSummary.bySignalType || {}), ...(input.pipeline?.summary?.candidatesBySignalType || {}) },
    skippedByReason,
    failuresByReason,
    failureDetails: Array.isArray(lifecycleSummary.failureDetails) ? lifecycleSummary.failureDetails.slice(0, 3).map(({ status, category, field, message, count }) => ({ ...(status ? { status } : {}), category, ...(field ? { field } : {}), ...(message ? { message } : {}), count })) : []
  };
}

async function appendConnectWiseFailureDetails(run, providerId, rows) {
  if (!run?.appendLog || providerId !== 'connectwise-psa' || !Array.isArray(rows) || !rows.length) return;
  const safeRows = rows.slice(0, 3).map((row) => ({
    ...(row.status ? { status: Number(row.status) } : {}), category: String(row.category || '').slice(0, 24),
    ...(typeof row.field === 'string' ? { field: row.field.slice(0, 32) } : {}),
    ...(typeof row.message === 'string' ? { message: row.message.slice(0, 180) } : {}),
    count: Number(row.count || 0)
  })).filter((row) => (!row.status || Number.isInteger(row.status) && row.status >= 400 && row.status <= 599) && Number.isInteger(row.count) && row.count > 0);
  if (!safeRows.length) return;
  await run.appendLog(['CONNECTWISE_CREATE_FAILURES_BEGIN', JSON.stringify(safeRows), 'CONNECTWISE_CREATE_FAILURES_END'].join('\n'));
}

function validateRuntimeConfig(runtimeConfig) {
  // Provider connection/routing readiness belongs to its validated provider settings.
  // The production provider is rejected against the static registry before collection.
  return [];
}

function groupSignalRowsByEndpoint(rows) {
  const out = {};
  for (const row of Array.isArray(rows) ? rows : []) {
    const endpointId = String(row?.endpointId || row?.endpoint_id || row?.id || '').trim();
    if (!endpointId) continue;
    if (!out[endpointId]) out[endpointId] = [];
    out[endpointId].push(row);
  }
  return out;
}

function computeAutomationFailedCutoff(lookbackHours) {
  const hours = Number(lookbackHours || 24);
  const deltaMs = (Number.isFinite(hours) && hours > 0 ? hours : 24) * 60 * 60 * 1000;
  const cutoff = new Date(Date.now() - deltaMs);
  const pad = (value) => String(value).padStart(2, '0');
  return `${cutoff.getUTCFullYear()}-${pad(cutoff.getUTCMonth() + 1)}-${pad(cutoff.getUTCDate())}_${pad(cutoff.getUTCHours())}-${pad(cutoff.getUTCMinutes())}-${pad(cutoff.getUTCSeconds())}`;
}

function sanitizeFailureReason(error) {
  const text = String(error?.code || error?.message || 'collection_failed').trim().toLowerCase();
  if (text.includes('token') || text.includes('secret') || text.includes('authorization') || text.includes('bearer')) {
    return 'collection_failed';
  }
  return /^[a-z0-9_:/.\-\s]+$/i.test(text) ? text.replace(/\s+/g, '_') : 'collection_failed';
}

function emptySummary() {
  return {
    candidatesSeen: 0,
    created: 0,
    updated: 0,
    skipped: 0,
    failed: 0,
    bySignalType: {},
    skippedByReason: {},
    failuresByReason: {}
  };
}

function buildRunDetails(summary, options = {}) {
  const notes = Array.isArray(options.notes) ? options.notes.map((row) => String(row || '').trim()).filter(Boolean) : [];
  const provider = options.provider || {};
  const attribution = [
    provider.providerId ? `providerId: ${provider.providerId}` : '',
    provider.providerLabel ? `providerLabel: ${provider.providerLabel}` : ''
  ].filter(Boolean);
  return [
    options.outcome ? `ACTION1_TICKETING_OUTCOME: ${options.outcome}` : '',
    ...attribution,
    ...notes,
    'ACTION1_TICKETING_SYNC_SUMMARY_BEGIN',
    `candidatesSeen: ${Number(summary?.candidatesSeen || 0)}`,
    `created: ${Number(summary?.created || 0)}`,
    `updated: ${Number(summary?.updated || 0)}`,
    `skipped: ${Number(summary?.skipped || 0)}`,
    `failed: ${Number(summary?.failed || 0)}`,
    'ACTION1_TICKETING_SYNC_SUMMARY_END'
  ].filter(Boolean).join('\n');
}

function classifySyncOutcome({ summary, collection, lifecycleResult }) {
  const failures = Number(summary?.failed || 0);
  if (!failures) return 'Completed';
  const collectionFailures = Array.isArray(collection?.failures) ? collection.failures.length : 0;
  const successfulLifecycleWork = Number(summary?.created || 0) + Number(summary?.updated || 0) + Number(summary?.skipped || 0) > 0;
  if (collectionFailures && Number(collection?.successfulSignalStages || 0) > 0 && !(Number(lifecycleResult?.summary?.failed || 0) > 0 && !successfulLifecycleWork)) return 'Warning';
  if (successfulLifecycleWork) return 'Warning';
  if (Number(lifecycleResult?.summary?.failed || 0) > 0 && !collectionFailures) return 'Failed';
  return 'Failed';
}

function buildCollectionFailure(mapping, stage, error) {
  const status = Number(error?.statusCode || error?.diagnostic?.response?.status || 0);
  const rawCode = String(error?.code || '').toUpperCase();
  const category = status === 429 || rawCode === 'RATE_LIMITED' ? 'rate_limit'
    : status >= 500 ? 'http_5xx' : status >= 400 ? 'http_error'
      : /timeout|network|fetch/i.test(rawCode) ? 'network' : 'collection_error';
  return {
    orgLinkId: String(mapping.mappingId || ''),
    action1OrgId: String(mapping.action1OrgId || ''),
    organization: String(mapping.action1OrgName || mapping.action1OrgId || 'Action1 organization').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 120),
    stage,
    ...(status >= 400 && status <= 599 ? { status } : {}),
    category,
    reason: 'collection_failed'
  };
}

async function logCollectionFailure(logger, mapping, stage, error) {
  const failure = buildCollectionFailure(mapping, stage, error);
  await logger.warn(`Action1 collection failed for ${failure.organization} at ${stage}.`, {
    stage, category: failure.category, ...(failure.status ? { status: failure.status } : {}), reason: failure.reason
  });
}

async function appendAction1CollectionFailureDetails(run, failures, mappings) {
  if (!run?.appendLog || !Array.isArray(failures) || !failures.length) return;
  const names = new Map((Array.isArray(mappings) ? mappings : []).map((row) => [String(row.action1OrgId || ''), String(row.action1OrgName || row.action1OrgId || 'Action1 organization').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 120)]));
  const distinct = new Map();
  for (const row of failures) {
    const item = {
      organization: names.get(String(row.action1OrgId || '')) || String(row.organization || 'Action1 organization').slice(0, 120),
      stage: ['ENDPOINTS', 'VULNERABILITY', 'UPDATE', 'AUTOMATION_FAILED'].includes(row.stage) ? row.stage : 'COLLECTION',
      ...(Number.isInteger(Number(row.status)) && Number(row.status) >= 400 && Number(row.status) <= 599 ? { status: Number(row.status) } : {}),
      category: ['rate_limit', 'http_5xx', 'http_error', 'network', 'collection_error'].includes(row.category) ? row.category : 'collection_error',
      reason: 'collection_failed'
    };
    distinct.set(`${item.organization}|${item.stage}|${item.status || ''}|${item.category}`, item);
  }
  const rows = Array.from(distinct.values());
  const payload = { items: rows.slice(0, 3), remaining: Math.max(0, rows.length - 3) };
  await run.appendLog(['ACTION1_TICKETING_COLLECTION_FAILURES_BEGIN', JSON.stringify(payload), 'ACTION1_TICKETING_COLLECTION_FAILURES_END'].join('\n'));
}

function filterIneligibleOrganizations(candidates, pendingWatermarks, ineligibleOrgIds) {
  const excluded = ineligibleOrgIds instanceof Set ? ineligibleOrgIds : new Set();
  return {
    candidates: (Array.isArray(candidates) ? candidates : []).filter((candidate) => !excluded.has(String(candidate?.routing?.action1OrgId || '').trim())),
    pendingWatermarks: (Array.isArray(pendingWatermarks) ? pendingWatermarks : []).filter((pending) => !excluded.has(String(pending?.action1OrgId || '').trim()))
  };
}

function buildOrganizationFailureNotes(failures, mappings) {
  const names = new Map((Array.isArray(mappings) ? mappings : []).map((row) => [String(row.action1OrgId || ''), String(row.action1OrgName || row.action1OrgId || 'Organization').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 120)]));
  return (Array.isArray(failures) ? failures : []).slice(0, 25).map((failure) => {
    const name = names.get(String(failure.action1OrgId || '')) || 'An Action1 organization';
    return failure.reason === 'connectwise_company_ineligible_or_unknown'
      ? `${name}: ConnectWise company eligibility could not be confirmed or does not allow tickets; ticket processing was skipped. Review the Company mapping and status.`
      : `${name}: organization data collection failed (${String(failure.reason || 'collection_failed').slice(0, 80)}).`;
  });
}

async function logCredentialAvailability(context, runLogger) {
  const credentials = await context?.action1?.getCredentials?.();
  const apiKeyPresent = Boolean(String(credentials?.apiKey || '').trim());
  const apiSecretPresent = Boolean(String(credentials?.apiSecret || '').trim());
  await runLogger.info('Marketplace Action1 credentials checked.', {
    credentialsAvailable: apiKeyPresent && apiSecretPresent
  });
  return credentials || {};
}

function summarizeEnabledSignals(runtimeConfig) {
  const out = [];
  if (runtimeConfig.signalFilters?.offline?.enabled) out.push('OFFLINE');
  if (runtimeConfig.signalFilters?.rebootRequired?.enabled) out.push('REBOOT_REQUIRED');
  if (runtimeConfig.signalFilters?.automationFailed?.enabled) out.push('AUTOMATION_FAILED');
  if (runtimeConfig.signalFilters?.vulnerability?.enabled) out.push('VULNERABILITY');
  if (runtimeConfig.signalFilters?.update?.enabled) out.push('UPDATE');
  return out;
}

function buildSignalExecutionPlan(runtimeConfig) {
  const enabledSignals = summarizeEnabledSignals(runtimeConfig);
  return {
    enabledSignals,
    collectEndpoints: enabledSignals.length > 0,
    collectVulnerability: enabledSignals.includes('VULNERABILITY'),
    collectUpdate: enabledSignals.includes('UPDATE'),
    collectAutomationFailed: enabledSignals.includes('AUTOMATION_FAILED')
  };
}

function sanitizeSyncError(error) {
  const message = String(error?.message || 'sync_failed').trim();
  const stack = String(error?.stack || '').split('\n').slice(0, 6).join('\n');
  const safeMessage =
    message && !/(secret|token|authorization|bearer|password|x-tenant)/i.test(message)
      ? message
      : 'sync_failed';
  return {
    code: String(error?.code || 'sync_failed').trim() || 'sync_failed',
    message: safeMessage,
    stack: stack && !/(secret|token|authorization|bearer|password|x-tenant)/i.test(stack) ? stack : ''
  };
}

module.exports = {
  runTicketingSync,
  __private: { filterIneligibleOrganizations, filterPendingWatermarksByLifecycleOutcome, appendConnectWiseFailureDetails }
};
