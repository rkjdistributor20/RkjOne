# Isolated VT STATUS evidence ingress

Branch: `codex/fiuu-vt-status-http`, based on `9f9c86a` before the Gmail work. No
Gmail API, migration, Cron, mailbox, OAuth or secrets are used. This is a candidate
for the RKJ internal relay only, not a new Fiuu or CloudECR callback registration.
The existing native callback and checkout routes are unchanged.

## Evidence contract

- The route is off unless `FIUU_VT_STATUS_SCAN_MODE=evidence-only` and a server-side
  organization UUID, branch UUID and dedicated 32-byte hex relay key are set as
  `FIUU_VT_STATUS_SCAN_ORG_ID`, `FIUU_VT_STATUS_SCAN_BRANCH_ID` and
  `FIUU_VT_STATUS_SCAN_KEY_HEX`. Use a separate key for this route, not a Fiuu or
  Gmail secret. Clearing the mode disables ingestion even if storage remains.
- The relay signs the raw, UTF-8 JSON bytes with HMAC-SHA256, after the prefix
  `rkj-vt-status-evidence/v1.<Unix seconds>.`. Send the timestamp in
  `x-rkj-status-timestamp` and lowercase `v1=<hex HMAC>` in
  `x-rkj-status-signature`. The allowed clock skew is 120 seconds. Use HTTPS
  outside the loopback test. The server accepts JSON bodies up to 4 KiB.
- The JSON fields are exactly `opType` (STATUS), `organizationId`, `branchId`,
  `paymentId`, `attemptId`, `orderId`, `amountCents`, `currency` (MYR),
  `status` (00 or 5000), and `transactionId` (required for
  00, otherwise nullable). The database checks the existing payment and exact,
  current, unsuperseded STATUS review attempt before writing. The existing
  review lease is identified by `reconciliation_purpose=NATIVE_RELEASE`; the
  evidence route only reads that marker and never invokes native release.
- The response contains an outcome only: 202 for evidence stored, 200 for an
  exact replay, 409 for conflicting evidence, 401 for a rejected HMAC or stale
  request, 403/404 for scope/lookup failures, and 503 if storage is unavailable.
  Nothing falls back to the native checkout path.
- New evidence lives in its own RLS-enabled schema, outside the native result
  queue. Only the server role may call the evidence RPC. The operation cannot
  release a quarantine, consume the native attempt, post to POS, or call Fiuu.

## Staging rehearsal and rollback

Run from this checkout: `node supabase/tests/run_fiuu_vt_status_http_staging.mjs <absolute-supabase-cli>`.
The script pins staging `lktggxwgaormnzfwcogx` and the synthetic BR001 organization,
starts the actual Next.js route on `127.0.0.1`, uses an ephemeral signing key,
and applies the candidate schema temporarily without adding a migration-history
entry. For HTTP to see the test state across connections, setup commits a QA
fixture and the isolated schema. Rollback is a guarded compensating transaction:
it removes only this run's evidence store and exact synthetic fixture, then
compares staging snapshots independently. It stops the local Next.js server.

Result on 12 December 2026 (MYT): **PASS** for BR001 QA. Missing, wrong and
tampered signatures and stale requests returned 401. Wrong branch returned 403;
wrong order or lease returned 404; SALE returned 422. A valid callback returned
202 and stored one proof; replay returned 200 without a second row, and changed
evidence for the same lease returned 409. The full payment and attempt snapshots
were unchanged: the payment remained quarantined and the native attempt stayed
prepared with no native result. Anonymous and authenticated roles could not
execute the storage RPC.

The independent post-rollback check found the original 11 payments and 6 POS
transactions, zero VT attempts, zero QA payments/BR001 fixtures, zero active
Cron jobs, no candidate schema or RPC, and the same ledger, receipt, stock and
shift fingerprints. A valid signed request after rollback returned 503 without
falling back to any other processing route. Separately, 66 local tests passed
for the ingress, native VT callback and session middleware.

No production authorization is implied. Before any live rollout, verify the
trusted relay and its origin, confirm the expected contract against the real
integration, decide evidence access and retention, and verify the production
baseline and rollback. Preserve real evidence during any live rollback; do
not adapt the staging drop/cleanup script for production.
