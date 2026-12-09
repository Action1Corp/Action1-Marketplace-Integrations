const assert = require('assert');
const fs = require('fs');
const path = require('path');

function run() {
  const source = fs.readFileSync(path.join(__dirname, '..', 'ui', 'Settings.jsx'), 'utf8').replace(/\r\n/g, '\n');

  const renamedDiscoveryKeys = [
    'TicketingTeamId',
    'TicketingTicketTypeId',
    'TicketingCategory1Id',
    'TicketingNewStatusId',
    'TicketingClosedStatusIds'
  ];

  for (const key of renamedDiscoveryKeys) {
    assert(source.includes(`'${key}'`), `Settings.jsx should continue using renamed discovery-backed key ${key}`);
  }

  const legacyDiscoveryKeys = [
    'HaloTeamId',
    'HaloTicketTypeId',
    'HaloCategory1Id',
    'HaloNewStatusId',
    'HaloClosedStatusIds'
  ];

  for (const key of legacyDiscoveryKeys) {
    assert(!source.includes(`'${key}'`), `Settings.jsx should not reference legacy discovery-backed key ${key}`);
  }

  assert(source.includes('Use Action1 Ticketing default team'), 'Settings.jsx should offer the explicit Halo default team option');
  assert(source.includes('Use Action1 Ticketing default status'), 'Settings.jsx should offer the explicit Halo default status option');
  assert(source.includes('Use Action1 Ticketing default category'), 'Settings.jsx should offer the explicit Halo default category option');
  assert(source.includes('Select ticket type'), 'Settings.jsx should use a friendly required ticket type placeholder');
  assert(source.includes('CONNECTION_SETTING_KEYS'), 'Settings.jsx should define the required Action1 Ticketing connection-setting keys');
  assert(source.includes('setConnectionExpanded(!hasSavedConnection'), 'Settings.jsx should expand the connection form when no persisted connection exists');
  assert(!source.includes('Client Secret:'), 'Settings.jsx should not expose Client Secret in the collapsed connection summary');
  assert(source.includes('Edit'), 'Settings.jsx should allow expanding the collapsed connection summary');
  assert(source.includes('cancelConnectionEdit'), 'Settings.jsx should provide a cancel flow for configured connections');
  assert(source.includes('hasSavedConnection'), 'Settings.jsx should derive configured-state detection from persisted provider state');
  assert(source.includes("setSavedSettingsSnapshot(settings);"), 'Settings.jsx should preserve a saved settings snapshot for cancel/revert behavior');
  assert(source.includes("setSettings(savedSettingsSnapshot);"), 'Settings.jsx should restore the saved connection values when canceling edits');
  assert(source.includes("validating ? 'Testing connection...' : 'Test Connection'"), 'Settings.jsx should expose standalone-style connection re-validation controls');
  assert(source.includes('body: JSON.stringify({ settings: buildConnectionActionPayload(settings), payload: { providerId: viewedProviderId } })'), 'Test Connection must forward providerId in the Marketplace handler payload envelope');
  assert(source.includes('payload: { providerId: viewedProviderId }'), 'Settings actions must place providerId inside the Marketplace payload envelope');
  assert(source.includes('Ticket Routing &amp; Lifecycle'), 'Settings.jsx should render the combined Ticket Routing & Lifecycle section title');
  assert(source.includes('Signal Filters'), 'Settings.jsx should render one visible Signal Filters section');
  assert(source.includes("if (groupName === 'Lifecycle') {\n            const lifecycleSetting"), 'Settings.jsx should keep lifecycle policy in the shared Ticket Routing & Lifecycle section');
  assert(source.includes("if (groupName === 'Grouped Ticketing' || groupName === 'Operational Safeguards') {\n            return null;"), 'Settings.jsx should suppress separate Grouped Ticketing and Operational Safeguards top-level sections');
  assert(!source.includes('Team (optional)'), 'Settings.jsx should not expose optional wording in the Team label');
  assert(!source.includes('New PSA Ticket Status (optional)'), 'Settings.jsx should not expose optional wording in the New PSA Ticket Status label');
  assert(!source.includes('Category (optional)'), 'Settings.jsx should not expose optional wording in the Category label');
  assert(!source.includes('label: `${name} (${value})`'), 'Settings.jsx should not expose raw Halo IDs in normal discovered option labels');
  assert(source.includes('label: name'), 'Settings.jsx should display readable Halo names only for discovered options');
  assert(source.includes('getMissingValueLabel'), 'Settings.jsx should provide a safe fallback label for unavailable saved values');
  assert(source.includes("type=\"radio\""), 'Settings.jsx should render Existing Open Ticket Behavior as radio choices');
  assert(!source.includes('<select\n        multiple'), 'Settings.jsx should no longer render closed statuses as a native multi-select listbox');
  assert(source.includes('join(\',\')'), 'Settings.jsx should continue storing multi-selected closed statuses as CSV Halo IDs');
  assert(source.includes('parseCsvValues'), 'Settings.jsx should continue parsing stored closed-status CSV values');
  assert(source.includes('Refresh Discovery'), 'Settings.jsx should use the standalone-style refresh discovery label');
  assert(!source.includes('Refresh Halo Options'), 'Settings.jsx should not use the old refresh Halo options label');
  assert(!source.includes('Hold Ctrl or Cmd to select multiple statuses.'), 'Settings.jsx should not rely on native multi-select listbox instructions');
  assert(!source.includes('Close When Signal Clears'), 'Settings.jsx should not expose TicketingCloseWhenSignalClears as a visible operator control');
  assert(!source.includes('Create New When Linked Ticket Is Closed'), 'Settings.jsx should not expose TicketingCreateNewWhenLinkedClosed as a visible operator control');
  assert(source.includes('TicketingResourceServer'), 'Settings.jsx should continue using TicketingResourceServer for connection UX');
  assert(source.includes('TicketingAuthorisationServer'), 'Settings.jsx should continue using TicketingAuthorisationServer for connection UX');
  assert(source.includes('TicketingClientId'), 'Settings.jsx should continue using TicketingClientId for connection UX');
  assert(source.includes('TicketingClientSecret'), 'Settings.jsx should continue using TicketingClientSecret for connection UX');
  assert(source.includes('Select a Action1 Ticketing ticket type for Action1-created tickets.'), 'Settings.jsx should include the standalone-style Ticket Routing guidance copy');
  assert(source.includes('INLINE_TOOLTIP_KEYS'), 'Settings.jsx should define the tooltip-backed help-field list for routing and lifecycle fields');
  assert(source.includes('action1-ticketing-info-tip'), 'Settings.jsx should render standalone-style info tooltip affordances');
  assert(source.includes('title={text}'), 'Settings.jsx should expose help text through hover/focus tooltip behavior');
  assert(!source.includes('Refreshes Action1 Ticketing teams, ticket types, statuses, and categories without saving configuration changes.'), 'Settings.jsx should remove the extra inline discovery helper copy');
  assert(!source.includes('Choose one or more statuses that should be treated as complete or closed.'), 'Settings.jsx should not render always-visible inline closed-status helper copy');
  assert(!source.includes('Phase 3a'), 'Settings.jsx should not expose phase-oriented user-facing copy');
  assert(!source.includes('Phase 3b'), 'Settings.jsx should not expose phase-oriented user-facing copy');
  assert(source.includes('Choose which Action1 endpoint signals should create or maintain Action1 Ticketing tickets.'), 'Settings.jsx should use the standalone-style Signal Filters section copy');
  assert(source.includes('Create ticket after endpoint is offline for at least (days)'), 'Settings.jsx should expose the standalone-style offline signal control label');
  assert(source.includes('Create ticket for reboot required endpoints'), 'Settings.jsx should expose the standalone-style reboot-required signal control label');
  assert(source.includes('TicketingRebootRequiredAgeThresholdEnabled'), 'Settings.jsx should reference the reboot-required age-threshold toggle key');
  assert(source.includes('TicketingRebootRequiredAgeThresholdDays'), 'Settings.jsx should reference the reboot-required age-threshold days key');
  assert(source.includes('Require last boot at least'), 'Settings.jsx should expose the shorter reboot-required age-threshold control label');
  assert(source.includes('days ago'), 'Settings.jsx should render the reboot-required age-threshold row so it reads naturally with the days input');
  assert(source.includes('Use this to avoid creating or maintaining reboot-required tickets for endpoints rebooted more recently than the threshold.'), 'Settings.jsx should explain the reboot-required age threshold with helper copy');
  assert(source.includes("disabled={!isRebootRequiredEnabled}"), 'Settings.jsx should disable the reboot-required age-threshold checkbox when the parent reboot-required toggle is disabled');
  assert(source.includes("disabled={!isRebootRequiredEnabled || !isRebootAgeThresholdEnabled}"), 'Settings.jsx should disable the reboot-required age-threshold days input when either the parent toggle or the threshold toggle is disabled');
  assert(source.includes("marginLeft: '1.85rem'"), 'Settings.jsx should visually indent the reboot-required age-threshold row beneath the parent reboot-required toggle');
  assert(source.includes("color: 'var(--text-secondary, #526173)'"), 'Settings.jsx should use secondary text styling for the nested reboot-required age-threshold row');
  assert(source.includes('Create ticket for automation failures'), 'Settings.jsx should expose the standalone-style automation-failed signal control label');
  assert(source.includes('<h4 style={{ margin: \'0 0 0.8rem\' }}>Vulnerabilities</h4>'), 'Settings.jsx should render the Vulnerabilities signal-filter column');
  assert(source.includes('<h4 style={{ margin: \'0 0 0.8rem\' }}>Missing Updates</h4>'), 'Settings.jsx should render the Missing Updates signal-filter column');
  assert(source.includes('Ticket creation mode'), 'Settings.jsx should render the shared ticket-creation-mode control inside Signal Filters');
  assert(source.includes('Create tickets per issue'), 'Settings.jsx should expose the grouped ticket-creation option inside Signal Filters');
  assert(source.includes('Create tickets per endpoint'), 'Settings.jsx should expose the endpoint ticket-creation option inside Signal Filters');
  assert(source.includes('TicketingMaxImpactedEndpointsInGroupedTicket'), 'Settings.jsx should render the grouped-ticket endpoint limit inside Signal Filters');
  assert(source.includes('TicketingMaxOpenTicketsPerOrganization'), 'Settings.jsx should render Max Open Tickets Per Organization inside Signal Filters');
  assert(source.includes('deriveSharedSignalTicketModel'), 'Settings.jsx should derive the shared ticket-creation mode from the three Ticketing ticket-model settings');
  assert(source.includes('setSharedSignalTicketMode'), 'Settings.jsx should write the shared ticket-creation mode back into the three Ticketing ticket-model settings');
  assert(source.includes('renderCheckboxGroup'), 'Settings.jsx should render standalone-style checkbox groups for severity and remediation filters');
  assert(source.includes('Object.prototype.hasOwnProperty.call(currentSettings, setting.key)'), 'Settings.jsx should preserve explicitly saved empty values instead of treating them as missing defaults');
  assert(source.includes("nextSettings.TicketingVulnerabilityEnabled = hasSelectedCsvValues(nextSettings.TicketingVulnerabilitySeverities) ? 'true' : 'false';"), 'Settings.jsx should persist TicketingVulnerabilityEnabled as false when vulnerability filters are fully unchecked');
  assert(source.includes("nextSettings.TicketingUpdateEnabled = hasSelectedCsvValues(nextSettings.TicketingUpdateSeverities) ? 'true' : 'false';"), 'Settings.jsx should persist TicketingUpdateEnabled as false when update filters are fully unchecked');
  assert(source.includes('SIGNAL_FILTER_CARD_STYLE'), 'Settings.jsx should define a shared signal-filter card layout style');
  assert(source.includes("gridTemplateRows: 'auto auto 1fr auto auto'"), 'Settings.jsx should use a shared grid layout to vertically align signal-filter remediation headings');
  assert(source.includes("alignItems: 'stretch'"), 'Settings.jsx should stretch the signal-filter card row for consistent internal alignment');
  assert(source.includes('formatEnumLabel'), 'Settings.jsx should format enum-style signal-filter labels for user-facing display');
  assert(source.includes('split(\'_\')'), 'Settings.jsx should derive readable signal-filter labels from stored enum values');
  assert(source.includes('<span>{formatEnumLabel(option)}</span>'), 'Settings.jsx should display readable labels such as Due Soon in signal-filter checkbox groups');
  assert(source.includes("'DUE_SOON'"), 'Settings.jsx should keep the underlying remediation status value identifiers unchanged');
  assert(!source.includes('Automation Failed Lookback Hours'), 'Settings.jsx should not expose the internal automation-failed lookback setting');
  assert(!source.includes('Vulnerability Signal Enabled'), 'Settings.jsx should not expose the standalone-hidden vulnerability enabled toggle');
  assert(!source.includes('Update Signal Enabled'), 'Settings.jsx should not expose the standalone-hidden update enabled toggle');
  assert(source.includes('LIGHT_RADIO_CARD_STYLE'), 'Settings.jsx should share a lighter radio-card style across settings sections for visual consistency');
  assert(source.includes("border: currentValue === option.value ? '1px solid #CBD5E1' : '1px solid var(--border-color)'"), 'Settings.jsx should use the lighter selected-radio treatment for Existing Open Ticket Behavior');
  assert(!source.includes("background: currentValue === option.value ? '#EFF6FF' : '#fff'"), 'Settings.jsx should not use the older heavier selected-radio background treatment for Existing Open Ticket Behavior');
  assert(source.includes('const pageStyles = {'), 'Settings.jsx should define a shared page-shell style object');
  assert(source.includes("width: '100%'"), 'Settings.jsx should use the shared full-width page shell');
  assert(source.includes("maxWidth: 820"), 'Settings.jsx should use the shared centered max-width page shell');
  assert(source.includes("margin: '0 auto'"), 'Settings.jsx should center the page shell like Mapping and Sync');
  assert(source.includes("display: 'grid',\n    gap: '0.5rem'"), 'Settings.jsx should use the shared page-shell grid spacing convention');
  assert(source.includes("form: {\n    display: 'grid',\n    gap: '0.5rem'\n  }"), 'Settings.jsx should give top-level settings cards the same shared vertical gap inside the form shell');
  assert(source.includes("cardTitle: {\n    margin: 0,\n    fontSize: '1.125rem'"), 'Settings.jsx should define the shared section-heading typography baseline');
  assert(source.includes('<h1 className="page-title" style={pageStyles.title}>Settings</h1>'), 'Settings.jsx should render a page-level Settings title');
  assert(source.includes('Configure the ticketing connection, routing, shared lifecycle behavior, and Action1 signal rules used by this integration.'), 'Settings.jsx should render the shared page-level Settings description');
  assert(source.includes('Ticketing system'), 'Settings.jsx should expose the viewed Ticketing System selector');
  assert(source.includes('activeProviderId') && source.includes('viewedProviderId'), 'Settings.jsx should distinguish viewed and active providers');
  assert(source.includes('activate-provider'), 'Settings.jsx should use the tracked provider activation action');
  assert(source.includes('action1-ticketing-settings-bottom-spacer'), 'Settings.jsx should render an explicit bottom spacer before the shared Save Settings button');
  assert(source.includes("style={{ height: 12 }}"), 'Settings.jsx should tighten the bottom spacer before the shared Save Settings action');

  const teamIndex = source.indexOf("[teamField, ticketTypeField]");
  const statusIndex = source.indexOf("[newStatusField, categoryField]");
  const closedIndex = source.indexOf('closedStatusesField &&');
  const lifecycleIndex = source.indexOf('renderField(lifecycleSetting)');
  const refreshIndex = source.indexOf('Refresh Discovery');
  assert(teamIndex !== -1 && statusIndex !== -1 && closedIndex !== -1, 'Settings.jsx should define the standalone routing field rows');
  assert(teamIndex < statusIndex && statusIndex < closedIndex, 'Settings.jsx should order routing fields as Team/Ticket Type, then New Status/Category, then Complete / Closed Statuses');
  assert(lifecycleIndex !== -1 && closedIndex < lifecycleIndex, 'Settings.jsx should place Existing Open Ticket Behavior below the routing controls');
  assert(refreshIndex !== -1 && lifecycleIndex < refreshIndex, 'Settings.jsx should place Refresh Discovery below the lifecycle radio choices');

  assert(source.includes('viewedProvider.ConnectionFields'), 'Settings.jsx should render the provider connection extension in the shared form');
  assert(source.includes('buildConnectionActionPayload'), 'Connection save should submit only provider connection fields');
  assert(source.includes('buildActionPayload(settings, { includeConnection: false })'), 'Page-level Save must exclude provider Connection fields');
  assert(source.includes('const schemaKeys = new Set(settingsSchema.map((setting) => setting.key));'), 'Payload builder must know schema-backed provider keys');
  assert(source.includes('!schemaKeys.has(key)'), 'Provider pass-through must not overwrite schema-backed effective values');
  assert(source.includes('onClick={saveConnection}'), 'Connection save should not submit the page-wide Ticket Configuration form');
  assert(source.includes('Connected · editing'), 'Configured Connection should expose the approved editing state');
  assert(source.includes('The current connection stays active until you save your changes.'), 'Editing should preserve the active connection banner');
  assert(source.includes('Stored securely'), 'Collapsed Connection should describe the private key without exposing it');
  assert(!source.includes('Last verified'), 'Collapsed Connection must not render Last Verified');
  assert(source.includes('Save changes'), 'Editing should expose the approved Save changes action');
  assert(source.includes('setReplacePrivateKey(true)'), 'Private key replacement must be explicit');
  assert(source.includes('onClick={() => setConnectionExpanded(true)}'), 'Settings.jsx should preserve the connection edit workflow for configured providers');
  assert(source.includes('Test Connection'), 'Settings.jsx should preserve the read-only test action for configured providers');

  const signalFiltersIndex = source.indexOf('Signal Filters');
  const ticketModeIndex = source.indexOf('Ticket creation mode');
  const signalFiltersBlockStart = source.indexOf('const renderSignalFiltersSection = (fields) => {');
  const signalFiltersBlockEnd = source.indexOf('const renderSettingControl = (setting) => {', signalFiltersBlockStart);
  const signalFiltersBlock = signalFiltersBlockStart === -1 ? '' : source.slice(signalFiltersBlockStart, signalFiltersBlockEnd === -1 ? undefined : signalFiltersBlockEnd);
  const bottomSpacerIndex = source.indexOf('action1-ticketing-settings-bottom-spacer');
  const finalSaveButtonIndex = source.lastIndexOf('<button className="btn-primary" type="submit">Save Settings</button>');
  assert(signalFiltersIndex !== -1 && ticketModeIndex !== -1, 'Settings.jsx should include Signal Filters and ticket mode together');
  assert(signalFiltersBlock.includes('Ticket creation mode'), 'Settings.jsx should place grouped ticket mode inside the Signal Filters section renderer');
  assert(signalFiltersBlock.includes('TicketingMaxOpenTicketsPerOrganization'), 'Settings.jsx should place max-open safeguards inside the Signal Filters section renderer');
  assert(bottomSpacerIndex !== -1 && finalSaveButtonIndex !== -1 && bottomSpacerIndex < finalSaveButtonIndex, 'Settings.jsx should place the explicit bottom spacer before the final Save Settings action');
}

try {
  run();
} catch (error) {
  console.error(error);
  process.exit(1);
}
