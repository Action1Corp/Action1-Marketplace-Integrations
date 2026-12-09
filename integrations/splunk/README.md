# Splunk integration guide

## Overview

The Splunk integration collects Action1 audit activity, such as sign-ins, configuration changes and remote-session activity, and sends it to Splunk for searching, reporting and security monitoring alongside your other data.

It runs in Action1 Marketplace and forwards events to your configured Splunk index through HTTP Event Collector (HEC). By default, it collects the available past 30 days of audit history, then checks for new events every 15 minutes. You can choose which organizations to include and adjust the polling interval. Events retain their original occurrence time in UTC and are buffered locally while waiting for delivery. No Splunkbase app is required.

## Before you start

You need:

- Action1 API 3.0 credentials with **View Audit Trail** permission for the activity you want to collect.
- Marketplace access that allows you to configure and run integrations.
- A compatible Marketplace host with automatic backfill and settings validation support. This preview requires Marketplace **1.0.4 or later**. Update older hosts before installing this package; Marketplace 1.0.3 is not supported.
- A Splunk index, an enabled HEC token allowed to write to that index, and the HTTPS HEC event URL.
- A Marketplace host that stays running and can reach Action1 and Splunk. If the host sleeps or stops, collection pauses, including when the destination is Splunk Cloud.

## Set up the connection

### 1. Prepare Splunk

Ask your Splunk administrator to:

1. Create an index, such as `action1_audit`.
2. Create an HEC token restricted to that index. Leave **Enable indexer acknowledgment** off for this integration.
3. Provide the HTTPS event URL ending in `/services/collector/event`.
4. Confirm that the Marketplace host can connect to the endpoint and that its certificate is trusted and matches the hostname.

For Splunk Cloud, use the tenant's HEC ingestion URL, which can differ from its web sign-in URL. Enter an HEC token in Marketplace, not your Splunk sign-in password.

Splunk index retention is separate from the integration's initial history setting. Set retention to at least 30 days if you want to keep the full initial 30-day history searchable.

### 2. Configure Action1 credentials

Open the Marketplace's main **Settings** page. Choose your Action1 server, enter the API client ID and secret, then save and validate the credentials.

For a dedicated audit integration credential:

1. In Action1, open **Configuration → Roles** and create a role with **View Audit Trail** permission.
2. Set the permission scope to the enterprise for all authorized audit activity, or the organizations you want to collect.
3. Open **Users & API Credentials**, create API credentials, and assign that role.
4. Save the client ID and secret in Marketplace's main Settings page. This preview supports **Action1 API 3.0**; API 4.0 is not yet supported.

Endpoint management, scripting, patching and administrator permissions are not required for this integration. See [Action1 permission scopes](https://www.action1.com/documentation/permissions/) and [API credential setup](https://www.action1.com/api-documentation/api-credentials/).

Audit-only credentials can be valid even when they cannot list organizations or retrieve inventory. This integration needs access to audit records; other integrations may require additional permissions.

### 3. Configure the Splunk integration

Open **Splunk Audit Integration → Settings**. Keep **Live forwarding** paused while entering the connection details.

| Setting | What to enter |
| --- | --- |
| HEC event URL | The HTTPS ingestion URL provided by your Splunk administrator. |
| HEC token | The token allowed to write to your destination index. Leave a stored token unchanged to keep using it. |
| Destination index | The exact Splunk index name, such as `action1_audit`. |
| Organizations | All authorized organizations are selected by default. Uncheck organizations to limit collection. Account-wide events without an organization ID are also included. |
| Event types | All types are selected by default, including GET. Uncheck types to collect a subset, then save. |
| Initial backfill (hours) | How much available history to collect when starting a new connection. Default: **720 hours / 30 days**. Allowed range: **1–720 hours**. |
| Maximum buffered events | How many collected events can wait locally for delivery. Whole numbers **1–100,000**; default: **10,000**. Collection pauses at this limit until delivery recovers. |
| Polling interval | How often to check after the initial backfill. Default: **15 minutes**; minimum: **5 minutes**. |

All organizations are checked by default. Uncheck any to limit collection, then select **Save settings**. Use **Select all** to include every authorized organization, including any missing from the list. **Refresh organizations** reloads the choices. If your API credentials cannot list organizations directly, the picker uses organizations found in recent audit activity and shows a notice that the list may be incomplete. Saved selections remain available even if they are missing from a refreshed list.

Action1 audit timestamps are interpreted as UTC automatically and sent to Splunk with an explicit event time. Splunk displays events in your Splunk user's timezone. No source timezone configuration is needed.

The **Event types** section includes sign-ins, remote sessions, package creation, reports, downloads, API operations, and MFA/recovery activity. **Select all** includes every type, including new types Action1 may add. A limited selection is sent to Action1 as an API filter. Changes apply from saved collection progress and do not replay earlier history or remove events already buffered or indexed in Splunk. Keep at least one type selected; pause live forwarding to stop collection.

Choose **Save settings**, then **Validate credentials**. Validation checks Action1 audit access and configuration. It does not send a test event to Splunk or confirm that events are searchable there.

### 4. Start forwarding

Enable **Live forwarding** and choose **Save settings**.

With automatic polling configured, Marketplace starts collecting the available initial history and continues until caught up. It then checks for new events at your selected polling interval. You do not need to run each backfill batch manually.

Choose **Manual only** to disable automatic collection. To run a check manually while forwarding is enabled, open the Audit Pipeline page's **More actions (⋯) → Run now** menu.

## View your events in Splunk

Open **Apps → Search & Reporting** in the Splunk instance you configured. On the Marketplace dashboard, **Copy search** provides a query using your saved index name.

For an index named `action1_audit`, use:

```spl
index="action1_audit" sourcetype="action1:audit" source="action1:audit" earliest=0 latest=now action!="GET"
| dedup event_id
| sort 0 - _time
| table _time action outcome original_event.description user organization_name action1_event_id timestamp_utc
```

View the table in the **Statistics** tab. Replace `action1_audit` if you configured a different index.

- This search includes all collected history and excludes GET requests, matching Action1 Audit Trail's default **All except GET** filter.
- Remove `action!="GET"` to include collected GET activity. GET is collected by default unless you exclude it in Event types.
- `dedup event_id` removes repeat deliveries of the same event from the search results.
- Splunk displays `_time` in the signed-in user's timezone. `timestamp_utc` shows UTC. Different display times can represent the same instant.

To compare results with Action1 Audit Trail, use the same date range, event filter and organization scope. During the initial backfill, earlier events may still be arriving.

Find index storage and retention under **Settings → Indexes**. The integration does not automatically create an entry under **Datasets**.

## Understand the dashboard

| Item | Meaning |
| --- | --- |
| Forwarding enabled / paused | Whether collection and delivery are allowed. Pausing preserves saved progress and buffered events. |
| Buffered events | Events already collected from Action1 and stored locally, waiting for Splunk to accept them. **0** means nothing is waiting for delivery; it does not prove the initial backfill is finished. |
| Last Splunk acceptance | The most recent time Splunk accepted a batch. It may stay unchanged when there are no new events. Acceptance does not guarantee that the events are indexed and searchable. |
| Last successful check | The latest successful check for Action1 audit activity. A check can succeed without finding new events. |
| Oldest buffered event | How long the oldest event has been waiting locally for delivery. |

**History** shows the latest 50 collection and connection-check records. Open **Details** to review a run and any errors. An earlier failed record remains visible after recovery; check the latest runs to assess the current connection.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| No search results | Confirm you are using the correct Splunk instance and explicit `index="..."`. Use the full query above to include all collected history. Check the dashboard's last acceptance and recent runs in History. |
| Fewer results than expected | Check the time range, GET filter, organization scope and whether initial collection is still in progress. |
| Buffered events keep growing | Review errors in History run details. Check the HEC URL, token, allowed index, network access and certificate. |
| Certificate error | Confirm the exact HEC URL and ask your Splunk administrator to correct the certificate chain or hostname. The integration requires normal TLS verification. |
| Credentials validate, but Splunk has no events | Validation checks Action1 access and configuration. Enable forwarding, confirm HEC acceptance, then verify indexing with a Splunk search. |
| Forwarding is enabled, but nothing runs | Confirm the integration is enabled, the polling interval is not Manual only, and Marketplace is running. |
| Collection takes time to resume after a crash | An interrupted run can delay recovery for up to 15 minutes, plus the next background check. Connection errors can require further retries. Saved progress is retained. |

During automatic initial collection, a failed request retains progress and delays retries by at least five minutes. A service-requested delay can be longer. Restore connectivity or correct the reported configuration problem and allow collection to retry.

