# RKJ OMEGA release evidence — 13 December 2026 MYT

Status: hardening deployed and backend monitoring observed; provider settlement
reconciliation remains incomplete.

Code commit: `3fef0126198dd0a7705ab9e16f4c99891abd29e6`, pushed to `master`.
Production deployment: `dpl_9x43Hp2NY3Zm7YdxmtjoWh9TgzAn`, Ready at approximately
21:09 MYT. Runtime logs show `rkj.one` traffic served by this release.
All four exact migration versions are recorded; Production count is now 241.
Independent post-commit reads confirm browser ledger UPDATE is denied, private
helper execution is denied to browser/service roles, and both VT resolvers call it.

At 21:10 MYT the backend recovery cron returned HTTP 200 (21:10:01.496), followed
by monitor HTTP 200 (21:10:05.090). DB heartbeat is 21:10:03.682 and independent
observation 21:10:03.932, status 200, 1,954 ms, BR001–BR036, zero skipped branches,
zero configuration/review-scan errors. One old detached payment was quarantined
for official HQ review by the existing worker. Three durable HQ notifications
were created in the HQ inbox: two SUPER_ADMIN and one FINANCE, zero unauthorized
recipients. Human receipt/read status was not verified.
These are autonomous backend invocations, not manual calls with a copied secret.

Historical classification snapshot: 16,176 Confirmed Paid (POS ledger),
9 Recovered via existing official resolution, 7 Confirmed Failed via official HQ
resolution, 1,173 Manual Review Required, 30 Pending Verification, zero Financial
Mismatch under the query's amount/tenant/branch/shift/cashier checks. The nine
recovered entries predate this work and are not a recovery claim for this session.
Separate snapshots differ slightly because live sales continue. No provider
settlement comparison has been completed; cancelled/expired alone never count
as confirmed failures. The existing Fiuu portal session needs authentication.

Three actual specialist agents assisted the orchestrator: `payment_audit`,
`independent_audit`, and `ops_audit`. Independent reviews were followed by
executable PostgreSQL tests and remote rehearsal.

## Root causes and changes

VT recovery called the ordinary processor, which reads current catalogue prices.
A RM10 mixed tender (RM5 cash/RM5 QR) could become a RM9 receipt with invented
change after a price edit. The private snapshot processor uses original prices,
amounts, shift and cashier, checks captured QR amount, and retains the existing
evidence, authorization and idempotency boundaries. It has no browser/service
execute grant; only existing authorized definer resolvers invoke it.

Shared ingredients were aggregated only for carts containing specific plain-roti
SKUs; missing balances bypassed a NULL comparison. Validation now aggregates
every cart, rejects missing/foreign/mismatched balances, and locks products,
recipes and balances in finalizers. Authenticated preflight remains read-only.

Org-wide policies/browser DML grants allowed direct ledger edits without audited
movements. Browser/PUBLIC mutations are revoked for balances, movements and
batches; scoped reads and official definer/service writes remain available.
Executable RLS tests reproduce and close this bypass.

A global success heartbeat concealed skipped branches and optional review
failures. Separate sanitized observations and deduplicated HQ notifications now
record these gaps. An independent authenticated minute cron checks observation
age (180 seconds), including while recovery is disabled. Alerts go to active
same-org ADMIN/SUPER_ADMIN/FINANCE without payment evidence/personal data.
Total Vercel outage still requires an observer outside Vercel.

## Observed baseline

Production `mtygxueknokcihofdttl`: 237 migration records, latest `20261203205100`;
heartbeat 20:51:02 MYT, observed 20:51:33. Staging `lktggxwgaormnzfwcogx`: 206,
latest `20261211150000`. Existing histories diverge; no bulk push/history repair.

Fleet at approximately 20:52 MYT: 36 ACTIVE records, 35 verified active devices;
BR012 has none. VT rows: 17,356 total, 16,148 PAID, 11 PENDING/REPORTED, 1,168
Finance-review flags. Counters overlap and change with live traffic; they do not
prove provider settlement. Ignored `outputs/omega/production-fleet-20261213.csv`
contains all 36 branch aggregates. Query found zero PAID rows without sale links,
zero duplicate sale links, zero provider transaction groups with duplicate PAID rows.

Previous Production Vercel observed Ready/Current: `dpl_5BpE19jqU5y32LfCDmNQyF38JFNx`,
11 December CLI deployment from `codex/rkj-gmail-public-notice`. Commit `6475964`
is preserved in this release so its approved public pages remain present.
Supabase physical backup visible: 12 December 14:59:28 UTC / 22:59:28 MYT.
Storage objects are excluded; no production restore was attempted.

## Gates and recovery

Dependency order: source audit -> executable SQL/role tests -> exact staging
rollback rehearsal -> independent review -> production preflight/schema change
-> web deployment -> heartbeat/observation/role checks. Four exact migrations,
SHA-256 manifest and SQL are generated by `scripts/build-omega-release.mjs`
under ignored `outputs/omega/`. Unexpected definitions/versions abort atomically.

First staging rehearsal rejected a CRLF/whitespace mismatch before commit.
Exact token matching corrected it without accepting changed arguments. Both
Staging and Production then returned `OMEGA_REHEARSAL_PASS`, four exact versions,
followed by ROLLBACK. Pricing and monitoring behavior harnesses passed on Staging
PostgreSQL and returned `fixtures_removed=true`. A real two-session test blocked
five concurrent recipe quantity/unit/delete/insert/balance changes; session A
rolled back and the private QA schema was removed (`fixtures_removed=true`).
Final local checks: 101 files / 1,086 tests passed; full ESLint passed; optimized
Next.js Production build and TypeScript passed. Monitor SQL and ledger grants
were independently reviewed. No customer was charged in verification.

Rollback must preserve valid financial records, snapshots, idempotency indexes
and ledger restrictions. Revert faulty new web observation/scheduling hooks while
keeping recovery active. Never restore an old financial DB, delete evidence,
reverse legitimate sales, or regrant browser ledger writes. Any snapshot helper
replacement must support already-issued/released intents. Stock shortages stay
in official Finance review. Timeout never proves failure.

## Remaining boundaries

VT app-to-app responses are unsigned and rely on registered-tablet/native SALE
+ exact STATUS trust. This release does not create signed provider proof or
run native provider STATUS with the tablet off. Backend recovery processes
already-durable evidence. Missing external evidence remains Pending Verification
or Manual Review and must not cause a recharge. Historical amounts require
official provider records before complete reconciliation can be claimed.
Price snapshots do not contain historical BOM versions; deductions use locked
current recipes. No native code changed; no Play Store update is required by
these changes themselves. Existing device/version gates remain applicable.
