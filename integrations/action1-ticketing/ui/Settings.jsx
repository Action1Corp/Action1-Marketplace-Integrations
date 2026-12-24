import { useEffect, useMemo, useRef, useState } from 'react';
import settingsSchema from './settingsSchema.json';
import { UI_PROVIDER_REGISTRY } from './providerRegistry';
import { isCurrentProviderRequest } from './providerSettingsState.mjs';
import { hasSavedConnection } from './connectionState.mjs';
import { buildSettingsSettingsPayload } from './settingsSavePayload.mjs';
import { beginDiscoveryEpoch, createDiscoveryFingerprint, isDiscoveryEpochCurrent } from './providers/connectwiseRoutingUiState.mjs';
import {
  getEffectiveSettingValue as resolveEffectiveSettingValue,
  serializeSettingValue as resolveSerializedSettingValue,
  updateCsvSelection
} from './settingsValueHelpers';

const SECRET_MASK = '***';
const DISCOVERY_ACTION_ID = 'discover-ticketing-settings-options';
const OPTIONAL_ROUTING_DEFAULT_LABELS = {
  TicketingTeamId: 'Use Action1 Ticketing default team',
  TicketingNewStatusId: 'Use Action1 Ticketing default status',
  TicketingCategory1Id: 'Use Action1 Ticketing default category'
};
const MISSING_VALUE_LABELS = {
  TicketingTeamId: 'Saved team unavailable',
  TicketingTicketTypeId: 'Saved ticket type unavailable',
  TicketingCategory1Id: 'Saved category unavailable',
  TicketingNewStatusId: 'Saved status unavailable',
  TicketingClosedStatusIds: 'Saved closed status unavailable'
};
const EXISTING_OPEN_BEHAVIOR_OPTIONS = [
  {
    value: 'update_existing_open',
    title: 'Update existing open Action1 Ticketing tickets',
    help: 'Keep linked open tickets current when the Action1 signal details change.'
  },
  {
    value: 'skip_existing_open',
    title: 'Skip updating existing open Action1 Ticketing tickets',
    help: 'Create tickets initially, but do not modify linked open tickets after creation.'
  }
];
const INLINE_TOOLTIP_KEYS = new Set([
  'TicketingTeamId',
  'TicketingTicketTypeId',
  'TicketingNewStatusId',
  'TicketingCategory1Id',
  'TicketingClosedStatusIds',
  'TicketingExistingOpenTicketBehavior',
  'TicketingRebootRequiredAgeThresholdEnabled'
]);
const ROUTING_LAYOUT_ORDER = [
  'TicketingTeamId',
  'TicketingTicketTypeId',
  'TicketingNewStatusId',
  'TicketingCategory1Id',
  'TicketingClosedStatusIds'
];
const SIGNAL_FILTER_SETTING_KEYS = [
  'TicketingOfflineEnabled',
  'TicketingOfflineThresholdDays',
  'TicketingRebootRequiredEnabled',
  'TicketingRebootRequiredAgeThresholdEnabled',
  'TicketingRebootRequiredAgeThresholdDays',
  'TicketingAutomationFailedEnabled',
  'TicketingVulnerabilitySeverities',
  'TicketingVulnerabilityRemediationStatuses',
  'TicketingUpdateSeverities',
  'TicketingUpdateRemediationStatuses',
  'TicketingVulnerabilityTicketModel',
  'TicketingUpdateTicketModel',
  'TicketingAutomationFailedTicketModel',
  'TicketingMaxImpactedEndpointsInGroupedTicket',
  'TicketingMaxOpenTicketsPerOrganization'
];
const VULNERABILITY_SEVERITY_OPTIONS = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const VULNERABILITY_REMEDIATION_OPTIONS = ['OVERDUE', 'DUE_SOON'];
const UPDATE_SEVERITY_OPTIONS = ['CRITICAL', 'IMPORTANT', 'MODERATE', 'LOW', 'UNSPECIFIED'];
const UPDATE_REMEDIATION_OPTIONS = ['OVERDUE', 'DUE_SOON'];
const MULTI_SELECT_EMPTY_MARKER_KEYS = {
  TicketingVulnerabilitySeverities: 'TicketingVulnerabilitySeveritiesExplicit',
  TicketingVulnerabilityRemediationStatuses: 'TicketingVulnerabilityRemediationStatusesExplicit',
  TicketingUpdateSeverities: 'TicketingUpdateSeveritiesExplicit',
  TicketingUpdateRemediationStatuses: 'TicketingUpdateRemediationStatusesExplicit'
};
const REBOOT_REQUIRED_AGE_THRESHOLD_HELP_TEXT = 'Use this to avoid creating or maintaining reboot-required tickets for endpoints rebooted more recently than the threshold.';
const LIGHT_RADIO_CARD_STYLE = {
  display: 'flex',
  gap: '0.7rem',
  alignItems: 'flex-start',
  padding: '0.8rem 0.9rem',
  borderRadius: 10,
  cursor: 'pointer',
  transition: 'border-color 120ms ease, background-color 120ms ease'
};
const SIGNAL_FILTER_CARD_STYLE = {
  border: '1px solid var(--border-color)',
  borderRadius: 12,
  background: '#FBFCFE',
  padding: '0.95rem 1rem',
  display: 'grid',
  gridTemplateRows: 'auto auto 1fr auto auto'
};
const pageStyles = {
  page: {
    width: '100%',
  maxWidth: 880,
    margin: '0 auto',
    display: 'grid',
    gap: '1rem'
  },
  header: {
    display: 'grid',
    gap: '0.35rem'
  },
  form: {
    display: 'grid',
    gap: '1rem'
  },
  title: {
    margin: 0,
    fontSize: '1.5rem',
    lineHeight: 1.2
  },
  description: {
    margin: 0,
    color: '#526173',
    fontSize: '0.92rem',
    lineHeight: 1.6,
    maxWidth: 760
  },
  cardTitle: {
    margin: 0,
    fontSize: '1.125rem',
    fontWeight: 600,
    lineHeight: 1.25
  }
};

function groupSettings(schema) {
  return schema.reduce((groups, setting) => {
    const group = setting.group || 'Configuration';
    if (!groups[group]) groups[group] = [];
    groups[group].push(setting);
    return groups;
  }, {});
}

function isChecked(value) {
  return ['true', '1', 'yes', 'on'].includes(String(value || '').trim().toLowerCase());
}

function getEffectiveValue(setting, currentSettings) {
  const hasCurrentValue = Boolean(
    currentSettings &&
    Object.prototype.hasOwnProperty.call(currentSettings, setting.key)
  );

  return resolveEffectiveSettingValue(setting, currentSettings, {
    hasCurrentValue,
    secretMask: SECRET_MASK,
    settingsSchema
  });
}

function serializeSettingValue(setting, currentSettings) {
  return resolveSerializedSettingValue(setting, currentSettings, {
    secretMask: SECRET_MASK,
    settingsSchema
  });
}

function parseCsvValues(value) {
  return String(value || '')
    .split(',')
    .map((row) => row.trim())
    .filter(Boolean);
}

function hasSelectedCsvValues(value) {
  return parseCsvValues(value).length > 0;
}

function getMissingValueLabel(settingKey) {
  return MISSING_VALUE_LABELS[settingKey] || 'Saved value unavailable';
}

function mergeSavedOption(options, savedValue, fallbackLabel) {
  const value = String(savedValue || '').trim();
  if (!value) {
    return options;
  }
  if (options.some((row) => row.value === value)) {
    return options;
  }
  return [
    ...options,
    {
      value,
      label: fallbackLabel
    }
  ];
}

function mergeSavedMultiOptions(options, savedValues, fallbackLabel) {
  return savedValues.reduce((current, value) => mergeSavedOption(current, value, fallbackLabel), options);
}

function asSelectOptions(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map((row) => {
      const value = String(row?.id || '').trim();
      const name = String(row?.name || '').trim();
      if (!value || !name) {
        return null;
      }
      return {
        value,
        label: name
      };
    })
    .filter(Boolean);
}

function deriveRoutingChoices(discovery) {
  const detail = discovery?.ticketTypeDetail || null;
  const statuses = Array.isArray(detail?.allowedStatuses) && detail.allowedStatuses.length > 0
    ? detail.allowedStatuses
    : discovery?.statuses || [];
  const categories = Array.isArray(detail?.allowedCategories) && detail.allowedCategories.length > 0
    ? detail.allowedCategories
    : discovery?.categories || [];

  return {
    teams: discovery?.teams || [],
    ticketTypes: discovery?.ticketTypes || [],
    statuses,
    categories
  };
}

function getSelectPlaceholder(setting) {
  if (OPTIONAL_ROUTING_DEFAULT_LABELS[setting.key]) {
    return OPTIONAL_ROUTING_DEFAULT_LABELS[setting.key];
  }
  if (setting.key === 'TicketingTicketTypeId') {
    return 'Select ticket type';
  }
  return 'Select...';
}

function formatEnumLabel(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function deriveSharedSignalTicketModel(currentSettings) {
  const vulnerability = String(currentSettings?.TicketingVulnerabilityTicketModel || 'grouped').toLowerCase();
  const update = String(currentSettings?.TicketingUpdateTicketModel || 'grouped').toLowerCase();
  const automation = String(currentSettings?.TicketingAutomationFailedTicketModel || 'grouped').toLowerCase();
  return vulnerability === 'grouped' && update === 'grouped' && automation === 'grouped' ? 'grouped' : 'endpoint';
}

function InfoTip({ text }) {
  return (
    <span
      className="action1-ticketing-info-tip"
      tabIndex={0}
      title={text}
      aria-label={text}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 16,
        height: 16,
        marginLeft: '0.4rem',
        borderRadius: '999px',
        border: '1px solid #CBD5E1',
        color: '#475569',
        fontSize: '0.7rem',
        fontWeight: 700,
        lineHeight: 1,
        cursor: 'help',
        background: '#F8FAFC',
        verticalAlign: 'middle'
      }}
    >
      i
    </span>
  );
}

function Settings({ integration }) {
  const [meta, setMeta] = useState(null);
  const [settings, setSettings] = useState({});
  const [activeProviderId, setActiveProviderId] = useState('connectwise-psa');
  const [viewedProviderId, setViewedProviderId] = useState('connectwise-psa');
  const [savedSettingsSnapshot, setSavedSettingsSnapshot] = useState({});
  const [storedSecrets, setStoredSecrets] = useState({});
  const [saveMessage, setSaveMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [discoveryRefreshed, setDiscoveryRefreshed] = useState(false);
  const [closedStatusesMenuOpen, setClosedStatusesMenuOpen] = useState(false);
  const closedStatusesMenuRef = useRef(null);
  const [discoveryState, setDiscoveryState] = useState({
    loading: false,
    error: '',
    loaded: false,
    data: {
      teams: [],
      ticketTypes: [],
      statuses: [],
      categories: [],
      ticketTypeDetail: null
    }
  });
  const visibleSettingsSchema = useMemo(
    () => settingsSchema.filter((setting) => setting.visible !== false),
    []
  );
  const sensitiveSettings = useMemo(() => new Set([
    settingsSchema
      .filter((setting) => setting.type === 'secret' || setting.sensitive)
      .map((setting) => setting.key),
    ...Object.values(UI_PROVIDER_REGISTRY).flatMap((provider) => (provider.fields || [])
      .filter((field) => field.type === 'secret')
      .map((field) => field.settingKey || `TicketingProvider_${provider.providerId.replace(/-/g, '_')}_${field.key}`))
  ].flat()), []);
  const viewedProvider = UI_PROVIDER_REGISTRY[viewedProviderId];
  const viewedProviderSettingKeys = viewedProvider?.settingsKeys || viewedProvider?.settingKeys || (viewedProvider?.fields || []).map((field) => field.settingKey || `TicketingProvider_${viewedProvider.providerId.replace(/-/g, '_')}_${field.key}`);
  const isConnectionConfigured = hasSavedConnection({
    providerId: viewedProviderId,
    provider: viewedProvider,
    savedSettings: savedSettingsSnapshot,
    storedSecrets
  });
  const requestGeneration = useRef(0);
  const routeDiscoveryGenerations = useRef(new Map());
  const settingsRef = useRef(settings);
  const viewedProviderRef = useRef(viewedProviderId);
  useEffect(() => { settingsRef.current = settings; viewedProviderRef.current = viewedProviderId; }, [settings, viewedProviderId]);

  const buildActionPayload = (currentSettings, { includeConnection = true } = {}) => {
    const payload = { _secretModes: {} };
    const providerKeys = viewedProviderSettingKeys;
    const schemaKeys = new Set(settingsSchema.map((setting) => setting.key));
    const connectionKeys = new Set(viewedProvider?.connectionSettingKeys || []);
    for (const setting of settingsSchema.filter((row) => row.key !== 'TicketingActiveProvider' && (includeConnection || !connectionKeys.has(row.key)))) {
      const value = getEffectiveValue(setting, currentSettings);
      if (sensitiveSettings.has(setting.key) && value === SECRET_MASK) {
        payload._secretModes[setting.key] = 'stored';
        continue;
      }
      payload[setting.key] = serializeSettingValue(setting, currentSettings);
    }
    for (const key of providerKeys) {
      if (!includeConnection && connectionKeys.has(key)) continue;
      if (sensitiveSettings.has(key) && currentSettings[key] === SECRET_MASK) payload._secretModes[key] = 'stored';
      else if (currentSettings[key] !== undefined && !schemaKeys.has(key)) payload[key] = currentSettings[key];
    }
    return payload;
  };

  const buildSavePayload = (currentSettings) => {
    const connectionKeys = viewedProvider?.connectionSettingKeys || [];
    return buildSettingsSettingsPayload({ settings: currentSettings, settingsSchema,
      providerSettingsKeys: (viewedProvider?.settingsKeys || []).filter((key) => !connectionKeys.includes(key)),
      connectionSettingKeys: connectionKeys, sensitiveSettingKeys: sensitiveSettings, integration, serializeSettingValue });
  };
  const hasUnsavedChanges = JSON.stringify(buildSavePayload(settings)) !== JSON.stringify(buildSavePayload(savedSettingsSnapshot));

  const loadDiscovery = async (settingsSnapshot, options = {}) => {
    const { silent = false, storedSecretsSnapshot = storedSecrets, discoveryBoardId = '' } = options;
    if (!silent) setDiscoveryRefreshed(false);
    if (!hasSavedConnection({ providerId: viewedProviderId, provider: viewedProvider, savedSettings: settingsSnapshot, storedSecrets: storedSecretsSnapshot })) {
      if (discoveryBoardId) throw new Error('ConnectWise connection is not configured. Save the connection before refreshing route options.');
      setDiscoveryState({ loading: false, error: '', loaded: false, data: { teams: [], ticketTypes: [], statuses: [], categories: [], ticketTypeDetail: null } });
      return;
    }
    if (!discoveryBoardId) setDiscoveryState((current) => ({
      ...current,
      loading: true,
      error: silent ? current.error : ''
    }));
    const epoch = beginDiscoveryEpoch(requestGeneration, routeDiscoveryGenerations, discoveryBoardId);
    const requestId = epoch.id;
    const requestSettings = discoveryBoardId ? { ...settingsSnapshot, TicketingProvider_connectwise_psa_ServiceBoardId: discoveryBoardId } : settingsSnapshot;
    const snapshotFingerprint = discoveryBoardId ? '' : createDiscoveryFingerprint(settingsSnapshot, viewedProviderId, viewedProvider?.connectionSettingKeys || []);
    const requestIdentity = { providerId: viewedProviderId, generation: requestId, settingsFingerprint: snapshotFingerprint };
    const requestIsCurrent = () => isDiscoveryEpochCurrent(epoch, requestGeneration, routeDiscoveryGenerations, viewedProviderRef.current, viewedProviderId)
      && (discoveryBoardId || isCurrentProviderRequest(requestIdentity, { providerId: viewedProviderRef.current, generation: requestGeneration.current, settingsFingerprint: createDiscoveryFingerprint(settingsRef.current, viewedProviderId, viewedProvider?.connectionSettingKeys || []) }));

    try {
      const response = await fetch(`/api/integrations/${integration}/actions/${DISCOVERY_ACTION_ID}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerId: viewedProviderId, settings: buildActionPayload(requestSettings) })
      });
      const data = await response.json();
      if (!requestIsCurrent()) return;
      if (!response.ok || data?.ok === false) {
        throw new Error(data?.message || 'Unable to load Action1 Ticketing discovery data.');
      }

      const discoveryData = {
          teams: Array.isArray(data?.teams) ? data.teams : [],
          ticketTypes: Array.isArray(data?.ticketTypes) ? data.ticketTypes : [],
          statuses: Array.isArray(data?.statuses) ? data.statuses : [],
          categories: Array.isArray(data?.categories) ? data.categories : [],
          ticketTypeDetail: data?.ticketTypeDetail || null,
          optionsByKind: data?.optionsByKind && typeof data.optionsByKind === 'object' ? data.optionsByKind : {}
        };
      if (discoveryBoardId) return discoveryData;
      setDiscoveryState({
        loading: false,
        error: '',
        loaded: true,
        data: discoveryData
      });
      if (!silent) setDiscoveryRefreshed(true);
      return discoveryData;
    } catch (error) {
      if (!requestIsCurrent()) return;
      if (discoveryBoardId) throw error;
      setDiscoveryState((current) => ({
        ...current,
        loading: false,
        error: error?.message || 'Unable to load Action1 Ticketing discovery data.'
      }));
    }
  };

  useEffect(() => {
    let cancelled = false;

    Promise.all([
      fetch(`/api/marketplace/${integration}`).then((response) => response.json()),
      fetch('/api/settings').then((response) => response.json())
    ])
      .then(([nextMeta, data]) => {
        if (cancelled) return;

        const nextSettings = { ...(data.settings || {}) };
        const nextActiveProvider = String(nextSettings.TicketingActiveProvider || 'connectwise-psa');
        setActiveProviderId(nextActiveProvider);
        setViewedProviderId(nextActiveProvider);
        for (const setting of settingsSchema) {
          if (sensitiveSettings.has(setting.key) && data.storedSecrets?.[setting.key]) {
            nextSettings[setting.key] = SECRET_MASK;
          }
        }
        for (const provider of Object.values(UI_PROVIDER_REGISTRY)) {
          for (const field of provider.fields || []) {
            const key = field.settingKey || `TicketingProvider_${provider.providerId.replace(/-/g, '_')}_${field.key}`;
            if (field.type === 'secret' && data.storedSecrets?.[key]) nextSettings[key] = SECRET_MASK;
          }
        }

        setMeta(nextMeta);
        setSettings(nextSettings);
        setSavedSettingsSnapshot(nextSettings);
        setStoredSecrets(data.storedSecrets || {});
        if (hasSavedConnection({ providerId: nextActiveProvider, provider: UI_PROVIDER_REGISTRY[nextActiveProvider], savedSettings: nextSettings, storedSecrets: data.storedSecrets || {} })) loadDiscovery(nextSettings, { silent: true, storedSecretsSnapshot: data.storedSecrets || {} });
      })
      .catch(() => {
        if (cancelled) return;
        setMeta(null);
        setSettings({});
        setSavedSettingsSnapshot({});
        setStoredSecrets({});
      });

    return () => {
      cancelled = true;
    };
  }, [integration, sensitiveSettings]);

  useEffect(() => {
    if (!closedStatusesMenuOpen) {
      return undefined;
    }

    const handlePointerDown = (event) => {
      if (!closedStatusesMenuRef.current?.contains(event.target)) {
        setClosedStatusesMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [closedStatusesMenuOpen]);

  const routingValidationRef = useRef(null);
  const save = async (event) => {
    event.preventDefault(); setSaving(true); setSaveMessage('');
    try {
      if (viewedProviderId === 'connectwise-psa' && routingValidationRef.current) {
        if (!routingValidationRef.current()) return;
      } else if (viewedProvider?.validateSettings) viewedProvider.validateSettings(settings, savedSettingsSnapshot);
      const payload = buildSavePayload(settings);
      const response = await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.ok === false) throw new Error(result.message || 'Unable to save settings.');
      setSavedSettingsSnapshot(settings); setSaveMessage('Settings saved successfully.');
    } catch (error) { setSaveMessage(error?.message || 'Unable to save settings.'); }
    finally { setSaving(false); }
  };

  const updateCsvSetting = (settingKey, optionValue, checked) => {
    setSettings((current) => {
      const nextSettings = {
        ...current,
        [settingKey]: updateCsvSelection(current[settingKey], optionValue, checked)
      };
      const emptySelectionMarkerKey = MULTI_SELECT_EMPTY_MARKER_KEYS[settingKey];
      if (emptySelectionMarkerKey) {
        nextSettings[emptySelectionMarkerKey] = 'true';
      }

      if (settingKey === 'TicketingVulnerabilitySeverities') {
        nextSettings.TicketingVulnerabilityEnabled = hasSelectedCsvValues(nextSettings.TicketingVulnerabilitySeverities) ? 'true' : 'false';
      }

      if (settingKey === 'TicketingUpdateSeverities') {
        nextSettings.TicketingUpdateEnabled = hasSelectedCsvValues(nextSettings.TicketingUpdateSeverities) ? 'true' : 'false';
      }

      return nextSettings;
    });
  };

  const setSharedSignalTicketMode = (mode) => {
    setSettings((current) => ({
      ...current,
      TicketingVulnerabilityTicketModel: mode,
      TicketingUpdateTicketModel: mode,
      TicketingAutomationFailedTicketModel: mode
    }));
  };

  const routingChoices = deriveRoutingChoices(discoveryState.data);
  const grouped = groupSettings(visibleSettingsSchema);

  const renderSingleDiscoverySelect = (setting, rows) => {
    const currentValue = getEffectiveValue(setting, settings);
    const options = mergeSavedOption(
      asSelectOptions(rows),
      currentValue,
      getMissingValueLabel(setting.key)
    );

    if (options.length === 0) {
      return (
        <input
          type="text"
          value={currentValue}
          onChange={(event) => setSettings((current) => ({ ...current, [setting.key]: event.target.value }))}
          style={{ width: '100%', padding: '0.7rem', border: '1px solid var(--border-color)', borderRadius: 6 }}
        />
      );
    }

    return (
      <select
        value={currentValue}
        onChange={(event) => {
          const nextValue = event.target.value;
          const nextSettings = { ...settings, [setting.key]: nextValue };
          setSettings(nextSettings);
          if (setting.key === 'TicketingTicketTypeId') {
            loadDiscovery(nextSettings);
          }
        }}
        style={{ width: '100%', padding: '0.7rem', border: '1px solid var(--border-color)', borderRadius: 6, background: '#fff' }}
      >
        <option value="">{getSelectPlaceholder(setting)}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    );
  };

  const renderClosedStatusesControl = (setting) => {
    const currentValue = getEffectiveValue(setting, settings);
    const selectedValues = parseCsvValues(currentValue);
    const options = mergeSavedMultiOptions(
      asSelectOptions(routingChoices.statuses),
      selectedValues,
      getMissingValueLabel(setting.key)
    );
    const selectedSet = new Set(selectedValues);
    const selectedOptions = options.filter((option) => selectedSet.has(option.value));

    if (options.length === 0) {
      return (
        <input
          type="text"
          value={currentValue}
          onChange={(event) => setSettings((current) => ({ ...current, [setting.key]: event.target.value }))}
          style={{ width: '100%', padding: '0.7rem', border: '1px solid var(--border-color)', borderRadius: 6 }}
        />
      );
    }

    return (
      <div ref={closedStatusesMenuRef} style={{ position: 'relative' }}>
        <button
          type="button"
          aria-expanded={closedStatusesMenuOpen ? 'true' : 'false'}
          onClick={() => setClosedStatusesMenuOpen((current) => !current)}
          style={{
            width: '100%',
          minHeight: 36,
            border: '1px solid var(--border-color)',
            background: '#fff',
            borderRadius: 8,
            padding: '0.5rem 2.25rem 0.5rem 0.75rem',
            textAlign: 'left',
            position: 'relative',
            cursor: 'pointer'
          }}
        >
          <span style={{ display: 'block', minHeight: 20, paddingRight: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {selectedOptions.length > 0 ? selectedOptions.map((option) => option.label).join(', ') : <span style={{ color: '#64748B', fontSize: '0.9rem' }}>None selected</span>}
          </span>
          <span
            aria-hidden="true"
            style={{
              position: 'absolute',
              right: 12,
              top: '50%',
              transform: 'translateY(-50%)',
              color: '#64748B',
              fontSize: '0.75rem'
            }}
          >
            {closedStatusesMenuOpen ? '▲' : '▼'}
          </span>
        </button>

        {closedStatusesMenuOpen && (
          <div
            style={{
              position: 'absolute',
              zIndex: 20,
              top: 'calc(100% + 6px)',
              left: 0,
              right: 0,
              background: '#fff',
              border: '1px solid var(--border-color)',
              borderRadius: 8,
              boxShadow: '0 10px 24px rgba(15, 23, 42, 0.12)',
              maxHeight: 240,
              overflowY: 'auto',
              padding: '0.5rem'
            }}
          >
            {options.map((option) => {
              const checked = selectedSet.has(option.value);
              return (
                <label
                  key={option.value}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.65rem',
                    padding: '0.45rem 0.4rem',
                    borderRadius: 6,
                    cursor: 'pointer'
                  }}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(event) => {
                      const nextValues = new Set(selectedValues);
                      if (event.target.checked) nextValues.add(option.value);
                      else nextValues.delete(option.value);
                      setSettings((current) => ({
                        ...current,
                        [setting.key]: Array.from(nextValues).join(',')
                      }));
                    }}
                  />
                  <span>{option.label}</span>
                </label>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const renderExistingOpenBehavior = (setting) => {
    const currentValue = getEffectiveValue(setting, settings) || 'update_existing_open';

    return (
      <div
        style={{
          display: 'grid',
          gap: '0.65rem',
          border: '1px solid var(--border-color)',
          borderRadius: 12,
          background: '#FBFCFE',
          padding: '0.85rem 0.9rem'
        }}
      >
        {EXISTING_OPEN_BEHAVIOR_OPTIONS.map((option) => (
          <label
            key={option.value}
            style={{
              ...LIGHT_RADIO_CARD_STYLE,
              border: currentValue === option.value ? '1px solid #CBD5E1' : '1px solid var(--border-color)',
              background: currentValue === option.value ? '#F8FAFC' : '#fff'
            }}
          >
            <input
              type="radio"
              name="cfg-open-behavior"
              value={option.value}
              checked={currentValue === option.value}
              onChange={(event) => setSettings((current) => ({ ...current, [setting.key]: event.target.value }))}
              style={{ marginTop: 2 }}
            />
            <span style={{ display: 'grid', gap: '0.2rem' }}>
              <span style={{ fontWeight: 700, lineHeight: 1.35 }}>{option.title}</span>
              <span style={{ color: '#526173', fontSize: '0.84rem', lineHeight: 1.45 }}>{option.help}</span>
            </span>
          </label>
        ))}
      </div>
    );
  };

  const renderCheckboxGroup = (settingKey, options) => {
    const selectedValues = new Set(parseCsvValues(getEffectiveValue({ key: settingKey }, settings)));

    return (
      <div style={{ display: 'grid', gap: '0.45rem' }}>
        {options.map((option) => (
          <label
            key={option}
            style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', fontSize: '0.92rem' }}
          >
            <input
              type="checkbox"
              checked={selectedValues.has(option)}
              onChange={(event) => updateCsvSetting(settingKey, option, event.target.checked)}
            />
            <span>{formatEnumLabel(option)}</span>
          </label>
        ))}
      </div>
    );
  };

  const renderSignalFiltersSection = (fields) => {
    const fieldsByKey = new Map(fields.map((setting) => [setting.key, setting]));
    const sharedTicketMode = deriveSharedSignalTicketModel(settings);
    const groupedModeSelected = sharedTicketMode === 'grouped';
    const maxEndpointsSetting = fieldsByKey.get('TicketingMaxImpactedEndpointsInGroupedTicket');
    const maxOpenTicketsSetting = fieldsByKey.get('TicketingMaxOpenTicketsPerOrganization');
    const rebootAgeThresholdSetting = fieldsByKey.get('TicketingRebootRequiredAgeThresholdEnabled');
    const rebootAgeThresholdDaysSetting = fieldsByKey.get('TicketingRebootRequiredAgeThresholdDays');
    const isRebootRequiredEnabled = isChecked(getEffectiveValue({ key: 'TicketingRebootRequiredEnabled' }, settings));
    const isRebootAgeThresholdEnabled = rebootAgeThresholdSetting
      ? isChecked(getEffectiveValue(rebootAgeThresholdSetting, settings))
      : false;

    return (
      <div className="glass-panel">
        <h3>Signal Filters</h3>
        <p style={{ marginTop: 0, marginBottom: '1rem', color: 'var(--text-secondary, #526173)', lineHeight: 1.5 }}>
          Choose which Action1 endpoint signals should create or maintain Action1 Ticketing tickets.
        </p>

        <div style={{ display: 'grid', gap: '0.75rem', marginBottom: '1.15rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.55rem', fontWeight: 500 }}>
              <input
                type="checkbox"
                checked={isChecked(getEffectiveValue({ key: 'TicketingOfflineEnabled' }, settings))}
                onChange={(event) => setSettings((current) => ({ ...current, TicketingOfflineEnabled: event.target.checked ? 'true' : 'false' }))}
              />
              <span>Create ticket after endpoint is offline for at least (days)</span>
            </label>
            <input
              type="number"
              min={1}
              value={getEffectiveValue({ key: 'TicketingOfflineThresholdDays', defaultValue: '7' }, settings)}
              onChange={(event) => setSettings((current) => ({ ...current, TicketingOfflineThresholdDays: event.target.value }))}
              style={{ width: 92, padding: '0.55rem 0.65rem', border: '1px solid var(--border-color)', borderRadius: 6 }}
            />
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.55rem', fontWeight: 500 }}>
            <input
              type="checkbox"
              checked={isRebootRequiredEnabled}
              onChange={(event) => setSettings((current) => ({ ...current, TicketingRebootRequiredEnabled: event.target.checked ? 'true' : 'false' }))}
            />
            <span>Create ticket for reboot required endpoints</span>
          </label>

          {rebootAgeThresholdSetting && rebootAgeThresholdDaysSetting && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.85rem',
                flexWrap: 'wrap',
                marginLeft: '1.85rem',
                color: 'var(--text-secondary, #526173)'
              }}
            >
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.55rem', fontWeight: 500 }}>
                <input
                  type="checkbox"
                  checked={isRebootAgeThresholdEnabled}
                  disabled={!isRebootRequiredEnabled}
                  onChange={(event) => setSettings((current) => ({
                    ...current,
                    [rebootAgeThresholdSetting.key]: event.target.checked ? 'true' : 'false'
                  }))}
                />
                <span>
                  Require last boot at least
                  <InfoTip text={REBOOT_REQUIRED_AGE_THRESHOLD_HELP_TEXT} />
                </span>
              </label>
              <input
                type="number"
                min={rebootAgeThresholdDaysSetting.min}
                disabled={!isRebootRequiredEnabled || !isRebootAgeThresholdEnabled}
                value={getEffectiveValue(rebootAgeThresholdDaysSetting, settings)}
                onChange={(event) => setSettings((current) => ({
                  ...current,
                  [rebootAgeThresholdDaysSetting.key]: event.target.value
                }))}
                style={{
                  width: 92,
                  padding: '0.55rem 0.65rem',
                  border: '1px solid var(--border-color)',
                  borderRadius: 6,
                  background: isRebootRequiredEnabled && isRebootAgeThresholdEnabled ? '#fff' : '#F8FAFC'
                }}
              />
              <span>days ago</span>
            </div>
          )}

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.55rem', fontWeight: 500 }}>
            <input
              type="checkbox"
              checked={isChecked(getEffectiveValue({ key: 'TicketingAutomationFailedEnabled' }, settings))}
              onChange={(event) => setSettings((current) => ({ ...current, TicketingAutomationFailedEnabled: event.target.checked ? 'true' : 'false' }))}
            />
            <span>Create ticket for automation failures</span>
          </label>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '1rem', marginBottom: '1.2rem', alignItems: 'stretch' }}>
          <div style={SIGNAL_FILTER_CARD_STYLE}>
            <h4 style={{ margin: '0 0 0.8rem' }}>Vulnerabilities</h4>
            <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#526173', marginBottom: '0.55rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Severity
            </div>
            <div style={{ minHeight: 140 }}>{renderCheckboxGroup('TicketingVulnerabilitySeverities', VULNERABILITY_SEVERITY_OPTIONS)}</div>
            <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#526173', margin: '0.95rem 0 0.55rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Remediation status
            </div>
            {renderCheckboxGroup('TicketingVulnerabilityRemediationStatuses', VULNERABILITY_REMEDIATION_OPTIONS)}
          </div>

          <div style={SIGNAL_FILTER_CARD_STYLE}>
            <h4 style={{ margin: '0 0 0.8rem' }}>Missing Updates</h4>
            <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#526173', marginBottom: '0.55rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Severity
            </div>
            <div style={{ minHeight: 140 }}>{renderCheckboxGroup('TicketingUpdateSeverities', UPDATE_SEVERITY_OPTIONS)}</div>
            <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#526173', margin: '0.95rem 0 0.55rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Remediation status
            </div>
            {renderCheckboxGroup('TicketingUpdateRemediationStatuses', UPDATE_REMEDIATION_OPTIONS)}
          </div>
        </div>

        <div style={{ border: '1px solid var(--border-color)', borderRadius: 12, background: '#FBFCFE', padding: '1rem' }}>
          <h4 style={{ margin: '0 0 0.2rem' }}>
            Ticket creation mode
            <InfoTip text="Choose how Action1 Ticketing tickets are created for vulnerabilities, missing updates, and automation failures." />
          </h4>
          <p style={{ marginTop: 0, marginBottom: '0.9rem', color: '#526173', lineHeight: 1.45 }}>
            Choose how Action1 Ticketing tickets are created for vulnerabilities, missing updates, and automation failures.
          </p>
          <div style={{ display: 'grid', gap: '0.75rem' }}>
            <label
              style={{
                ...LIGHT_RADIO_CARD_STYLE,
                border: groupedModeSelected ? '1px solid #94A3B8' : '1px solid var(--border-color)',
                background: groupedModeSelected ? '#F8FAFC' : '#fff'
              }}
            >
              <input
                type="radio"
                name="cfg-ticket-mode"
                value="grouped"
                checked={groupedModeSelected}
                onChange={() => setSharedSignalTicketMode('grouped')}
                style={{ marginTop: 2 }}
              />
              <span style={{ display: 'grid', gap: '0.2rem' }}>
                <span style={{ fontWeight: 700, lineHeight: 1.35 }}>Create tickets per issue</span>
                <span style={{ color: '#526173', fontSize: '0.84rem', lineHeight: 1.45 }}>
                  Creates one Action1 Ticketing ticket per vulnerability, missing update, or automation run, with affected endpoints listed inside.
                </span>
              </span>
            </label>
            <label
              style={{
                ...LIGHT_RADIO_CARD_STYLE,
                border: !groupedModeSelected ? '1px solid #94A3B8' : '1px solid var(--border-color)',
                background: !groupedModeSelected ? '#F8FAFC' : '#fff'
              }}
            >
              <input
                type="radio"
                name="cfg-ticket-mode"
                value="endpoint"
                checked={!groupedModeSelected}
                onChange={() => setSharedSignalTicketMode('endpoint')}
                style={{ marginTop: 2 }}
              />
              <span style={{ display: 'grid', gap: '0.2rem' }}>
                <span style={{ fontWeight: 700, lineHeight: 1.35 }}>Create tickets per endpoint</span>
                <span style={{ color: '#526173', fontSize: '0.84rem', lineHeight: 1.45 }}>
                  Creates one Action1 Ticketing ticket for each affected endpoint.
                </span>
              </span>
            </label>
          </div>

          {maxEndpointsSetting && (
            <>
              <div style={{ height: 1, background: 'var(--border-color)', margin: '1rem 0' }} />
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: '0.9rem 1rem', alignItems: 'center' }}>
                <div>
                  <label style={{ display: 'block', marginBottom: '0.3rem', fontWeight: 700 }}>
                    {maxEndpointsSetting.label}
                    <InfoTip text={maxEndpointsSetting.helpText} />
                  </label>
                </div>
                <input
                  type="number"
                  min={maxEndpointsSetting.min}
                  max={maxEndpointsSetting.max}
                  disabled={!groupedModeSelected}
                  value={getEffectiveValue(maxEndpointsSetting, settings)}
                  onChange={(event) => setSettings((current) => ({ ...current, [maxEndpointsSetting.key]: event.target.value }))}
                  style={{ width: 110, padding: '0.55rem 0.65rem', border: '1px solid var(--border-color)', borderRadius: 6, background: groupedModeSelected ? '#fff' : '#F8FAFC' }}
                />
              </div>
              <div style={{ marginTop: '0.45rem', color: '#526173', fontSize: '0.84rem' }}>
                Applies when "Create tickets per issue" is selected.
              </div>
            </>
          )}
        </div>

        {maxOpenTicketsSetting && (
          <div style={{ marginTop: '1rem' }}>
            <label style={{ display: 'block', marginBottom: '0.4rem', fontWeight: 700 }}>
              {maxOpenTicketsSetting.label}
              <InfoTip text={maxOpenTicketsSetting.helpText} />
            </label>
            <input
              type="number"
              min={maxOpenTicketsSetting.min}
              value={getEffectiveValue(maxOpenTicketsSetting, settings)}
              onChange={(event) => setSettings((current) => ({ ...current, [maxOpenTicketsSetting.key]: event.target.value }))}
              style={{ width: 120, padding: '0.7rem', border: '1px solid var(--border-color)', borderRadius: 6 }}
            />
          </div>
        )}
      </div>
    );
  };

  const renderSettingControl = (setting) => {
    if (setting.key === 'TicketingTeamId') {
      return renderSingleDiscoverySelect(setting, routingChoices.teams);
    }
    if (setting.key === 'TicketingTicketTypeId') {
      return renderSingleDiscoverySelect(setting, routingChoices.ticketTypes);
    }
    if (setting.key === 'TicketingCategory1Id') {
      return renderSingleDiscoverySelect(setting, routingChoices.categories);
    }
    if (setting.key === 'TicketingNewStatusId') {
      return renderSingleDiscoverySelect(setting, routingChoices.statuses);
    }
    if (setting.key === 'TicketingClosedStatusIds') {
      return renderClosedStatusesControl(setting);
    }
    if (setting.key === 'TicketingExistingOpenTicketBehavior') {
      return renderExistingOpenBehavior(setting);
    }
    if (setting.type === 'select') {
      return (
        <select
          value={getEffectiveValue(setting, settings)}
          onChange={(event) => setSettings((current) => ({ ...current, [setting.key]: event.target.value }))}
          style={{ width: '100%', padding: '0.7rem', border: '1px solid var(--border-color)', borderRadius: 6, background: '#fff' }}
        >
          <option value="">{getSelectPlaceholder(setting)}</option>
          {(setting.options || []).map((option) => {
            const value = typeof option === 'string' ? option : option.value;
            const label = typeof option === 'string' ? option : option.label;
            return <option key={value} value={value}>{label}</option>;
          })}
        </select>
      );
    }
    if (setting.type === 'checkbox') {
      return (
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', fontWeight: 500 }}>
          <input
            type="checkbox"
            checked={isChecked(getEffectiveValue(setting, settings))}
            onChange={(event) => setSettings((current) => ({ ...current, [setting.key]: event.target.checked ? 'true' : 'false' }))}
          />
          Enabled
        </label>
      );
    }

    return (
      <input
        type={setting.type === 'secret' ? 'password' : (setting.type === 'url' ? 'url' : setting.type === 'number' ? 'number' : 'text')}
        value={getEffectiveValue(setting, settings)}
        placeholder={setting.type === 'secret' && storedSecrets[setting.key] ? 'Saved (leave unchanged)' : undefined}
        min={setting.type === 'number' && setting.min !== undefined ? setting.min : undefined}
        max={setting.type === 'number' && setting.max !== undefined ? setting.max : undefined}
        onFocus={() => {
          if (sensitiveSettings.has(setting.key) && settings[setting.key] === SECRET_MASK) {
            setSettings((current) => ({ ...current, [setting.key]: '' }));
          }
        }}
        onChange={(event) => setSettings((current) => ({ ...current, [setting.key]: event.target.value }))}
        style={{ width: '100%', padding: '0.7rem', border: '1px solid var(--border-color)', borderRadius: 6 }}
      />
    );
  };

  const renderField = (setting) => (
    <div key={setting.key} style={{ marginBottom: '1rem' }}>
      <label style={{ display: 'block', marginBottom: '0.4rem', fontWeight: 700 }}>
        {setting.label}
        {setting.required && <span style={{ color: '#DC2626' }}> *</span>}
        {setting.helpText && INLINE_TOOLTIP_KEYS.has(setting.key) && <InfoTip text={setting.helpText} />}
      </label>
      {renderSettingControl(setting)}
      {storedSecrets[setting.key] && (
        <div style={{ marginTop: '0.35rem', fontSize: '0.78rem', color: '#6B7280' }}>
          A secret value is stored. Keep *** to leave it unchanged.
        </div>
      )}
      {setting.helpText && !INLINE_TOOLTIP_KEYS.has(setting.key) && (
        <div style={{ marginTop: '0.35rem', fontSize: '0.8rem', color: '#6B7280', lineHeight: 1.45 }}>
          {setting.helpText}
        </div>
      )}
    </div>
  );

  if (!meta) return <div style={{ padding: '2rem' }}>Loading settings...</div>;

  if (!isConnectionConfigured) return (
    <div style={pageStyles.page}>
      <div style={pageStyles.header}>
        <h1 className="page-title" style={pageStyles.title}>Settings</h1>
        <p style={pageStyles.description}>Configure ticket routing, lifecycle behavior, Action1 signal rules, and diagnostics.</p>
      </div>
      <section className="glass-panel">
        <h2 style={pageStyles.cardTitle}>Connection required</h2>
        <p>Configure and save a ticketing system connection before setting up ticket routing.</p>
        <a href={`/apps/${integration}/connection`}>Go to Connection →</a>
      </section>
    </div>
  );

  return (
    <div style={pageStyles.page}>
      <div style={pageStyles.header}>
        <h1 className="page-title" style={pageStyles.title}>Settings</h1>
        <p style={pageStyles.description}>
          Configure ticket routing, lifecycle behavior, Action1 signal rules, and diagnostics.
        </p>
      </div>
      <form onSubmit={save} style={pageStyles.form}>
        {Object.entries(grouped).map(([groupName, fields]) => {
          if (groupName === 'Ticket Routing') {
            if (viewedProvider?.RoutingFields) return null;
            if (!viewedProvider) return null;
            const fieldsByKey = new Map(fields.map((setting) => [setting.key, setting]));
            const lifecycleSetting = grouped.Lifecycle?.find((setting) => setting.key === 'TicketingExistingOpenTicketBehavior') || null;
            const closedStatusesField = fieldsByKey.get('TicketingClosedStatusIds') || null;
            const teamField = fieldsByKey.get('TicketingTeamId') || null;
            const ticketTypeField = fieldsByKey.get('TicketingTicketTypeId') || null;
            const newStatusField = fieldsByKey.get('TicketingNewStatusId') || null;
            const categoryField = fieldsByKey.get('TicketingCategory1Id') || null;

            return (
              <div key={groupName} className="glass-panel">
                <h3 style={pageStyles.cardTitle}>Ticket Routing &amp; Lifecycle</h3>
                <p style={{ marginTop: 0, marginBottom: '0.9rem', color: 'var(--text-secondary, #526173)', lineHeight: 1.5 }}>
                  Select a Action1 Ticketing ticket type for Action1-created tickets. If Team, Status, or Category are left blank, the connector will use the defaults configured in Action1 Ticketing.
                </p>
                <div style={{ display: 'grid', gap: '0.1rem' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '0.9rem 1rem' }}>
                    {[teamField, ticketTypeField].filter(Boolean).map((setting) => renderField(setting))}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '0.9rem 1rem' }}>
                    {[newStatusField, categoryField].filter(Boolean).map((setting) => renderField(setting))}
                  </div>
                </div>
                {closedStatusesField && (
                  <div style={{ marginTop: 0 }}>
                    {renderField(closedStatusesField)}
                  </div>
                )}
                {lifecycleSetting && (
                  <div style={{ marginTop: '0.15rem' }}>
                    {renderField(lifecycleSetting)}
                  </div>
                )}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginTop: '0.35rem', flexWrap: 'wrap' }}>
                  <button className="btn-secondary" type="button" onClick={() => loadDiscovery(settings)} disabled={discoveryState.loading}>
                    {discoveryState.loading ? 'Refreshing Discovery...' : 'Refresh Discovery'}
                  </button>
                </div>
                {discoveryState.error && (
                  <div style={{ marginTop: '0.65rem', color: '#DC2626', fontSize: '0.85rem' }}>
                    {discoveryState.error}
                  </div>
                )}
                {!discoveryState.error && discoveryState.loaded && (
                  <div style={{ marginTop: '0.65rem', color: '#15803D', fontSize: '0.85rem' }}>
                    Discovery refreshed successfully.
                  </div>
                )}
              </div>
            );
          }

          if (groupName === 'Lifecycle') {
            const RoutingFields = viewedProvider?.RoutingFields;
            if (viewedProviderId === 'connectwise-psa' && RoutingFields) {
              return <RoutingFields key={groupName} validationRef={routingValidationRef} settings={settings} savedSettings={savedSettingsSnapshot} setSettings={setSettings} discoveryState={discoveryState} onRefresh={loadDiscovery} />;
            }
            const lifecycleSetting = fields.find((setting) => setting.key === 'TicketingExistingOpenTicketBehavior');
            return <section key={groupName} className="glass-panel" aria-label="Ticket configuration" style={{ padding: 24, background: '#fff', border: '1px solid #dcdcdc', borderRadius: 10 }}>
              <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, paddingBottom: 16, marginBottom: 20, borderBottom: '1px solid #ececec', flexWrap: 'wrap' }}>
                <h2 style={{ ...pageStyles.cardTitle, display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>Ticket configuration <span style={{ color: '#595959', fontSize: 14, fontWeight: 400 }}>{viewedProvider?.label || activeProviderId}</span></h2>
                <button className="btn-secondary" type="button" onClick={() => loadDiscovery(settings)} disabled={discoveryState.loading} style={{ border: 0, background: 'transparent', color: '#0b3a8f', padding: '8px 4px' }}>
                  <span aria-hidden="true" style={{ display: 'inline-block', marginRight: 7, animation: discoveryState.loading ? 'action1-settings-spin 1s linear infinite' : undefined }}>↻</span>{discoveryState.loading ? 'Refreshing configuration' : 'Refresh configuration'}
                </button>
              </header>
              <style>{`@keyframes action1-settings-spin { to { transform: rotate(360deg); } }`}</style>
              {RoutingFields ? <RoutingFields settings={settings} savedSettings={savedSettingsSnapshot} setSettings={setSettings} discoveryState={discoveryState} onRefresh={loadDiscovery} /> : <>
                <p style={{ color: '#526173' }}>Routing fields are supplied by the selected ticketing system. Shared lifecycle behavior applies to the active system.</p>
                {lifecycleSetting && renderField(lifecycleSetting)}
              </>}
              {discoveryState.error && <p role="alert" style={{ color: '#b42318' }}>{discoveryState.error}</p>}
              {!discoveryState.error && discoveryRefreshed && <div role="status" style={{ color: '#595959', marginTop: 12 }}>Configuration refreshed successfully.</div>}
            </section>;
          }

          if (groupName === 'Signal Filters') {
            const signalFields = fields.filter((setting) => SIGNAL_FILTER_SETTING_KEYS.includes(setting.key));
            return <div key={groupName}>{renderSignalFiltersSection(signalFields)}</div>;
          }

          if (groupName === 'Grouped Ticketing' || groupName === 'Operational Safeguards') {
            return null;
          }

          if (groupName === 'Diagnostics') {
            const setting = fields.find((row) => row.key === 'TicketingDiagnosticLoggingEnabled');
            return <section key={groupName} className="glass-panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 24, flexWrap: 'wrap', padding: '16px 24px', background: '#fff', border: '1px solid #dcdcdc', borderRadius: 10 }}>
              <div><h2 style={{ ...pageStyles.cardTitle, fontSize: 16 }}>Diagnostics</h2><p style={{ margin: '4px 0 0', color: '#595959', fontSize: 14 }}>Adds detailed support logs for Action1 Ticketing sync runs.</p></div>
              {setting && <label style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}><input type="checkbox" checked={isChecked(getEffectiveValue(setting, settings))} onChange={(event) => setSettings((current) => ({ ...current, [setting.key]: event.target.checked ? 'true' : 'false' }))} /><span>{setting.label}</span></label>}
            </section>;
          }



          return (
            <div key={groupName} className="glass-panel">
              <h3 style={pageStyles.cardTitle}>{groupName}</h3>
              {fields.map((setting) => renderField(setting))}
            </div>
          );
        })}
        <div className="action1-ticketing-settings-savebar" style={{ position: 'sticky', bottom: 0, zIndex: 10, display: 'flex', justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'wrap', gap: 16, marginTop: 4, padding: '14px 24px', background: '#fff', borderTop: '1px solid #dcdcdc' }}>
          <span role="status" aria-live="polite" style={{ marginRight: 'auto', color: hasUnsavedChanges ? '#595959' : '#16803c' }}>{hasUnsavedChanges ? 'Unsaved changes' : saveMessage ? 'Settings saved' : ''}</span>
          <button className="btn-primary" type="submit" disabled={saving || !hasUnsavedChanges}>{saving ? 'Saving...' : 'Save Settings'}</button>
          {saveMessage && /unable|invalid/i.test(saveMessage) && <span role="alert" style={{ color: '#b42318' }}>{saveMessage}</span>}
        </div>
      </form>
    </div>
  );
}

export default Settings;
