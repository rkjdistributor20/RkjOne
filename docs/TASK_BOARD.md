# RKJ One Task Board

Last updated: 2026-12-14

Status key: `Todo`, `In Progress`, `Review`, `Blocked`, `Done`.

- Review — Pemantauan AM adds scoped branch and region totals, operational
  approvals, and assignment reminders through Jadual Operasi. Preserve the
  Distributor workspace, existing role permissions and AM branch grants.

- Done — Live POS prevention deployed at functional commit `94c266e` on
  14 December. Owner allowed the historical 153 to remain pending evidence.
  Delivered authenticated CASH
  checkout replay, QR original-order replay before mutable checks, current SALE
  client/device compatibility gates, durable pre-POST QR identity, delayed-response
  cart protection, serialized same-cart tender creation, visibility and HQ alerts
  for aged unreleased PENDING, MYT reversals and retained-cash daily summaries.
  No fabricated stock or forced financial statuses. 1,316 tests, TypeScript,
  scoped lint, build and independent reviews passed. Exact five-migration
  Production ROLLBACK rehearsal and rollback-absence check passed before the
  atomic release; source hashes, RPCs, MYT settings and first-trigger ordering
  were verified. Rebuilt 43 derived daily summaries with exported before/after
  evidence; all 36 branches/current and prior MYT days then matched the raw net
  ledger. Release/health ready and natural worker HTTP200 across36 branches
  included the new monitor counters. All four receipt/link/stock integrity
  counters were zero. Tablet clients must load the new POS bundle; old clients
  fail closed for fresh gated sales. See `OMEGA_LIVE_PREVENTION_2026-12-14.md`.

- Done — OMEGA hardening deployed: immutable VT pricing, aggregate/locked stock,
  ledger grants and backend recovery monitoring/HQ alerts. All 36 Fiuu portal
  accounts and 72 November/December reports were verified on 14 December.
  Official recovery posted 93 payments/RM847.50 with independent receipt,
  original-shift/cashier, price, stock and daily-summary verification.
  Current verified checkpoint — 102 original payments/RM932.00 officially posted,
  including one marked trial/RM3.50 excluded from operational trading. All 940
  exact original Failed cases and one formerly absent case are officially
  CONFIRMED_NOT_CHARGED. Original remainder: 153 = 136 absent + 12 stock + five
  nearby-basket cases. Four newer cases are also resolved: three no-charge and
  one natural PAID/RM7.00 without Finance override. Across the original 1,196
  plus four new records: 1,047 resolved and 153 remaining. Of the later 1,107
  requested records, 954 are resolved. Private evidence stays out of Git.
  Exact order/gross verification at 09:41:25 MYT observed queue 174: all 153 scoped
  orders plus 21 newer cases (18 QUARANTINED, three PENDING), outside this scope
  and not counted as resolved. The 09:46:31 integrity read found no missing receipts,
  duplicate receipts/sale links or negative stock; worker HTTP200 at 09:46:02
  covered all 36 branches with no configuration/review errors.
  Prior release evidence: `OMEGA_RELEASE_2026-12-13.md`.
- Done — Production migration `20261214013000` scopes both sale processors to MYT
  so midnight rows reach the existing daily aggregator. Real PostgreSQL tests
  reproduce both UTC omissions and verify fixed totals, caller restoration and
  unchanged function bodies/owners/ACLs. Production rollback rehearsal and exact
  source-checksum/version verification passed. Rebuilt 19 stale 14 December
  summaries through the official aggregator, each with locks and before/after
  audit; all current-day raw ledger comparisons then matched.
  Staging lacks the snapshot-helper prerequisite; its strict rehearsal aborted
  without persistent changes. Promote the prerequisite bundle deliberately before
  applying this migration there; do not bypass the missing-function check.
- Done — 37 authenticated portal accounts / 74 reports, including two historical
  parent reports. All 26 original held positives received evidence-only HQ audits;
  three exact foreign SALE matches/RM30 and the marked trial/RM3.50 subsequently
  posted through official resolvers with original provenance retained. Remaining
  positive holds after the subsequent legacy posting: 17/RM209.50. Private audited foreign workflows were deployed
  through migrations `20261214023000` (`4f885cf`) and `20261214024500` (`a214252`),
  with exact Production rollback rehearsals. Final Failed evidence resolves only
  the exact original attempt; trial markers and distinct paid replacements remain.
- Done — user-approved support request for the 136 still-absent orders sent to
  Fiuu on 14 December, 02:41 MYT; Sent and the exact attachment were verified.
  Seven early exact-order incoming-mail searches and six morning searches covering
  all 136 orders returned no matches; a known-proof positive control matched.
  The morning thread check still found no reply. Absence does not prove no charge.
- Done — four stock-attribution cases/RM44.50 posted through the official RPC,
  each separately committed after a complete financial rollback rehearsal.
  Seven captured-price item rows and 22 sale movements independently verified;
  original evidence including late-success provenance retained. Allocated bread
  reclassification nets to zero; original count/capture and other ordinary BOM
  deductions remain. No goods receipt was fabricated or replayed. The later legacy
  posting leaves 12 stock and five nearby-basket cases. Historical 22/18-case
  packets are superseded by the 17-case local action review.
- Done — additive legacy migration `20261214093000`, source SHA256
  `57c205c0bedb6c0bdb4e5ee06cfe5d3a708f44e711eac9f92f1890d8fb26e274`,
  deployed after exact sixteen-routine baseline and Production DDL rollback.
  One verified paid order/RM6.50 posted after full financial rollback rehearsal:
  two original-price items, six SALE movements, two paired COUNT credits, unchanged
  allocated batches/source documents and full ordered history. Raw and operational
  daily metrics match. Forty-six PostgreSQL cases, old-resolver integration,
  TypeScript, lint and independent review passed. The applied capture migration
  remains unchanged; both allocation tables share serialized capacity protection.
  Source release `08b1992` and application health were observed live.
  See `FIUU_LEGACY_COUNT_ATTRIBUTION.md` for limits and safe stop procedure.
- Done — five nearby-case causal review: distinct callbacks/carts do not prove
  separate goods. Seventeen intents and nineteen stock keys reviewed; all five
  grouped first-count bread variances are nonnegative. No additional basket loss
  is established; goods/replacement linkage remains unresolved. No forced state.
- Done — full 1,168 tests/104 files and Next build passed before the final
  late-success extension; then 29 targeted PostgreSQL tests, TypeScript and lint
  passed, along with 138 API tests. Production exact-source release `f9227a5`
  applied with source MD5 `30409240dfe0c6198650ec3ff20db43e`. Staging prerequisites
  remain absent; no baseline guard was relaxed.

- Fiuu VT QR conflict: keep the active-order lock, surface scoped recovery
  on the original tablet and distinguish display expiry from provider status.
  Validate with original references and no new production payment.
- BR020 unlaunched VT intent: a deliberate check on the original idle tablet
  can park only the old expired reference through audited HQ review after
  callback grace; verify the lane and next cart separately on the tablet.

## Laporan operasi POS

- Delegated OM kiosk dashboard: isolate the union of active branch grants
  for explicitly assigned AMs. Use the MYT ledger and show kiosk balances,
  pending stock operations and current POS shift members without granting
  new write privileges or changing the Owner/Admin/AM report APIs.

- POS Hari Ini and AM branch details show current kiosk stock and actual
  staff POS sessions on demand. A read-only close report links from POS
  after normal closure and from Laporan Operasi. No schema, payment, POS
  close-rule, or native-app changes.

- Ringkasan, Harian, Syif & Staf, Perlu Tindakan and receipt drill-down
  share one scoped report calculation with CSV. Existing operational tools,
  payment approvals and AM branch grants remain unchanged.
- Production verification: compare actual ledger rows without creating test
  sales or payments. Tablet version telemetry is not a data-completeness
  signal. Native Android release only if the native shell changes.
- AM/HQ and new Finance reports use bounded MYT ledger rollups. Existing
  Finance snapshots retain their basis label; reconcile old reports before
  operational use, with no automatic generation during rollout.

## AM operations matrix

- Review: verified name-only edits now synchronize HR and POS profiles
  atomically. Onboarding refuses to reuse an existing login. Staging
  passed; production release and individual account setup for replacements
  remain separate. Do not attach a new person to an employee's historical ID.

- Review: branch staff placement now saves HR and POS profile updates in one
  transaction with a before/after audit. Staging rollback rehearsal passed.
  Production rollout and targeted repair of older placements remain separate;
  verify the account owner, approved assignment and cashier handover first.

- Admin sets exact branch grants; pinned existing Admin-selected territories are
  only a migration starting point. Role changes clear AM scope.
- Scoped stock receipts, audit adjustments, count/recount decisions and
  source/destination-owned transfers. Linked fleet deliveries keep the existing path.
- AM count review exposes the recorded baseline and variance separately from the
  live kiosk balance. Validate the display on an AM iPad using an existing
  pending count without submitting any decision.
- Weekly planned vs actual shifts, branch/MYT sales, stock history and CSV.
  Verified staff self-start does not require a separate membership approval.
  The opt-in opening requirement is separate: a published work slot or a
  verified replacement for a new shift. Enable for all active branches in
  audited batches, including those without published schedules. Staff without
  an eligible assignment are directed to their branch AM and can retry after
  publication. Verify production activation separately from shift-opening UAT.
  No new payment refund, VOID or financial configuration permissions.
- Follow-up gaps: immutable capture or explicit recount for historical stock
  counts; partial/discrepant receipts and linked reversals; retry-safe direct
  AM stock posting; weekly overlap/audit; read-only VOID/refund and shift cash
  differences. Keep the existing Play bundle when only web/SQL changes.

## POS closure without blocking on detached QR

- Pending manual QR that is already linked to its sale can follow the shift into review. The closure snapshot records unverified QR separately without altering counted cash. Only the enrolled production fleet is eligible for the expansion migration.
- The VT recovery worker can verify an exact, non-conflicting durable `STATUS 00` without waiting for shift close. Ledger posting of quarantined payments still needs HQ when cross-tender ownership is not known. Gmail notices and manual QR without both exact association and provider proof remain exceptions.

| ID | Status | Task | Acceptance |
|----|--------|------|------------|
| POS-VT-CLOSE | Review | Atomic close and immutable snapshot; verified late posting against original shift. | Local BR001 fixture, then registered tablet pilot only; approval applies only after no-active-payment check. |
| POS-VT-EVIDENCE | Blocked | Verify independent Fiuu evidence for historical VT merchant/terminal. | Merchant-scoped inquiry or report sample containing RKJ order reference, amount/currency, merchant or terminal mapping and final status; no guessing from error codes. |
| POS-STAFF-REFRESH | Review | Share the approved shift-member read between Jualan and Ringkasan. | Scoped by session, branch and open shift; test external approval without relaunch and confirm on an authorized cashier tablet without adding duplicate requests. |
| POS-PAID-CART | Review | Clear the verified QR checkout's exact cart session without affecting the next customer. | Check for an already-paid cart before new SALE; recover only drafts that have not entered checkout on the approved VT pilot. Complete the BR001 physical disconnect/reconnect suite before expanding. |

## Milestone 1 - Foundation & AI Project Governance

| ID | Status | Owner | Task | Acceptance |
|----|--------|-------|------|------------|
| M1.1 | Done | PM/DevOps/Docs AI | Setup repo, env, and `AGENTS.md`. | Repo root verified, `.env.example` documents required variables, and `AGENTS.md` defines AI working rules. |
| M1.2 | Done | DevOps AI | Pastikan project boleh run. | `npm run build` passes and local dev server responds at `/login`. |
| M1.3 | Done | Senior Engineer AI | Fix build/lint error utama. | `npm run lint` exits with 0 errors; remaining legacy lint findings are warnings/backlog. |
| M1.4 | Done | Documentation AI | Dokumentasi struktur sistem. | Core docs exist under `docs/` and task board tracks current milestones. |
| PM-001 | Done | PM AI | Define AI leadership workflow. | Owner -> PM -> task board -> role agents -> PR/change -> QA/review -> deploy documented. |
| PM-002 | Done | Backend/Docs AI | Add core docs and AGENTS guide. | `AGENTS.md` plus core files in `docs/` exist and describe product, system, architecture, API, QA, deployment. |
| PM-003 | Done | PM AI | Keep task board updated after every accepted change. | Current HR, booking, Sales Agent guard, QA and deployment tasks are tracked with owner, status, and acceptance criteria. |

## Milestone 2 - Auth, Roles, Schema & Data Access

| ID | Status | Owner | Task | Acceptance |
|----|--------|-------|------|------------|
| M2.1 | Done | Security/Backend AI | Semak auth flow. | Protected API routes return JSON `401`, browser pages redirect to `/login`, signed webhooks can reach route validation. |
| M2.2 | Done | Security/Backend AI | Semak role user/admin. | New auth bootstrap no longer trusts user-editable metadata for role assignment; existing admin/user route checks reviewed. |
| M2.3 | Done | Database/Security AI | Semak database schema. | Remote migration history is aligned; booking/payment hardening and production RLS advisor fix are applied; Supabase advisor error-level is clean. |
| M2.4 | Done | Backend/Security AI | Pastikan user hanya boleh akses data sendiri. | Branch scope rejects cross-organization branch IDs; booking assignee must be active and same organization; assigned users can read assigned bookings. |

## Milestone 2B - Booking API Backend

| ID | Status | Owner | Task | Acceptance |
|----|--------|-------|------|------------|
| BK-001 | Done | Backend AI | Create API-only booking table and routes. | `GET/POST /api/bookings`, `GET/PATCH /api/bookings/[id]`, Supabase migration, build passes. |
| BK-002 | Review | QA AI | Review booking API for edge cases. | Findings recorded in this task board and QA checklist. |
| BK-003 | Done | Backend AI | Tighten booking RLS update policy. | Production `bookings_update_scope` now limits manager, Area Manager branch scope, and creator-owned active booking updates. |
| BK-004 | Done | Backend AI | Validate HQ requested `branch_id` belongs to same organization. | POST/PATCH/GET branch filters reject cross-org branch UUIDs. |
| BK-005 | Done | Backend AI | Validate `assigned_to` profile. | Assigned user must belong to same organization and allowed role/scope. |
| BK-006 | Done | Backend AI | Return explicit validation errors for invalid enum/date/time. | Invalid `status`, `priority`, date, time, metadata and pax now return `400`; duplicate custom `booking_number` returns `409`. |
| BK-007 | Done | Backend AI | Decide booking status lifecycle rules. | Create starts as `PENDING`; status changes are manager-only with `PENDING -> CONFIRMED/CANCELLED` and `CONFIRMED -> COMPLETED/CANCELLED/NO_SHOW`. |
| BK-008 | Done | PM/Frontend AI | Hold booking page to management roles until SOP is confirmed. | `/bookings` navigation/page is limited to Admin/OM while API remains documented for controlled operations use. |
| BK-008 | Done | Backend/Platform AI | Decide API auth behavior for external clients. | `/api/*` either returns JSON 401 for API clients or documents redirect-only browser behavior. |

## Milestone 3 - Booking Workflow UI

| ID | Status | Owner | Task | Acceptance |
|----|--------|-------|------|------------|
| M3.1 | Done | Frontend AI | Bina flow create record/order/booking. | `/bookings` menyediakan dialog create booking yang menghantar `POST /api/bookings`, memaparkan validation error, dan refresh senarai selepas berjaya. |
| M3.2 | Done | Frontend AI | Bina list page. | `/bookings` memaparkan KPI ringkas, search, filter status/priority, empty state, loading state, error state, dan link ke detail. |
| M3.3 | Done | Frontend AI | Bina detail page. | `/bookings/[id]` memaparkan detail booking, customer, jadual, status, priority, remark, dan metadata create/update. |
| M3.4 | Review | Frontend/PM AI | Bina edit/cancel/delete jika perlu. | Detail page menyokong edit booking dan status cancel; hard delete belum dibuat kerana booking lebih selamat disimpan sebagai audit trail sehingga PM sahkan policy delete. |
| M3.5 | Done | Frontend AI | Tambah notification/status. | Booking UI memaparkan status badge, alert status terbuka, dan toast notification untuk create/update/status change. |

## Milestone 3B - POS Reject Stock Stability

| ID | Status | Owner | Task | Acceptance |
|----|--------|-------|------|------------|
| POS-001 | Review | QA AI | Review latest POS reject stock changes. | No UI regression, stock count action works, role access checked. |
| POS-002 | Todo | Backend AI | Confirm DB/RPC path for POS batch reject stock count. | Migration and API behavior match stock count approval process. |

## Milestone 4 - Admin Management & Basic Analytics

| ID | Status | Owner | Task | Acceptance |
|----|--------|-------|------|------------|
| M4.1 | Done | Frontend/Backend AI | Admin dashboard. | `/admin` tersedia untuk `SUPER_ADMIN`/`ADMIN`, memaparkan KPI user, booking, order, jualan, outstanding cash dan admin next action. |
| M4.2 | Done | Frontend AI | Manage users. | Admin dashboard memaut terus ke `/settings?tab=users` dan memaparkan ringkasan login, staf, HQ/branch user serta pecahan role. |
| M4.3 | Done | Frontend/Backend AI | Manage transactions/bookings/orders. | Admin dashboard memaparkan ringkasan transaksi POS, booking terbuka/hari ini/urgent, order ejen bulan semasa dan pautan ke modul berkaitan. |
| M4.4 | Done | Frontend/Reports AI | Reports/basic analytics. | Admin dashboard memaparkan jualan bulan semasa, jumlah transaksi, cash/QR split, void/refund dan pautan ke `/reports`, `/finance`, `/approvals`. |

## Milestone 4B - RLS and Data Integrity Audit

| ID | Status | Owner | Task | Acceptance |
|----|--------|-------|------|------------|
| SEC-001 | Done | Security AI | Audit branch scope helper for HQ branch validation. | Shared helper cannot create cross-org references. |
| SEC-002 | Review | Security AI | Audit `assigned_to`/profile reference fields across modules. | Booking cross-org profile references are blocked in API and draft RLS migration; other modules remain backlog. |
| SEC-003 | Done | Security AI | Review RLS policies for newest migrations. | `20260708150423_production_rls_advisor_fixes.sql` applied; RLS enabled for exposed branch/fleet master tables and advisor error-level returns no issues. |
| SEC-004 | Done | Backend/Security AI | Guard Sales Agent service-role portal endpoints. | Catalog, price group, order, outlet, subscription, payment, payment status, receipt, confirm, cancel and iPay88 routes reject roles outside `canAccessSalesAgent()` before service-role access. |

## Milestone 5 - Payment Lifecycle

| ID | Status | Owner | Task | Acceptance |
|----|--------|-------|------|------------|
| M5.1 | Done | Backend AI | Payment intent/session. | `POST /api/sales-agent/payments` creates a payment record plus provider session metadata, checkout URL, status URL, cancel URL and return URL. |
| M5.2 | Done | Backend/Security AI | Webhook. | `/api/sales-agent/payments/webhook` handles signed Billplz/iPay88/custom callbacks and Stripe signed events for paid, failed, cancelled and refunded lifecycle updates. |
| M5.3 | Done | Backend AI | Payment status update. | `GET /api/sales-agent/payments/[paymentId]/status` returns `status`, `lifecycle_status`, receipt when paid, gateway metadata, cancellation and refund data. |
| M5.4 | Done | Backend/Finance AI | Error/refund/cancel flow. | Pending payments can be cancelled; admin/finance can record refund; production migration adds lifecycle columns and service-role RPC functions. |

## Milestone 5B - Deployment and Production Confidence

| ID | Status | Owner | Task | Acceptance |
|----|--------|-------|------|------------|
| DEP-001 | Done | DevOps AI | Confirm production deployment after Booking API. | Vercel production alias Ready and logs clean. |
| DEP-002 | Done | DevOps AI | Keep migration index current. | `docs/DATABASE_SCHEMA.md` lists latest migration groups, booking hardening, and M5 payment lifecycle migrations. |
| DEP-003 | Done | QA AI | Add smoke checks for booking/API auth boundary after auth behavior is settled. | `npm run smoke:production` now covers anonymous `/api/bookings`, `/bookings` redirect, HR OM coverage API, Sales Agent catalog/price group, payment APIs, webhook signature rejection and health. Authenticated role UAT remains tracked under M7.7. |

## Milestone 6 - Release Gate, Security & Deploy

| ID | Status | Owner | Task | Acceptance |
|----|--------|-------|------|------------|
| M6.1 | Done | QA AI | Full QA. | Local lint, build, audit, secret scan, diff check, anonymous API smoke tests, and Supabase remote migration verification complete. |
| M6.2 | Done | Security AI | Security review. | `docs/M6_SECURITY_REVIEW.md` records changed-surface findings, fixed issues and remaining deploy blockers. |
| M6.3 | Done | Backend/Security AI | Fix critical bugs. | Payment webhook signature verification hardened and payment session creation failure now marks payment failed. |
| M6.4 | Done | DevOps/QA AI | Deploy staging. | Vercel production-equivalent build/deploy succeeded; post-deploy smoke checks passed. |
| M6.5 | Done | Owner/DevOps AI | Deploy production. | Latest Vercel production deployment is Ready, aliased to `https://rkj.one`, `https://rkj.my`, and `https://rotikayajunus.com`, and runtime error check is clean. |

## Milestone 7 - Production UAT & Stabilization

| ID | Status | Owner | Task | Acceptance |
|----|--------|-------|------|------------|
| M7.1 | Done | PM/QA AI | Production UAT plan by role. | `docs/M7_PRODUCTION_UAT_PLAN.md` defines role matrix, flow checklist, severity rules, and done criteria. |
| M7.2 | Done | DevOps AI | Monitoring runbook. | `docs/MONITORING_RUNBOOK.md` defines daily production checks for Vercel, Supabase, and payments. |
| M7.3 | Done | DevOps/Owner | Backup and rollback SOP. | `docs/BACKUP_ROLLBACK_SOP.md` defines Vercel rollback, database recovery rules, and payment incident handling. |
| M7.4 | Done | QA AI | Production smoke command. | `npm run smoke:production` checks public login, booking/HR/Sales Agent auth boundaries, protected payment routes, webhook signature rejection, and API health. |
| M7.5 | Done | Documentation AI | Release note baseline. | `docs/RELEASE_NOTES_M6.md` records production deployment, verification, and known follow-up. |
| M7.6 | Blocked | Finance/DevOps | Live provider payment UAT. | Two controlled 2026-11-04 BR001 VT App-to-App payments (RM3.50 and repeat RM2.50) reached `PAID`/`COMPLETED`, fulfilled receipt/stock/shift exactly once, matched official payment-success emails and printed physical receipts. OPA Dynamic DuitNow QR remains the preferred browser-only architecture and is still fail-closed behind an explicit branch allowlist and per-branch provider mapping. Completion still requires fresh settlement reports and bank credits for both 4 November payments, resolution of the earlier redacted provider-settled/local-`EXPIRED` item, and one signed OPA exact-once UAT after Fiuu supplies the BR001 Application Code/Secret/Store/Terminal tuple. Full identifiers remain only in the restricted evidence store. Production and BR002-BR036 remain unchanged/static-manual. |
| M7.7 | Blocked | Owner/QA | Real user role UAT. | Production audit on 2026-08-05 found 0 active ADMIN, 68 of 107 active profiles never signed in, 2 Operation Manager profiles missing legal-entity scope, and 1 Distributor staff profile with no verified branch assignment. Legal entity can be backfilled from linked staff records; role identity, branch/region assignments and first-login UAT require owner confirmation. |
| M7.8 | Review | HR/QA AI | HRMIS 3-company UAT. | Code now blocks AM leave approval until OM cover is recorded; `docs/UAT_HRMIS_3_COMPANY.md` covers legal employer separation, staff self-service, leave, AM emergency POS, OM fallback and negative access tests. |
| M7.9 | Done | Mobile/Owner | Google Play production shell. | RKJ One Staff `1.4` (version code `5`) remains available on Google Play at 100% rollout. Internal testing `1.5` (version code `6`) was published on 2026-08-05 and is available to the configured internal tester list; Production promotion remains gated by real-device acceptance. |
| M7.10 | Review | DevOps/Database | Production migration gate. | The 11 Production-only version IDs were recovered, compared with their corrected canonical migrations, represented as reviewed no-op history markers, replayed locally, and recorded in staging. Staging is up to date and the Production dry-run now lists exactly 14 canonical pending migrations. Production execution remains blocked until a current recovery point, rollback authority, maintenance window and owner approval are confirmed. |
| M7.11 | Review | Security/Frontend | Evidence-backed readiness dashboard. | System Health now reports active ADMIN, missing legal-entity scope, missing Auth users, first-login readiness and Fiuu schema/credential/mode gates without exposing personal data or secret values. |
| M7.12 | Review | Mobile/Owner/QA | Android `1.5` internal acceptance. | Internal testing release `6 (1.5)` is active with its ReTrace mapping file. Verify upgrade from Production `1.4`, session persistence, Android 14-16 system bars, offline fallback, kiosk restrictions, and Play crash/ANR results before Production promotion. |
| M7.13 | Done | Backend/Database/QA | Stabilize POS shift staff approval. | Approved POS shift requests now activate the matching staff membership, authenticated staff can create only their own correctly scoped request, missing open-shift requests are backfilled, and Production verification found zero pending members after approval. |
| M7.14 | Done | Frontend/QA | Keep Approval Center current across devices. | Approval reads bypass browser caching, the route is force-dynamic, visible tabs refresh every 30 seconds and on tab return, and an accessible manual refresh action remains available. |
| M7.15 | Review | Mobile/POS/QA | Android 58 mm Bluetooth receipt printing. | Android 1.7.0 retains one-time pairing, saved/verified printer selection, direct/test/automatic printing, duplicate protection and delayed cash-drawer pulse, and adds the BR001 Fiuu VT bridge. The exact Play-delivered bundle still requires a fresh printer, drawer and VT pilot acceptance test before Production rollout. |
| M7.16 | Review | Security/Backend/Database | Close critical active-user, tenant-branch and POS immutability boundaries. | A migration now makes RLS helpers fail closed for inactive profiles, binds every branch decision to the caller organization and removes direct authenticated DML on completed POS financial rows. Personnel branch assignment also validates organization scope. Local clean replay and tenant assertions pass; staging is synchronized. Role/branch regression UAT and current recovery evidence remain required before Production. |
| M7.17 | Blocked | Finance/Fiuu | Restore Fiuu card channels. | Fiuu notices dated 2026-10-09 temporarily suspended card payment services for merchant IDs `rotikayajunus` and `rkjdistributors`. Keep Fiuu card/debit unavailable until Fiuu provides the reason, remediation and written reinstatement. This does not by itself suspend DuitNow QR/VT. |
| M7.18 | Review | Finance/DevOps | FPX compliance due 2026-12-31. | Current Fiuu Agent Payment redirects to Fiuu Hosted Payment Page, so Fiuu maintains the issuer-bank list and KFH removal. No RKJ code change is required while that architecture remains. Re-open this task if direct/seamless FPX is enabled. |
| M7.19 | Blocked | Mobile/Owner/QA | Enrol official POS tablet fleet for Fiuu. | Fresh read-only Production audit on 2026-11-03 found 36 branch rows but only 35 active (`BR012` inactive), 35 current tablet rows, seven active, 28 pending, zero seen in the last seven days, five native-app installations, seven complete asset/hardware records and zero Device Owner/kiosk-compliant tablets. Resolve `BR012`, create its current tablet record, complete per-device asset/native-app/Android Enterprise enrolment and pass each rollout batch before expansion. Never bulk-mark pending devices active. |
| M7.20 | Blocked | Fiuu/Backend/DevOps/Finance | Provision cloudECR + VT+ for BR001. | Create or identify the BR001 cloudECR POS account and VT+ terminal in Merchant Portal, retrieve credentials securely, activate and bind the terminal, and verify exact POS ID/Device ID/Terminal SN mapping. Each `getLast` must use a new query reference and its signed metadata must contain the original SALE reference. Fiuu confirms the settlement context for all 36 sub-merchants; BR001 alone passes sale, HMAC validation, 180-second reconciliation lease, durable `REPORTED` recovery, price/stock exception handling, exact-once receipt/stock and settlement UAT. A fresh owner confirmation is obtained before any Production migration, environment or deployment change. |
| M7.21 | Review | POS/Finance/QA | Close BR001 VT operational UAT. | Repeat controlled VT payments pass exact-once sale, receipt, stock, shift and physical 58 mm printing with zero unresolved/duplicate attempt. Finance must still match both fresh 2026-11-04 payments to a new Fiuu settlement report and corresponding bank credits. This item does not authorize Production or BR002-BR036. |
| M7.22 | Done | Database/Security/QA AI | Repair OPA JSON precedence in staging. | Forward-only migration `20261104120000_fix_fiuu_opa_json_precedence.sql` was applied to linked staging only. Error-level database lint is clean, local/remote migration history matches, dry-run is up to date, and the package passes 284/284 tests, TypeScript, ESLint and the 163-page build. Production remains unchanged with the ordered nine-migration Fiuu chain unapplied. |
| M7.23 | Review | POS/Mobile/Database/QA | Release a stuck Fiuu VT counter safely. | Candidate Android `1.8.7` / code `25` adds a version-gated cashier release, durable recovery for stranded `RECEIVED` callbacks, fail-closed worker heartbeat, late-success isolation and fleet/Fiuu version telemetry. The signed AAB, 726 tests, TypeScript, ESLint and the 166-page production build pass. Production migration/deployment, Play submission and physical BR001 A-to-B payment/offline UAT remain gated; BR002-BR036 stay closed until the pilot evidence passes. |
| M7.24 | Review | POS/DevOps/HQ | Prepare RKJ One Staff for first live use. | Play Production already serves Android 1.8.7 (25). BR001 A-to-B online payment and no-payment reconnect evidence exist; reconnect during a payment is not physically verified. Keep unverified VT terminals out of new automatic sales, without shrinking the recovery roster. Label verified preparations separately from operational reporting and preserve the financial ledger. |

## Milestone 8 - Speed & Lightweight Workflow

| ID | Status | Owner | Task | Acceptance |
|----|--------|-------|------|------------|
| PERF-001 | Done | Performance AI | Kurangkan duplicate fetch di dashboard AM. | Kiosk overview diambil sekali dan stock count dihydrate semula ke stats. |
| PERF-002 | Done | Performance AI | Ringankan POS dan fleet overview. | POS hanya ambil branch visible; fleet guna count query dan bounded latest status log. |
| PERF-003 | Done | Frontend/Performance AI | Padatkan panel Aliran Kerja & SOP. | Panel memaparkan 4 langkah utama dan ringkaskan baki langkah sokongan. |
| PERF-004 | Done | QA AI | Tambah performance guard. | `npm run verify:performance` lulus dan dimasukkan dalam QA checklist. |
| PERF-005 | Done | Database/Performance AI | Tambah index dashboard kritikal. | Migration `20260710151434_dashboard_performance_acceleration.sql` tambah composite index untuk delivery, fleet status, finance, approvals dan POS shifts. |
| PERF-006 | Done | Backend/Database AI | Tambah branch-scoped dashboard snapshot RPC. | `get_dashboard_snapshot` menggabungkan sales, approval dan outstanding cash untuk scope cawangan dengan `SECURITY INVOKER` serta fallback code jika RPC belum tersedia. |
| PERF-007 | Done | Database AI | Sediakan daily dashboard rollup materialized view. | `dashboard_daily_rollups` diwujudkan untuk admin/reporting refresh, access direct kepada anon/authenticated ditutup. |
| PERF-008 | Done | Frontend/Performance AI | Tambah fast loading shell dashboard. | `app/(dashboard)/dashboard/loading.tsx` memberi shell skeleton semasa data dashboard dimuat. |
| PERF-009 | Done | QA/DevOps AI | Tambah performance budget command. | `npm run perf:budget` ukur endpoint production penting dan fail jika status/latency melebihi budget. |
| PERF-010 | Done | Backend/Performance AI | Cache stable dashboard master data. | Senarai kenderaan aktif fleet dicache 60 saat per organisasi; delivery count dan latest status log kekal realtime/bounded. |

## Milestone 9 - Deep Speed Pass

| ID | Status | Owner | Task | Acceptance |
|----|--------|-------|------|------------|
| PERF-011 | Done | Observability AI | Tambah real user Web Vitals monitoring. | `performance_web_vitals` table dengan RLS, `/api/monitoring/web-vitals`, `WebVitalsReporter`, dan `instrumentation-client.ts` merekod metric user login secara sampled. |
| PERF-012 | Done | Frontend/Performance AI | Stream panel dashboard berat. | Dashboard non-owner render KPI utama dahulu dan load governance/POS/fleet dalam `Suspense` melalui `DashboardOpsPanels`. |
| PERF-013 | Done | Backend/Performance AI | Cache branch master data dashboard. | Senarai cawangan aktif dashboard dicache 60 saat per organisasi dan POS overview filter locally untuk visible branch. |
| PERF-014 | Done | QA AI | Guard deep speed path. | `npm run verify:performance` cover Web Vitals, monitoring API, RLS migration, Suspense panel dan cache branch/vehicle. |
| PERF-015 | Done | Backend/Performance AI | Hadkan dan cache API master data. | POS products dan inventory stock-items ada limit 300 serta `private` cache 30s; staff grouped query dilimit 1200 rows. |

## Milestone 10 - Owner Dashboard Max Speed

| ID | Status | Owner | Task | Acceptance |
|----|--------|-------|------|------------|
| PERF-016 | Done | Frontend/Performance AI | Stream panel berat untuk dashboard Owner. | Dashboard Owner render hero, KPI jualan, struktur syarikat dan delegation shell dahulu; governance, POS, fleet dan HR load kemudian melalui `Suspense` tanpa block paparan utama. |
| PERF-017 | Done | Frontend/Backend Performance AI | Ringankan HQ Distributor. | `/warehouse` render shell dan KPI dahulu; balances/audit hanya dimuat bila tab berkaitan dibuka; summary API query parallel; order history HQ dihadkan kepada recent rows. |
| PERF-018 | Done | Frontend/Backend Performance AI | Speed pass keseluruhan untuk Reports, Finance dan Fleet. | Reports/Finance/Fleet elak bulk initial fetch, tab berat dimuat bila dibuka, API list utama ada limit, query summary kritikal berjalan parallel, dan response read-only guna short private cache. |

## Milestone 11 - Settings & HR Responsibility Clarity

| ID | Status | Owner | Task | Acceptance |
|----|--------|-------|------|------------|
| HR-SET-001 | Done | Frontend/Security AI | Pisahkan `Staf HR` daripada `Login & Role`. | Tetapan menerangkan staf sebenar vs akaun sistem; AM melihat laluan rekod staf sahaja; panel Login & Role hanya untuk Admin HQ. |
| HR-SET-002 | Done | Backend/Security AI | Ketatkan API `settings/users` kepada Admin HQ. | List/create/edit/delete akaun pengguna memerlukan `SUPER_ADMIN`/`ADMIN`; branch assignment pengguna disahkan dalam organisasi yang sama. |
| HR-SET-003 | Done | HR/Frontend AI | Tambah panel jurang HR antara pengurusan dan staf. | HR dashboard memaparkan tindakan pengurusan/HR dan tindakan staf berasingan untuk portal, profil, cuti, permohonan dan rekod belum tetap. |
| HR-SET-004 | Done | QA AI | Tambah workflow guard untuk boundary Settings/HR. | `npm run verify:workflow` menyemak boundary Pengguna Admin-only dan panel HR pengurusan vs staf. |
| HR-SET-005 | Done | Backend/Frontend AI | Paparkan `Staf HR` ikut 3 syarikat. | API staf grouped memulangkan company grouping untuk RKJ, RKJ Distributor dan RKJ Manufacturing; UI memaparkan staf syarikat/HQ serta staf cawangan dalam company masing-masing. |

## Backlog

- Fiuu VT original-order recovery: explicit STATUS after QR display expiry;
  production verification requires the original cashier/official tablet and
  evidence of the next ordinary QR sale. No payment test or status override.
  The checkout footer offers a read-only original lookup before any sale.

- AM stock pickup: reconcile legacy aggregate-only bread balances against
  physical quantities and original production dates before enabling their
  transfer. Never create a second receipt or infer a batch date.

- Confirm owner SOP for booking users/lifecycle before reopening booking UI beyond Admin/OM.
- Add API tests for branch-scope and RLS edge cases.
- Regenerate Supabase TypeScript types after new tables are stable.
- Add audit log events for booking create/update/status changes.
- Add audit log events for Sales Agent payment route actions and HR OM coverage actions.
- Add owner dashboard card for open operational bookings if approved.
- Schedule `refresh_dashboard_daily_rollups()` through Supabase cron only after confirming refresh frequency and database load window.
# AM branch command center

- Dashboard priorities, MYT sales filters and branch detail links use branch assignments. Existing POS, shift, stock, booking and approval workflows handle actions.
- Production release requires tablet evidence and scoped access verification. Keep the preceding deployment and the four-policy rollback available.

# Owner and Admin Utama dashboard

- Group-owner metadata selects the Owner presentation. Admin and other super-admin profiles use the operational queue.
- Branch financial rollups and existing workflow records remain the sources for the dashboard and its report links.
# Pusat Kawalan operasi dan kelulusan

- Status Kedai menggunakan rekod aktif syif POS dan rekod keluar sementara dalam skop. Paparan menyemak semula setiap 15 saat apabila terbuka.
- Kelulusan menunjukkan kerja mengikut pemilik, bukti perbezaan yang tersedia, peristiwa susulan dan eskalasi kepada penerima HQ.
- Kes perbezaan mempunyai pautan sumber QR, tunai atau stok, revisi keputusan dan pemilik semasa. Peringatan berjadual menggunakan tarikh akhir kes atau SLA kelulusan yang sedia ditakrifkan.
- Fiuu VT checkout route latency. Colocate attempt, result and confirmation with Supabase production in Sydney. Surface the confirmation stage and original-order action on the tablet.
