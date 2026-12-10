const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const uiDir = path.join(__dirname, '..', 'ui');
const read = (file) => fs.readFileSync(path.join(uiDir, file), 'utf8').replace(/\r\n/g, '\n');

function run() {
  const display = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'display.json'), 'utf8'));
  const navigation = display.navigation.map(({ label, path }) => [label, path]);
  assert.deepEqual(navigation, [
    ['Sync', 'dashboard'],
    ['History', 'history'],
    ['Mapping', 'mapping'],
    ['Connection', 'connection'],
    ['Settings', 'settings']
  ], 'Connection should be inserted immediately before Settings without changing existing routes');
  assert.strictEqual(display.navigation.find((item) => item.path === 'connection').requiresWrite, true);

  const viewRegistry = read('index.jsx');
  assert.match(viewRegistry, /import Connection from '\.\/Connection\.jsx';/);
  assert.match(viewRegistry, /connection:\s*Connection/);

  const connection = read('Connection.jsx');
  const fields = fs.readFileSync(path.join(__dirname, '..', 'ui', 'providers', 'ConnectWiseConnectionFields.jsx'), 'utf8');
  for (const text of [
    'Connection',
    'Configure the connection to the ticketing system where Action1 creates and updates tickets.',
    'Ticketing System',
    'Select a ticketing system and configure its API connection.',
    'API Region / Server',
    'Custom HTTPS Server',
    'PSA Company ID',
    'Public API Key',
    'Private API Key',
    'Saved and hidden',
    'Replace key',
    'API credentials are stored securely by Marketplace.',
    'Test Connection',
    'Save Settings',
    '/api/settings',
    '/actions/validate-configuration'
  ]) assert(connection.includes(text) || fields.includes(text), `Connection page should include ${text}`);
  for (const forbidden of ['save-provider-settings', 'Cancel', 'Connected · editing', 'Change Settings']) {
    assert(!connection.includes(forbidden), `Connection.jsx should not include ${forbidden}`);
  }
  assert.match(connection, /setValidating/);
  assert.match(connection, /setSaving/);
  assert.match(connection, /setValidationResult/);
  assert.match(connection, /setSaveMessage/);
  assert.match(connection, /storedSecrets\[key\].*!String\(testSettings\[key\] \|\| ''\)\.trim\(\)/, 'Test Connection should fall back to the stored secret if a replacement is left blank');
  assert.match(connection, /buildConnectionPayload\(testSettings/, 'Test Connection should use the provider validation payload builder');

  const settings = read('Settings.jsx');
  assert(settings.includes('Connection required'), 'Settings should show its unconfigured state');
  assert(settings.includes('Configure and save a ticketing system connection before setting up ticket routing.'), 'Settings should explain the connection dependency');
  assert(settings.includes('Go to Connection →'), 'Settings should link to Connection when unconfigured');
  assert(settings.includes('/api/settings'), 'Settings should use standard Marketplace settings persistence');
  assert(settings.includes('/actions/${DISCOVERY_ACTION_ID}'), 'Settings should keep using the declared provider discovery action');
  assert(!settings.includes('save-provider-settings'), 'Settings must not use custom settings persistence');
  assert(!settings.includes('ConnectionFields'), 'Settings should not render Connection controls');
  assert(!settings.includes('Save Connection'), 'Settings should not own Connection Save feedback');

  console.log('Connection page contract tests passed.');
}

try { run(); } catch (error) { console.error(error); process.exit(1); }
