'use strict';

const crypto = require('node:crypto');
const { createMarketplaceRunLogger } = require('./runtimeLogging');

function correlationId(request = {}) {
  const supplied = request?.diagnostics?.correlationId || request?.correlationId || request?.payload?.correlationId;
  return String(supplied || crypto.randomUUID()).replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 96) || crypto.randomUUID();
}

function createActionDiagnostics(context, request = {}, operation) {
  const id = correlationId(request);
  const logger = request?.diagnostics?.logger || createMarketplaceRunLogger({
    run: request?.run || null,
    context,
    integrationId: 'action1-ticketing',
    env: context?.env || process.env
  });
  return { correlationId: id, operation, startedAt: Date.now(), logger: logger.child ? logger.child({ correlationId: id }) : logger };
}

function failureCategory(error) {
  const code = String(error?.code || '');
  const message = String(error?.message || '').toLowerCase();
  if (/PROVIDER_SETTING|COMMON_SETTING/i.test(code)) return 'provider_setting_validation';
  if (/UNAVAILABLE/i.test(code)) return 'provider_resolution';
  if (message.includes('ticketing configuration')) return 'routing_validation';
  if (message.includes('discovery')) return 'discovery';
  if (/AUTHENTICATION/.test(code)) return 'authentication';
  if (/PERMISSION/.test(code)) return 'authorization';
  if (/TIMEOUT|TIMED_OUT/.test(code)) return 'timeout';
  if (/RATE_LIMITED/.test(code)) return 'rate_limit';
  if (/HTTP_ERROR/.test(code)) return 'http_error';
  if (/SERVICE_ERROR/.test(code)) return 'http_5xx';
  if (/JSON/.test(code)) return 'invalid_json';
  if (/NETWORK|TRANSPORT/.test(code)) return 'network';
  if (/DISCOVERY/.test(code)) return 'discovery';
  if (/VALIDATION|INVALID|REQUIRED/.test(code)) return 'validation';
  return 'internal';
}

async function emit(logger, level, message, context = {}) {
  if (logger && typeof logger[level] === 'function') {
    try { await logger[level](message, context); } catch {}
  }
}

async function completeAction(diagnostics, result, error) {
  await emit(diagnostics.logger, error || result?.ok === false ? 'warn' : 'info', 'Action completed', {
    operation: diagnostics.operation,
    status: error || result?.ok === false ? 'failed' : 'succeeded',
    durationMs: Math.max(0, Date.now() - diagnostics.startedAt),
    ...(error || result?.ok === false ? { category: failureCategory(error || result) } : {})
  });
}

module.exports = { completeAction, createActionDiagnostics, emit, failureCategory };
