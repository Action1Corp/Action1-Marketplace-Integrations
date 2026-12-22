# Action1 Ticketing Connector — User Guide

The **Action1 Ticketing Connector** creates and maintains service tickets in a connected ticketing system based on endpoint conditions detected by Action1. It helps managed service providers (MSPs) bring endpoint security and operational issues into their existing service workflows.

The connector supports five Action1 signals: vulnerabilities, missing updates, failed automations, offline endpoints, and reboot-required endpoints. Each Action1 organization is mapped to a customer in the selected ticketing system so tickets are created under the correct customer.

Tickets include actionable context, such as affected endpoints, vulnerability or update details, remediation information, and links back to the Action1 Console. As conditions change, the connector can update existing open tickets instead of creating unnecessary duplicates.

> **Current setup:** This guide covers the connector with **ConnectWise PSA**. The Connection and ticket-routing fields shown below are specific to ConnectWise PSA.

## Before You Start

The following are required:

- An Action1 Marketplace installation with the **Action1 Ticketing Connector** available.
- Action1 API credentials already configured in Marketplace, with access to the organizations and data to be synchronized.
- A ConnectWise PSA account with permission to create an API Member, configure security roles, and generate API keys.
- A ConnectWise PSA Service Board to receive the tickets, with a valid initial status and ticket type.

### Action1 permissions

The connector uses the **Action1 credentials already configured in Marketplace**. It does not need a second set of Action1 credentials or another Action1 regional API URL.

The Action1 account must have read access to the selected organizations and the data required for the enabled signals. Recommended permissions include:

| Action1 permission | Used for |
| --- | --- |
| View Endpoints | Endpoint inventory, state, and endpoint details. |
| View Automations and History | Failed automation runs and their results. |
| View Vulnerabilities | Vulnerabilities and their affected endpoints. |
| View Dashboards | Dashboard-related data and additional endpoint, update, vulnerability, and SLA information where applicable. |

The connector **reads** Action1 data. It does not deploy updates, reboot devices, or change Action1 endpoint configuration.

## 1. ConnectWise PSA Setup

### Prepare API access

Create a dedicated API Member rather than using a person's interactive login. Assign a role with the permissions needed for discovery, ticket creation, and ticket updates.

#### Create an integration security role

1. In ConnectWise PSA, open **System → Security Roles** (the menu may appear as **System → Security → Roles**, depending on the interface).
2. Select **+** to create a role.
3. Enter a recognizable role name, such as **Action1 Integration**, and save it.
4. Configure its permissions.

The following permissions are a **starting configuration** for the connector, not a certified minimum. Review them against your ConnectWise PSA version, company restrictions, selected service board, and security policy.

| Module | Submodule | Add | Edit | Delete | Inquire |
| --- | --- | --- | --- | --- | --- |
| Companies | Company Maintenance | — | — | — | All |
| System | Table Setup | — | — | — | All |
| Companies | Manage Attachments | All | — | — | All |
| Service Desk | Service Tickets | All | All | — | All |

**What these permissions support:** Company Maintenance lets the connector discover ConnectWise companies; Table Setup helps it read configuration lists; Service Tickets allows the connector to read, create, and update service tickets. 

#### Create an API Member

1. Go to **System → Members**.
2. Open the **API Members** tab.
3. Select **+** to create a new API Member.
4. Enter a member name and identifier, such as **Action1 Integration**.
5. Assign the security role created above.
6. Save the API Member.

#### Generate API keys

1. In **System → Members → API Members**, open the new API Member.
2. Open the **API Keys** tab.
3. Select **+** to add a key.
4. Enter a description, such as **Action1 Ticketing Connector**.
5. Save the key and securely record the **Public API Key** and **Private API Key**.

The private key may not be shown again. If it is lost, create a replacement key according to your ConnectWise PSA procedures.

**You do not need to generate a ConnectWise Client ID.** Action1 provides the integration's ConnectWise Client ID. Customers do not need to enter a Client ID in the connector.

### Connect the ticketing system

In Action1 Marketplace, open **Action1 Ticketing Connector → Connection**.

#### Select ConnectWise PSA

Under **Ticketing system**, select **ConnectWise PSA**.

#### Enter ConnectWise PSA API settings

| Field | What to enter |
| --- | --- |
| **API Region / Server** | Select **North America**, **Europe**, **Australia**, or **Custom server**. |
| **Custom HTTPS Server** | Required only for **Custom server**. Enter the actual ConnectWise **API server hostname**, not a browser page URL or an API path. |
| **PSA Company ID** | The ConnectWise PSA **Company ID used to sign in**, not the name or ID of an MSP customer company. |
| **Public API Key** | Public key generated for the dedicated API Member. |
| **Private API Key** | Matching private key. Marketplace stores this as a secret and masks it after save. |

**How to select a region:** Look at the hostname of the ConnectWise PSA site used to sign in. For common cloud environments, `na.myconnectwise.net` indicates **North America**, `eu.myconnectwise.net` indicates **Europe**, and `au.myconnectwise.net` / `aus.myconnectwise.net` indicates **Australia**. Choose the corresponding region rather than entering the login URL in Custom server.

**Custom server:** Use this option when your ConnectWise PSA environment uses an API server that is not covered by the listed regions. Enter the HTTPS API server address, then select **Test Connection**. For standard ConnectWise cloud environments, select the region instead.

#### Test and save

1. Enter the connection details.
2. Select **Test Connection**. The test makes authenticated, read-only ConnectWise requests to verify connectivity and access to required discovery resources. It does not create a ticket.
3. Select **Save Settings** to save the connection.

Testing and saving are separate operations. A successful test does not save unsaved changes.

## 2. Map Action1 Organizations to ConnectWise Companies

Open **Action1 Ticketing Connector → Mapping**.

Mapping ensures that tickets for each MSP customer appear under the correct **ConnectWise company**.

1. Review the **Mapped** and **Unmapped** organizations and the saved assignments.
2. To create a mapping manually, select **Add Mapping** or choose a company for an unmapped organization, depending on the available row.
3. Select the Action1 organization and its corresponding **ConnectWise company**.
4. Select **Save Changes**.

The connector uses stable organization and company **IDs**, rather than names, to identify saved mappings. A company rename alone does not change its identity.

### Use Auto Match

For faster initial setup, select **Auto Match**:

1. Review proposed matches based on organization and company names.
2. Check **Exact Matches**, **Unmatched**, and **Ambiguous** results.
3. Confirm the proposed assignments before applying them.
4. Save the mappings.

Auto Match does not silently resolve ambiguous company names. Verify the customer assignments carefully, especially when similarly named ConnectWise companies exist.

**Company eligibility:** Companies that are deleted, or whose ConnectWise company status prevents saving service tickets, cannot be selected for new assignments. Previously saved mappings may remain visible even if a company later becomes unavailable; ticket creation is blocked until the issue is resolved.

> **Important:** Only mapped Action1 organizations are included in ticket delivery. Configure and verify mappings before the first production sync. Changing a mapping after tickets have been created can change the correlation context for future runs; it does not move existing ConnectWise tickets to another company.

## 3. Configure Ticket Routing and Lifecycle

Open **Action1 Ticketing Connector → Settings**. Under **Ticket configuration**, choose how Action1-generated tickets should be created in ConnectWise.

| Setting | Description |
| --- | --- |
| **Service Board** (required) | ConnectWise service board that receives new Action1 tickets. |
| **Initial Ticket Status** (required) | Status assigned to new tickets on the selected board. Select an active, non-closed status. |
| **Ticket Type** (required) | Type assigned to newly created tickets on that board. |
| **Ticket Subtype** (optional) | More specific classification when supported by the board and selected type. |
| **Ticket Item** (optional) | Additional classification, dependent on the board/type/subtype configuration. |
| **Priority** (optional) | ConnectWise priority assigned to new tickets. |
| **Source** (optional) | ConnectWise source assigned to new tickets. |
| **Additional closed statuses** (optional) | Extra board statuses that the connector should treat as completed for ticket lifecycle decisions. |

Changing the **Service Board** may require reselecting dependent status, type, subtype, item, and additional closed statuses. The available options come from the selected ConnectWise configuration; the connector does not create new boards or statuses.

### Additional closed statuses

ConnectWise reports whether a ticket is closed. The connector also allows administrators to select additional statuses that represent completed work in their particular workflow—for example, **Resolved** or **Monitoring Only**.

If a signal is **still present in Action1**, but its linked ticket is closed or is in a configured additional closed status, the connector **creates a new ticket** for that signal rather than reopening the old one. These selections are treated as terminal **by the connector**, even if ConnectWise otherwise considers that status open. Choose only statuses that really mean the previous ticket should no longer be updated.

### Existing open ticket behavior

- **Update existing open tickets** — When Action1-managed ticket content changes, update the existing correlated open ticket. Unchanged content is skipped.
- **Skip updating existing open tickets** — Leave an existing open ticket unchanged even if the underlying Action1 issue information changes.

### Ticket content update mode

When an open ticket needs updating, choose one of these modes:

- **Replace Original Description** — Update the Action1-generated original description to show the latest issue information. Other technician notes are not replaced.
- **Append New Note** — Preserve the initial description and add the latest Action1-generated information as a ConnectWise **Internal Note**. The note is visible in the technician interface; **customer portal visibility has not been verified for all deployments**.

These modes apply **only when an update is needed**. The connector does not append the same note merely because another scheduled sync runs.

**Example:** A missing update initially affects 10 endpoints. After four endpoints are remediated, the next sync may update the same open grouped ticket to show six affected endpoints. If nothing changes on a later run, the ticket is skipped.

### When an issue disappears

The connector does **not** automatically close or resolve a ConnectWise ticket when an Action1 signal disappears. It also does not reopen completed tickets. The MSP continues to manage ticket completion through its ConnectWise workflow.

## 4. Choose Which Action1 Signals Create Tickets

In **Settings**, configure the **Signal Rules**. Each signal can be enabled or disabled independently.

| Signal | When a ticket can be created | Available control |
| --- | --- | --- |
| **Vulnerabilities** | An Action1 vulnerability matches the enabled rules. | Severity and remediation-status filters. |
| **Missing Updates** | A missing update matches the enabled rules. | Severity and remediation-status filters. |
| **Failed Automations** | A qualifying Action1 automation fails. | Enable or disable the signal. |
| **Offline Endpoints** | An endpoint has not checked in within the configured period. | Offline threshold in days. |
| **Reboot Required** | Action1 identifies an endpoint as requiring a reboot. | Signal enablement and optional last-boot threshold. |

### Vulnerability filters

Supported severity choices include **Critical, High, Medium,** and **Low**. Remediation filters include **Overdue** and **Due Soon**. Use these to focus ticket creation on vulnerabilities that require follow-up.

### Missing update filters

Supported severity choices include **Critical, Important, Moderate, Low,** and **Unspecified**. Remediation filters include **Overdue** and **Due Soon**.

### Offline and reboot thresholds

For offline endpoints, set the minimum number of days without an Action1 check-in. For reboot-required endpoints, an optional last-boot-age rule can be applied.

Signal filtering controls **which findings qualify**. It does not change the severity, remediation status, or state of a finding inside Action1.

## 5. Choose the Ticket Creation Model and Limits

The connector supports two ticket creation models for **vulnerabilities, missing updates, and failed automations**. The choice is made in **Settings**.

### Create tickets per issue

Create a ticket for a specific issue and include the endpoints affected by that issue. For example, a single CVE affecting 107 endpoints can produce one grouped ticket reporting **107 affected endpoints**, rather than 107 separate tickets.

### Create tickets per endpoint

Create a ticket for each affected endpoint **and signal type**, listing qualifying issues for that device. For example, one endpoint-level Missing Updates ticket can list several missing updates on that endpoint.

**Offline** and **Reboot Required** tickets are always endpoint-based, regardless of the selected model.

### Max endpoints shown in each grouped ticket

This limit controls **how many endpoint entries appear in the description** of a grouped ticket; it does not change the total affected-endpoint count or remove endpoints from Action1.

For example, if a vulnerability affects **107 endpoints** and the limit is **25**, the ticket reports **107 affected endpoints** but lists **25** of them. Configure the limit to balance useful detail with readable ticket descriptions.

### Max Open Tickets Per Organization

This setting limits the number of **open, integration-managed tickets** for each mapped Action1 organization. It helps avoid overwhelming a customer's ConnectWise queue during a large initial sync or a period with many findings.

For example, with a limit of **6**, new ticket creation is constrained once that organization reaches the configured cap. Existing linked open tickets can still be updated when the selected lifecycle behavior permits. As tickets are completed, later syncs can create tickets for **issues that are still present**, subject to the current rules and cap.

The connector does **not** maintain a separate waiting-ticket queue. Each sync evaluates current Action1 findings again.

## 6. Run the First Synchronization

Open **Action1 Ticketing Connector → Sync**, then select **Run now**.

A sync:

1. Reads the active ticketing provider, saved settings, and organization-to-company mappings.
2. Collects current Action1 data for the mapped organizations.
3. Applies the enabled signal rules and selected grouping model.
4. Creates tickets for new qualifying issues, updates eligible existing open tickets when their managed content changes, and skips unchanged or otherwise ineligible candidates.
5. Saves successful ticket correlation information and reports created, updated, skipped, and failed results.

**Recommended:** Start with a small, verified set of mappings and restrictive signal filters. Inspect the resulting tickets in ConnectWise before enabling recurring synchronization.

> **Large environments:** Collecting vulnerabilities can require many Action1 API calls, including requests for affected endpoints per CVE. A full sync may take substantial time for large organizations. The connector respects Action1 rate-limit responses rather than bypassing API limits.

## 7. Enable Automatic Synchronization

The **Sync** page provides manual execution and scheduler controls. After validating a manual run, choose the available schedule that matches the organization's operational needs and enable it.

Scheduled and manual runs execute the same ticketing logic. There is no separate incremental or delta-sync mode: each run evaluates the current qualifying Action1 data.

## 8. Review Sync Results and History

Use **Sync** for the current run and latest completed run summary. The **History** page lists tracked runs, their outcomes, and counts of **Created, Updated, Skipped,** and **Failed** tickets.

Depending on the outcome, an Action1 Ticketing run may be shown as **Completed**, **Warning**, or **Failed** in the connector's presentation. Review the available failure details for actionable diagnostics when individual organizations, collection stages, or ticket operations fail.

When reviewing a ConnectWise ticket, look for the generated issue details and direct links back to the regional Action1 Console. Those links help technicians move from the service ticket to the relevant endpoint, update, or vulnerability information.

## 9. Troubleshooting

### Test Connection fails

- Confirm the selected region matches the ConnectWise cloud environment, or check the **Custom HTTPS Server** API hostname.
- Verify the **PSA Company ID**, Public API Key, and Private API Key belong together.
- Ensure the API Member is active and has permission to inquire on companies, boards, and required configuration tables.
- Review network access, TLS, and any ConnectWise-specific access restrictions.
- Run **Test Connection** again after correcting the settings.

### ConnectWise companies do not appear in Mapping

- Confirm the API Member can read companies and company statuses.
- Check whether a company is deleted or in a ConnectWise status that prevents service-ticket saving.
- Refresh company discovery and check whether a search or current page is restricting the visible options.
- Confirm the corresponding Action1 organization is accessible to the Marketplace's Action1 credentials.

### A ticket was not created

Check all of the following:

- The Action1 organization has a valid saved mapping to an eligible ConnectWise company.
- The signal is enabled, qualifies under the current filters, and has not disappeared since the last run.
- **Service Board**, **Initial Ticket Status**, and **Ticket Type** are configured and valid for the board.
- The API Member can create tickets in the selected board/company; tenant routing requirements such as a default team may also apply.
- **Max Open Tickets Per Organization** has not blocked another new ticket.
- Review **History** failure details for ConnectWise validation or permission messages.

### An existing ticket was not updated

- Check **Existing open ticket behavior**. If **Skip updating existing open tickets** is selected, the connector leaves open tickets unchanged.
- Confirm that Action1-managed content actually changed; unchanged tickets are skipped.
- If the ticket has a native closed state or a status in **Additional closed statuses**, a still-qualifying signal can produce a **new** ticket instead of updating it.
- Check History for provider errors, missing tickets, or note-update failures.

### An endpoint was remediated but the ConnectWise ticket stayed open

This is expected: the connector does **not** automatically close or resolve tickets when signals disappear. A technician manages the final ticket state in ConnectWise.

### Advanced diagnostics

If additional investigation is necessary, temporarily enable **detailed diagnostic runtime logs** in Settings and review History failure details. Avoid leaving verbose diagnostic logging enabled unnecessarily. Do not share API keys, passwords, or unredacted customer data in support logs.

## 10. First-Run Checklist

1. Confirm Marketplace Action1 credentials can read the intended organizations and signals.
2. Create a dedicated ConnectWise security role and API Member.
3. Generate and securely store the ConnectWise Public and Private API Keys.
4. Open **Connection**, select **ConnectWise PSA**, configure the region/server and credentials, and run **Test Connection**.
5. Save Connection settings.
6. Open **Mapping**, review or Auto Match organizations to ConnectWise companies, and save the assignments.
7. Open **Settings**, select Service Board, initial status, ticket type, and any optional routing fields.
8. Choose the additional closed statuses and existing-ticket content/update behavior appropriate for the MSP workflow.
9. Review signal filters, the Per Issue / Per Endpoint model, endpoint-preview limit, and maximum open-ticket limit.
10. Save Settings and run the first sync manually.
11. Verify the created tickets in the correct ConnectWise companies, and review Sync and History results.
12. Enable the scheduler after the initial workflow is validated.

