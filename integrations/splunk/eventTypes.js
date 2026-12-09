const supported = new Set(require('./eventTypes.json'));
// Preserve saved selections made using the older public API event name.
supported.add('Create SoftwareRepositoryPackage');
function parseEventTypes(raw) {
  if (raw == null || raw === '') return [];
  if (typeof raw === 'string') {
    const types = [...new Set(raw.split(',').map(value => value.trim()))].sort();
    if (types.length && types.every(value => supported.has(value))) return types;
  }
  const error = new Error('Choose supported Action1 event types, or Select all to include every event type.');
  error.statusCode = 400;
  throw error;
}
module.exports = { parseEventTypes };
