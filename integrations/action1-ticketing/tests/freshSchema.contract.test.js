const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { MAPPINGS_TABLE } = require('../mappingStore');
const { ENDPOINT_CORRELATIONS_TABLE, GROUPED_CORRELATIONS_TABLE } = require('../correlationStore');
const { SIGNAL_WATERMARKS_TABLE } = require('../signalWatermarkStore');

const root = path.join(__dirname, '..');
const migrationsDir = path.join(root, 'migrations');
const migrations = fs.readdirSync(migrationsDir)
  .filter((file) => file.endsWith('.sql'))
  .sort()
  .map((file) => ({ file, sql: fs.readFileSync(path.join(migrationsDir, file), 'utf8') }));

function applyFreshMigrations(db) {
  for (const { sql } of migrations) {
    const statements = sql.split(/;\s*(?:\r?\n|$)/).map((statement) => statement.trim()).filter(Boolean);
    for (const statement of statements) db.exec(statement);
  }
}

function columnsFor(db, table) {
  return db.prepare(`PRAGMA table_info("${table}")`).all();
}

function hasIndex(db, table, columns, unique) {
  return db.prepare(`PRAGMA index_list("${table}")`).all().some((index) => {
    if (Boolean(index.unique) !== unique) return false;
    const indexColumns = db.prepare(`PRAGMA index_info("${index.name}")`).all().map((column) => column.name);
    return JSON.stringify(indexColumns) === JSON.stringify(columns);
  });
}

const schemas = [
  {
    table: MAPPINGS_TABLE,
    columns: ['id', 'provider_id', 'action1_org_id', 'action1_org_name', 'destination_id', 'destination_name', 'enabled', 'created_at', 'updated_at'],
    required: ['provider_id', 'action1_org_id', 'action1_org_name', 'destination_id', 'destination_name', 'enabled', 'created_at', 'updated_at'],
    uniqueIndexes: [['provider_id', 'action1_org_id'], ['provider_id', 'destination_id']],
    indexes: [['provider_id', 'enabled']]
  },
  {
    table: ENDPOINT_CORRELATIONS_TABLE,
    columns: ['id', 'integration_id', 'provider_id', 'identity_key', 'org_link_id', 'action1_org_id', 'endpoint_id', 'signal_type', 'external_ticket_id', 'external_display_id', 'external_url', 'provider_metadata_json', 'comparison_value', 'comparison_version', 'observed_status_id', 'observed_status_name', 'created_at', 'updated_at'],
    required: ['integration_id', 'provider_id', 'identity_key', 'org_link_id', 'endpoint_id', 'signal_type', 'external_ticket_id', 'created_at', 'updated_at'],
    uniqueIndexes: [['provider_id', 'identity_key'], ['provider_id', 'org_link_id', 'endpoint_id', 'signal_type']],
    indexes: [['provider_id', 'org_link_id'], ['provider_id', 'signal_type']]
  },
  {
    table: GROUPED_CORRELATIONS_TABLE,
    columns: ['id', 'integration_id', 'provider_id', 'identity_key', 'org_link_id', 'action1_org_id', 'signal_type', 'issue_key', 'external_ticket_id', 'external_display_id', 'external_url', 'provider_metadata_json', 'comparison_value', 'comparison_version', 'observed_status_id', 'observed_status_name', 'created_at', 'updated_at'],
    required: ['integration_id', 'provider_id', 'identity_key', 'org_link_id', 'signal_type', 'issue_key', 'external_ticket_id', 'created_at', 'updated_at'],
    uniqueIndexes: [['provider_id', 'identity_key'], ['provider_id', 'org_link_id', 'signal_type', 'issue_key']],
    indexes: [['provider_id', 'org_link_id'], ['provider_id', 'signal_type']]
  },
  {
    table: SIGNAL_WATERMARKS_TABLE,
    columns: ['id', 'integration_id', 'provider_id', 'org_link_id', 'action1_org_id', 'signal_type', 'watermark_value', 'watermark_at', 'metadata_json', 'created_at', 'updated_at'],
    required: ['integration_id', 'provider_id', 'org_link_id', 'signal_type', 'created_at', 'updated_at'],
    uniqueIndexes: [['provider_id', 'org_link_id', 'signal_type']],
    indexes: [['provider_id', 'signal_type']]
  }
];

function run() {
  const db = new DatabaseSync(':memory:');
  try {
    applyFreshMigrations(db);
    for (const schema of schemas) {
      const info = columnsFor(db, schema.table);
      const actual = new Map(info.map((column) => [column.name, column]));
      for (const column of schema.columns) assert(actual.has(column), `${schema.table} migration must define store column ${column}`);
      for (const column of schema.required) assert.equal(actual.get(column).notnull, 1, `${schema.table}.${column} must be required`);
      assert.equal(actual.get('id').type.toUpperCase(), 'INTEGER', `${schema.table}.id must use the Marketplace portable integer primary-key definition`);
      assert.equal(actual.get('id').pk, 1, `${schema.table}.id must be the primary key`);
      assert.equal(actual.get('provider_id').type.toUpperCase(), 'TEXT', `${schema.table}.provider_id must be text`);
      assert.equal(actual.get('created_at').type.toUpperCase(), 'DATETIME', `${schema.table}.created_at must be a timestamp`);
      assert.equal(actual.get('updated_at').type.toUpperCase(), 'DATETIME', `${schema.table}.updated_at must be a timestamp`);
      for (const columns of schema.uniqueIndexes) assert(hasIndex(db, schema.table, columns, true), `${schema.table} must have unique index (${columns.join(', ')})`);
      for (const columns of schema.indexes) assert(hasIndex(db, schema.table, columns, false), `${schema.table} must have index (${columns.join(', ')})`);
    }

    const mappingInfo = columnsFor(db, MAPPINGS_TABLE);
    const mappingColumns = new Set(mappingInfo.map((column) => column.name));
    assert.equal(mappingInfo.find((column) => column.name === 'enabled').type.toUpperCase(), 'INTEGER', 'mapping enabled must use the portable integer flag type');
    assert.equal(mappingInfo.find((column) => column.name === 'enabled').dflt_value, '1', 'mapping enabled must default to true');
    const mappingDdl = db.prepare('SELECT sql FROM sqlite_master WHERE type = ? AND name = ?').get('table', MAPPINGS_TABLE).sql;
    assert.match(mappingDdl, /CHECK\s*\(\s*enabled\s+IN\s*\(0,\s*1\)\s*\)/i, 'mapping enabled must be constrained to boolean integer values');
    assert(!mappingColumns.has('halo_client_id'), 'fresh Mapping schema must not retain Halo-specific destination IDs');
    assert(!mappingColumns.has('halo_client_name'), 'fresh Mapping schema must not retain Halo-specific destination names');
    assert(migrations.every(({ sql }) => !/\bhalo_client_(?:id|name)\b/i.test(sql)), 'fresh Action1 Ticketing migrations must not declare Halo-specific mapping columns');
    assert(db.prepare('PRAGMA table_info(action1_ticketing_items)').all().length > 0, 'migration 001 table must execute as part of a fresh install');
  } finally { db.close(); }
}

try { run(); console.log('Fresh Action1 Ticketing schema contract tests passed.'); }
catch (error) { console.error(error); process.exit(1); }
