# RKJ One QA Checklist

For Fiuu VT receipt presentation, verify overlapping auto and manual confirmation, reconnect, a late callback and a replacement cart. Confirm that one recorded receipt is shown and a second SALE remains blocked while the original terminal cleanup is outstanding. Verify that failure to store recovery state keeps the existing wait path.

Last updated: 2026-12-14

Use this checklist for QA AI, Code Reviewer AI, and human review before merge/deploy.

- Pemantauan AM: verify tablet filters, both AMs in a shared region, one sales
  total per physical branch, cross-scope read and write denial, one booking
  and notice on assignment retry, and continued Distributor navigation.

- Live recurrence prevention: lose the online CASH response and replay the same
  checkout after stock/price/SOP changes and shift closure. Require one sale,
  one stock deduction and the original receipt; conflicting actor/device,
  enrollment, items, tender and contact must fail. A new customer cart remains
  a separate checkout. Binding-insert failure must roll back sale and stock.
- Execute delayed PaymentDialog handlers against a replaced customer, branch,
  shift, quantity and price; preserve the current cart/dialog and recorded
  receipt tender. Same-tick submissions must share the synchronous guard, and
  a failed request must permit a subsequent retry.
  Lose an online CASH response, reload and go offline: the same cart must not
  receive a random offline ID, including after cashier/items/tender changes.
  Fail marker persistence before submission, preserve other cart markers, and
  do not report a committed receipt as failed if marker cleanup is unavailable.
  Also reject CASH-to-QR/MIXED replacement on the same unresolved cart. Persist
  QR creation identity before POST, lose the response, reload and require the
  original key. Do not retire it after session-only handoff. Known active QR
  must block same-cart offline CASH, while a different customer cart is allowed.
  A delayed newly created intent after cart replacement is recovery-only and
  cannot launch native SALE from the stale response.
  Verify shared shift-first creation guards are first in the live trigger order,
  preserve every pre-existing trigger, and reject unsupported snapshot isolation
  for fresh creation while retaining exact replay. Exercise both committed
  tender orders, manual/automatic QR, no-charge and distinct-cart exceptions.
  Local causal-order/catalog tests do not substitute for a two-session lock-wait
  test; record separately whether native PostgreSQL was available.
- Reject old/missing fresh VT SALE protocol and unavailable/stale APK telemetry
  before creating an intent or launch lease. Preserve exact original replay
  and STATUS/VOID/PATCH/callback recovery. Refresh native telemetry on focus,
  reconnect and every five minutes. Do not claim these are signed attestations.
- Seed aged unreleased PENDING with absent callbacks: worker/HQ must expose it,
  deduplicate alerts and preserve all financial/stock/attempt rows. Defer live
  leases and recent exact successes, exercise all 36 branches and bounded
  overflow, role/organization scope, unavailable-inspection 503 and no-charge
  ambiguity. Never convert timeout into a terminal financial outcome.
- Test VOID/refund and direct daily refresh with UTC callers across MYT
  midnight: exact raw totals, one reversal, stock restoration, fault rollback
  and restored caller timezone. Deploy only the three reviewed routine
  configurations with strict source/owner/ACL baselines and no historical DML.

- Sale timezone: run the snapshot/ordinary PostgreSQL tests with a UTC caller
  and a MYT 00:05 ledger row. Verify MYT totals, restored caller timezone and
  unchanged body/owner/security/ACL metadata. Require both exact function
  prerequisites before migration `20261214013000`; missing Staging prerequisites
  must abort. Verify the exact migration source and two function configurations
  after deployment without generating a live sale.
- Historical recovery: authenticated Fiuu evidence must match original order,
  merchant, gross MYR amount, provider reference and paid time. Recheck callbacks,
  original closure/actor, duplicate baskets/references/tenders and stock before
  each official resolver. Verify one sale/receipt, original prices and tenders,
  exact stock movements, reviewer audit and raw/operational daily totals afterwards.
  Exact authenticated final Failed evidence must bind order, merchant, gross MYR,
  reference and lifecycle, without conflicting success or financial links. Final
  Failed under the official Fiuu final-status contract may support no-charge
  resolution. Error 99 alone, absence, timeout or unrelated lookup errors do not.
- Foreign review: require an independently audited report and current UTC payment
  fingerprint. Preserve the original foreign event; never relabel it to bypass
  eligibility. Positive posting must retain captured prices, one receipt and
  exact stock deductions. Original closed-shift QR/sales totals increase by the
  captured amount and count by one; all other closure fields remain unchanged.
  Negative related-order review must reject any own success/active lease/link,
  retain the different order's provenance and create no sale, stock or shift change.
- Latest verified reconciliation checkpoint: 102 original PAID/RM932.00, 941
  original no-charge and 153 original unresolved; three new no-charge and one
  natural PAID/RM7.00 are separate. Trial RM3.50 retains both markers and operational
  exclusion. Four count-attribution postings/RM44.50 independently verified:
  seven original-price item rows, 22 exact sale movements, full evidence prefix
  and nine raw/operational daily rows. Check paired bread reclassification nets
  to zero, original count/capture immutable and no receipt/stock is fabricated.
  Remaining positive holds: 12 stock + five nearby baskets. Support request
  for 136 absent orders was sent; no response or search absence is no-charge proof.
- Legacy approved-count attribution: run the actual PostgreSQL 46-case suite,
  including grouped positive/negative sibling items, request/actor/time provenance,
  shared capacity in both directions, old modern-resolver integration, source
  drift, receipt-time faults and complete rollback. Require the exact sixteen
  metadata prerequisites and source SHA before DDL. Production DDL and financial
  rollback rehearsals passed before one original-price recovery/RM6.50; independent
  postverification found one receipt, two items, six SALE movements, two matching
  credits, allocated net zero, source/batches unchanged and raw/operational daily
  metrics correct. Missing modern capture alone does not invalidate proven legacy
  approval provenance, but a broken modern record must never fall back to legacy.
- Nearby duplicate review: first-count variances must be grouped across all batch
  lines. All five reviewed bread variances were nonnegative. Different cart IDs,
  callback fingerprints and provider references establish separate payment attempts,
  not separate goods. Retain review pending actual goods or replacement linkage.

- OMEGA: execute SQL tests for captured mixed tender after price edits,
  malformed evidence, rollback/idempotency, shared ingredients/missing balances,
  recipe concurrency, ledger grants and definer writes. Rehearse exact migrations
  in Staging; verify both cron jobs and scoped deduplicated HQ notifications.
  Current evidence/limits: `OMEGA_RELEASE_2026-12-13.md`.

- System health: verify 15 checks in Preview, no admin DB use for a denied
  session, and sanitized/no-store errors. Check partial and unavailable DB reads,
  unknown migration evidence, and stale-refresh indication. For live VT do not
  require OPA tables or interpret a heartbeat as payment success. Use only
  read-only evidence or synthetic fixtures; do not initiate a QR/payment.

- With a prior Fiuu VT QR and a different cart, QR creation stays blocked.
  Check the recovery action uses the original reference, does not submit a
  new SALE or clear the new cart, and is unavailable for mismatched device,
  cashier/shift or mixed tenders. A timer expiry remains an unresolved status.
- For an expired QR intent with no launch record, cover the manual original
  check after callback grace: zero provider operations, one audited HQ review,
  no receipt, and an unchanged next cart. Fresh intents, any attempt record,
  active native work or new provider evidence must not take this path.
- A recorded Fiuu VT SALE/STATUS offline error (`-100`) must preserve the
  payment and pause automatic STATUS, including after refresh. Test one
  deliberate STATUS after reconnection, duplicate callbacks and late payment
  confirmation; the offline pause must not allocate a SALE or clear a cart.

## Menu Pelbagai

- For Pelbagai → Roti Kaya (Kosong), run the disposable PostgreSQL fixture
  `supabase/tests/roti_kaya_kosong_local.mjs`. Confirm RM2 uses 1 loaf piece
  and 1 Plastic S; RM5 uses 3 pieces and 1 Plastic M per set; RM35 uses
  20 pieces and no plastic, only with the verified factory pack conversion.
  Replaying the same sale must not add a receipt or deduction, and combining
  variants must check their total shared stock. Verify production activation
  by reading the catalog; do not make a production payment.

## Laporan operasi POS

- For the delegated OM dashboard, run `supabase/tests/om_kiosk_dashboard_local.mjs`.
  Check that AM lists sharing a branch do not double count sales, branch and AM
  IDs from outside the assigned scope are denied by the RPC, and another OM
  or AM cannot read the delegated panel. Zero stock and missing balances
  must remain distinct. Verify live with a real OM session and no test sale.

- Read an open branch and an existing closed shift. Cross-check stock
  units/freshness, MYT staff times, persisted close amounts and separate
  menu units, stock deductions, and late confirmations. Check denied
  cross-branch access, missing data and duplicate callbacks. Do not close
  a real shift or create a payment to verify the read paths.

- Compare Owner/Admin totals against the sum of the authorized branch,
  MYT day, cashier-in-shift and transaction views. Advance a page and ensure
  global totals do not change. Test CSV with exactly the same filters.
- Check withdrawn/unassigned branches, a branch with no AM, a shared branch
  counted once, an overnight shift, a shared cashier station, repeated QR
  attempts, a late acknowledgement, a refund/VOID and a marked trial.
- Check that recorded cash, opening float, expected/count/variance and
  bank-in or settlement status are shown separately. A blank counted cash
  must not be replaced by expected cash. No transaction or settlement edits
  are needed for production read-only smoke checks.

## AM operations matrix

- [x] Staff name staging rehearsal: a rejected profile write rolls back the
  name-only HR change; an unconfirmed replacement and an out-of-scope AM
  are denied. A confirmed correction retains Auth and historical shift
  identity; repeat save adds no duplicate audit. Run the rollback-only
  fixture in `supabase/tests/staff_verified_display_name.sql`.
- [ ] Before live release record the recovery point; validate displayed name
  through the staff member's own tablet session without opening a test shift.

- [x] Staff placement: staging rollback rehearsal verified AM destination
  denial, rollback after a forced profile-write failure, active shift and
  unreleased payment protection, a single audit event on retry, and branch
  access at the destination without bypassing its published-roster gate.
  Fixtures in `supabase/tests/staff_branch_placement.sql` are synthetic.
- [ ] After production release verify a confirmed transfer using the actual
  cashier account on the destination's official tablet. Do not open/close a
  shift or generate a QR merely to verify placement.

- Use disposable SQL fixtures for AM stock, transfers, roster and operational
  reports. Validate withdrawn and cross-tenant grants, overnight MYT cutoffs,
  intervening stock movement, transfer replay, and receipt/QR separation.
- Validate staff self-start on a registered device using the actual staff
  identity, denial for a mismatched device/branch, no stale approval replay
  and continued offline cash-only behavior. Do not create production sales
  or real staff UAT solely to validate a release.
- For the opt-in staff opening gate, run the disposable PostgreSQL fixture
  `am_verified_pos_local.mjs --staff-opening-schedule-only` (module path is
  the first argument). Check activation without a roster or tablet, rejection
  of inactive branches, denial for a draft, authorized HQ publication and retry,
  existing tablet authorization, same-day flexibility, overnight cutoff,
  auditable replacements, existing-shift retry/join, and per-branch rollback.
  Never test by opening or closing a real shift.
- Follow-up checks: replay one external receipt and one adjustment, retry a
  partial receipt with the same key, reject stale receipt versions, require
  the other end to accept a reversal, verify a missing capture cannot approve,
  reject staff schedule overlap across midnight, and apply the same branch
  scope to closure/discrepancy report exports.
- In Inventori Kawasan → Detail Lokasi → Pindah, select one kiosk. The source
  stays fixed and the existing kiosk-transfer directory supplies valid
  destinations, excluding the source branch. Check empty and failed
  destination responses separately. Cross-area receipt remains a destination
  action, not an additional source or stock-access grant.
- Stok masuk manual must stay separate from receipt on a transfer document.
  Outgoing transfers do not count as incoming. In the pickup planner, legacy
  aggregate bread with no batch remains blocked and points to physical
  production-date reconciliation, not a second manual receipt.
- In Semak Kiraan, compare the recorded system balance, physical count,
  variance and live balance before the decision buttons. Check zero separately
  from missing evidence, multi-date counts, and activity after capture.
  Check PCS with bags and loose pieces for bread, and grams with full
  containers and remaining kg for Kaya/Butter, including negative variances.
  On the AM iPad, view an existing pending count only; do not submit a decision.

## POS closure with detached VT review

- In a disposable database run `supabase/tests/pos_qr_review_shift_close_local.sql` with the 20261126183000 migration substituted at `-- MIGRATION UNCHANGED`. Verify mixed manual QR registration/replay, unchanged counted cash, active VT blocking, rejection of mismatched/trial evidence and exactly one late evidence audit with no rebooking. The fixture stubs existing sale and close endpoints.
- Staff need not close a live shift or create a test charge solely to validate rollout. When an ordinary shift is closed, verify actual cash, QR confirmed at close and remaining QR separately; the open successor shift must remain unaffected by reconciliation.

- [ ] After a verified QR receipt, the exact initiating cart clears. A late or replayed response must preserve a different cart with the same items and total. Reopen POS, then disconnect and reconnect with a new draft; do not create a second charge for an already-paid cart.

- Run `supabase/tests/fiuu_vt_shift_close.sql` inside a rolled-back local transaction with both 20261125 migrations. Verify default-off, active QR rollback (including staff and cash), 11 unresolved attempts, successor shift, background timeout after closure, and exact-once late posting.
- On BR001, match actual counted cash and actual work-end timestamp before closing. Confirm no active checkout or unsynced cash sale. Check summary displays outstanding QR separately and open the next shift with the actual operator.
- Verify a late confirmation with documented provider evidence on the original shift, then replay. Check one receipt, one stock deduction, no movement of successor-shift totals, and unchanged original cash/end time snapshot.
- Ship the two migrations first with no rollout rows; verify backup and deploy the compatible web build before any branch opt-in. Do not enlarge the pilot or mark provider records resolved from local simulation. Disable future opt-in on rollback; keep the late-posting and evidence recovery paths for shifts already closed.

## General Code Review

- [ ] Scope matches owner request.
- [ ] No unrelated UI/code changes.
- [ ] No secrets or personal credentials committed.
- [ ] TypeScript passes.
- [ ] ESLint passes for changed files.
- [ ] `npm run build` passes for production-impacting changes.
- [ ] `npm run verify:workflow` passes after HR/OM/booking/Sales Agent workflow changes.
- [ ] `npm run verify:performance` passes after dashboard/workflow performance changes.
- [ ] `npm run perf:budget` passes before/after deployment when route latency is changed.
- [ ] Existing module patterns are followed.
- [ ] Errors are returned with appropriate status codes.
- [ ] Empty/loading/error states are handled if UI changed.

## API Review

- [ ] Route calls `getCurrentProfile()` or otherwise has explicit auth design.
- [ ] Role access is checked before writes.
- [ ] Organization boundary is validated.
- [ ] Branch/region scope is validated.
- [ ] Foreign keys supplied by client belong to the same organization.
- [ ] Enum values are rejected with `400` instead of silently changed.
- [ ] Date/time/number inputs are validated before DB write.
- [ ] Duplicate conflicts return `409` where appropriate.
- [ ] Response shape is documented in `docs/API_SPEC.md`.

## Supabase/RLS Review

- [ ] New table has `organization_id` unless there is a documented reason.
- [ ] New table has RLS enabled.
- [ ] Policies cover select/insert/update/delete as needed.
- [ ] RLS is not broader than API authorization.
- [ ] Branch access uses `public.has_branch_access()` or stronger validation.
- [ ] Service role use is justified and server-only.
- [ ] New indexes support common filters.
- [ ] `updated_at` trigger exists where needed.

## Frontend Review

- [ ] Layout matches existing RKJ One operational design.
- [ ] No decorative landing-page UI for internal tools.
- [ ] Mobile viewport is usable.
- [ ] Text does not overflow buttons/cards.
- [ ] Buttons use clear action labels/icons.
- [ ] Mutations show success/error feedback.
- [ ] Client API calls handle auth redirects and JSON errors.
- [x] Approval Center bypasses stale browser data and refreshes pending requests created or resolved on another device.
- [ ] For two active AMs sharing a branch, confirm one decision per approval and one roster reminder per AM per day. Confirm a branch without a grant is denied in both workflows and in maintenance submissions.
- [x] POS shift approval activates only the matching pending member within the same organization and branch.
- [ ] Keep the cashier on Jualan while HQ approves the same pending PIC on a separate session. Both Jualan and Ringkasan must reflect the same approval without reopening the app; a different cashier or shift must still be blocked. Repeat after temporary connectivity loss.

## HRMIS 3-Company Review

- [ ] RKJ, RKJ_DIST and RKJ_MFG are clearly separated in HR dashboard.
- [ ] Staff self-service shows the correct legal employer.
- [ ] Staff can only see their own HR requests, leave, attendance and payroll.
- [ ] HR/Admin actions are scoped to the selected legal entity unless user is group-wide.
- [ ] Leave request cannot exceed available balance unless leave type is unpaid.
- [ ] Staff can cancel only submitted/in-review requests.
- [ ] AM emergency POS requires an approved shift schedule first.
- [ ] OM fallback for AM leave is documented and does not grant sensitive admin permissions.
- [ ] AM leave approval is blocked until OM cover is recorded.
- [ ] OM can mark AM leave coverage but cannot approve/reject HR requests.
- [ ] HR/Admin can approve/reject HR requests only within their legal entity scope unless group-wide.
- [ ] Payroll, leave and documents do not mix records across legal entities.

## Settings & HR Responsibility Review

- [x] `Staf HR` is described as real staff records, placement, payroll/basic HR and portal account setup.
- [x] `Login & Role` is described as Admin HQ control for system login, role and dashboard AI.
- [x] `Staf HR` shows RKJ, RKJ Distributor and RKJ Manufacturing company groups for HQ/Admin views.
- [x] Staff without branch assignment appears under `Staf syarikat / HQ` for its legal entity.
- [x] Area Manager sees staff workflow only and cannot use the separate Users panel.
- [x] `/api/settings/users` list/create/edit/delete is Admin HQ only.
- [x] Area Manager staff creation remains through `/api/settings/staff` and keeps branch/sales-staff restrictions.
- [x] HR dashboard separates management/HR actions from staff self-service actions.
- [x] `npm run verify:workflow` guards the Settings/HR responsibility boundary.

## Fiuu OPA primary / cloudECR + VT+ fallback BR001 evidence — 2026-10-26

- [x] Phone Link identifies the connected BR001 tablet as Samsung `SM-X406B` running Android 16.
- [x] Google Play account `rkjdistributor20@gmail.com` registers Samsung `SM-X406B` and HONOR `ELN2-L29`/HONOR Pad X9a; the HONOR is not `NDL2-L09`/X8b.
- [x] Standard Fiuu VT availability was rechecked; the earlier incompatibility result is superseded because the official app is now installed on the BR001 Samsung and reaches its provider flow.
- [x] Fiuu VT+ availability was checked and is offered to all devices registered on the account.
- [x] The earlier Android 10/X8b support diagnosis is recorded as a non-matching device profile, without attributing fault; future troubleshooting uses the verified inventory.
- [x] The evidence review made no Production database, environment, deployment, merchant-portal or outlet change.
- [x] OPA dynamic creation fails closed unless payment mode is `fiuu` and the explicit branch allowlist contains the hard-locked pilot `BR001`; wildcards, malformed entries and BR002-BR036 are rejected.
- [x] A verified signed OPA success is persisted as sanitized `REPORTED` evidence before receipt/stock fulfilment, and duplicate callbacks retry idempotently after a transient fulfilment failure.
- [x] The webhook and both service-role OPA RPCs independently require the actual branch, shift and stored sale payload to identify `BR001`.
- [x] Authenticated status polling retries a stranded OPA `REPORTED` fulfilment without submitting another provider charge.
- [x] OPA fulfilment locks products and compares the active catalogue with the stored pricing snapshot before creating a receipt or stock movement.
- [ ] Provider-issued BR001 OPA Application Code, Secret Key, Store ID and Terminal ID are configured only in the intended non-Production server environment.
- [ ] The Fiuu notification URL points to the exact Preview/staging webhook host and a signed sandbox callback passes end-to-end.
- [ ] BR001 OPA UAT proves one payment, one sale, one receipt, one stock movement and one shift-total increment, followed by Finance settlement reconciliation.
- [ ] Fiuu provisions or identifies the BR001 cloudECR POS account and VT+ account and supplies credentials through an approved secure channel.
- [ ] BR001 VT+ is activated, cloudECR-enabled and bound; `GET /api/terminals` confirms the expected terminal and connected state.
- [ ] Fiuu confirms the 36-submerchant mapping and whether credentials, Secret Key, POS account, MID/TID and settlement are shared or isolated per sub-merchant.
- [ ] BR001 validates token login/refresh, request and response HMAC, unique references, exact amount/currency/device matching and rejection of invalid signatures.
- [x] Local code requires exact POS ID, Device ID and Terminal SN; `getLast` uses a unique query reference plus the original SALE reference in signed metadata.
- [x] Local code uses a 180-second database claim/lease—longer than the server request window—to permit at most one `getLast` call per payment across concurrent tabs and stores signed success as `REPORTED` before receipt/stock fulfilment.
- [x] Local code permits only one unresolved SALE for the exact cloudECR POS ID, Device ID and Terminal SN across RKJ tablets, stores the exact HMAC-verified payload, and preserves a server-side pricing snapshot.
- [x] The BR001 native bridge recognizes the documented VT `errorCode`/`errorMsg` callback separately from a transaction result, preserves the pending attempt, and cannot create a receipt or stock movement from that error callback.
- [x] A controlled physical BR001 Fiuu VT payment for RM3.50 reached `PAID`/`COMPLETED` in Preview/staging and matched a Fiuu payment-success email.
- [x] The successful BR001 payment created exactly one receipt, four expected stock-deduction rows and four stock-movement rows, incremented the active shift QR total and left no unresolved `PENDING` or `REPORTED` attempt.
- [x] The physical BR001 receipt printed successfully after payment confirmation.
- [x] A second controlled physical BR001 Fiuu VT payment for RM2.50 reached `PAID`/`COMPLETED`, recorded provider SALE/status evidence and matched a fresh Fiuu payment-success email.
- [x] The repeat RM2.50 payment created exactly one receipt, three expected stock-deduction rows and three stock-movement rows; the active shift read RM11.00 QR across six transactions, with no duplicate provider reference and no unresolved `PENDING` or `REPORTED` attempt.
- [x] The repeat RM2.50 customer receipt printed successfully through the paired 58 mm Bluetooth printer.
- [x] Production remains in `manual` mode and BR002-BR036 remain inactive after the successful BR001 transaction.
- [x] The 2026-11-04 result is classified as VT App-to-App operational evidence, not a signed OPA callback or settlement evidence.
- [x] Forward-only migration `20261104120000_fix_fiuu_opa_json_precedence.sql` repairs all five linked-staging OPA JSON precedence errors without creating or activating rollout data.
- [x] Linked staging error-level database lint is clean, migration history matches through `20261104120000`, and a fresh dry-run reports no pending migration.
- [x] The repaired package passes 284/284 tests, TypeScript, ESLint and the 163-page production build.
- [ ] The updated BR001 UAT APK proves on the physical Samsung that an official VT error callback returns to RKJ One, shows a bounded recovery state and permits a deliberate new attempt only after the server reconciliation window.
- [ ] BR001 proves that successful Fiuu `getLast` returns the original SALE reference in signed metadata; absent metadata must remain fail-closed and be escalated to Fiuu.
- [ ] BR001 validates uncertain-result recovery through `getLast`: each inquiry uses a new query reference, signed metadata contains the original SALE reference, and network/duplicate recovery creates no duplicate sale, receipt or stock movement.
- [ ] Finance matches the 2026-11-04 RM3.50 BR001 VT payment across the provider transaction, RKJ receipt, stock records, shift aggregate, a new Fiuu settlement report and the corresponding bank credit.
- [ ] Finance matches the repeat 2026-11-04 RM2.50 BR001 VT payment across the provider transaction, RKJ receipt, stock records, shift aggregate, a new Fiuu settlement report and the corresponding bank credit.
- [ ] Owner gives fresh confirmation immediately before any Production migration, credential, environment or deployment change.
- [ ] The ordered nine-migration Fiuu chain is applied to Production only after a current recovery point, rollback owner, maintenance window, complete BR001 evidence and per-branch rollout prerequisites are recorded.

## Fiuu VT cashier-release resilience — 2026-11-24

- [x] Automated tests cover pre-launch cancellation, active-pending release, expired-payment release, bounded late STATUS success, missing STATUS retry and STATUS/VOID arbitration.
- [x] The server retry lease waits at least 25 seconds, reuses the existing attempt and never submits a second SALE.
- [x] Native callbacks are stored by payment attempt across activity recreation/app restart; a later attempt cannot overwrite an older callback.
- [x] A durable `REPORTED` success can be fulfilled exactly once by the protected recovery worker without the cashier screen remaining open.
- [x] A durable native callback stranded in `RECEIVED` is recovered against its original payment; invalid evidence, transaction-ID collision and post-release success are quarantined for HQ instead of being attached to the next order.
- [x] Worker heartbeat fails closed for malformed callback rows, callback recovery RPC failures and released-payment quarantine failures or unknown outcomes.
- [x] RKJ One Staff `1.8.7` / code `25` AAB metadata, SHA-256 and upload certificate are verified; code `24` and unreported/non-official hosts cannot use cashier release.
- [x] The default VT customer payment window is 180 seconds in code and deployment documentation.
- [ ] Install the exact Play-delivered `1.8.7` build on the enrolled BR001 tablet and prove that the cashier can cancel before handoff, release an active unpaid attempt, and release an expired attempt while preserving the cart.
- [ ] Prove on the physical tablet that a late successful callback wins over cancellation and creates exactly one receipt, stock movement and shift total.
- [ ] Prove app-kill/reopen and offline/online recovery without a duplicate SALE or a permanently blocked counter.
- [x] Simulate Fiuu VT creation committed before loss of network response or a 502: retry by the original request key, return the original PENDING payment and do not insert another.
- [x] Verify pre-checkout draft recovery with the same cart ID, current catalog, device enrollment, staff and shift; verify retired checkout and same-product new draft remain distinct (unit tests).
- [ ] On BR001 use Farah's valid session: record the loaded POS Web build and Android version, test a draft with Wi-Fi and mobile data off for 10 seconds, then reconnect without taking payment.
- [ ] Show the new RM3.50 Kaya Butter QR before the tablet goes offline; payer stays online. Reconnect and verify one paid order, receipt and stock deduction set, QR totals and automatic cart clearance.
- [ ] Reopen the app after the paid order, then put the same product in a new unpaid draft. Reconnect and reopen; verify the draft remains and neither sale nor receipt is repeated.
- [ ] Verify the paired 58 mm printer still prints once and that QR-only payment never opens the cash drawer.
- [ ] Record Production runtime logs, migration target, backup and rollback evidence before opening the BR001 cashier-release gate.

## Deployment Review

- [ ] Migration applied to Supabase if schema changed.
- [ ] A current Production recovery point is confirmed before any Production migration.
- [ ] Production and staging project references are independently verified before linking or pushing migrations.
- [ ] Readiness dashboard reports at least one approved active ADMIN and zero active non-admin profiles without legal-entity scope.
- [ ] Every active real-user profile has an Auth user and completes role-based first-login UAT.
- [ ] Fiuu remains static/manual in Production and outside the explicit BR001 pilot until OPA signed-callback UAT, idempotency and settlement reconciliation pass.
- [ ] Fiuu POS reload, duplicate-create, QR expiry, late callback, callback replay and shift-close grace cases pass against the staging OPA application.
- [ ] The standard Fiuu VT path remains limited to the compatible, enrolled BR001 Samsung until its physical payment, receipt, stock and settlement gates pass; do not promote it to BR002-BR036.
- [ ] BR001 cloudECR/VT+ passes activation/binding, sale, signed final response, failure, timeout/Get Last, pending inquiry, app-kill/reopen and mixed-payment tests.
- [ ] A valid signed OPA success first commits `REPORTED` evidence and then invokes one atomic receipt/stock fulfilment; pending, invalid-signature, mismatched or ambiguous results create no sale.
- [ ] Dynamic and static/manual mixed payment reject cash over-tender; the exact cash and QR split reconciles to sale total and expected drawer cash.
- [ ] BR002-BR036 continue to display their mapped static QR throughout the BR001-only OPA or cloudECR/VT+ pilot.
- [ ] The managed-device policy installs only the official Fiuu VT+ listing and permits the approved RKJ One ↔ VT+ flow without sideloading, extra apps or unrestricted Settings.
- [ ] Inactive profiles are denied by application session loading and all RLS identity helpers before their Auth token naturally expires.
- [ ] An HQ user cannot use a branch UUID belonging to another organization through Data API or any SECURITY DEFINER RPC.
- [ ] Authenticated branch users can read scoped POS financial rows but cannot directly insert, update or delete transaction, item, payment or receipt rows.
- [ ] Android 1.7.0 is installed from the exact Internal Testing bundle and passes printer, auto-print, drawer and BR001 Fiuu VT tests; QR-only never opens the drawer.
- [ ] Vercel production deployment is Ready.
- [ ] Production alias points to expected deployment.
- [ ] Vercel error logs checked for the last hour.
- [ ] Smoke test performed for changed flow.
- [ ] Rollback path is known.

## Dashboard Performance Review

- [x] AM dashboard does not fetch kiosk overview twice on the same request.
- [x] POS overview only loads active/visible branch rows unless an all-branch view is explicitly requested.
- [x] Fleet overview uses count queries for delivery status and bounded latest vehicle status logs.
- [x] Workflow SOP panel renders only the first four priority steps and summarizes the rest.
- [x] `npm run verify:performance` guards the lightweight workflow/dashboard path.
- [x] Dashboard branch scope can use `get_dashboard_snapshot` RPC with code fallback.
- [x] Fleet master vehicle rows use a short 60-second per-organization cache while live status/count queries stay realtime.
- [x] Dashboard performance migration adds delivery/fleet/finance/approval/POS shift composite indexes.
- [x] `dashboard_daily_rollups` materialized view is direct-access restricted for anon/authenticated users.
- [x] Dashboard route has a `loading.tsx` fast shell for slow data waits.
- [x] `npm run perf:budget` monitors production login, health, dashboard auth gate, booking API and Sales Agent auth gate latency.
- [x] Web Vitals monitoring records sampled authenticated user metrics through RLS-protected `performance_web_vitals`.
- [x] Non-owner dashboard streams governance/POS/fleet panels after KPI shell.
- [x] Owner dashboard streams governance/POS/fleet/HR panels after hero, KPI, delegation and company shell.
- [x] HQ Distributor avoids bulk initial loading: stock balances and audits load only when their tabs are opened.
- [x] HQ Distributor summary API uses parallel reads and short private cache.
- [x] HQ factory order history is bounded to recent rows by default.
- [x] Active branch and vehicle master rows use short per-organization cache while operational counts remain live.
- [x] Master-data APIs used by POS/inventory have bounded result limits and short private browser cache.
- [x] Reports dashboard loads overview/sales first and defers branch/product/staff/inventory/fleet reports until the tab is opened.
- [x] Finance dashboard loads cash-control core first and defers QR manual, reconciliation and reports tab data until needed.
- [x] Fleet dashboard defers status logs and create-order reference data until the status tab/dialog is opened.
- [x] Finance and Reports list APIs use bounded limits plus short private cache headers for repeat user reads.

## M6 Release QA Notes

- [x] `npm run lint -- --quiet` passed.
- [x] `npm run build` passed locally.
- [x] `npm audit --omit=dev --audit-level=moderate` reported 0 vulnerabilities.
- [x] Secret scan found no committed real secrets.
- [x] Supabase migrations `harden_auth_role_and_booking_scope`, `m5_payment_lifecycle`, and `production_rls_advisor_fixes` applied and verified.
- [x] Supabase advisor error-level check returns no issues after RLS/view/function fixes.
- [x] Latest Vercel production deployment is Ready.
- [x] Production smoke tests passed 12/12 for `/login`, booking redirect/API auth, HR OM coverage auth, Sales Agent catalog/price-group auth, payment API auth, bad-signature webhook rejection, and `/api/health`.
- [ ] Run signed live-provider callback UAT with the selected payment provider before opening live customer payment volume.
- [ ] Run the `docs/POS_BLUETOOTH_PRINTER.md` acceptance test on a physical POS-5890U-L before promoting Android 1.6.

## RKJ One Staff operational release — 26 November 2026

- [x] Play Console: Android 1.8.7 (versionCode 25) published to Production, rollout 100%; existing AAB identity and signature preserved.
- [x] Existing BR001 evidence: separate sale after cashier release, provider-confirmed online payment, receipt and stock posted once, and draft preserved after a disconnect with no active payment.
- [ ] Physical reconnect during an active payment was not verified. The delayed/repeated callback result is a local simulation, not provider certification. No further paid UAT is requested for this release.
- [ ] Confirm current Fiuu terminal/merchant and receiving account before allowing new automatic VT sales outside the verified per-pilot list. Keep established recovery and Finance review available.

## Booking API QA Notes

Current review findings to fix before UI/external integration:

- [x] RLS update policy must not allow all branch-access users to update bookings.
- [x] Booking navigation/page access is limited to Admin/OM while SOP is pending.
- [x] API rejects cross-organization `branch_id` before write.
- [x] API validates `assigned_to` against same organization and active profile.
- [x] Invalid `status`, `priority`, date, time, metadata and pax return explicit `400`.
- [x] Creating `COMPLETED`, `CANCELLED`, `CONFIRMED`, or `NO_SHOW` bookings returns `400`; create starts as `PENDING`.
- [x] Duplicate custom `booking_number` returns `409 Conflict`.
- [x] Anonymous `/api/bookings` returns JSON `401`.

## Sales Agent API QA Notes

- [x] Service-role portal routes check `canAccessSalesAgent()` before reading/writing Sales Agent data.
- [x] Anonymous Sales Agent catalog and price-group routes return JSON `401`.
- [ ] Real-account role UAT confirms Staff/AM/HR cannot access Sales Agent portal APIs and Sales Agent/Admin roles can still complete expected flows.

## Malaysia business clock

- Verify one existing QR receipt across POS history and the operational report,
  with original sale time distinct from payment confirmation.
- Under UTC and a different client timezone, check both sides of MYT midnight,
  a month/week rollover, shift close input conversion and date-only batch labels.
  Do not trigger a live payment or change prior transactions for this check.
- Run `supabase/tests/myt_management_finance_rollups_local.mjs` against disposable
  PostgreSQL. Compare totals with Operations, including scoped branches,
  unverified and late QR, accepted deposits and idempotent report generation.
  In production only read rollup values and report metadata during verification.

## Fiuu VT original-order recovery

- On a short tablet viewport, verify “Semak QR asal” is in the fixed
  checkout footer, including before submission. The lookup must not POST
  checkout or prepare a STATUS until explicitly requested in the recovery view.

- In tests, confirm the original cashier on the same enrolled tablet can request STATUS after QR display expiry. Preserve callback validation and the current customer's cart; do not send SALE or VOID from recovery.
- Confirm pending or missing provider results keep the original record unresolved and do not release a real active payment. On focus or reconnect, read the callback queue and RKJ state without resending STATUS.
- For production verification, observe an existing original reference and the next ordinary QR sale with its receipt; do not create a test payment.
# AM branch command center

- Verify granted and ungranted branch reads for AM, including two AMs with shared grants.
- Verify tablet portrait and landscape, MYT periods, branch links, missing source data and action ordering.
- Verify the QR overview against existing checkout and shift-close guard tests without creating payments.

# Management dashboard

- Compare an active `SUPER_ADMIN` with and without group-owner metadata. Verify that presentation varies and signed-in scope is unchanged.
- Verify the monthly MYT summary, branch uniqueness, scoped drill-down, dashboard return filters, pending approvals and unread notifications.
- Verify desktop and tablet layout, separate unavailable and empty data states, and no out-of-tenant QR rows.
# Pusat Kawalan operasi

- Sahkan skop AM, OM, Owner dan Admin Utama dengan rekod, penapis dan pautan terus. Uji dua AM pada cawangan sama dan pastikan kiraan cawangan tidak berganda.
- Uji keluar sementara, kembali, pengganti, syif tamat, respons terputus dan perubahan serentak. Semak bahawa aliran kehadiran dan kiraan gaji kekal berfungsi.
- Uji minta maklumat, balas, eskalasi, keputusan semasa menunggu jawapan, tindakan serentak, penerima di luar skop dan ketikan atau percubaan semula.
- Uji desktop, tablet potret dan landskap dengan data contoh. Sahkan transaksi produksi melalui bacaan sahaja.

Jalankan `node scripts/test-operations-cases.mjs` untuk pengujian sumber, skop, perubahan revisi, eskalasi dan deduplikasi peringatan dalam PostgreSQL tempatan. Semak keputusan mod tanpa penghantaran sebelum menerbitkan konfigurasi penjadual.
For Fiuu VT route placement changes, compare the same production cohorts before and after deployment by payment creation time. Measure reservation, SALE and STATUS callback timestamps, and the time the POS transaction was created. Exclude trial payments and keep unresolved payments separate.
