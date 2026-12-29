# Automation Chaining user guide

Automation Chaining runs a sequence of steps using the actions from saved Action1 automations. Each endpoint advances according to its own result and delay.

The chain has its own endpoint targets and schedule. Marketplace takes the actions from each selected automation and creates a separate Action1 automation instance for each eligible batch. The chain’s targets determine which endpoints enter the run. The chain’s schedule or **Run Now** starts the run, and each step’s result and delay determine when its endpoints move to the next step. The source automations continue to run independently with their existing targets and schedules.

## Connect Marketplace to Action1

1. In Action1, open **Users & API Credentials → New API Credentials**. Create a Client ID and Client Secret with access to the organization you want to use. Assign permissions to view its endpoints and groups, read the selected automations, and create and run their instances. Include **Use Scripts** if a step runs a script. [Action1 API credentials](https://www.action1.com/api-documentation/api-credentials/)
2. In **Marketplace Settings → Action1 API Credentials**, select the server or region for your Action1 environment. Under **Protected operation mode**, choose **ETP (API 4.0 with signing)** for an ETP-enabled deployment. Enter the Client ID and Client Secret, select **Validate Action1 Credentials**, then select **Save Settings**. [Action1 API authentication](https://www.action1.com/api-documentation/authentication/)
3. Create or identify at least two saved automations in the same Action1 organization. For the first test, choose one test endpoint and automations whose effects you can verify.

## Set up ETP signing

The signing instructions below require a Marketplace build with **Passphrase for automated signing (optional)** in **Settings → ETP Signing Key**. If the field is unavailable, ask your Marketplace administrator to update the host before using this workflow.

In ETP mode, upload your approved, **Active** Action1 Key under **ETP Signing Key**, then select **Save Settings**. If the signing section is unavailable, ask your Marketplace administrator to enable the ETP signing framework. [Action1 Key setup and approval](https://www.action1.com/api-documentation/signing-protected-configurations/)

| Signing method | What to do | What happens during a run |
| --- | --- | --- |
| Automated | Enter your key passphrase in **Passphrase for automated signing (optional)** and save. Marketplace encrypts it for your account. Enable the chain under that account for scheduled runs, or select **Run Now** under that account for a manual run. | Marketplace signs each eligible batch and submits it automatically, including later steps and retry batches. |
| Manual | Leave the passphrase blank, or choose **Remove saved passphrase**. Review the warning when you enable the chain or select **Run Now**. | Open the run in **Dashboard**. When it shows **Awaiting Signature**, select **Sign Batch**, enter your passphrase, and confirm. Repeat for each batch that appears. |

Every batch is a separate Action1 automation instance and needs its own signature. That applies to multiple batches for the same step and to batches for later steps. Marketplace prompts for the passphrase again when you sign each batch manually. Removing the saved passphrase returns eligible batches to manual signing. Replacing or removing the signing key clears the saved passphrase. After replacing the key or editing a scheduled chain’s settings, disable and re-enable the chain to authorize future scheduled runs with your current signing setup.

## Create a chain

1. Open **Automation Chaining → Chains → New Chain**.
2. In **Details & Target**, enter a **Chain Name** and choose one **Organization**. Choose **All endpoints** or **Selected endpoints and groups**.
   - **All endpoints** includes the managed endpoints available in the organization when each new run starts.
   - **Selected endpoints and groups** includes the specific endpoints you pick and the current members of the selected groups. An endpoint selected directly and through a group runs only once per step.
   - New enrollments and group membership changes are picked up on the next run. A run keeps the target list and automation actions it resolved at startup, including when an endpoint is retried.
3. On **Automations**, add at least two saved automations. Use the up and down controls to put them in order. For every step except the last, set **Continue On** and **Delay (Minutes)**. Enter **0** for no delay.
4. On **Schedule**, choose when the chain should run and set the completion deadline if shown. See the scheduling options below.
5. On **Review**, check the organization, targets, step order, continuation rules, and schedule. Select **Save Draft**. Then select **Enable Chain** from the Chains list.

Use the refresh buttons beside organizations, endpoints and groups, or automations to reload the lists from Action1. If a saved selection is unavailable, review it before saving. Select the chain name in **Chains** to edit it.

## Choose when endpoints move to the next step

| Continue On | Which endpoints advance |
| --- | --- |
| **Success** | Endpoints that finish the current step successfully. |
| **Failure** | Endpoints that finish with **Error**. |
| **Success or failure** | Endpoints that finish with either **Success** or **Error**. |

**Pending** and **Running** endpoints stay at their current step. **Warning**, **Stopped**, and **Timed Out** results end that endpoint’s progression. If the result qualifies, the delay starts when Marketplace records it. The next batch can be submitted after the delay expires and the worker checks the run again. If ETP requires manual signing, that batch also waits for you to sign it.

### Example with 50 endpoints

Step 1 uses **Continue On → Success** and a **10-minute delay** before Step 2.

| Time | Step 1 results | What happens next |
| --- | --- | --- |
| 9:00 AM | 25 succeed, 4 finish with Error, and 21 are pending. | The 25 successes begin their delay. The 4 errors stop at Step 1. The 21 pending endpoints stay there until a result arrives or the deadline passes. |
| 9:05 AM | 6 of the pending endpoints succeed. | Those 6 begin their own 10-minute delay. |
| 9:10 AM | The first delay expires. | Marketplace prepares Step 2 for the first 25 endpoints. |
| 9:15 AM | The second delay expires. | Marketplace prepares a separate Step 2 batch for the 6 later successes. The first 25 are already accounted for in their own batch. |

## Schedule, run, and manage chains

| Setting or action | What it does |
| --- | --- |
| **One-time action** | Runs once at the selected future date and time. |
| **Scheduled** | Repeats every N hours, daily, on selected weekdays, or monthly. Monthly schedules can use a calendar day or a weekday occurrence, such as the second Tuesday. Months without the selected day or occurrence are skipped. |
| **Not scheduled** | Runs only when you select **Run Now** on an enabled chain. |
| **Time Zone** | Select **Current Timezone** or keep a supported time zone already saved with the chain. To enable a scheduled chain saved with **Local Endpoint Time**, choose **Current Timezone** first. |
| **Automation Completion Deadline** | Sets the time each submitted batch’s endpoints have to finish after its Action1 start time. Marketplace also uses this window to decide how late it can pick up a missed scheduled start. A batch awaiting manual signing receives its start time when it is prepared for signing. |
| **Run Now** | Queues a manual run using the saved configuration. Marketplace checks queued work and endpoint results about once a minute. A chain can have one active run at a time. |
| **Disable Chain** | Pauses future runs. Work already queued or running can finish. |
| **Delete Chain** | Removes the chain from Chains and Dashboard and stops future runs. Past records stay stored. Finish queued or active work, including pending retries, before deleting. |

If a scheduled occurrence is missed, Marketplace can start it while the completion window is still open. If the window expires or an earlier run is still active when Marketplace evaluates the occurrence, the next eligible scheduled run can start at a later occurrence.

## Track results and retry failures

1. Open **Dashboard** and select a chain row. The chain list shows the latest run status. Choose a run row to see its start time, trigger, endpoint count, and status.
2. Use the status counts, **Search Endpoints**, and the sortable columns to find an endpoint. Select its row to open **Step History**. It shows each step’s result, **Continue On**, delay, last update, and available Action1 errors or warnings. Use **Refresh Action1 Details** to reload the detailed diagnostics.
3. Use **Refresh** to update the Dashboard. The open Dashboard also refreshes periodically.
4. For an endpoint that finished with **Error**, select **Retry**. To queue every eligible failed endpoint in the run, choose **Retry All Failed**. Each endpoint restarts at its own failed step. A successful retry can advance to the next step after the configured delay. Earlier attempts stay in Step History. The chain must be enabled to retry, and ETP signing applies to the new batch.

| Dashboard status | What it means |
| --- | --- |
| **Queued** | Marketplace is waiting for the worker to start the run. |
| **Awaiting Signature** | At least one batch needs a signature. Choose **Sign Batch**. Other submitted batches can still be running. |
| **Running** | Marketplace is processing the run or waiting for results, a later batch, or an endpoint delay. |
| **Completed** | All endpoint work ended successfully. |
| **Completed with Errors** | The run ended with one or more unsuccessful results, or it failed before endpoint work could start. Read the run message and Step History. |
| **Stopped** | The run was stopped before it could continue. |

In the endpoint list, **Waiting for Delay** means the previous step qualified and the delay is still in effect. **Timed Out** means Marketplace did not confirm an endpoint result before the batch deadline. **History Unavailable** means Marketplace has no recorded result for that step. Older runs may have gaps in their step history.

## Troubleshoot a run

| What you see | What to check |
| --- | --- |
| **Unable to authenticate with Action1** | Check the server or region, API mode, credentials, and network access from the Marketplace server. When an active run can read results again, it resumes polling and clears the message. If the run ended before discovering endpoints, start a new run with **Run Now** or wait for the next scheduled run. |
| **Zero endpoints** | Open the run message. Check authentication and organization access first, then confirm Action1 has managed endpoints in that organization or members in the selected groups. A chain that ended with zero endpoints needs a new run after the target is available. |
| **An automation or target has disappeared** | Reload the relevant list in the wizard. Check that the API credentials still have access and that the source automation or endpoint group still exists. Save any changes before starting a new run. |
| **Awaiting Signature** or an automatic signing error | Check that your approved key is saved and the passphrase matches it. Select **Sign Batch** to sign manually. If the signed start time has expired, choose **Sign Batch** again to prepare a fresh request. |
| **Action1 rejected a batch** | Open the run message or endpoint Step History for the HTTP status and any diagnostic text Action1 returned. Correct the configuration or permissions before retrying. |
| **Action1 did not confirm a batch submission** | Check Action1 **Automation History** before retrying. Action1 may have accepted the instance even though Marketplace did not receive confirmation. |
| **Retry is unavailable** | Confirm the chain is enabled and the endpoint is in **Error**. **Warning**, **Stopped**, and **Timed Out** are separate outcomes. |
