# Live POS recurrence prevention — 14 December 2026

The owner prioritised live prevention and allowed the historical 153 to remain
pending evidence. This release does not fabricate stock, force provider outcomes
or resolve those historical financial reviews.

## Changes

- Online CASH binds an exact authenticated checkout to its original receipt.
  Retries survive response loss, depleted stock, changed prices and shift closure.
  Actor, tablet enrollment, items and tender conflicts cannot create another sale.
- QR replays look up the original key before mutable new-sale checks. The client
  persists and verifies that key before POST and retains ambiguous identities.
  Verified local active-payment storage can take over recovery; a session-only
  fallback cannot retire the durable creation marker.
- Same-cart ambiguity blocks replacement tender and offline entry. Raw damaged
  active-payment storage fails closed. A provably different customer cart stays
  independent. Delayed responses preserve its cart and recorded receipt amounts.
  Fresh database creation shares a shift-first lock across automatic QR and
  online CASH/manual QR, with post-lock checks at READ COMMITTED. Unsupported
  isolation is rejected for fresh creation; exact replay stays available.
- New CASH requires checkout protocol 1. Fresh native QR creation/SALE also
  requires protocol 1, APK25+ compatibility telemetry and recovery runtime
  readiness. Existing original-order recovery remains available. Telemetry is
  refreshed on focus, reconnect and every five minutes; it is not attestation.
- Aged unreleased PENDING intents appear in Finance and bounded HQ monitoring.
  Alerts retain previously observed active branches during partial runs. Timeout
  is operational attention, never proof of failure or no charge.
- VOID, refund and daily refresh use MYT. Daily cash is retained cash after change,
  matching the existing shift/management calculation. Original transactions and
  registered-trial exclusions remain authoritative.

## Validation and release

Functional commit `94c266e55984e84b5112b13674d57a0dbe1da779` reached
Production on 14 December. The full suite passed1,316 tests across116 files;
TypeScript, scoped lint, build and independent reviews passed. All five exact
migrations passed the combined Production ROLLBACK rehearsal, with zero versions,
tables or guard functions persisted afterward, then passed the atomic release.
The post-release catalogue matched the source hashes and new function/trigger
contracts; retained-cash body MD5 was `1858211345fac0c3a7f6ecad0ebee2c2`.

At14:32 MYT,43 derived summaries were refreshed through the official aggregator
with exported before/after values. An independent repeatable-read comparison of
all36 branches across13–14 December found zero mismatches in six raw metrics.
No financial transaction, stock or historical review update was part of that
repair. At14:33 MYT, `/api/release` identified the functional commit,
`/api/health` returned ready, and natural recovery reported HTTP200/all36
branches with the new stalled counters. Paid-without-receipt, duplicate receipt,
duplicate sale-link and negative inventory counters were all zero.

Fault tests execute actual PostgreSQL sale, stock/FIFO and summary routines,
including binding failure rollback, exact replay and changed identity. Component
handlers are mechanically extracted and executed with deferred responses; this
does not claim a mounted Android application test. Separate tests cover monitor
fairness, partial rosters, tenant/role scope, immutable historical review rows,
timezone restoration and cash/change reporting.
Local PostgreSQL tests execute both committed tender orders and assert actual
trigger order/isolation guards. A native two-session lock-wait test was not run:
no local PostgreSQL server or running Docker engine was available. Production
verification uses metadata, health and natural worker activity, without real
test charges, VOID or refunds.

Release controllers pin reviewed function bodies, owners, permissions, trigger
metadata and canonical migration sources. Publish the reviewed candidate branch,
rehearse the combined DDL with ROLLBACK, apply the additive database prerequisites,
then promote the application to production. Never deploy application calls that
depend on missing CASH replay RPCs.

At the pre-release check, all 35 ACTIVE tablets reported host version25 and fresh
telemetry. BR012 had no ACTIVE tablet; existing official enrollment requirements
continue to apply there. Physical tablet enrollment cannot be invented from a
merchant portal account.

Production evidence and private financial checks belong in the local Deliverables
packet, not in Git. External bank/network failures and physical stock discrepancies
remain possible; these controls preserve identity, prevent unsafe replacement and
expose unresolved work instead of asserting a financial result without evidence.
