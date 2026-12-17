const assert = require('assert');

const { createLifecycleRunService, sanitizeError } = require('../lifecycleRunService');
const { createProviderDispatcher } = require('../providerRegistry');
const { LIFECYCLE_ACTIONS, LINKED_TICKET_STATES, decideLifecycleAction } = require('../lifecycle/decisionModel');
const {
  EXISTING_OPEN_TICKET_BEHAVIOR,
  buildAction1EndpointUrl,
  buildHaloCreateTicketPayload,
  buildGroupedTicketContentFromCandidate,
  buildGroupedProblemUrl,
  buildTicketContentFromCandidate,
  hashPayload
} = require('../lifecycle');

function baseCandidate() {
  return {
    identity: {
      orgLinkId: 'map-1',
      endpointId: 'endpoint-1',
      signalType: 'OFFLINE',
      key: 'map-1|endpoint-1|OFFLINE'
    },
    routing: {
      action1OrgId: 'org-1',
      haloClientId: '12',
      ticketTypeId: '35',
      category1Id: 'cat-1'
    },
    signal: {
      type: 'OFFLINE',
      reason: 'offline_threshold_met'
    },
    endpoint: {
      id: 'endpoint-1'
    }
  };
}

function groupedCandidate() {
  return {
    ticketModel: 'grouped',
    identity: {
      orgLinkId: 'map-1',
      signalType: 'VULNERABILITY',
      identityKey: 'map-1|VULNERABILITY|CVE-1'
    },
    issueKey: 'CVE-1',
    routing: {
      action1OrgId: 'org-1',
      haloClientId: '12',
      ticketTypeId: '35',
      category1Id: 'cat-1'
    },
    signal: {
      type: 'VULNERABILITY',
      reason: 'matched'
    },
    grouped: {
      issueKey: 'CVE-1',
      issueMetadata: { cveId: 'CVE-1', cvssScore: '8.8' },
      impactedEndpointCount: 1,
      impactedEndpoints: [{ endpointId: 'ep-1', endpointName: 'BoxOne', endpoint: { id: 'ep-1', name: 'BoxOne' } }]
    }
  };
}

function groupedCandidateForSignal(signalType) {
  if (signalType === 'UPDATE') {
    return {
      ticketModel: 'grouped',
      identity: {
        orgLinkId: 'map-1',
        signalType: 'UPDATE',
        identityKey: 'map-1|UPDATE|pkg-1:1.0.0'
      },
      issueKey: 'pkg-1:1.0.0',
      routing: {
        action1OrgId: 'org-1',
        haloClientId: '12',
        ticketTypeId: '35',
        category1Id: 'cat-1',
        action1OrgName: 'SF Office'
      },
      signal: {
        type: 'UPDATE',
        reason: 'matched'
      },
      grouped: {
        issueKey: 'pkg-1:1.0.0',
        issueMetadata: {
          id: 'pkg-1',
          packageName: 'Security Update',
          vendor: 'Microsoft',
          version: '1.0.0',
          severityLabel: 'Critical',
          remediationStatus: 'OVERDUE'
        },
        impactedEndpointCount: 1,
        impactedEndpoints: [{
          endpointId: 'ep-1',
          endpointName: 'BoxOne',
          endpoint: { id: 'ep-1', name: 'BoxOne', lastSeenAt: '2026-06-18T10:15:00Z' }
        }]
      }
    };
  }

  if (signalType === 'AUTOMATION_FAILED') {
    return {
      ticketModel: 'grouped',
      identity: {
        orgLinkId: 'map-1',
        signalType: 'AUTOMATION_FAILED',
        identityKey: 'map-1|AUTOMATION_FAILED|inst-1'
      },
      issueKey: 'inst-1',
      routing: {
        action1OrgId: 'org-1',
        haloClientId: '12',
        ticketTypeId: '35',
        category1Id: 'cat-1',
        action1OrgName: 'SF Office'
      },
      signal: {
        type: 'AUTOMATION_FAILED',
        reason: 'matched'
      },
      grouped: {
        issueKey: 'inst-1',
        issueMetadata: {
          automationInstanceId: 'inst-1',
          automationName: 'Deploy Script',
          status: 'ERROR',
          startedAt: '2026-06-18T10:10:00Z',
          endedAt: '2026-06-18T10:12:00Z'
        },
        impactedEndpointCount: 1,
        impactedEndpoints: [{
          endpointId: 'ep-1',
          endpointName: 'BoxOne',
          status: 'ERROR',
          time: '2026-06-18T10:12:00Z',
          description: 'Script failed',
          endpoint: { id: 'ep-1', name: 'BoxOne' }
        }]
      }
    };
  }

  return {
    ...groupedCandidate(),
    routing: {
      ...groupedCandidate().routing,
      action1OrgName: 'SF Office'
    },
    grouped: {
      ...groupedCandidate().grouped,
      issueMetadata: {
        ...groupedCandidate().grouped.issueMetadata,
        remediationStatus: 'OVERDUE'
      },
      impactedEndpoints: [{
        endpointId: 'ep-1',
        endpointName: 'BoxOne',
        endpoint: { id: 'ep-1', name: 'BoxOne', lastSeenAt: '2026-06-18T10:15:00Z' }
      }]
    }
  };
}

function endpointUpdateCandidate(overrides = {}) {
  return {
    identity: {
      orgLinkId: 'map-1',
      endpointId: 'endpoint-1',
      signalType: 'UPDATE',
      key: 'map-1|endpoint-1|UPDATE'
    },
    routing: {
      action1OrgId: 'e1f36170-ae17-11f0-94b4-4bdbbcb1d790',
      action1OrgName: 'SF Office',
      haloClientId: '12',
      ticketTypeId: '35',
      category1Id: 'cat-1'
    },
    signal: {
      type: 'UPDATE',
      reason: 'matched',
      matchedCount: 1,
      matchedItemsPreview: [{
        id: 'package-1:1.0.0',
        packageId: 'package-1',
        packageName: '2023-10 Update for Windows 11 for x64-based Systems (KB4023057)',
        version: '1.0.0',
        severity: 'CRITICAL',
        severityLabel: 'Critical',
        remediationStatus: 'DUE_SOON',
        remediationDeadline: '2026-06-30'
      }]
    },
    endpoint: {
      id: 'endpoint-1',
      name: 'BoxOne',
      lastSeenAt: '2026-06-18T10:15:00Z',
      os: 'Windows 11',
      platform: 'x64'
    },
    ...overrides
  };
}

function createHarness(overrides = {}) {
  const calls = {
    createTicket: [],
    getTicket: [],
    updateTicket: [],
    setTicketStatus: [],
    upsertCorrelation: [],
    deleteCorrelation: [],
    upsertGroupedCorrelation: [],
    deleteGroupedCorrelation: []
  };
  let correlation = overrides.correlation || null;
  let groupedCorrelation = overrides.groupedCorrelation || null;

  const haloTicketsClient = {
    async createTicket(payload) {
      calls.createTicket.push(payload);
      return { id: 't-created', statusId: '3', statusName: 'Open', isClosed: false };
    },
    async updateTicket(ticketId, payload) {
      calls.updateTicket.push({ ticketId, payload });
      return { id: ticketId, statusId: '3', statusName: 'Open', isClosed: false };
    },
    async getTicket(ticketId) {
      calls.getTicket.push(ticketId);
      if (typeof overrides.getTicket === 'function') {
        return overrides.getTicket(ticketId, calls);
      }
      if (Object.prototype.hasOwnProperty.call(overrides, 'getTicketResult')) {
        return overrides.getTicketResult;
      }
      return ticketId ? { id: ticketId, statusId: '3', isClosed: false } : null;
    },
    async setTicketStatus(ticketId, statusId) {
      calls.setTicketStatus.push({ ticketId, statusId });
      return { id: ticketId, statusId, isClosed: true };
    }
  };

  const correlationStore = {
    async getCorrelation() {
      return correlation;
    },
    async upsertCorrelation(record) {
      calls.upsertCorrelation.push(record);
      correlation = record;
    },
    async deleteCorrelation() {
      calls.deleteCorrelation.push(true);
      correlation = null;
    },
    async listCorrelationsByOrgLink() {
      return [];
    },
    async getGroupedCorrelation() {
      return groupedCorrelation;
    },
    async upsertGroupedCorrelation(record) {
      calls.upsertGroupedCorrelation.push(record);
      groupedCorrelation = record;
    },
    async deleteGroupedCorrelation() {
      calls.deleteGroupedCorrelation.push(true);
      groupedCorrelation = null;
    },
    async listGroupedCorrelationsByOrgLink() {
      return [];
    }
  };

  correlationStore.getEndpointCorrelation = correlationStore.getCorrelation;
  correlationStore.upsertEndpointCorrelation = correlationStore.upsertCorrelation;
  correlationStore.providerId = 'test-halo-fixture';
  const providerDispatcher = createProviderDispatcher({
    'test-halo-fixture': {
      providerId: 'test-halo-fixture',
      label: 'Isolated lifecycle fixture',
      contractMajor: 1,
      adapter: {
        async validateConfiguration() { return { ok: true, errors: [] }; },
        async testConnection() { return { ok: true }; },
        async discover() { return { options: [] }; },
        async prepareTicket({ input }) {
          return {
            payload: { summary: input.content.summary, details: input.content.details, details_html: input.content.detailsHtml || '' },
            comparisonValue: overrides.preparedComparisonValue || hashPayload(input.comparisonInput),
            comparisonVersion: 'test-halo-fixture-v1'
          };
        },
        async getTicket({ input }) {
          const ticket = await haloTicketsClient.getTicket(input.externalTicketRef.id);
          if (!ticket) return { state: 'missing', confirmed: true };
          return {
            state: 'found',
            openState: ticket.isClosed || String(ticket.statusId || '') === '900' ? 'closed' : 'open',
            externalTicketRef: { id: String(ticket.id || input.externalTicketRef.id) },
            ...(ticket.statusId ? { observedStatusId: String(ticket.statusId) } : {}),
            ...(ticket.statusName ? { observedStatusName: String(ticket.statusName) } : {})
          };
        },
        async createTicket({ input }) {
          const created = await haloTicketsClient.createTicket(input.preparedTicket);
          return {
            externalTicketRef: { id: String(created.id), displayId: String(created.id) },
            ...(created.statusId ? { observedStatusId: String(created.statusId) } : {}),
            ...(created.statusName ? { observedStatusName: String(created.statusName) } : {})
          };
        },
        async updateTicket({ input }) {
          const updated = await haloTicketsClient.updateTicket(input.externalTicketRef.id, input.preparedTicket);
          return {
            ok: true,
            externalTicketRef: { id: String(updated.id || input.externalTicketRef.id), displayId: String(updated.id || input.externalTicketRef.id) },
            ...(updated.statusId ? { observedStatusId: String(updated.statusId) } : {}),
            ...(updated.statusName ? { observedStatusName: String(updated.statusName) } : {})
          };
        }
      }
    }
  });

  return {
    calls,
    service: createLifecycleRunService({
      providerDispatcher,
      providerId: 'test-halo-fixture',
      correlationStore,
      now: () => Date.parse('2026-06-18T12:00:00.000Z')
    })
  };
}

async function runCreateTest() {
  const { service, calls } = createHarness();
  const out = await service.runOnce({
    candidates: [baseCandidate()],
    categories: [{ id: 'cat-1', value: 'Software Patch' }],
    lifecycle: {
      existingOpenTicketBehavior: EXISTING_OPEN_TICKET_BEHAVIOR.UPDATE_EXISTING_OPEN,
      closeWhenSignalClears: true,
      closedStatusIds: ['900']
    }
  });

  assert.strictEqual(out.summary.created, 1, 'net-new qualifying candidates should create tickets');
  assert.strictEqual(calls.createTicket.length, 1, 'create should call Halo create');
  assert.strictEqual(calls.upsertCorrelation.length, 1, 'create should persist endpoint correlation after success');
}

async function runNoDuplicateOnUnchangedCorrelationTest() {
  const { service, calls } = createHarness({
    preparedComparisonValue: 'stable-managed-content',
    correlation: {
      orgLinkId: 'map-1',
      endpointId: 'endpoint-1',
      signalType: 'OFFLINE',
      haloTicketId: 't-existing',
      comparisonValue: 'stable-managed-content',
      comparisonVersion: 'test-halo-fixture-v1',
      createdAt: '2026-06-18T00:00:00.000Z',
      updatedAt: '2026-06-18T00:00:00.000Z'
    }
  });

  const out = await service.runOnce({
    candidates: [baseCandidate()],
    categories: [{ id: 'cat-1', value: 'Software Patch' }],
    lifecycle: {
      existingOpenTicketBehavior: EXISTING_OPEN_TICKET_BEHAVIOR.UPDATE_EXISTING_OPEN,
      closeWhenSignalClears: true,
      closedStatusIds: ['900']
    }
  });

  assert.strictEqual(out.summary.skipped, 1, 'unchanged correlated candidates should become no-op skips');
  assert.strictEqual(calls.createTicket.length, 0, 'unchanged correlated candidates should not create duplicate tickets');
  assert.strictEqual(calls.updateTicket.length, 0, 'unchanged correlated candidates should not update unchanged tickets');
}

async function runSkipExistingOpenPolicyTest() {
  const { service, calls } = createHarness({
    correlation: {
      orgLinkId: 'map-1',
      endpointId: 'endpoint-1',
      signalType: 'OFFLINE',
      haloTicketId: 't-existing',
      payloadHash: 'old-hash'
    }
  });

  const out = await service.runOnce({
    candidates: [baseCandidate()],
    categories: [{ id: 'cat-1', value: 'Software Patch' }],
    lifecycle: {
      existingOpenTicketBehavior: EXISTING_OPEN_TICKET_BEHAVIOR.SKIP_EXISTING_OPEN,
      closeWhenSignalClears: true,
      closedStatusIds: ['900']
    }
  });

  assert.strictEqual(out.results[0].reason, 'OPEN_TICKET_UPDATE_DISABLED', 'skip-existing-open should preserve standalone policy');
  assert.strictEqual(calls.updateTicket.length, 0, 'skip-existing-open should not update open tickets');
}

async function runCloseClearsCorrelationTest() {
  const { service, calls } = createHarness({
    correlation: {
      orgLinkId: 'map-1',
      endpointId: 'endpoint-1',
      signalType: 'OFFLINE',
      haloTicketId: 't-existing',
      payloadHash: 'old-hash'
    }
  });

  const out = await service.runOnce({
    candidates: [{ candidate: baseCandidate(), signalQualifies: false }],
    categories: [{ id: 'cat-1', value: 'Software Patch' }],
    lifecycle: {
      existingOpenTicketBehavior: EXISTING_OPEN_TICKET_BEHAVIOR.UPDATE_EXISTING_OPEN,
      closeWhenSignalClears: true,
      closedStatusIds: ['900']
    }
  });

  assert.deepStrictEqual(out.results, [], 'an explicitly nonqualifying signal is excluded before lifecycle execution');
  assert.strictEqual(out.summary.skipped, 0, 'a disappeared signal does not add a lifecycle skipped count');
  assert.strictEqual(calls.getTicket.length, 0, 'nonqualifying signals do not read existing destination tickets');
  assert.strictEqual(calls.setTicketStatus.length, 0, 'nonqualifying signals cannot reach legacy CLOSE status writes');
  assert.strictEqual(calls.deleteCorrelation.length, 0, 'nonqualifying signals leave existing correlations untouched');
  assert.strictEqual(decideLifecycleAction({ signalQualifies: false, linkedTicketState: LINKED_TICKET_STATES.OPEN, closeWhenSignalClears: true }).action, LIFECYCLE_ACTIONS.CLOSE, 'the isolated legacy decision helper remains characterized without being reachable through the active service');
}

async function runClosedLinkedTicketCreatesReplacementInsteadOfUpdatingTest() {
  const { service, calls } = createHarness({
    correlation: {
      orgLinkId: 'map-1',
      endpointId: 'endpoint-1',
      signalType: 'OFFLINE',
      haloTicketId: 't-closed',
      payloadHash: 'old-hash',
      createdAt: '2026-06-18T00:00:00.000Z',
      updatedAt: '2026-06-18T00:00:00.000Z'
    },
    getTicketResult: { id: 't-closed', statusId: '900', isClosed: true }
  });

  const out = await service.runOnce({
    candidates: [baseCandidate()],
    categories: [{ id: 'cat-1', value: 'Software Patch' }],
    lifecycle: {
      existingOpenTicketBehavior: EXISTING_OPEN_TICKET_BEHAVIOR.UPDATE_EXISTING_OPEN,
      closeWhenSignalClears: true,
      closedStatusIds: ['900']
    }
  });

  assert.strictEqual(out.summary.created, 1, 'active signals linked to closed tickets should create a replacement');
  assert.strictEqual(out.summary.skipped, 0, 'closed linked-ticket replacement should count as created, not skipped');
  assert.strictEqual(calls.createTicket.length, 1, 'closed linked tickets should go through the create path');
  assert.strictEqual(calls.updateTicket.length, 0, 'closed linked tickets should not be updated');
  assert.strictEqual(calls.setTicketStatus.length, 0, 'closed linked tickets should not be reopened via status changes');
  assert.strictEqual(calls.upsertCorrelation.length, 1, 'closed linked-ticket replacement should overwrite the stored correlation');
  assert.strictEqual(calls.upsertCorrelation[0].haloTicketId, 't-created', 'replacement create should persist the new Halo ticket id');
  assert.strictEqual(out.results[0].action, 'CREATE', 'closed linked tickets should resolve to a create decision');
  assert.strictEqual(out.results[0].reason, 'LINKED_TICKET_CLOSED_CREATE_NEW', 'closed linked tickets should preserve the standalone create-new reason');
}

async function runClosedLinkedTicketReplacementIsUsedOnLaterRunsTest() {
  const { service, calls } = createHarness({
    correlation: {
      orgLinkId: 'map-1',
      endpointId: 'endpoint-1',
      signalType: 'OFFLINE',
      haloTicketId: 't-closed',
      payloadHash: 'old-hash',
      createdAt: '2026-06-18T00:00:00.000Z',
      updatedAt: '2026-06-18T00:00:00.000Z'
    },
    async getTicket(ticketId) {
      if (ticketId === 't-closed') return { id: 't-closed', statusId: '900', isClosed: true };
      if (ticketId === 't-created') return { id: 't-created', statusId: '3', isClosed: false };
      return null;
    }
  });

  const input = {
    candidates: [baseCandidate()],
    categories: [{ id: 'cat-1', value: 'Software Patch' }],
    lifecycle: {
      existingOpenTicketBehavior: EXISTING_OPEN_TICKET_BEHAVIOR.UPDATE_EXISTING_OPEN,
      closeWhenSignalClears: true,
      closedStatusIds: ['900']
    }
  };

  const first = await service.runOnce(input);
  assert.strictEqual(first.summary.created, 1, 'first run should replace the closed linked ticket');
  assert.deepStrictEqual(calls.getTicket, ['t-closed'], 'first run should only read the closed linked ticket once');

  calls.getTicket.length = 0;
  const second = await service.runOnce(input);
  assert.strictEqual(second.summary.created, 0, 'second run should not recreate after the replacement is linked');
  assert.strictEqual(second.summary.skipped, 1, 'second run should no-op against the replacement ticket when unchanged');
  assert.deepStrictEqual(calls.getTicket, ['t-created'], 'later runs should read the replacement ticket id instead of the closed ticket id');
}

async function runGroupedCorrelationPathTest() {
  const { service, calls } = createHarness();
  const out = await service.runOnce({
    candidates: [groupedCandidate()],
    categories: [{ id: 'cat-1', value: 'Software Patch' }],
    lifecycle: {
      existingOpenTicketBehavior: EXISTING_OPEN_TICKET_BEHAVIOR.UPDATE_EXISTING_OPEN,
      closeWhenSignalClears: true,
      closedStatusIds: ['900']
    },
    config: {
      connections: { action1: { baseUrl: 'https://app.action1.com/api/3.0' } }
    }
  });

  assert.strictEqual(out.summary.created, 1, 'grouped candidates should create grouped tickets');
  assert.strictEqual(calls.upsertGroupedCorrelation.length, 1, 'grouped creates should persist grouped correlations');
  assert.strictEqual(calls.upsertCorrelation.length, 0, 'grouped creates should not use endpoint correlations');
}

async function runEndpointCreatePayloadIncludesHtmlFieldTest() {
  for (const candidate of [
    baseCandidate(),
    {
      ...baseCandidate(),
      identity: { ...baseCandidate().identity, signalType: 'REBOOT_REQUIRED', key: 'map-1|endpoint-1|REBOOT_REQUIRED' },
      signal: { type: 'REBOOT_REQUIRED', reason: 'matched' },
      endpoint: { id: 'endpoint-1', name: 'BoxOne', rebootRequired: true }
    }
  ]) {
    const { service, calls } = createHarness();
    await service.runOnce({
      candidates: [candidate],
      categories: [{ id: 'cat-1', value: 'Software Patch' }],
      lifecycle: {
        existingOpenTicketBehavior: EXISTING_OPEN_TICKET_BEHAVIOR.UPDATE_EXISTING_OPEN,
        closeWhenSignalClears: true,
        closedStatusIds: ['900']
      },
      config: {
        connections: { action1: { baseUrl: 'https://app.action1.com/api/3.0' } }
      }
    });

    assert.strictEqual(calls.createTicket.length, 1, `${candidate.signal.type} should create one endpoint ticket in this harness`);
    assert.ok(String(calls.createTicket[0].details_html || '').includes('<strong>'), `${candidate.signal.type} create payload should include HTML body in details_html`);
  }
}

async function runGroupedCreatePayloadUsesHtmlFieldForEverySignalTest() {
  for (const signalType of ['VULNERABILITY', 'UPDATE', 'AUTOMATION_FAILED']) {
    const { service, calls } = createHarness();
    await service.runOnce({
      candidates: [groupedCandidateForSignal(signalType)],
      categories: [{ id: 'cat-1', value: 'Software Patch' }],
      lifecycle: {
        existingOpenTicketBehavior: EXISTING_OPEN_TICKET_BEHAVIOR.UPDATE_EXISTING_OPEN,
        closeWhenSignalClears: true,
        closedStatusIds: ['900']
      },
      config: {
        connections: { action1: { baseUrl: 'https://app.action1.com/api/3.0' } }
      }
    });

  assert.strictEqual(calls.createTicket.length, 1, `${signalType} should create a grouped ticket in this harness`);
  assert.ok(String(calls.createTicket[0].details_html || '').includes('<strong>'), `${signalType} create payload should use HTML body in details_html`);
  assert.ok(String(calls.createTicket[0].details_html || '').includes('<a href='), `${signalType} create payload should preserve grouped HTML links`);
  }
}

async function runGroupedClosedLinkedTicketCreatesReplacementTest() {
  const candidate = groupedCandidate();
  const { service, calls } = createHarness({
    groupedCorrelation: {
      mode: 'grouped',
      identityKey: candidate.identity.identityKey,
      orgLinkId: candidate.identity.orgLinkId,
      signalType: candidate.identity.signalType,
      issueKey: candidate.issueKey,
      linkedTicketId: 't-grouped-closed',
      payloadHash: 'old-hash',
      createdAt: '2026-06-18T00:00:00.000Z',
      updatedAt: '2026-06-18T00:00:00.000Z'
    },
    getTicketResult: { id: 't-grouped-closed', statusId: '900', isClosed: true }
  });

  const out = await service.runOnce({
    candidates: [candidate],
    categories: [{ id: 'cat-1', value: 'Software Patch' }],
    lifecycle: {
      existingOpenTicketBehavior: EXISTING_OPEN_TICKET_BEHAVIOR.UPDATE_EXISTING_OPEN,
      closeWhenSignalClears: true,
      closedStatusIds: ['900']
    },
    config: {
      connections: { action1: { baseUrl: 'https://app.action1.com/api/3.0' } }
    }
  });

  assert.strictEqual(out.summary.created, 1, 'active grouped signals linked to closed tickets should create replacements');
  assert.strictEqual(out.summary.skipped, 0, 'grouped closed linked-ticket replacement should count as created, not skipped');
  assert.strictEqual(calls.createTicket.length, 1, 'grouped closed linked tickets should go through the create path');
  assert.strictEqual(calls.updateTicket.length, 0, 'grouped closed linked tickets should not be updated');
  assert.strictEqual(calls.upsertGroupedCorrelation.length, 1, 'grouped closed linked-ticket replacement should overwrite the stored grouped correlation');
  assert.strictEqual(calls.upsertGroupedCorrelation[0].linkedTicketId, 't-created', 'grouped replacement create should persist the new Halo ticket id');
  assert.strictEqual(calls.deleteGroupedCorrelation.length, 0, 'grouped closed linked-ticket replacement should overwrite rather than clear the correlation');
  assert.strictEqual(out.results[0].action, 'CREATE', 'grouped closed linked tickets should resolve to a create decision');
  assert.strictEqual(out.results[0].reason, 'LINKED_TICKET_CLOSED_CREATE_NEW', 'grouped closed linked tickets should preserve the standalone create-new reason');
}

async function runGroupedUpdatePayloadPreservesHtmlFieldTest() {
  for (const signalType of ['VULNERABILITY', 'UPDATE', 'AUTOMATION_FAILED']) {
    const candidate = groupedCandidateForSignal(signalType);
    const { service, calls } = createHarness({
      groupedCorrelation: {
        mode: 'grouped',
        identityKey: candidate.identity.identityKey,
        orgLinkId: candidate.identity.orgLinkId,
        signalType: candidate.identity.signalType,
        issueKey: candidate.issueKey,
        linkedTicketId: 't-grouped-open',
        payloadHash: 'old-hash',
        createdAt: '2026-06-18T00:00:00.000Z',
        updatedAt: '2026-06-18T00:00:00.000Z'
      },
      getTicketResult: { id: 't-grouped-open', statusId: '3', isClosed: false }
    });

    await service.runOnce({
      candidates: [candidate],
      categories: [{ id: 'cat-1', value: 'Software Patch' }],
      lifecycle: {
        existingOpenTicketBehavior: EXISTING_OPEN_TICKET_BEHAVIOR.UPDATE_EXISTING_OPEN,
        closeWhenSignalClears: true,
        closedStatusIds: ['900']
      },
      config: {
        connections: { action1: { baseUrl: 'https://app.action1.com/api/3.0' } }
      }
    });

    assert.strictEqual(calls.updateTicket.length, 1, `${signalType} changed grouped payload should update the linked ticket`);
    assert.ok(String(calls.updateTicket[0].payload.details_html || '').includes('<strong>'), `${signalType} update payload should use HTML body in details_html`);
    assert.ok(String(calls.updateTicket[0].payload.details_html || '').includes('<a href='), `${signalType} update payload should preserve grouped HTML links`);
  }
}

async function runEndpointUpdatePayloadFormatsFriendlySlaAndUsesUpdatesConsoleLinkTest() {
  const candidate = endpointUpdateCandidate();
  const rendered = buildTicketContentFromCandidate({
    candidate,
    action1BaseUrl: 'https://app.na-2.action1.com/api/3.0/'
  });

  assert.ok(rendered.details.includes('SLA Due Soon'), 'endpoint UPDATE details should render a user-friendly Due Soon label');
  assert.ok(!rendered.details.includes('DUE_SOON'), 'endpoint UPDATE details should not leak the normalized DUE_SOON enum');
  assert.ok(rendered.details.includes('Action1 endpoint:'), 'endpoint UPDATE details retain endpoint navigation');
  assert.ok(!rendered.details.includes('Action1 update:'), 'endpoint UPDATE omits single-item header navigation');
  assert.ok(!rendered.details.includes('/console/updates?'), 'individual update URLs live on their own list rows');
  assert.ok(!rendered.details.includes('https://app.action1.com/console/'), 'endpoint UPDATE details should not use the historical Action1 Console origin');
  assert.ok(!rendered.details.includes('/api/3.0/console/'), 'Console links should not include the Action1 API path');
  assert.ok(!rendered.details.includes('/console/updates/package-1~1.0.0/endpoints'), 'endpoint UPDATE details should not use the old package-version endpoints URL');
  const issueLink = rendered.action1Links.issues[0];
  assert.ok(issueLink?.url.startsWith('https://app.na-2.action1.com/console/updates?'), 'endpoint UPDATE uses the regional Action1 Console origin');
  const endpointUpdatesUrl = new URL(issueLink.url);
  assert.strictEqual(endpointUpdatesUrl.searchParams.get('limit'), '200');
  assert.strictEqual(endpointUpdatesUrl.searchParams.get('from'), '0');
  assert.strictEqual(endpointUpdatesUrl.searchParams.get('only_latest'), 'yes');
  assert.strictEqual(endpointUpdatesUrl.searchParams.get('update_type'), 'Regular Updates,Critical - Non-Security,Definition Updates,Feature Updates,Security Updates,Service Packs,Tools,Update Rollups,Upgrades,Unknown');
  assert.strictEqual(endpointUpdatesUrl.searchParams.get('org'), 'e1f36170-ae17-11f0-94b4-4bdbbcb1d790');
  assert.strictEqual(endpointUpdatesUrl.searchParams.get('ent'), 'no');
  assert.strictEqual(endpointUpdatesUrl.searchParams.get('filter'), '2023-10 Update for Windows 11 for x64-based Systems (KB4023057)', 'endpoint UPDATE filter should parse to the original update name');
}

async function runGroupedUpdatePayloadFormatsFriendlySlaAndUsesUpdatesConsoleLinkTest() {
  const candidate = groupedCandidateForSignal('UPDATE');
  candidate.grouped.issueMetadata.packageName = '2023-10 Update for Windows 11 for x64-based Systems (KB4023057)';
  candidate.grouped.issueMetadata.remediationStatus = 'DUE_SOON';

  const rendered = buildGroupedTicketContentFromCandidate({
    candidate,
    action1BaseUrl: 'https://app.na-2.action1.com/api/3.0/'
  });

  assert.ok(rendered.details.includes('SLA status: Due Soon'), 'grouped UPDATE details should render a user-friendly Due Soon label');
  assert.ok(!rendered.details.includes('SLA status: DUE_SOON'), 'grouped UPDATE details should not leak the normalized DUE_SOON enum');
  assert.ok(rendered.details.includes('/console/updates?'), 'grouped UPDATE details should use the main Action1 updates console URL');
  assert.ok(rendered.problemUrl.includes('/console/updates?'), 'grouped UPDATE problem URL should use the main Action1 updates console URL');
  assert.ok(rendered.problemUrl.startsWith('https://app.na-2.action1.com/console/updates?'), 'grouped UPDATE problem URL should use the regional Action1 Console origin');
  assert.strictEqual(new URL(rendered.problemUrl).searchParams.get('filter'), '2023-10 Update for Windows 11 for x64-based Systems (KB4023057)', 'grouped UPDATE filter should parse to the original update name');
}

function runAllAction1ConsoleLinksUseRegionalOriginTest() {
  const baseUrl = 'https://app.na-2.action1.com/api/3.0/';
  const cases = [
    ['endpoint', buildAction1EndpointUrl(baseUrl, 'org-1', 'endpoint-1', 'Endpoint One')],
    ['vulnerability', buildGroupedProblemUrl({
      signalType: 'VULNERABILITY',
      action1BaseUrl: baseUrl,
      action1OrgId: 'org-1',
      issueMetadata: { cveId: 'CVE-2026-0001' }
    })],
    ['update', buildGroupedProblemUrl({
      signalType: 'UPDATE',
      action1BaseUrl: baseUrl,
      action1OrgId: 'org-1',
      issueMetadata: { packageName: 'Update One' }
    })],
    ['automation', buildGroupedProblemUrl({
      signalType: 'AUTOMATION_FAILED',
      action1BaseUrl: baseUrl,
      action1OrgId: 'org-1',
      issueMetadata: { automationInstanceId: 'instance-1' }
    })]
  ];

  for (const [label, url] of cases) {
    assert(url.startsWith('https://app.na-2.action1.com/console/'), `${label} Console link should use the regional Action1 origin`);
    assert(!url.includes('/api/3.0/console/'), `${label} Console link should not include the Action1 API path`);
    assert(!url.startsWith('https://app.action1.com/console/'), `${label} Console link should not use the historical Action1 origin`);
  }
}

async function runGroupedUpdatePayloadFormatsOverdueFriendlyLabelTest() {
  const candidate = groupedCandidateForSignal('UPDATE');
  candidate.grouped.issueMetadata.remediationStatus = 'OVERDUE';

  const rendered = buildGroupedTicketContentFromCandidate({
    candidate,
    action1BaseUrl: 'https://app.action1.com/api/3.0'
  });

  assert.ok(rendered.details.includes('SLA status: Overdue'), 'grouped UPDATE details should render Overdue as a user-friendly label');
}

async function runGroupedVulnerabilityPayloadFormatsFriendlyRemediationStatusTest() {
  const candidate = groupedCandidateForSignal('VULNERABILITY');
  candidate.grouped.issueMetadata.remediationStatus = 'DUE_SOON';

  const rendered = buildGroupedTicketContentFromCandidate({
    candidate,
    action1BaseUrl: 'https://app.action1.com/api/3.0'
  });

  assert.ok(rendered.details.includes('Remediation status: Due Soon'), 'grouped vulnerability details should render a user-friendly Due Soon label');
  assert.ok(!rendered.details.includes('Remediation status: DUE_SOON'), 'grouped vulnerability details should not leak the normalized DUE_SOON enum');
}

async function runMissingLinkedTicketRecreatesInsteadOfSkippingTest() {
  const { service, calls } = createHarness({
    correlation: {
      orgLinkId: 'map-1',
      endpointId: 'endpoint-1',
      signalType: 'OFFLINE',
      haloTicketId: 't-deleted',
      payloadHash: 'old-hash',
      createdAt: '2026-06-18T00:00:00.000Z',
      updatedAt: '2026-06-18T00:00:00.000Z'
    },
    getTicketResult: null
  });

  const out = await service.runOnce({
    candidates: [baseCandidate()],
    categories: [{ id: 'cat-1', value: 'Software Patch' }],
    lifecycle: {
      existingOpenTicketBehavior: EXISTING_OPEN_TICKET_BEHAVIOR.UPDATE_EXISTING_OPEN,
      closeWhenSignalClears: true,
      closedStatusIds: ['900']
    }
  });

  assert.strictEqual(out.summary.created, 1, 'missing linked tickets should be recreated');
  assert.strictEqual(out.summary.skipped, 0, 'missing linked tickets should not count as skipped');
  assert.strictEqual(calls.createTicket.length, 1, 'missing linked tickets should go through the create path');
  assert.strictEqual(calls.updateTicket.length, 0, 'missing linked tickets should not go through the update path');
  assert.strictEqual(calls.upsertCorrelation.length, 1, 'missing linked tickets should replace the stored correlation after recreation');
  assert.strictEqual(out.results[0].action, 'CREATE', 'missing linked tickets should resolve to a create outcome');
}

async function runMissingLinkedTicketReplacementIsUsedOnLaterRunsTest() {
  const { service, calls } = createHarness({
    correlation: {
      orgLinkId: 'map-1',
      endpointId: 'endpoint-1',
      signalType: 'OFFLINE',
      haloTicketId: 't-deleted',
      payloadHash: 'old-hash',
      createdAt: '2026-06-18T00:00:00.000Z',
      updatedAt: '2026-06-18T00:00:00.000Z'
    },
    async getTicket(ticketId) {
      if (ticketId === 't-deleted') return null;
      if (ticketId === 't-created') return { id: 't-created', statusId: '3', isClosed: false };
      return null;
    }
  });

  const input = {
    candidates: [baseCandidate()],
    categories: [{ id: 'cat-1', value: 'Software Patch' }],
    lifecycle: {
      existingOpenTicketBehavior: EXISTING_OPEN_TICKET_BEHAVIOR.UPDATE_EXISTING_OPEN,
      closeWhenSignalClears: true,
      closedStatusIds: ['900']
    }
  };

  const first = await service.runOnce(input);
  assert.strictEqual(first.summary.created, 1, 'first run should recreate the missing linked ticket');
  assert.deepStrictEqual(calls.getTicket, ['t-deleted'], 'first run should only look up the deleted ticket once');

  calls.getTicket.length = 0;
  const second = await service.runOnce(input);
  assert.strictEqual(second.summary.skipped, 1, 'second run should treat the recreated ticket as the active linked ticket');
  assert.deepStrictEqual(calls.getTicket, ['t-created'], 'later runs should look up the replacement ticket instead of the deleted ticket');
}

async function runGroupedMissingLinkedTicketRecreatesInsteadOfSkippingTest() {
  const candidate = groupedCandidate();
  const { service, calls } = createHarness({
    groupedCorrelation: {
      mode: 'grouped',
      identityKey: candidate.identity.identityKey,
      orgLinkId: candidate.identity.orgLinkId,
      signalType: candidate.identity.signalType,
      issueKey: candidate.issueKey,
      linkedTicketId: 't-grouped-deleted',
      payloadHash: 'old-hash',
      createdAt: '2026-06-18T00:00:00.000Z',
      updatedAt: '2026-06-18T00:00:00.000Z'
    },
    getTicketResult: null
  });

  const out = await service.runOnce({
    candidates: [candidate],
    categories: [{ id: 'cat-1', value: 'Software Patch' }],
    lifecycle: {
      existingOpenTicketBehavior: EXISTING_OPEN_TICKET_BEHAVIOR.UPDATE_EXISTING_OPEN,
      closeWhenSignalClears: true,
      closedStatusIds: ['900']
    },
    config: {
      connections: { action1: { baseUrl: 'https://app.action1.com/api/3.0' } }
    }
  });

  assert.strictEqual(out.summary.created, 1, 'missing grouped linked tickets should be recreated');
  assert.strictEqual(out.summary.skipped, 0, 'missing grouped linked tickets should not count as skipped');
  assert.strictEqual(calls.createTicket.length, 1, 'missing grouped linked tickets should create a replacement');
  assert.strictEqual(calls.upsertGroupedCorrelation.length, 1, 'missing grouped linked tickets should replace the grouped correlation');
  assert.strictEqual(calls.deleteGroupedCorrelation.length, 0, 'active grouped stale recovery should replace, not delete, the correlation');
}

async function runMissingInactiveGroupedCorrelationIsRetainedTest() {
  const candidate = groupedCandidate();
  const { service, calls } = createHarness({
    groupedCorrelation: {
      mode: 'grouped',
      identityKey: candidate.identity.identityKey,
      orgLinkId: candidate.identity.orgLinkId,
      signalType: candidate.identity.signalType,
      issueKey: candidate.issueKey,
      linkedTicketId: 't-grouped-deleted',
      payloadHash: 'old-hash',
      createdAt: '2026-06-18T00:00:00.000Z',
      updatedAt: '2026-06-18T00:00:00.000Z'
    },
    async getTicket(ticketId) {
      if (ticketId === 't-grouped-deleted') return null;
      throw new Error(`unexpected ticket lookup ${ticketId}`);
    }
  });

  const input = {
    candidates: [{ candidate, signalQualifies: false }],
    categories: [{ id: 'cat-1', value: 'Software Patch' }],
    lifecycle: {
      existingOpenTicketBehavior: EXISTING_OPEN_TICKET_BEHAVIOR.UPDATE_EXISTING_OPEN,
      closeWhenSignalClears: true,
      closedStatusIds: ['900']
    },
    config: {
      connections: { action1: { baseUrl: 'https://app.action1.com/api/3.0' } }
    }
  };

  const first = await service.runOnce(input);
  assert.strictEqual(first.summary.skipped, 0, 'inactive grouped signals do not add lifecycle skipped counts');
  assert.deepStrictEqual(first.results, [], 'inactive grouped signals do not produce lifecycle results');
  assert.strictEqual(calls.deleteGroupedCorrelation.length, 0, 'missing grouped correlations remain stored when the signal is no longer qualifying');
  assert.deepStrictEqual(calls.getTicket, [], 'inactive signals do not read linked destination tickets');

  calls.getTicket.length = 0;
  const second = await service.runOnce(input);
  assert.deepStrictEqual(calls.getTicket, [], 'later runs continue to leave inactive grouped tracking untouched');
  assert.strictEqual(calls.deleteGroupedCorrelation.length, 0);
}

async function run() {
  const safeFailure = sanitizeError(Object.assign(new Error('raw vendor text'), {
    code: 'CONNECTWISE_VALIDATION_ERROR', statusCode: 400,
    diagnostic: { providerId: 'connectwise-psa', category: 'validation', statusCode: 400, operation: 'createTicket', field: 'board', message: 'Cannot find default team for board specified' }
  }));
  assert.strictEqual(safeFailure.diagnostic.message, 'Cannot find default team for board specified');
  assert.strictEqual(safeFailure.diagnostic.statusCode, 400);
  assert.strictEqual(safeFailure.message.includes('raw vendor text'), false);
  const lifecycleFailures = [
    { category: 'validation', statusCode: 400, field: 'board', message: 'Cannot find default team for board specified' },
    { category: 'validation', statusCode: 400, field: 'board', message: 'Cannot find default team for board specified' },
    { category: 'validation', statusCode: 400, field: 'summary', message: 'The summary field is required.' },
    { category: 'http_5xx', statusCode: 500 },
    { category: 'validation', statusCode: 400, field: 'type/id', message: 'Invalid type.' }
  ];
  const diagnosticLifecycle = createLifecycleRunService({ lifecycleWriteOrchestrator: {
    async processCandidate({ candidate }) {
      const diagnostic = lifecycleFailures[Number(candidate.identity.key.split('-').at(-1))];
      throw Object.assign(new Error('raw'), { code: 'CONNECTWISE_VALIDATION_ERROR', statusCode: diagnostic.statusCode, diagnostic: { providerId: 'connectwise-psa', operation: 'createTicket', ...diagnostic } });
    }
  } });
  const diagnosticResult = await diagnosticLifecycle.runOnce({ candidates: lifecycleFailures.map((_, index) => ({ identity: { key: `failure-${index}`, orgLinkId: `org-${index}`, signalType: 'OFFLINE' } })) });
  assert.strictEqual(diagnosticResult.summary.failed, 5);
  assert.strictEqual(diagnosticResult.summary.failureDetails.length, 3, 'lifecycle retains at most three distinct diagnostics');
  assert.strictEqual(diagnosticResult.summary.failureDetails[0].count, 2, 'lifecycle consolidates identical reasons by failed ticket count');
  assert.strictEqual(diagnosticResult.results[0].diagnostic.message, 'Cannot find default team for board specified');
  await runCreateTest();
  await runNoDuplicateOnUnchangedCorrelationTest();
  await runSkipExistingOpenPolicyTest();
  await runCloseClearsCorrelationTest();
  await runClosedLinkedTicketCreatesReplacementInsteadOfUpdatingTest();
  await runClosedLinkedTicketReplacementIsUsedOnLaterRunsTest();
  await runGroupedCorrelationPathTest();
  await runEndpointCreatePayloadIncludesHtmlFieldTest();
  await runGroupedCreatePayloadUsesHtmlFieldForEverySignalTest();
  await runGroupedClosedLinkedTicketCreatesReplacementTest();
  await runGroupedUpdatePayloadPreservesHtmlFieldTest();
  await runEndpointUpdatePayloadFormatsFriendlySlaAndUsesUpdatesConsoleLinkTest();
  await runGroupedUpdatePayloadFormatsFriendlySlaAndUsesUpdatesConsoleLinkTest();
  runAllAction1ConsoleLinksUseRegionalOriginTest();
  await runGroupedUpdatePayloadFormatsOverdueFriendlyLabelTest();
  await runGroupedVulnerabilityPayloadFormatsFriendlyRemediationStatusTest();
  await runMissingLinkedTicketRecreatesInsteadOfSkippingTest();
  await runMissingLinkedTicketReplacementIsUsedOnLaterRunsTest();
  await runGroupedMissingLinkedTicketRecreatesInsteadOfSkippingTest();
  await runMissingInactiveGroupedCorrelationIsRetainedTest();
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
