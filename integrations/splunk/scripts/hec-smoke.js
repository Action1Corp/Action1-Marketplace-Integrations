const { randomUUID } = require('node:crypto');
const { deliver, hecUrl } = require('../transport');

async function smokeTest(env = process.env, deps = {}) {
  if (!env.SPLUNK_HEC_URL || !env.SPLUNK_HEC_TOKEN || !env.SPLUNK_INDEX) {
    throw new Error('Set SPLUNK_HEC_URL, SPLUNK_HEC_TOKEN and SPLUNK_INDEX in the ignored local environment file.');
  }
  if (!/^[A-Za-z0-9_-]+$/.test(env.SPLUNK_INDEX)) throw new Error('Invalid test index name.');
  const config = { url: hecUrl(env.SPLUNK_HEC_URL), token: env.SPLUNK_HEC_TOKEN, index: env.SPLUNK_INDEX };
  const eventId = `action1-smoke-${randomUUID()}`;
  const payload = {
    time: Date.now() / 1000, index: config.index, source: 'action1:integration-test', sourcetype: 'action1:audit',
    event: { schema_version: 1, event_id: eventId, synthetic: true, action: 'Integration Smoke Test',
      message: 'Synthetic test event from the Action1 Marketplace Splunk integration. No Action1 customer data included.' }
  };
  await deliver(config, [JSON.stringify(payload)], deps);
  return {
    hecAccepted: true, indexingVerified: false, eventId,
    search: `index="${config.index}" sourcetype="action1:audit" "${eventId}"`,
    nextStep: 'Run this search over the last 15 minutes in Splunk and verify one matching event and its timestamp.'
  };
}

if (require.main === module) {
  smokeTest().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
    // Transport errors omit credentials and remote payloads.
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { smokeTest };
