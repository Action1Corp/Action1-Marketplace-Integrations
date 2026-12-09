# Splunk integration maintenance

## Build and checks

Use Node.js 24 for the development checks, which use `node:sqlite` for durable queue tests. Run `npm ci`, `npm test`, and `npm run package:integration -- integrations/splunk`. Packages include the production React remote bundle and the customer README. Keep credentials, tenant-specific artifacts and local TLS exceptions outside the integration folder and out of Git.

All Splunk-specific code and tests live within this integration directory and are included in its archive. Marketplace's own test suite uses fictional packages and does not check out this repository or import these tests.

## Test the installed host contract

The packaged `tests/marketplace-contract.test.js` checks this integration's host-version requirement, buffer/backfill schema, optional fresh-install defaults and invalid-setting rejection through HTTP APIs. It does not import Marketplace source code. Without a target it is skipped by the normal unit suite.

To run it, set `MARKETPLACE_TEST_URL` to an isolated Marketplace origin and `MARKETPLACE_TEST_TOKEN` to a short-lived admin token, then run `npm run test:splunk:host` from this repository or `node --test tests/marketplace-contract.test.js` from an unpacked integration directory. Do not commit the token. TLS verification remains enabled.

Set `SPLUNK_TEST_EXPECT_FRESH=true` only when checking default saved values. Set `SPLUNK_TEST_DISPOSABLE=true` only for a disposable loopback instance: this enables invalid mixed-settings submissions that verify the host rejects them without partial writes. If run against a broken host, those checks can change its index setting. The default mode only reads settings and metadata.

## Marketplace compatibility

The integration exports `canRunScheduledSync`, `needsContinuousSync` and `validateSettings`. It requires a host that invokes those hooks, wakes collection after startup/settings changes, supports audit-only Action1 credential validation, and safely prevents overlapping scheduled/continuous runs. The released Marketplace 1.0.3 lacks these changes. The package is therefore gated at minimum Marketplace 1.0.4; release and verify the matching host changes before enabling installation for users. A version bump alone does not provide the required capabilities.

The preview supports Action1 API 3.0 only. Action1 timestamps without an explicit timezone are interpreted as UTC across regions, per the accepted product assumption. Explicit timestamp offsets are honored. Do not infer the source timezone from the host or browser.

## Collection and filtering

- `pipeline.js` owns durable queueing, cursor/lease state, buffer limits, destination isolation and initial-backfill recovery.
- `transport.js` owns HTTPS requests, bounded retries, initial day discovery, cursor reads and the separately verified end-of-log HTTP 500 handling.
- `events.js` produces UTC epoch HEC metadata and the normalized event, retaining a redacted original event.
- `eventTypes.json` lists the 18 names observed in the Action1 Audit Trail selector. The older Create SoftwareRepositoryPackage name remains accepted for saved selections.
- All event types means no API event filter, including unknown future types. A subset is applied both in API requests and before buffering. The latest-ID verification uses the same filter. Event selection changes keep the saved cursor and do not replay history. Previously queued events remain deliverable.
- The source identity includes region, API client, organization selection and the fixed UTC offset. The HEC destination identity includes URL and index. Preserve these identities when upgrading so existing checkpoints remain valid.

## Release status

Publish this as a preview. Local testing covers real API history into Splunk Enterprise with normal TLS, synthetic security event coverage, cursor/restart recovery, invalid settings and current UI behavior. Real MFA/recovery and remote-session generation coverage, a final uninterrupted candidate soak, and Splunk Cloud indexing with a normally trusted HEC endpoint remain outstanding. Do not describe these as completed production or GovRAMP qualification.

The CI publishing workflow builds immutable packages, publishes a GitHub Release and updates the stable catalog. Verify the released package checksum, README, UI bundle, minimum host version and catalog entry after publication.
