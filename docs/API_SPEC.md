# RKJ One API Spec

The Fiuu VT `vt-attempt`, `vt-result` and `vt-confirm` handlers run in Vercel Sydney alongside the production Supabase writer. These handlers retain the existing callback, STATUS, device and fulfilment checks. Other providers and job schedules use their existing placement.

The POS shares overlapping passive reads and finalization work for the same Fiuu VT payment inside one checkout. Explicit checks and callback reconciliation retain fresh reads. When a matching durable PAID receipt passes the existing callback guard, it can be shown while the original terminal cleanup remains latched. If recovery cannot be saved locally, the checkout waits for native release.

When the confirmation response is interrupted or times out, the POS reads the original payment once before trying to confirm again. It only recovers an existing Fiuu VT receipt when the order and transaction match a PAID record outside HQ review.

The Finance Fiuu VT queue includes released, expired payments whose final status is still unknown. Exact order lookup can find a released pending payment before expiry. The new category is informational and does not change payment status or offer a settlement action.

## Pemantauan AM

`read_om_am_roster` and `read_om_am_branch_detail` use the signed-in OM's
delegated AM records and the AMs' active branch grants. `manage_om_am_task`
creates a Jadual Operasi record and sends an assignment or update reminder to
its assignee. Repeating the same assignment ID returns the original task.
`resolve_om_am_approval` checks branch scope and delegates eligible operation
requests to the existing approval resolver. AM task notices require the
recipient's current assignment and branch access.

`POST /api/pos/transactions` requires an online CASH `cart_session_id` and
uses service-only `replay_registered_pos_cash_checkout` before mutable SOP,
schedule, stock or shift-membership checks. Current branch authorization and
official tablet authentication still apply. The first checkout calls
`process_registered_pos_cash_checkout`, binding actor, device enrollment,
branch, shift and normalized items/tender/contact fields atomically to its
receipt. An exact retry returns that receipt, including after shift closure;
a changed request is a conflict. Fresh online CASH also requires
`checkout_protocol: 1`; original receipt replay remains available to older
clients. Offline synchronization retains its own IDs.
The client persists a payload-free online CASH marker before submission and
refuses an offline sale for that same branch/shift/cart until the original
receipt is obtained. Marker persistence failure prevents submission; ambiguous
errors retain it across reloads and cashier changes. The same unresolved cart
cannot switch to QR/MIXED or offline CASH. A new cart is independent.

The client also verifies a durable QR creation key and exact request fingerprint
before POST, reusing it after response loss/reload. A changed same-cart request
cannot overwrite it or become manual QR/CASH/offline payment. The marker hands
off only to verified local active-payment storage or an authoritative receipt;
session-only fallback retains it. Stored active QR identity continues to block
same-cart offline payment after handoff. A delayed response for a replaced cart
is retained for recovery and does not launch a new native SALE.

Fresh automatic payment INSERT and `cash-cart:`/`manual-qr:` transaction INSERT
share the exact organization/branch/shift row lock before checking committed
same-cart financial links or unresolved online intents. The guards run first
among BEFORE INSERT triggers and require READ COMMITTED so a waiting creation
uses a fresh post-lock snapshot. Unsupported isolation fails closed for fresh
creation; exact receipt replay performs no INSERT and remains available.

`POST /api/pos/qr-payments` authenticates and checks the original idempotency
key before mutable fresh-sale checks. Recorded environment and immutable client
intent govern replay; current prices must not replace the original receipt.
Fresh VT creation and `POST /api/pos/qr-payments/[paymentId]/vt-attempt` SALE
require `fiuu_vt_sale_protocol: 1`, recovery runtime readiness and native APK
version 25+ telemetry reported within 24 hours, allowing five minutes of clock
skew. These compatibility checks are not device attestation. Enrollment remains
mandatory. Original replay, STATUS, VOID, callback and PATCH recovery paths
remain available to older clients; only new SALE work is gated.

Recovery worker results include `stalledPending` bounded operational counters
for expired unreleased PENDING intents, with deduplicated HQ alerts. Missing
inspection fails worker health with 503. Finance reviews expose aged PENDING
as `operational_attention.kind: AGED_PENDING`, without changing its financial
status or asserting a final bank result. Active callback leases and recent
exact success evidence defer the monitor alert.

`GET /api/cron/fiuu-vt-monitor` requires the existing server-only CRON_SECRET
Bearer authorization and returns no-store JSON: 200 recent, 503 stale/unavailable,
401 unauthorized. It never changes payment/lane state and remains available when
recovery is disabled. The recovery cron records sanitized observations separately
from its existing success heartbeat. Both cron schedules run every minute.

`POST /api/pos/qr-payments` keeps returning HTTP 409 when a different cart
conflicts with a live Fiuu attempt. For an exact same cashier, open shift,
branch and registered tablet enrollment, a full-Fiuu-VT QR with a distinct
cart may include `blocking_vt_payment` for original-order STATUS recovery.
This does not allocate a new QR, release the lane or assert cancellation.

`GET /api/pos/qr-payments?branch_id=<uuid>&shift_id=<uuid>&cart_session_id=<id>`
looks up the current Fiuu VT device blocker before any checkout POST. It is
read-only, private and uncached. The response contains `blocked` and only
returns `blocking_vt_payment` for the same cashier, open shift, official
tablet enrollment and a distinct current cart. An ineligible caller is not
given the original reference. This lookup does not call Fiuu.

`POST /api/pos/qr-payments/[paymentId]/vt-attempt` accepts
`park_unlaunched_original: true` only with a manual original-order STATUS
check from an idle official tablet. When the existing lease refuses STATUS
because there is no SALE, the callback grace has elapsed, and no attempt
or payment evidence exists, the existing serialized quarantine may park
that reference for Finance/HQ. If committed, the
`FIUU_VT_ORIGINAL_ORDER_QUARANTINED` response has no launch attempt; the
client re-reads the original and drains callbacks before releasing the lane.
It does not assert a provider outcome or change the next cart.

## Laporan operasi POS

- `GET /api/pos/branch-overview?branch_id=<uuid>` returns the current kiosk
  balance, its source timestamp, staffed POS sessions for the open shift
  and the latest closed operational shift. POS managers only; AM remains
  branch-scoped. Missing or ambiguous stock data is not reported as zero.
- `GET /api/pos/shift-report?branch_id=<uuid>&shift_id=<uuid>` reads one
  closed operational shift. Managers are branch-scoped; ordinary staff
  can read only a shift they closed in their branch. Returns at-close
  figures, recorded POS sessions, sold menu units, inventory movements and
  separate later adjustments. Legacy cutoffs without a saved snapshot are
  flagged. Both responses are private and not cached.

`GET /api/reports/operations` is a read-only workspace for Owner/Admin
(`SUPER_ADMIN` and `ADMIN`) and Area Manager. `view` selects `summary`,
`daily`, `shifts`, `actions`, `transactions`, or `receipt`. The same
user-session RPC applies `from`/`to` (calendar dates in Asia/Kuala_Lumpur),
`am_id`, `branch_id`, `staff_id` (cashier profile), and `shift_id` to the
views. `transaction_id` identifies an original POS sale for receipt drill-down.
AM can read only currently assigned branches; the Owner/Admin AM filter
restricts scope through existing assignments, not the cashier's current branch.

The response includes the unpaginated filtered totals, a server-generated
timestamp, and a page of scoped rows. `format=csv` in supported views uses
the same filters and calculation; it includes the full totals, report period,
MYT, and time generated. Broad exports are rejected instead of silently
truncated. Use `data=trial` only for explicitly marked trial data; it does
not add those records to operational totals.

**Jualan bersih direkodkan** is the completed POS total after discounts.
**Jualan bersih disahkan** is the portion of that total from fully paid sales.
A voided or refunded original sale contributes nothing to either measure;
its history remains visible. **Kutipan disahkan** separates POS cash after change
and matched confirmed QR, including the received part of a mixed sale.
Pending QR, attempts, and bank-in records are not added to collections. Shift
totals in the selected period use the original
sale time; full-shift totals are labelled separately and are not summed
across days. No report endpoint performs a payment or finance mutation.

## Area Manager branch grants and POS staffing

- `GET/PATCH /api/settings/users/:id/area-branches`: tenant Super Admin only.
  PATCH replaces the complete UUID list atomically. Empty means no access; the old
  region label does not grant additional branches. DB checks branch tenant and
  status and audits the before/after lists.
- `POST /api/pos/shift` and self-join through `POST /api/pos/shift-members`:
  a registered active cashier must match their own branch, active staff record
  and officially enrolled device. At branches opted into the schedule gate,
  creating a new shift requires a published slot or an auditable, approved
  replacement for the same staff member, branch and MYT day (or a continuing
  overnight slot). A missing assignment returns `403` and creates no shift.
  The response asks the cashier to contact the branch AM and retry once the
  roster is published or corrected. Eligibility is read live on each attempt.
  Same-day flexible hours, self-join, an idempotent retry of an existing opening
  and the separate manager flow are unchanged. Until the branch opts in, a
  missing schedule remains advisory. The endpoints do not rewrite a closed
  shift or attendance. Branch activation does not require a published roster
  or a tablet; the cashier's existing official-tablet check still applies.
- AM operational report and export paths enforce current branch grants; the
  stock and transfer routes enforce branch rights by posting side. Online
  manual QR and offline cash post through separate registered-device RPCs.
- `PATCH /api/settings/staff/:id` with `branch_id` uses the service-only
  `update_staff_branch_placement` transaction. It verifies the active actor and
  organization, checks both AM branch grants, and applies the HR assignment
  and the linked STAFF profile together. A stale or inconsistent placement or
  active cashier handover returns a conflict without saving either record.
  The response distinguishes an aligned profile from an unlinked or inactive
  POS account. Each actual move is audited with source, destination, actor and
  effective time (MYT); a repeat save at the same destination is not a new move.
  Transfers neither move historical shifts/payments nor grant a roster slot
  or waive the configured POS new-shift gate.
- A real name change (including a name-only PATCH) requires
  `confirm_same_person_name: true`. The optional `expected_current_name` is
  checked against the open edit form's original value. The service-only
  name correction transaction validates the linked Auth account and atomically
  updates both current names with an audit event. Existing HR/profile identity
  mismatches require HQ verification; changes to assignment or account
  provisioning are separate. Historical shift names are not rewritten.
- A replacement is a new staff record with a new code and login. Onboarding
  fails on an account collision and never resets or reassigns a prior login.

The AM follow-up adds a mandatory `Idempotency-Key` UUID on direct AM stock
receipts and adjustments; repeating the same operation returns its existing
document. Different payloads under the same key return a conflict. Standalone
transfer receipts use item quantities, an expected receipt version and an
idempotency key. A recorded excess does not credit unshipped stock. Eligible
reversals use a linked return document and the original source must receive it.
Staff counts can carry a server-issued capture; data without a verified
baseline stay as evidence requiring recount. Review reports include recorded
VOID/refund details, actual POS/attendance times, and shift cash differences.

`GET /api/inventory/counts?location_id=…` returns pending AM counts and the
separately read `current_balances` for their items in the same authorized kiosk.
`counts[].items[].stock_item` includes the item code, category, base unit and
recorded pack unit/size for a display-only conversion. Ledger units are unchanged.
`balance_checked_at` is null if the live ledger read failed. A missing balance
row is not synthesized as zero. The response is private and not cached; it does
not post stock or relax the existing approval protections.

`GET /api/pos/shift-members` reads the open shift under the existing auth and
branch guard. The response includes `viewerProfileId` for the authenticated
session and uses `Cache-Control: private, no-store`. The POS client rejects a
response for a different viewer, shift or branch. This read does not create or
approve a membership.

## POS operational closure with Fiuu VT review (candidate; default off)

`POST /api/pos/transactions` records a POS manual QR (or mixed sale with a QR
part) and its `PENDING` review in one database transaction. The optional
`manual_fiuu_transaction_id` is a candidate only. It never approves payment.
The original shift closure reports confirmed QR at close, review amounts and
later confirmations separately. Exact native `STATUS 00` from a registered
terminal can be automatically recorded as matched evidence for HQ without
posting a second sale. This version does not ingest Gmail.

`PATCH /api/pos/shift` checks the authenticated cashier, branch and registered
tablet. The service RPC commits end-of-work time, staff end records, cash count,
and the close atomically. Only an opted-in branch may detach pure-QR VT attempts
that are already quarantined or explicitly released; real active checkouts,
unreleased attempts, and unresolved mixed tender retain the close interlock.
The close returns confirmed QR and separate `qr_review_count` and
`qr_review_attempt_total_rm` values. These are attempts, not recognized revenue.

`GET /api/pos/summary` includes `latest_qr_shift_close`, a branch-scoped view
of the last captured close. It separates counted cash, QR confirmed at close,
QR posted later and remaining review attempts. The source snapshot is immutable
to application users. It is not a journal of provider settlement.

The existing VT worker still recovers durable callbacks and escalates aged
released attempts without inventing a final outcome. Between shifts, the
original actor on the same verified tablet can deliver only a matched existing
callback for a payment reserved in the closed shift snapshot. For an exception,
Finance uses verified provider order, amount and merchant/terminal evidence
before posting a late charge via the existing Finance endpoint. The payment,
sale, receipt, stock and audit remain linked to the original shift. A duplicate
provider reference or already-fulfilled stable VT cart cannot create a sale twice.
Legacy attempts without stable cart identifiers require additional review.

The current Fiuu VT app-to-app result does not identify the receiving merchant
account. No authenticated server inquiry for these VT intents has been verified.
The candidate does not apply OPA credentials to VT or treat timeout, expiry or
error 5000 as proof of no charge. Independent provider evidence is required
before automating that decision for historical or conflicting records.

## POS branch QR configuration

`GET /api/pos/qr-config?branch_id=<uuid>` requires an authenticated RKJ One profile and applies the standard POS branch-scope check. It returns the active QR mode, selected branch identity, and the versioned static Fiuu QR descriptor where configured. It advertises dynamic OPA only after `is_pos_fiuu_opa_branch_active` returns `true` for the exact tenant, branch and full rollout configuration fingerprint. A missing RPC, RPC error, `false` result or non-`ACTIVE` rollout fails closed and does not advertise dynamic QR. No Fiuu secret or server credential is returned.

Last updated: 2026-11-24

Base URL:

- Production: `https://rkj.one`
- Local: `http://localhost:3000`

Authentication:

- Browser/session auth through Supabase cookies.
- Most `/api/*` routes are protected by global middleware and route-level `getCurrentProfile()`.
- Anonymous protected API requests return JSON `401`.
- Browser page requests without a session redirect to `/login`.
- Public webhook routes use route-specific signature, payload-size and abuse controls. A provider callback is not trusted until its signature and stored payment identity have been verified.

## Release freshness API

### GET `/api/release`

Public, read-only and `no-store`. Returns only the deployment-unique release ID
and Git commit SHA needed by the web/Capacitor client to detect a newer frontend.
It contains no credentials, environment values or operational data. The client
must defer any hard reload while the POS has a cart, payment recovery marker,
unsent offline sale, hidden document or offline connection.

## POS Fiuu DuitNow QR API

RKJ One supports three separate transports. Fiuu VT App-to-App is the approved
registered-device route for the 36-branch rollout; signed OPA and Fiuu VT+ via
cloudECR remain separate, disabled alternatives. VT is operational confirmation
from the exact enrolled tablet rather than cryptographic provider proof. A branch
that is listed in the server allowlist but does not yet have its own active,
verified and currently enrolled official tablet fails closed to its static/manual
QR workflow.

### GET/PUT `/api/pos/device`

Returns the authenticated POS device context. `PUT` accepts either a native
RKJ One Staff management report, a normalized `fiuu_vt_status` report, or both.
The server stamps `reportedAt`, validates package/version fields, preserves
unrelated device metadata and never accepts a client-supplied timestamp. Fiuu
telemetry records installation, trusted Play installer, package, version,
bridge/schema versions and callback-registry recovery state; no Fiuu credential
or payment payload is stored in this metadata.

The cashier-release gate additionally requires an official native RKJ One Staff
package reporting version code `25` or newer. A stale, browser-only, debug or
unreported build receives an update-required response and cannot detach a
pending payment from the cashier lane.

### POST `/api/pos/qr-payments`

Creates a pending Fiuu DuitNow QR payment for an authenticated, authorized POS shift member on an official branch device. Product prices, quantities, discount and payment split are recalculated on the server. In `fiuu_vt` mode, only canonical `BR001`-`BR036` codes explicitly listed in `POS_FIUU_VT_BRANCHES` are candidates. The exact branch must be active and the request must originate from its verified official tablet with matching UUID, device code and current enrollment generation. Wildcards, malformed or duplicate configuration, stale registrations, cross-branch devices and unregistered tablets fail closed before a payable intent is created. The resulting native handoff returns a provider order ID and never exposes a provider credential.

OPA returns an authenticated RKJ One QR image proxy and additionally requires an explicit `POS_FIUU_OPA_BRANCHES` allowlist, a `POS_FIUU_APPLICATIONS_JSON` entry containing all seven matching fields (`organizationId`, `branchId`, `applicationCode`, `secretKey`, `storeId`, `terminalId` and non-secret `credentialVersion`), and a positive `is_pos_fiuu_opa_branch_active` RPC result for the same tenant, branch and full rollout configuration fingerprint. The fingerprint covers the exact `environment`, `applicationCode`, `storeId`, `terminalId` and `credentialVersion`; `secretKey` is never hashed or stored in the rollout registry. OPA is not enabled by the VT rollout. In cloudECR mode, the server sends a signed SALE to the separately configured POS account and stores the expected POS ID, Device ID and Terminal SN with the intent; no credential, token or Secret Key is returned to the client.

The request must include an opaque `idempotency_key` of 16-64 letters, numbers, underscores or hyphens. Retrying the same organization, branch, shift, creator, amount and sale payload returns the existing intent. Reusing the key for different intent data returns `409` and never creates another payment.

Rollout lifecycle is `DRAFT -> VERIFIED -> ACTIVE -> DRAINING -> REVOKED`.
Only `ACTIVE` may create a new intent. `DRAINING` rejects new intents but allows
already-issued intents to receive signed callbacks, reconcile and fulfil
idempotently. `DRAINING -> REVOKED` is allowed only after no unresolved intent
remains.

### GET `/api/pos/qr-payments/[paymentId]`

Returns branch-scoped payment status. A receipt is returned only after the payment is atomically fulfilled. For OPA, an authenticated read of a durable `REPORTED` payment retries the idempotent fulfilment RPC, providing recovery even after Fiuu has stopped callback retries. For cloudECR, the route may acquire a database reconciliation lease and issue `getLast`; each query uses a new reference, while the signed response must carry the original SALE reference in metadata and match the exact POS ID, Device ID, Terminal SN, amount, `MYR`, DuitNow channel and numeric Fiuu Transaction ID. The lease permits at most one provider reconciliation attempt per 180 seconds across concurrent tabs. A `getLast` failure never marks the original SALE failed. A successful response is stored as `REPORTED` before idempotent fulfilment is attempted or retried. The stored evidence includes the exact HMAC-verified response payload. Fulfilment also requires the server-side pricing snapshot to still match locked active catalogue rows; a mismatch remains `REPORTED` for Finance resolution rather than issuing a receipt for a different amount. After the payment validity period, the intent remains locked during the bounded reconciliation grace and becomes expired only after that window ends.

### GET `/api/pos/qr-payments/[paymentId]/image`

Returns the provider QR image through an authenticated, branch-scoped, no-store image proxy. Only HTTPS Fiuu hosts and image responses within the configured size limit are accepted.

### POST `/api/pos/qr-payments/webhook`

Public provider callback endpoint. Request bodies are capped at 64 KiB. Fiuu callbacks require a valid HMAC-SHA256 signature, the exact stored organization/branch/application identity at both API and database boundaries, canonical two-decimal MYR amount, and exact matches for the stored reference, provider transaction ID and DuitNow channel `24`. A verified success is processed in two committed database phases: sanitized provider evidence is first stored durably as `REPORTED`, then sale, stock deduction, receipt creation and payment completion are fulfilled idempotently in a separate transaction. If fulfilment fails, the `REPORTED` evidence remains and either a duplicate valid callback or authenticated status polling can retry without a second charge. Existing `PAID` callbacks return the existing result. Invalid callbacks do not create a sale. Callback credentials and the exact seven-field mapping remain available for already-issued intents while the rollout is `DRAINING` or creation mode is returned to manual. OPA rollout authorization remains independent of the registered-device VT rollout.

Operational readiness is separate from configuration. The rollout controls are
ready only when `is_pos_fiuu_opa_rollout_control_ready()` returns `true` and the
intended environment has observed evidence that the reconciliation scheduler
actually invoked the authenticated worker and produced monitored bounded-retry
results. Environment flags or a stored worker secret alone are not scheduler
proof.

### POST `/api/pos/qr-payments/[paymentId]/vt-result`

Accepts only a normalized transaction result captured by the native RKJ One bridge on the same official device, user, branch and shift that created the intent. SALE never fulfills a transaction and always leads to a STATUS request. STATUS `22`, `33`, `45` and `55` remain locked pending during the bounded reconciliation window; `11` and `44` close the attempt. Unsigned STATUS `00` records the durable database state `REPORTED` and directs the client to invoke automatic fulfillment. The official VT error callback contains only `errorCode` and `errorMsg`; the native bridge associates it with the current pending order, keeps it local, and asks the authenticated RKJ status endpoint to reconcile the durable attempt. An error callback alone never creates a sale, receipt, stock movement or paid status.

### POST/PATCH `/api/pos/qr-payments/[paymentId]/vt-attempt`

Creates and advances a one-time native callback attempt for `SALE`, `STATUS` or `VOID`. The attempt is bound to the exact payment, official tablet, user, shift and random callback host. `SALE` is never retried. A missing STATUS callback becomes safely retryable only after a 25-second lease and reuses the existing operation generation; concurrent STATUS and VOID requests are serialized under the payment-row lock. `PATCH` records only a successful native launch or a proven pre-launch failure. Provider credentials are never returned.

The cashier can explicitly request `{op_type:"STATUS", original_order_check:true}` for the original full-QR order on the original official tablet, enrollment and shift. Only a normal lease decision of `PAYMENT_EXPIRED` can fall back to the existing rate-limited review lease. Neither the flag nor local QR expiry is a provider result or a release. If there is no original SALE attempt to reconcile, the operation directs the cashier to HQ without changing payment status.

### POST `/api/pos/qr-payments/[paymentId]/vt-prelaunch-cancel`

Atomically cancels only a SALE attempt that is still proven unlaunched and has no provider or callback evidence. It requires the same authenticated official tablet, user, branch and shift. Ambiguous, launched, paid, reported or mismatched attempts fail closed and remain locked for reconciliation. A successful cancellation releases the cashier while preserving the cart.

### POST `/api/pos/qr-payments/[paymentId]/vt-cashier-release`

Releases only the cashier/device lane after the exact VOID attempt has been
durably recorded as launched. It does not mark provider cancellation confirmed
and does not close or reuse the original payment. The first state-changing call
requires the original authenticated cashier, active shift, exact official
tablet, enrollment generation, VT branch gate, cashier-release canary gate and
recovery-worker readiness. A replay of the same already-committed release is
idempotent from an authenticated official tablet for the same branch, so client
cleanup can finish after a lost response, WebView restart, shift change or
re-enrollment. A different attempt, success evidence, provider review state or
identity mismatch fails closed.

The response distinguishes `RELEASED`, terminal/payment-success states,
review-required states, `VOID_NOT_DURABLY_LAUNCHED` and identity conflicts. A
released payment remains eligible for exact late-success recovery. Any later
matching `SALE/STATUS=00` is quarantined against the original order for
Finance/HQ review and cannot affect the next customer's basket.

### POST `/api/pos/qr-payments/[paymentId]/vt-confirm`

Requires the same authenticated official device and a fresh matching STATUS `00` result. The client invokes it automatically; a visible retry remains available only for interrupted recovery. It invokes a service-role-only, row-locked RPC that creates at most one sale, receipt and stock movement. This is automatic operational confirmation, not cryptographic proof from Fiuu.

### POST `/api/pos/qr-payments/[paymentId]/vt-receipt-timing`

Best-effort measurement for official production tablets at all branches
using Fiuu VT. The receipt dialog reports the
checkout handoff and first visible receipt frame in device epoch milliseconds.
When the same WebView observed the accepted STATUS, it adds the exact attempt
ID, WebView receipt time, server acknowledgement time as observed by the
WebView, and Android queue receipt time if the native bridge provided one.
Recovery or app reload can leave these optional stages unobserved. The caller
may include the time of the first tap on **Pulihkan QR** for that payment in
the current session. When valid, the log includes `recoveryToReceiptMs`.
The caller
must be the original authenticated cashier on the same enrolled tablet. The
server requires a linked PAID sale outside HQ review, verifies the exact
successful STATUS attempt when provided, and emits one structured runtime log
per accepted report. No payment, device heartbeat, receipt or stock rows are
written. Deduplicate analysis by payment ID and web release. Cross-clock
intervals require validated tablet clock alignment. Provider customer-paid
time and physical printing are outside these measurements.

The same authenticated tablet can report a verified `released` or `hq`
observation. For these outcomes the server checks the original payment has
the corresponding release timestamp or review flag. `released` measures
when the tablet saw the server permit release. The tablet can still be
finishing its native cleanup. Logs include manual or reconnect origin,
bounded elapsed time and the reported transport when available. Unknown
transport is retained as unknown. Deduplicate by payment, release and outcome.

`GET /api/pos/qr-payments/[paymentId]?probe=1` checks the existing organization
and branch scope and reads only the payment ID and original order reference
for Fiuu VT. It never invokes a provider operation or fulfillment. Foreground
and reconnect recovery share the existing per-payment status operation. A
recent, observed offline-to-online transition can start at most one guarded
STATUS in the normal window, on the original official tablet and checkout.
Recovered historical orders and ambiguous native state require staff action.

### POST `/api/pos/shift` with action `close`

If the existing atomic close guard rejects unresolved payments, the response
is HTTP `409` with code `POS_SHIFT_QR_UNRESOLVED`. `pending_qr` contains up to
20 recent candidate payments from that shift and branch with their original
order reference, amount in RM and reason. Candidates are a point-in-time
diagnostic. `close_pos_shift_with_qr_review` still determines whether closure
is allowed. Staff can open the existing original-order search from the dialog.

### POST `/api/finance/fiuu-vt-reviews/import?mode=preview|record`

Finance review roles can submit a UTF-8 `text/csv` Fiuu settlement report
with native `H` and `D` records, or transaction export columns normalized
to the template available in Finance. Files are limited to 512 KB and
750 transaction rows. Preview returns exact-order classifications per row
and a file SHA-256. Record requires the same SHA in `X-Fiuu-Preview-Sha`.
The server rechecks role, organization, original order, merchant branch,
amount, time and provider reference before recording supporting evidence.
Repeated records are deduplicated under the original payment lock. The
original payment state and financial records are unchanged. An uploaded file
does not supply trusted final provider evidence. Exact order lookup shows
the latest matched uploads to authorized Finance reviewers.

### GET `/api/cron/fiuu-vt-recover`

Vercel Cron entry point for one-minute server recovery of durable VT `REPORTED`
payments and native callback attempts that reached durable `RECEIVED` state
before a payment-row write was interrupted. The route requires the platform
cron secret, processes bounded branch-scoped batches and delegates to the same
exact-once fulfillment path used by authenticated polling. It also quarantines
cashier-released payments after their callback grace. Any malformed callback
queue row, recovery RPC failure, invalid response or unknown released-payment
outcome returns `503`, so the worker heartbeat is not refreshed and new cashier
release fails closed. It never creates a new provider SALE.

The worker also offers a bounded operational handoff for old unreleased QR
orders with an exact durable SALE callback and expired follow-up attempts
without final results. The shift, registered tablet, order identity and
attempts are checked under lock. The original order enters Finance/HQ review
with an audit event and exact-order notification. Financial rows and native
callback history are untouched. Configure `FIUU_VT_STALLED_HANDOFF_ENABLED=false`
to stop this handoff while the existing recovery worker continues.

### POST `/api/internal/pos/fiuu-vt/recover`

Restricted operational recovery endpoint for the same bounded worker. It requires the configured internal recovery secret and returns sanitized counts only. It exists for monitored staging/incident recovery and must not expose payment credentials or raw callback payloads.

Response convention:

```json
{ "error": "Message" }
```

or module-specific payload:

```json
{ "bookings": [] }
```

## Booking API

Status: implemented. API validation and DB/RLS hardening are applied; authenticated real-account role UAT remains tracked in `docs/TASK_BOARD.md`.

UI access note: `/bookings` navigation/page is limited to `SUPER_ADMIN`, `ADMIN`, and `OPERATION_MANAGER` while the owner confirms the full booking SOP.

### GET `/api/bookings`

Returns booking list visible to the current profile.

Query params:

| Param | Type | Notes |
|-------|------|-------|
| `branch_id` | uuid | Optional. Applies branch filter if supplied. |
| `status` | string | Optional. `PENDING`, `CONFIRMED`, `CANCELLED`, `COMPLETED`, `NO_SHOW`. |
| `from` | date | Optional `YYYY-MM-DD`; filters `scheduled_date >= from`. |
| `to` | date | Optional `YYYY-MM-DD`; filters `scheduled_date <= to`. |
| `limit` | number | Optional. Defaults 50, max 100. |

Invalid `status`, `from`, or `to` returns `400`.

Response:

```json
{
  "bookings": [
    {
      "id": "uuid",
      "booking_number": "BK-20260708-ABC123",
      "booking_type": "GENERAL",
      "status": "PENDING",
      "priority": "NORMAL",
      "title": "Example booking",
      "scheduled_date": "2026-07-08",
      "scheduled_time": "10:00:00",
      "branch": {
        "id": "uuid",
        "branch_code": "B001",
        "branch_name": "Branch name"
      }
    }
  ]
}
```

### POST `/api/bookings`

Creates a booking.

Required body:

| Field | Type |
|-------|------|
| `title` | string |
| `scheduled_date` | date string |

Optional body:

| Field | Type |
|-------|------|
| `branch_id` | uuid |
| `assigned_to` | uuid |
| `booking_number` | string |
| `booking_type` | `GENERAL`, `CUSTOMER`, `EVENT`, `MAINTENANCE`, `SALES_AGENT`, `DELIVERY`, `OTHER` |
| `status` | Optional. Only `PENDING` is accepted on create. Other statuses return `400`. |
| `priority` | `LOW`, `NORMAL`, `HIGH`, `URGENT` |
| `description` | string |
| `customer_name` | string |
| `customer_phone` | string |
| `customer_email` | string |
| `scheduled_time` | time string |
| `expected_pax` | number |
| `source` | string |
| `notes` | string |
| `metadata` | object |

Validation:

- `booking_type`, `status`, and `priority` reject invalid values with `400`.
- `scheduled_date` must be `YYYY-MM-DD`.
- `scheduled_time`, when supplied, must be `HH:MM` or `HH:MM:SS`.
- `expected_pax` must be a positive number when supplied.
- Duplicate custom `booking_number` returns `409`.

Response:

```json
{ "booking": { "id": "uuid", "booking_number": "BK-20260708-ABC123" } }
```

### GET `/api/bookings/[id]`

Returns one booking visible to the current profile.

Response:

```json
{ "booking": { "id": "uuid", "title": "Example booking" } }
```

### PATCH `/api/bookings/[id]`

Updates booking fields.

Allowed update fields:

- `branch_id`
- `assigned_to`
- `status`
- `priority`
- `title`
- `description`
- `customer_name`
- `customer_phone`
- `customer_email`
- `scheduled_date`
- `scheduled_time`
- `expected_pax`
- `notes`
- `metadata`

Status timestamps:

- New bookings start as `PENDING`.
- Status changes are manager-only.
- Allowed transitions: `PENDING -> CONFIRMED`, `PENDING -> CANCELLED`, `CONFIRMED -> COMPLETED`, `CONFIRMED -> CANCELLED`, `CONFIRMED -> NO_SHOW`.
- `CONFIRMED` sets `confirmed_at`.
- `CANCELLED` sets `cancelled_at`.
- `COMPLETED` sets `completed_at`.
- `NO_SHOW` uses `completed_at` as the closure timestamp until a dedicated `no_show_at` or event log exists.

Known hardening needed:

- Add automated API/RLS tests for cross-organization branch and assignee cases.

## HR Operations API

### GET `/api/hr/operations/am-leave-coverage`

Returns active AM leave requests that require OM operational cover before HR approval.

Allowed roles: `SUPER_ADMIN`, `ADMIN`, `HR`, `OPERATION_MANAGER`.

Response:

```json
{
  "requests": [
    {
      "id": "uuid",
      "request_number": "HR-20260710-ABC123",
      "requester_name": "Area Manager",
      "start_date": "2026-07-10",
      "end_date": "2026-07-11",
      "coverage_status": "PENDING_OM_REVIEW",
      "covered_by_name": null,
      "covered_at": null
    }
  ]
}
```

### PATCH `/api/hr/operations/am-leave-coverage`

Marks OM/Admin operational cover for one AM leave request. It updates `hr_service_requests.metadata.am_leave_cover` and keeps the HR request in `IN_REVIEW`.

Allowed roles: `SUPER_ADMIN`, `ADMIN`, `OPERATION_MANAGER`.

Body:

```json
{
  "request_id": "uuid",
  "reviewer_note": "OM cover kawasan sementara AM bercuti."
}
```

HR/Admin approval remains on `/api/hr/self-service/requests/[id]`; approving AM leave returns `400` until `covered_by` and `covered_at` are recorded.

## Sales Agent Payment API

Fiuu Agent Payment uses a dedicated Hosted Payment Page integration. Its merchant,
Verify Key, Secret Key and Application Code must belong to RKJ Distributor and
must never be reused from the Roti Kaya Junus POS merchant. The Return endpoint
only redirects the browser to status polling; only a verified server callback can
fulfil an order or subscription.

Status: M5 implemented for Sales Agent payments. Supports simulate, Billplz, iPay88 and optional Stripe Checkout.

Access note: Sales Agent portal routes check `canAccessSalesAgent()` before service-role reads/writes. Admin-only price group mutations remain limited to `SUPER_ADMIN`, `ADMIN`, and `OPERATION_MANAGER`; refund remains limited to `SUPER_ADMIN`, `ADMIN`, and `FINANCE`.

### POST `/api/sales-agent/payments`

Creates a payment record and payment session for a stock order or POS subscription.

Body:

| Field | Type | Notes |
|-------|------|-------|
| `purpose` | `STOCK_ORDER`, `POS_SUBSCRIPTION` | Required. |
| `reference_id` | uuid | Required. Order/subscription id. |
| `payment_method` | `FPX`, `CARD`, `DEBIT` | Required. Gateway support depends on provider. |

Response includes:

```json
{
  "payment": { "id": "uuid", "status": "PENDING" },
  "checkout": {
    "mode": "live",
    "provider": "stripe",
    "checkout_url": "https://checkout.stripe.com/...",
    "gateway_session_id": "cs_..."
  },
  "session": {
    "id": "uuid",
    "status_url": "https://app/api/sales-agent/payments/uuid/status",
    "cancel_url": "https://app/api/sales-agent/payments/uuid/cancel",
    "return_url": "https://app/sales-agent/payment-return?payment=uuid"
  }
}
```

### GET `/api/sales-agent/payments/[paymentId]/status`

Returns payment status and receipt when paid.

Response includes `status`, `lifecycle_status`, gateway/session metadata, refund/cancel timestamps, and `next_action` when checkout is still pending.

### POST `/api/sales-agent/payments/[paymentId]/cancel`

Cancels a pending payment session. The payment is stored as `FAILED` with `lifecycle_status = CANCELLED`. Agent owner or admin can cancel.

### POST `/api/sales-agent/payments/[paymentId]/refund`

Records a manual refund after a payment is `PAID`. Allowed roles: `SUPER_ADMIN`, `ADMIN`, `FINANCE`.

Body:

| Field | Type | Notes |
|-------|------|-------|
| `refund_ref` | string | Optional gateway/bank refund reference. |
| `reason` | string | Optional refund note. |

### POST `/api/sales-agent/payments/webhook`

Public signed webhook endpoint for Billplz, iPay88, custom gateway JSON/form callbacks, and Stripe signed events. Handled statuses:

- `PAID` / `checkout.session.completed`
- `FAILED`
- `CANCELLED` / `checkout.session.expired`
- `REFUNDED`

Generic gateway callbacks must provide `x-payment-signature` as HMAC-SHA256 of the raw request body using `SALES_AGENT_PAYMENT_WEBHOOK_SECRET`. The `sha256=<hex>` format is accepted. Unsigned generic callbacks are allowed only for explicit non-production simulation when `ALLOW_UNSIGNED_PAYMENT_WEBHOOKS=true`.

## API Route Inventory

| Area | Prefix | Purpose |
|------|--------|---------|
| Auth | `/api/auth` | Password and auth support. |
| Profile | `/api/profile`, `/api/me` | Current user profile, avatar, payroll, payslips. |
| Dashboard/System | `/api/system`, `/api/health` | Health and operational checks. |
| Branches | `/api/branches`, `/api/settings/branches` | Branch operations and settings. |
| POS | `/api/pos` | Products, stock, shift, payments, transactions, sync, reject stock. |
| Inventory | `/api/inventory` | Balances, stock items, receives, transfers, counts, write-offs, adjustments. |
| Production | `/api/production` | Factory calendar, orders, reports, routes, suggestions. |
| Fleet | `/api/fleet` | Drivers, vehicles, orders, dispatch, POD, route optimization. |
| Warehouse | `/api/warehouse` | Audits, summary, approvals. |
| Finance | `/api/finance` | Collections, bank-in, reconciliation, QR manual, daily report. |
| Payroll | `/api/payroll` | Rules, runs, approval, staff, payslip distribution, AI proposal. |
| HR | `/api/hr` | Companies, profiles, leave balances, self-service requests, OM cover for AM leave. |
| Roster/Shifts | `/api/roster`, `/api/shifts` | Plans, attendance and clock in/out. Each AM receives their own reminder for a granted branch, at most once per roster week and reminder date. |
| Maintenance | `/api/maintenance` | AM submissions require a branch grant. New reports go to the active Maintenance Manager when there is exactly one, or remain in the management queue for HQ. |
| Sales Agent | `/api/sales-agent` | Account, catalog, orders, payments, admin, receipts, subscriptions. |
| Reports | `/api/reports` | Overview, sales, inventory, fleet, products, staff, branches. |
| Approvals | `/api/approvals` | Approve/reject workflows. |
| Legal Entities | `/api/legal-entities` | Company records and document download. |
| Bookings | `/api/bookings` | API-only booking workflow. |

### GET `/api/fleet/gps/status`

Server-side Cartrack GPS bridge for transport monitoring. Requires login and is limited to HQ/operations/area manager roles. Credentials are read only from server env:

- `CARTRACK_API_BASE_URL`
- `CARTRACK_API_USERNAME`
- `CARTRACK_API_TOKEN`
- `CARTRACK_FLEETWEB_URL`

Response includes `configured`, `status`, `matched_count`, `unmatched_count`, `fleetweb_url`, and normalized `vehicles[]` with plate, location, speed, ignition, driver, timestamp and map URL when coordinates are available.

### Fleet Control Center

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/fleet/control-center` | Role-scoped KPI, live alerts, ETA, geofence coverage, active driver sessions and maintenance summary. Drivers only receive their assigned vehicles. |
| `POST` | `/api/fleet/gps/sync` | OM/admin telemetry ingestion, snapshot persistence and alert generation. |
| `PATCH` | `/api/fleet/alerts/:id` | Acknowledge or resolve a stored fleet alert with actor and timestamp audit. |
| `POST` | `/api/fleet/driver-session` | Start a driver shift after all safety checks pass. |
| `PATCH` | `/api/fleet/driver-session` | End an active driver shift with final odometer, location and notes. |

Default operational signals are GPS stale over 30 minutes, speed at or above 90 km/h, fuel at or below 20%, idle for at least 15 minutes across persisted readings, geofence entry/exit, and maintenance within 500 km or 14 days. These are coaching and exception-management signals; they do not automatically apply disciplinary action or complete a delivery.

## Error and Access Expectations

Preferred route-level status codes:

| Code | Meaning |
|------|---------|
| `400` | Bad request or validation error. |
| `401` | No authenticated user/profile. |
| `403` | Authenticated but not allowed. |
| `404` | Row not found or not visible. |
| `409` | Duplicate or conflict. |
| `500` | Unexpected server or DB error. |

# Malaysia business clock

Display times, date defaults and timestamp filters use `Asia/Kuala_Lumpur` independently
of browser or server timezone. Stored instants and Fiuu payloads stay unchanged.
`GET /api/pos/summary` uses the requested MYT date (MYT today by default) and
reads operational transactions within [MYT midnight, next MYT midnight), not
the legacy precomputed day totals. Date-only fields retain their original label.
AM/HQ rollups and new daily Finance reports read `read_myt_pos_rollups`. It
groups the original checkout by MYT day, excludes registered trials, scopes
the organization/branches, and counts only exact confirmed QR tender.
Existing saved Finance reports are labeled legacy unless they carry
`MYT_LEDGER_V1`; deployment does not backfill them or modify any POS ledger row.
Only an explicit Finance generation writes a report. Bank totals use the MYT
banked day and a valid original collection/branch link.

## Scoped OM kiosk dashboard

`/dashboard` uses the authenticated caller's `read_om_kiosk_dashboard` RPC
for active OM accounts with delegated AMs. The RPC derives the organization
and AM assignments from server-managed records, never from the browser.
Optional AM and branch filters must belong to that delegation. It returns
only bounded MYT POS rollups, QR review attempt counts, current kiosk stock
and current shift details. It does not expose payment credentials, payroll,
write actions or an export endpoint.

## System health audit

`GET /api/system/health` remains read-only and restricted to existing ADMIN
and SUPER_ADMIN sessions. Responses are not cached. The 15 operational checks
distinguish actions, missing evidence and external verification. A successful
database read is required for the Supabase connectivity check; migration
history is not obtained from the public Data API. Fiuu probes use the selected
QR mode and report configuration and worker evidence, not payment confirmation,
tablet activation, or settlement. Unknown counts remain null.
# AM branch command center

- `GET /api/maintenance` accepts optional `branch` and `report` UUIDs.
- `GET /api/approvals` accepts optional `branch` and `request` UUIDs alongside `status`.
- `read_am_qr_position()` returns active, blocking and HQ review counts per granted active branch for an authenticated AM.

# Management dashboard reads

- `read_management_qr_position()` returns aggregate QR counts for active HQ profiles within their tenant. AM reads continue to require branch grants. The existing AM RPC name remains available.
- Reports and approvals accept a validated dashboard return URL containing the HQ area, branch and period filters.
# Pusat Kawalan operasi dan susulan kelulusan

- `GET /api/operations/live` memberikan masa semakan dan keadaan syif POS, anggota syif, rekod sementara dan kedudukan QR yang tersedia. Skop dikenakan semula di pelayan. Nilai `null` membezakan data yang belum dapat disahkan daripada nilai sifar.
- `GET /api/approvals?status=PENDING&branch=<uuid>&area=<name>&request=<uuid>` memberikan senarai kelulusan, bukti angka yang tersedia, jejak semakan dan penanda `mine`. Penapis pilihan tidak mengubah skop akses.
- `POST /api/approvals/<uuid>/review` menerima `eventId`, `action`, `note` dan `recipient` untuk eskalasi. Tindakan disokong ialah `REVIEW`, `REQUEST_INFO`, `REPLY` dan `ESCALATE`. Jejak dan notifikasi direkod dalam transaksi yang sama. Gunakan `eventId` yang sama ketika mencuba semula permintaan yang sama.
- Permintaan maklumat menghentikan keputusan sementara sehingga pemohon menjawab. Eskalasi menyerahkan rekod kepada penerima HQ yang dipilih. Keputusan kewangan menggunakan proses kelulusan sedia ada.

## Kes perbezaan operasi

- `GET /api/operations/cases` menyenaraikan kes dalam skop. Gunakan `case` untuk jejak keputusan, atau `kind` dan `ref` untuk mencari sumber QR, tunai atau stok. `branch` mengecilkan skop dan `before` menyambung halaman.
- `POST /api/operations/cases` menerima tindakan OPEN dengan sumber, sebab dan tarikh akhir pilihan. Tindakan susulan menerima ID kes, ID peristiwa, revisi, sebab dan penerima apabila diminta. Konflik revisi mengembalikan 409. Sumber kewangan hanya dibaca.
- `GET /api/cron/operations-overdue` menggunakan pengesahan penjadual Vercel. `dry_run=1` mengembalikan kiraan tanpa menghantar. Peringatan dibezakan mengikut rekod, penerima dan peringkat.
