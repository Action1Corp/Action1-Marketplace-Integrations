'use strict';

const { createConnectWiseApi, validateConnectWiseConnection } = require('./connectwiseApi');
const { CONNECTWISE_CLIENT_ID } = require('./connectwiseClientId');
const { renderConnectWiseMarkdown } = require('./connectwiseMarkdownRenderer');
const { parseBoardClosedStatusRules, resolveAdditionalRouting } = require('../connectwiseRoutingConfig');

const BOARD_KINDS = Object.freeze({
  'service-boards': { path: '/service/boards', conditions: 'inactiveFlag=false and projectFlag=false', active: (row) => row.inactiveFlag !== true && row.projectFlag !== true },
  'board-statuses': { path: (input) => `/service/boards/${encodeId(input.boardId)}/statuses` },
  'board-types': { path: (input) => `/service/boards/${encodeId(input.boardId)}/types`, conditions: 'inactiveFlag=false', active: (row) => row.inactiveFlag !== true },
  'board-subtypes': { path: (input) => `/service/boards/${encodeId(input.boardId)}/subtypes`, conditions: 'inactiveFlag=false', active: (row) => row.inactiveFlag !== true },
  'board-items': { path: (input) => `/service/boards/${encodeId(input.boardId)}/items`, conditions: 'inactiveFlag=false', active: (row) => row.inactiveFlag !== true },
  'type-subtype-item-associations': { path: (input) => `/service/boards/${encodeId(input.boardId)}/typeSubTypeItemAssociations` },
  priorities: { path: '/service/priorities', active: (row) => row.inactiveFlag !== true },
  sources: { path: '/service/sources', active: (row) => row.inactiveFlag !== true }
});

function setting(settings, name) {
  return settings?.[`TicketingProvider_connectwise_psa_${name}`] ?? settings?.[name] ?? '';
}
function encodeId(value) {
  const id = String(value ?? '').trim();
  if (!/^\d{1,20}$/.test(id)) throw safeError('CONNECTWISE_DISCOVERY_PARENT_REQUIRED', 'Select a valid parent option before loading dependent choices.');
  return encodeURIComponent(id);
}
function safeError(code, message, statusCode, ambiguous = false) { return Object.assign(new Error(message), { code, ...(statusCode ? { statusCode } : {}), ...(ambiguous ? { ambiguous: true } : {}) }); }
function classifyTicketTerminal(ticket, connection) {
  const boardId = String(ticket?.board?.id ?? '').trim();
  const statusId = String(ticket?.status?.id ?? '').trim();
  const validReference = (value) => /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value));
  if (!validReference(boardId) || !validReference(statusId) || typeof ticket?.closedFlag !== 'boolean') {
    throw safeError('CONNECTWISE_TICKET_STATE_UNKNOWN', 'ConnectWise returned an incomplete or unsupported ticket Board or status.');
  }
  if (ticket.closedFlag === true) return { boardId, statusId, terminal: true };

  let boardRules;
  try { boardRules = parseBoardClosedStatusRules(setting(connection, 'BoardClosedStatusRules')); }
  catch { throw safeError('CONNECTWISE_TICKET_STATE_UNKNOWN', 'ConnectWise ticket terminal-status settings are invalid.'); }
  const closedStatusIds = boardRules === null
    ? String(setting(connection, 'AdditionalClosedStatusIds') || '').split(',').map((id) => id.trim()).filter(Boolean)
    : (boardRules[boardId] || []);
  return { boardId, statusId, terminal: closedStatusIds.includes(statusId) };
}
function toOption(row, metadata) {
  const id = row?.id;
  const label = String(row?.name ?? row?.label ?? '').trim();
  if ((typeof id !== 'number' && typeof id !== 'string') || !String(id).trim() || !label || label.length > 160) return null;
  return { id: String(id), label, ...(metadata ? { metadata } : {}) };
}
function parseNextPage(headers) {
  const link = headers?.get?.('link') || headers?.link || headers?.Link || '';
  const text = Array.isArray(link) ? link.join(',') : String(link);
  const next = text.split(/,(?=\s*<)/).find((part) => /rel\s*=\s*["']?next/i.test(part));
  if (!next) return { hasNext: false, pageId: null };
  const target = next.match(/<([^>]+)>/)?.[1];
  if (!target) return { hasNext: true, pageId: null };
  try {
    const url = new URL(target, 'https://connectwise.invalid');
    const pageId = url.searchParams.get('pageId');
    return { hasNext: true, pageId: pageId && pageId.length <= 700 && !/[\u0000-\u001f\u007f]/.test(pageId) ? pageId : null };
  } catch { return { hasNext: true, pageId: null }; }
}
function encodeCursor(query, pageId) {
  return `cw1.${Buffer.from(JSON.stringify({ q: query, p: pageId }), 'utf8').toString('base64url')}`;
}
function decodeCursor(token, query) {
  if (!token) return null;
  try {
    if (!String(token).startsWith('cw1.')) throw new Error();
    const value = JSON.parse(Buffer.from(String(token).slice(4), 'base64url').toString('utf8'));
    if (value.q !== query || typeof value.p !== 'string' || !value.p || value.p.length > 1024) throw new Error();
    return value.p;
  } catch { throw safeError('CONNECTWISE_DISCOVERY_CURSOR_INVALID', 'Refresh discovery and try again.'); }
}

function createConnectWiseAdapter({ clientId = CONNECTWISE_CLIENT_ID, api = createConnectWiseApi({ clientId }) } = {}) {
  const validateConfiguration = async ({ input = {}, connection = {}, transport, logger } = {}) => {
    const settings = { ...connection, ...(input.settings || {}) };
    const connectionResult = validateConnectWiseConnection(settings);
    if (!connectionResult.ok) return connectionResult;
    if (input.mode === 'activation') return connectionResult;
    if (input.mode === 'test-connection') {
      return connectionResult;
    }
    if (input.mode === 'organization-eligibility') {
      const mapping = input.mapping || input.mappings?.[0];
      try {
        const eligibility = await companyEligibility(api, transport, settings, mapping?.destinationId, logger, 'ui-discovery');
        return eligibility.eligible
          ? { ok: true, errors: [] }
          : { ok: false, errors: [{ field: 'CompanyEligibility', message: eligibility.reason }] };
      } catch {
        return { ok: false, errors: [{ field: 'CompanyEligibility', message: 'Company eligibility could not be verified. Ticket processing was skipped.' }] };
      }
    }
    return validateRouting(api, transport, settings, logger);
  };
  const testConnection = async ({ input = {}, transport, logger } = {}) => {
    const providerId = 'connectwise-psa';
    const settings = input.settings || {};
    const probes = [
      { path: '/system/info', expected: (data) => data && typeof data === 'object' && !Array.isArray(data) },
      { path: '/service/boards', query: { pageSize: 1 }, expected: Array.isArray },
      { path: '/company/companies', query: { pageSize: 1 }, expected: Array.isArray }
    ];
    try {
      for (const probe of probes) {
        const result = await api.request({ transport, connection: settings, path: probe.path, query: probe.query, logger, connectionTest: true, providerId });
        if (!probe.expected(result.data)) {
          return { ok: false, code: 'CONNECTWISE_INVALID_PROBE_RESPONSE', message: 'ConnectWise returned an unexpected response during the connection test.' };
        }
      }
      return { ok: true, message: 'ConnectWise connection test succeeded.' };
    } catch (error) {
      return { ok: false, code: error.code || 'CONNECTWISE_NETWORK_ERROR', message: error.message || 'The ConnectWise connection test failed.' };
    }
  };

  const discover = async ({ input = {}, connection = {}, transport, logger } = {}) => {
    const settings = { ...connection, ...(input.settings || {}) };
    const kind = String(input.kind || '');
    try {
      if (kind === 'company-statuses') {
        const response = await api.request({ logger, purpose: 'ui-discovery', transport, connection: settings, path: '/company/companies/statuses', query: { pageSize: 1000 } });
        if (!Array.isArray(response.data) || response.data.length > 500) throw safeError('CONNECTWISE_DISCOVERY_TOO_LARGE', 'The ConnectWise status list exceeds the supported size.');
        return { options: response.data.map((row) => toOption(row, {
          disallowSavingFlag: row.disallowSavingFlag === true,
          inactiveFlag: row.inactiveFlag === true
        })).filter(Boolean).slice(0, 500) };
      }
      if (kind === 'mapping-destinations') return await discoverCompanies(api, transport, settings, input, logger);
      if (kind === 'company-eligibility') {
        const ids = Array.isArray(input.companyIds) ? input.companyIds.slice(0, 100) : [];
        const options = [];
        for (const id of ids) {
          const eligibility = await companyEligibility(api, transport, settings, id, logger, 'ui-discovery');
          if (eligibility.company) options.push({ id: String(id), label: eligibility.company.name || String(id), metadata: eligibility.metadata });
          else options.push({ id: String(id), label: String(id), metadata: eligibility.metadata });
        }
        return { options };
      }
      const definition = BOARD_KINDS[kind];
      if (!definition) throw safeError('CONNECTWISE_DISCOVERY_KIND_INVALID', 'This ConnectWise discovery request is not supported.');
      if (['board-statuses', 'board-types', 'board-subtypes', 'board-items', 'type-subtype-item-associations'].includes(kind)) encodeId(input.boardId);
      const path = typeof definition.path === 'function' ? definition.path(input) : definition.path;
      const query = { pageSize: 1000, ...(definition.conditions ? { conditions: definition.conditions } : {}) };
      const response = await api.request({ logger, purpose: 'ui-discovery', transport, connection: settings, path, query });
      if (!Array.isArray(response.data)) throw safeError('CONNECTWISE_DISCOVERY_RESPONSE_INVALID', 'ConnectWise returned an unexpected discovery response.');
      let rows = response.data;
      if (definition.active) rows = rows.filter(definition.active);
      const options = kind === 'type-subtype-item-associations'
        ? rows.map((row) => {
          const typeId = refId(row.type); const subtypeId = refId(row.subType); const itemId = refId(row.item);
          if (!typeId) return null;
          const label = [row.type?.name, row.subType?.name, row.item?.name].filter(Boolean).join(' / ') || `Association ${row.id}`;
          return { id: String(row.id), label: label.slice(0, 160), metadata: { typeId, ...(subtypeId ? { subtypeId } : {}), ...(itemId ? { itemId } : {}) } };
        }).filter(Boolean)
        : rows.map((row) => toOption(row, kind === 'board-statuses'
          ? { closedStatus: row.closedStatus === true, inactive: row.inactive === true, default: row.defaultFlag === true }
          : { active: true })).filter(Boolean);
      if (options.length > 500) throw safeError('CONNECTWISE_DISCOVERY_TOO_LARGE', 'This list is too large to load safely. Refine discovery and try again.');
      return { options };
    } catch (error) {
      try {
        await logger?.warn?.('ConnectWise discovery failed', {
          resource: kind || 'unknown',
          category: /CURSOR|PAGINATION/i.test(String(error?.code || '')) ? 'pagination_failure' : /RESPONSE|NORMALIZ/i.test(String(error?.code || '')) ? 'normalization_failure' : 'discovery_failure',
          failureStage: 'discovery'
        });
      } catch {}
      throw safeError(error.code || 'CONNECTWISE_DISCOVERY_FAILED', error.message || 'ConnectWise discovery failed.');
    }
  };

  const prepareTicket = async ({ input = {}, connection = {} } = {}) => {
    const route = input.effectiveRoute || input.route || {};
    const summary = shortenConnectWiseSummary(String(input.content?.summary || '').trim(), 100);
    const description = renderConnectWiseMarkdown({ candidate: input.candidate, content: input.content });
    const signalType = String(input.candidate?.identity?.signalType || input.candidate?.signal?.type || '').toUpperCase();
    const markers = { VULNERABILITY: 'Action1:VULNERABILITY', UPDATE: 'Action1:UPDATE', OFFLINE: 'Action1:OFFLINE', REBOOT_REQUIRED: 'Action1:REBOOT_REQUIRED', AUTOMATION_FAILED: 'Action1:AUTOMATION_FAILED' };
    const additionalRouting = resolveAdditionalRouting(signalType, connection);
    const routingValue = (field, settingName) => additionalRouting
      ? additionalRouting[field]
      : setting(connection, settingName);
    const references = {
      company: route.destinationId || route.haloClientId || route.companyId,
      board: routingValue('boardId', 'ServiceBoardId'),
      status: routingValue('initialStatusId', 'InitialStatusId'),
      type: routingValue('ticketTypeId', 'TicketTypeId')
    };
    for (const [field, value] of Object.entries(references)) {
      const normalized = String(value ?? '').trim();
      if (!/^[1-9]\d{0,15}$/.test(normalized) || !Number.isSafeInteger(Number(normalized))) throw safeError('CONNECTWISE_TICKET_CONFIGURATION_INVALID', `A valid ${field} reference is required before ticket creation.`);
    }
    if (!summary || !description) throw safeError('CONNECTWISE_TICKET_CONTENT_INVALID', 'The generated ticket content is missing.');
    if (!markers[signalType]) throw safeError('CONNECTWISE_SIGNAL_UNSUPPORTED', 'This Action1 signal cannot be sent to ConnectWise.');
    const payload = {
      summary, initialDescription: description,
      company: { id: Number(references.company) }, board: { id: Number(references.board) }, status: { id: Number(references.status) }, type: { id: Number(references.type) },
      externalXRef: markers[signalType]
    };
    for (const [field, settingName] of [['subType', 'TicketSubtypeId'], ['item', 'TicketItemId'], ['priority', 'PriorityId'], ['source', 'SourceId']]) {
      const routeField = { TicketSubtypeId: 'ticketSubtypeId', TicketItemId: 'ticketItemId', PriorityId: 'priorityId', SourceId: 'sourceId' }[settingName];
      const value = String(routingValue(routeField, settingName) || '').trim();
      if (!value) continue;
      if (!/^[1-9]\d{0,15}$/.test(value) || !Number.isSafeInteger(Number(value))) throw safeError('CONNECTWISE_TICKET_CONFIGURATION_INVALID', `A valid ${field} reference is required before ticket creation.`);
      payload[field] = { id: Number(value) };
    }
    return { payload, comparisonValue: JSON.stringify({ summary, initialDescription: description }), comparisonVersion: 'connectwise-managed-markdown-v2' };
  };

  const createTicket = async ({ input = {}, connection = {}, transport, logger } = {}) => {
    const payload = input.preparedTicket;
    validateCreatePayload(payload);
    const eligibility = await companyEligibility(api, transport, connection, payload.company.id);
    if (!eligibility.eligible) throw safeError('CONNECTWISE_COMPANY_INELIGIBLE', eligibility.reason || 'The mapped company cannot receive tickets.');
    try {
      const response = await api.request({ transport, connection, method: 'POST', path: '/service/tickets', body: payload, logger, purpose: 'createTicket' });
      const ticketId = response.data && !Array.isArray(response.data) ? response.data.id : null;
      if (!Number.isSafeInteger(Number(ticketId)) || Number(ticketId) <= 0) throw safeError('CONNECTWISE_CREATE_RESULT_AMBIGUOUS', 'ConnectWise may have created the ticket, but did not return a usable ticket ID.', undefined, true);
      return { externalTicketRef: { id: String(ticketId), displayId: String(ticketId) } };
    } catch (error) {
      if (error.code === 'CONNECTWISE_CREATE_RESULT_AMBIGUOUS') throw error;
      if (!error.statusCode || error.statusCode >= 500) throw Object.assign(safeError(error.code || 'CONNECTWISE_CREATE_OUTCOME_AMBIGUOUS', 'ConnectWise ticket creation could not be confirmed. Do not retry automatically.', error.statusCode, true), error.diagnostic ? { diagnostic: error.diagnostic } : {});
      throw error;
    }
  };

  const getTicket = async ({ input = {}, connection = {}, transport } = {}) => {
    const ticketId = String(input.externalTicketRef?.id || '').trim();
    if (!/^\d{1,20}$/.test(ticketId)) throw safeError('CONNECTWISE_TICKET_REFERENCE_INVALID', 'The stored ConnectWise ticket reference is invalid.');
    try {
      const response = await api.request({ transport, connection, path: `/service/tickets/${encodeURIComponent(ticketId)}`, query: { fields: 'id,recordType,company/id,board/id,status/id,status/name,closedFlag' } });
      const ticket = response.data;
      if (!ticket || Array.isArray(ticket) || String(ticket.id) !== ticketId || ticket.recordType !== 'ServiceTicket' || !ticket.company) throw safeError('CONNECTWISE_TICKET_STATE_UNKNOWN', 'ConnectWise returned an incomplete or unsupported ticket record.');
      const expectedCompany = String(input.expectedRoute?.destinationId || input.expectedRoute?.haloClientId || '').trim();
      if (!expectedCompany || String(ticket.company.id) !== expectedCompany) throw safeError('CONNECTWISE_TICKET_OWNERSHIP_MISMATCH', 'The linked ticket does not belong to the currently mapped company.');
      const classification = classifyTicketTerminal(ticket, connection);
      return { state: 'found', openState: classification.terminal ? 'closed' : 'open', externalTicketRef: { id: ticketId, displayId: ticketId }, observedStatusId: classification.statusId, ...(ticket.status.name ? { observedStatusName: String(ticket.status.name).slice(0, 160) } : {}) };
    } catch (error) {
      if (error.statusCode !== 404) throw error;
      try { await api.request({ transport, connection, path: '/system/info' }); }
      catch { throw safeError('CONNECTWISE_TICKET_STATE_UNKNOWN', 'ConnectWise could not confirm whether the linked ticket is missing.'); }
      return { state: 'missing', confirmed: true };
    }
  };

  const updateTicket = async ({ input = {}, connection = {}, transport } = {}) => {
    const mode = setting(connection, 'TicketContentUpdateMode') || 'replace-original-description';
    if (!['replace-original-description', 'append-new-note'].includes(mode)) throw safeError('CONNECTWISE_CONTENT_MODE_INVALID', 'The saved ConnectWise ticket content update mode is invalid. Review Settings before updating tickets.');

    const ticketId = String(input.externalTicketRef?.id || '').trim();
    const expectedCompany = String(input.expectedRoute?.destinationId || input.expectedRoute?.haloClientId || input.expectedRoute?.companyId || '').trim();
    const prepared = input.preparedTicket;
    if (!/^[1-9]\d{0,15}$/.test(ticketId) || !Number.isSafeInteger(Number(ticketId)) || !/^[1-9]\d{0,15}$/.test(expectedCompany) || !Number.isSafeInteger(Number(expectedCompany))
      || !prepared || typeof prepared !== 'object'
      || typeof prepared.summary !== 'string' || !prepared.summary.trim() || [...prepared.summary].length > 100
      || typeof prepared.initialDescription !== 'string'
      || !Number.isSafeInteger(Number(prepared.company?.id)) || Number(prepared.company.id) <= 0
      || String(prepared.company.id) !== expectedCompany) {
      throw safeError('CONNECTWISE_UPDATE_INPUT_INVALID', 'The ConnectWise ticket update request is incomplete or does not match the mapped company.');
    }

    const ticketResponse = await api.request({ transport, connection, path: `/service/tickets/${encodeURIComponent(ticketId)}`, query: { fields: 'id,recordType,summary,company/id,board/id,status/id,closedFlag' } });
    const ticket = ticketResponse.data;
    if (!ticket || Array.isArray(ticket) || String(ticket.id) !== ticketId || ticket.recordType !== 'ServiceTicket'
      || typeof ticket.summary !== 'string' || [...ticket.summary].length > 100
      || !ticket.company) {
      throw safeError('CONNECTWISE_TICKET_STATE_UNKNOWN', 'ConnectWise returned an incomplete or unsupported ticket record.');
    }
    if (String(ticket.company.id) !== expectedCompany) throw safeError('CONNECTWISE_TICKET_OWNERSHIP_MISMATCH', 'The linked ticket does not belong to the currently mapped company.');
    if (classifyTicketTerminal(ticket, connection).terminal) throw safeError('CONNECTWISE_TICKET_CLOSED', 'The linked ConnectWise ticket is now closed or resolved and was not updated.');

    const eligibility = await companyEligibility(api, transport, connection, expectedCompany);
    if (!eligibility.eligible) throw safeError('CONNECTWISE_COMPANY_INELIGIBLE', eligibility.reason || 'The mapped company cannot receive tickets.');

    if (mode === 'replace-original-description') {
      const notes = await readAllTicketNotes(api, transport, connection, ticketId);
      const descriptionNotes = notes.filter((item) => item?.detailDescriptionFlag === true);
      if (descriptionNotes.length !== 1 || !Number.isSafeInteger(Number(descriptionNotes[0]?.id)) || Number(descriptionNotes[0].id) <= 0 || typeof descriptionNotes[0].text !== 'string') {
        throw safeError('CONNECTWISE_DESCRIPTION_NOTE_AMBIGUOUS', 'The original ConnectWise description could not be identified uniquely. No ticket content was changed.');
      }

      if (ticket.summary !== prepared.summary) {
        await writeConnectWisePatch(api, transport, connection, `/service/tickets/${encodeURIComponent(ticketId)}`, [{ op: 'replace', path: 'summary', value: prepared.summary }], (data) => data && !Array.isArray(data) && String(data.id) === ticketId && data.summary === prepared.summary);
      }
      if (descriptionNotes[0].text !== prepared.initialDescription) {
        const noteId = String(descriptionNotes[0].id);
        await writeConnectWisePatch(api, transport, connection, `/service/tickets/${encodeURIComponent(ticketId)}/notes/${encodeURIComponent(noteId)}`, [{ op: 'replace', path: 'text', value: prepared.initialDescription }], (data) => data && !Array.isArray(data) && String(data.id) === noteId && data.text === prepared.initialDescription);
      }
      return { ok: true };
    }

    if (ticket.summary !== prepared.summary) {
      await writeConnectWisePatch(api, transport, connection, `/service/tickets/${encodeURIComponent(ticketId)}`, [{ op: 'replace', path: 'summary', value: prepared.summary }], (data) => data && !Array.isArray(data) && String(data.id) === ticketId && data.summary === prepared.summary);
    }
    await writeConnectWiseNotePost(api, transport, connection, `/service/tickets/${encodeURIComponent(ticketId)}/notes`, {
      text: prepared.initialDescription,
      internalAnalysisFlag: true
    }, (data) => data && !Array.isArray(data) && Number.isSafeInteger(Number(data.id)) && Number(data.id) > 0
      && data.text === prepared.initialDescription && data.internalAnalysisFlag === true);
    return { ok: true };
  };

  const notImplemented = async () => { throw safeError('CONNECTWISE_OPERATION_NOT_IMPLEMENTED', 'This ConnectWise operation is not implemented in this release.'); };
  return Object.freeze({ validateConfiguration, testConnection, discover, prepareTicket, getTicket, createTicket, updateTicket });
}

async function readAllTicketNotes(api, transport, connection, ticketId) {
  const notes = [];
  const seen = new Set();
  let query = { pageSize: 1000 };
  let forwardOnly = false;
  for (let page = 0; page < 20; page += 1) {
    const response = await api.request({
      transport, connection, path: `/service/tickets/${encodeURIComponent(ticketId)}/notes`,
      query, ...(forwardOnly ? { headers: { 'pagination-type': 'forward-only' } } : {})
    });
    if (!Array.isArray(response.data)) throw safeError('CONNECTWISE_NOTES_RESPONSE_INVALID', 'ConnectWise returned an incomplete ticket notes response.');
    notes.push(...response.data);
    const next = parseNotesNextPage(response.headers);
    if (!next.hasNext) return notes;
    if (!next.cursor || seen.has(next.cursor)) throw safeError('CONNECTWISE_NOTES_PAGINATION_INVALID', 'ConnectWise ticket notes could not be read completely. No ticket content was changed.');
    seen.add(next.cursor);
    forwardOnly = next.kind === 'pageId';
    query = { pageSize: 1000, [next.kind]: next.cursor };
  }
  throw safeError('CONNECTWISE_NOTES_PAGINATION_LIMIT', 'ConnectWise returned too many ticket note pages to verify safely. No ticket content was changed.');
}

function parseNotesNextPage(headers = {}) {
  const link = headers?.get?.('link') || headers?.link || headers?.Link || '';
  const text = Array.isArray(link) ? link.join(',') : String(link);
  const next = text.split(/,(?=\s*<)/).find((part) => /rel\s*=\s*["']?next/i.test(part));
  if (!next) return { hasNext: false, kind: null, cursor: null };
  const target = next.match(/<([^>]+)>/)?.[1];
  if (!target) return { hasNext: true, kind: null, cursor: null };
  try {
    const url = new URL(target, 'https://connectwise.invalid');
    const pageId = url.searchParams.get('pageId');
    const page = url.searchParams.get('page');
    const cursor = pageId || page;
    if (!cursor || cursor.length > 1024 || /[\u0000-\u001f\u007f]/.test(cursor) || (page && (!/^\d+$/.test(page) || Number(page) < 1))) return { hasNext: true, kind: null, cursor: null };
    return { hasNext: true, kind: pageId ? 'pageId' : 'page', cursor };
  } catch { return { hasNext: true, kind: null, cursor: null }; }
}

async function writeConnectWisePatch(api, transport, connection, path, body, isConfirmed) {
  try {
    const response = await api.request({ transport, connection, method: 'PATCH', path, body });
    if (!isConfirmed(response.data)) throw safeError('CONNECTWISE_UPDATE_RESULT_AMBIGUOUS', 'ConnectWise did not confirm the ticket content update.', response.statusCode, true);
  } catch (error) {
    if (error.ambiguous) throw error;
    if (!error.statusCode || error.statusCode >= 500) throw safeError(error.code || 'CONNECTWISE_UPDATE_OUTCOME_AMBIGUOUS', 'ConnectWise could not confirm the ticket content update. The next Sync will re-read the ticket before retrying.', error.statusCode, true);
    throw error;
  }
}

async function writeConnectWiseNotePost(api, transport, connection, path, body, isConfirmed) {
  try {
    const response = await api.request({ transport, connection, method: 'POST', path, body });
    if (!isConfirmed(response.data)) throw safeError('CONNECTWISE_NOTE_POST_RESULT_UNCONFIRMED', 'ConnectWise did not confirm the Internal Note update.', response.statusCode, true);
  } catch (error) {
    if (error.ambiguous) throw error;
    if (!error.statusCode || error.statusCode >= 500) throw safeError(error.code || 'CONNECTWISE_NOTE_POST_OUTCOME_AMBIGUOUS', 'ConnectWise could not confirm the Internal Note update. A later Sync may create the note.', error.statusCode, true);
    throw error;
  }
}

function truncateCodePoints(value, max) { return [...value].slice(0, max).join(''); }

function shortenConnectWiseSummary(value, max) {
  const characters = [...value];
  if (characters.length <= max) return value;

  const structure = value.match(/^(\[Action1\] (?:Endpoint offline|Reboot required|Automation failed|Vulnerabilities detected|Updates required) - |\[Action1\] (?:Automation failed|Vulnerability|Missing update) on \d+ endpoints? - )(.*)$/u);
  if (structure) {
    const fixedPrefix = structure[1];
    const objectName = structure[2];
    const nameBudget = max - [...fixedPrefix].length;
    if (nameBudget > 0) return `${fixedPrefix}${shortenSummaryName(objectName, nameBudget)}`;
  }
  return shortenSummaryName(value, max);
}

function shortenSummaryName(value, max) {
  if (max < 2) return truncateCodePoints(value, max);
  const characters = [...value];
  if (characters.length <= max) return value;

  const identifier = value.match(/\(KB\d+\)|CVE-\d{4}-\d+/i);
  if (identifier && [...identifier[0]].length + 2 < max) {
    const identifierLength = [...identifier[0]].length;
    const prefixBudget = max - identifierLength - 2;
    const prefix = shortenAtWord(value.slice(0, identifier.index).trimEnd(), prefixBudget);
    return prefix ? `${prefix}… ${identifier[0]}` : truncateCodePoints(identifier[0], max);
  }

  return `${shortenAtWord(value, max - 1)}…`;
}

function shortenAtWord(value, max) {
  if (max <= 0) return '';
  const characters = [...value];
  if (characters.length <= max) return value;
  const prefix = characters.slice(0, max).join('');
  const boundary = prefix.lastIndexOf(' ');
  const minimumUsefulPrefix = Math.floor(max / 2);
  return (boundary >= minimumUsefulPrefix ? prefix.slice(0, boundary) : prefix).trimEnd();
}
function validateCreatePayload(payload) {
  if (!payload || typeof payload !== 'object' || !payload.summary || [...String(payload.summary)].length > 100 || typeof payload.initialDescription !== 'string' || !/^Action1:(VULNERABILITY|UPDATE|OFFLINE|REBOOT_REQUIRED|AUTOMATION_FAILED)$/.test(String(payload.externalXRef || ''))) throw safeError('CONNECTWISE_TICKET_PAYLOAD_INVALID', 'The prepared ConnectWise ticket is incomplete or invalid.');
  for (const field of ['company', 'board', 'status', 'type']) if (!Number.isSafeInteger(payload[field]?.id) || payload[field].id <= 0) throw safeError('CONNECTWISE_TICKET_PAYLOAD_INVALID', 'The prepared ConnectWise ticket is incomplete or invalid.');
  for (const field of ['subType', 'item', 'priority', 'source']) if (payload[field] !== undefined && (!Number.isSafeInteger(payload[field]?.id) || payload[field].id <= 0)) throw safeError('CONNECTWISE_TICKET_PAYLOAD_INVALID', 'The prepared ConnectWise ticket is incomplete or invalid.');
}

function refId(value) { return value && typeof value === 'object' ? String(value.id ?? '') : value === null || value === undefined ? '' : String(value); }
function routingValidationReason(error) {
  const field = String(error?.field || '');
  const message = String(error?.message || '').toLowerCase();
  if (field === 'TicketConfiguration') return 'discovery_or_transport_failure';
  if (message.includes('required')) return 'missing_required_value';
  if (message.includes('cannot also')) return 'conflicts_with_initial_status';
  if (message.includes('combination')) return 'incompatible_type_subtype_item';
  if (message.includes('closed')) return 'closed_or_inactive_status';
  if (message.includes('unavailable')) return 'selection_not_in_discovery';
  return 'invalid_selection';
}

async function logRoutingValidation(logger, errors, writesAttempted = false) {
  if (!logger || typeof logger.warn !== 'function') return;
  try {
    await logger.warn('ConnectWise Ticket Configuration validation failed', {
      stage: 'routing-validation',
      providerId: 'connectwise-psa',
      errors: errors.map((error) => ({
        field: String(error?.field || 'TicketConfiguration'),
        reason: routingValidationReason(error)
      })),
      checks: ['ServiceBoardId', 'InitialStatusId', 'TicketTypeId', 'TicketSubtypeId', 'TicketItemId', 'PriorityId', 'SourceId', 'AdditionalClosedStatusIds']
        .filter((field) => errors.some((error) => error?.field === field))
        .map((field) => ({ field, status: 'failed' })),
      savedConnectionResolved: true,
      writesAttempted
    });
  } catch {}
}

async function validateRouting(api, transport, connection, logger) {
  const boardId = String(setting(connection, 'ServiceBoardId') || '').trim();
  const statusId = String(setting(connection, 'InitialStatusId') || '').trim();
  const typeId = String(setting(connection, 'TicketTypeId') || '').trim();
  const errors = [];
  if (!boardId) errors.push({ field: 'ServiceBoardId', message: 'Service Board is required.' });
  if (!statusId) errors.push({ field: 'InitialStatusId', message: 'Initial Ticket Status is required.' });
  if (!typeId) errors.push({ field: 'TicketTypeId', message: 'Ticket Type is required.' });
  if (errors.length) {
    await logRoutingValidation(logger, errors);
    return { ok: false, errors };
  }
  try {
    const [boards, statuses, types] = await Promise.all([
      api.request({ logger, purpose: 'save-validation', transport, connection, path: '/service/boards', query: { conditions: 'inactiveFlag=false and projectFlag=false', pageSize: 1000 } }),
      api.request({ logger, purpose: 'save-validation', transport, connection, path: `/service/boards/${encodeId(boardId)}/statuses`, query: { pageSize: 1000 } }),
      api.request({ logger, purpose: 'save-validation', transport, connection, path: `/service/boards/${encodeId(boardId)}/types`, query: { conditions: 'inactiveFlag=false', pageSize: 1000 } })
    ]);
    try {
      await logger?.info?.('ConnectWise save-validation discovery completed', {
        purpose: 'save-validation',
        resources: [
          { resource: 'service-boards', records: Array.isArray(boards.data) ? boards.data.length : 0, shape: Array.isArray(boards.data) ? 'array' : 'unexpected' },
          { resource: 'board-statuses', records: Array.isArray(statuses.data) ? statuses.data.length : 0, shape: Array.isArray(statuses.data) ? 'array' : 'unexpected' },
          { resource: 'board-types', records: Array.isArray(types.data) ? types.data.length : 0, shape: Array.isArray(types.data) ? 'array' : 'unexpected' }
        ]
      });
      if (![boards.data, statuses.data, types.data].every(Array.isArray)) {
        await logger?.warn?.('ConnectWise save-validation discovery response shape invalid', {
          purpose: 'save-validation',
          category: 'unexpected_response_shape',
          failureStage: 'response-normalization'
        });
      }
    } catch {}
    const board = (Array.isArray(boards.data) ? boards.data : []).find((row) => String(row.id) === boardId && row.inactiveFlag !== true && row.projectFlag !== true);
    const status = (Array.isArray(statuses.data) ? statuses.data : []).find((row) => String(row.id) === statusId && row.inactive !== true && row.closedStatus !== true);
    const type = (Array.isArray(types.data) ? types.data : []).find((row) => String(row.id) === typeId && row.inactiveFlag !== true);
    if (!board) errors.push({ field: 'ServiceBoardId', message: 'The selected Service Board is unavailable.' });
    if (!status) errors.push({ field: 'InitialStatusId', message: 'The selected Initial Status is unavailable or closed.' });
    if (!type) errors.push({ field: 'TicketTypeId', message: 'The selected Ticket Type is unavailable.' });
    const subtypeId = String(setting(connection, 'TicketSubtypeId') || '').trim();
    const itemId = String(setting(connection, 'TicketItemId') || '').trim();
    if ((subtypeId || itemId) && board) {
      const associationResponse = await api.request({ logger, purpose: 'save-validation', transport, connection, path: `/service/boards/${encodeId(boardId)}/typeSubTypeItemAssociations`, query: { pageSize: 1000 } });
      const associations = Array.isArray(associationResponse.data) ? associationResponse.data : [];
      const compatible = associations.some((row) => String(refId(row.type)) === typeId
        && (subtypeId ? String(refId(row.subType)) === subtypeId : !refId(row.subType))
        && (!itemId || String(refId(row.item)) === itemId));
      if (!compatible) errors.push({ field: itemId ? 'TicketItemId' : 'TicketSubtypeId', message: 'The selected Type, Subtype, and Item combination is unavailable.' });
    }
    for (const [field, endpoint] of [['PriorityId', '/service/priorities'], ['SourceId', '/service/sources']]) {
      const id = String(setting(connection, field) || '').trim();
      if (!id) continue;
      const response = await api.request({ logger, purpose: 'save-validation', transport, connection, path: endpoint, query: { pageSize: 1000 } });
      if (!(Array.isArray(response.data) ? response.data : []).some((row) => String(row.id) === id && row.inactiveFlag !== true)) errors.push({ field, message: 'The selected option is unavailable.' });
    }
    const additional = String(setting(connection, 'AdditionalClosedStatusIds') || '').split(',').map((id) => id.trim()).filter(Boolean);
    if (additional.some((id) => !(Array.isArray(statuses.data) ? statuses.data : []).some((row) => String(row.id) === id && row.closedStatus !== true))) {
      errors.push({ field: 'AdditionalClosedStatusIds', message: 'One or more selected additional statuses are unavailable.' });
    }
    if (additional.includes(statusId)) errors.push({ field: 'AdditionalClosedStatusIds', message: 'Initial Ticket Status cannot also be selected as an additional completed status.' });
    if (errors.length) await logRoutingValidation(logger, errors);
    return { ok: errors.length === 0, errors };
    } catch (error) {
    try {
      await logger?.warn?.('ConnectWise routing validation exception', {
        stage: 'routing-validation',
          category: routingFailureCategory(error),
          failureStage: routingFailureStage(error)
      });
    } catch {}
    const errors = [{ field: 'TicketConfiguration', message: 'ConnectWise routing choices could not be validated. Refresh discovery and try again.' }];
    await logRoutingValidation(logger, errors);
    return { ok: false, errors };
  }
}
function routingFailureCategory(error) {
  const code = String(error?.code || '').toUpperCase();
  if (code.includes('AUTHENTICATION')) return 'authentication';
  if (code.includes('PERMISSION')) return 'authorization';
  if (code.includes('RATE_LIMIT')) return 'rate_limit';
  if (code.includes('TIMEOUT')) return 'timeout';
  if (code.includes('HTTP_ERROR')) return 'http_error';
  if (code.includes('SERVICE_ERROR')) return 'http_5xx';
  if (code.includes('JSON')) return 'invalid_json';
  if (code.includes('NETWORK') || code.includes('TRANSPORT')) return 'network';
  if (code.includes('DISCOVERY') || code.includes('NORMALIZ')) return 'discovery_normalization';
  return 'internal';
}
function routingFailureStage(error) {
  const code = String(error?.code || '').toUpperCase();
  if (code.includes('HTTP') || code.includes('AUTHENTICATION') || code.includes('PERMISSION') || code.includes('RATE_LIMIT') || code.includes('NETWORK') || code.includes('TIMEOUT')) return 'http-transport';
  if (code.includes('JSON') || code.includes('DISCOVERY') || code.includes('NORMALIZ')) return 'discovery-normalization';
  return 'routing-validation';
}
function companyStatusId(row) { return refId(row?.status); }
function eligibilityResult(company, status) {
  if (!company || company.deletedFlag === true || !status || typeof status.disallowSavingFlag !== 'boolean') {
    const reason = company?.deletedFlag === true ? 'This company is deleted and cannot receive tickets.' : 'Company eligibility could not be verified.';
    return { eligible: false, eligibilityKnown: company?.deletedFlag === true, eligibilityReason: reason };
  }
  if (status.disallowSavingFlag) return { eligible: false, eligibilityKnown: true, eligibilityReason: 'This company status does not allow tickets.' };
  return { eligible: true, eligibilityKnown: true, eligibilityReason: '' };
}
async function companyEligibility(api, transport, connection, id, logger, purpose = 'sync') {
  if (!/^\d{1,20}$/.test(String(id || ''))) return { eligible: false, reason: 'Company eligibility could not be verified.', metadata: { eligible: false, eligibilityKnown: false, eligibilityReason: 'Company eligibility could not be verified.' } };
  const [companies, statuses] = await Promise.all([
    api.request({ logger, purpose, transport, connection, path: `/company/companies/${encodeURIComponent(String(id))}` }),
    api.request({ logger, purpose, transport, connection, path: '/company/companies/statuses', query: { pageSize: 1000 } })
  ]);
  const company = companies.data && !Array.isArray(companies.data) ? companies.data : null;
  const status = (Array.isArray(statuses.data) ? statuses.data : []).find((row) => String(row.id) === companyStatusId(company));
  const result = eligibilityResult(company, status);
  return { ...result, reason: result.eligibilityReason, company, metadata: { ...result, ...(company?.identifier ? { identifier: String(company.identifier).slice(0, 160) } : {}) } };
}
async function discoverCompanies(api, transport, connection, input, logger) {
  const query = String(input.query || '').trim().replace(/\s+/g, ' ');
  if (/[\u0000-\u001f\u007f'%]/.test(query)) throw safeError('CONNECTWISE_SEARCH_INVALID', 'This search contains characters that cannot be safely sent to ConnectWise.');
  const pageSize = Number.isInteger(input.pageSize) ? Math.min(input.pageSize, 500) : 50;
  const pageId = decodeCursor(input.continuationToken, query);
  const statusesResponse = await api.request({ logger, purpose: 'ui-discovery', transport, connection, path: '/company/companies/statuses', query: { pageSize: 1000 } });
  const statuses = Array.isArray(statusesResponse.data) ? statusesResponse.data : [];
  const conditions = [`deletedFlag=false`, ...(query ? [`name like '%${query}%'`] : [])].join(' and ');
  const response = await api.request({
    logger, purpose: 'ui-discovery', transport, connection, path: '/company/companies', headers: { 'pagination-type': 'forward-only' },
    query: { conditions, pageSize, ...(pageId ? { pageId } : {}) }
  });
  if (!Array.isArray(response.data)) throw safeError('CONNECTWISE_DISCOVERY_RESPONSE_INVALID', 'ConnectWise returned an unexpected company list.');
  const options = response.data.filter((company) => company.deletedFlag !== true).map((company) => {
    const status = statuses.find((item) => String(item.id) === companyStatusId(company));
    const eligibility = eligibilityResult(company, status);
    return toOption(company, { ...eligibility, ...(company.identifier ? { identifier: String(company.identifier).slice(0, 160) } : {}) });
  }).filter(Boolean);
  const nextPage = parseNextPage(response.headers);
  if (nextPage.hasNext && !nextPage.pageId) throw safeError('CONNECTWISE_PAGINATION_INVALID', 'ConnectWise returned an unsupported continuation link. Refresh discovery and try again.');
  const nextPageId = nextPage.pageId;
  const hasMore = Boolean(nextPageId);
  return {
    options,
    hasMore,
    nextPageToken: hasMore ? encodeCursor(query, nextPageId) : null,
    complete: !hasMore && options.every((option) => option.metadata.eligibilityKnown),
    searchSupported: true,
    paginationSupported: true
  };
}

module.exports = { createConnectWiseAdapter, eligibilityResult, discoverCompanies };
