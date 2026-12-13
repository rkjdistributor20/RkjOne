# Audited late-sale attribution to a prior COUNT loss

This is a bounded Finance reconciliation operation, not physical receiving.
Its recorded basis is a verified paid original POS order allocated to otherwise
unexplained same-period negative count variance. It does not claim witnessed
goods handoff. A real paid order is never inferred from a count or timeout.

`prepare_pos_fiuu_vt_count_attribution` returns UTC canonical evidence hashes.
`resolve_pos_fiuu_vt_count_attribution` is a service-only entry point; the server
must derive its actual active Finance/Admin actor from the authenticated session.
The private proof/hash functions have no browser or service-role execute grant.

The narrow operation requires an unposted QUARANTINED provider-error or
late-success review payment, preserving its original review-state provenance,
original CLOSED shift/closure, authenticated independently audited positive
portal export and an unchanged pricing snapshot. It supports exactly one PCS
of bread from an unchanged original BOM. The first approved physical count
after the real paid event must have an immutable capture, matching approval
audit and negative posted variance; a preceding count bounds the source period.
Later arbitrary losses or zero/positive counts cannot fund the attribution.
Trial records, native reversals/conflicts, duplicate provider/cart/offline
ownership, nearby ambiguous sales and competing unresolved or late-recovered
claims are rejected.

Within one transaction, lock shift -> payment/attempts -> organization/day
numbering -> products/BOM -> source count -> sorted BOM balances -> allocated
batches. The existing numbering function reads MAX and holds an advisory lock;
it does not persist a number simply by being called. Stock must never be held
while waiting for this numbering lock. The source count row is the shared
capacity lock: allocations by different payments cannot exceed its original
negative variance. Allocation IDs and original payment uniqueness provide
idempotency; original counts, captures and audits are never rewritten.

The operation appends an explicitly referenced +COUNT attribution and invokes
the existing official CONFIRMED_CHARGED late-sale resolver, which posts the
original sale/receipt and -SALE deduction. Any failure rolls back both sides.
Postconditions prove one original sale/receipt, reference/amount/scope, unchanged
count/capture/BOM/batch projection, ordered complete evidence prefix with one
official new event, and preserved prior audit rows. A legacy appender cannot
preserve unrelated top-level review metadata; this operation rejects such rows
before writing instead of silently losing those keys.

Net zero is guaranteed for the attributed bread SKU only. Other BOM components
retain their ordinary one-time official sale deductions. Existing allocated-SKU
balance and every batch quantity must be zero. This ensures the actual positive
COUNT trigger creates no batch, and the subsequent FIFO SALE consumes none.
No new production date, physical quantity or receiving document is invented.

## Release and verification

The additive migration is `20261214030000_attribute_late_fiuu_sale_to_count_loss.sql`.
Use `scripts/build-count-attribution-release.mjs` with the reviewed exact
migration SHA-256 and `--rehearse` first. It checks thirteen dependency definitions
(MD5 after removing CR only), owner, settings and execute ACLs, and refuses an
already recorded version. Its baseline catalog contains routine metadata only;
source commits, dirty state and migration checksum appear in the local manifest.
No recovery calls or merchant/payment IDs are in the migration/release builder.
An absent/different staging prerequisite is a failed compatibility gate, not an
applied migration. Compare the actual database definitions before any update.

The existing `npm test` suite runs a Vitest adapter for the shared disposable
PostgreSQL fixture. The optional direct runner is:

```
node supabase/tests/fiuu_vt_count_attribution_local.mjs
```

The fixture loads repository function bodies for official closed-shift posting,
wrapper, captured-pricing primitive, aggregate stock guard, document numbering,
latest balance-lock/movement logic, FIFO batch logic and review-event appender.
Four synthetic successful cases and adversarial rollback, capacity, scope,
fingerprint, provider conflict, history order/duplicate and after-sale metadata
fault cases execute in actual PostgreSQL WASM. No provider or live DB is called.
PGlite validates transaction behavior; it is not evidence of two independent
remote sessions contending. A real two-session lock/timeout rehearsal and the
exact intended Production four-case rollback rehearsal remain release evidence.

After a permitted commit, independently verify each allocation, +COUNT/-SALE
pair, unchanged allocated balance/batches/count/capture, all ordinary component
deductions, original snapshot receipts, audit history, and raw/operational daily
summaries. Do not restore a financial database or delete allocation history to
undo valid sales. Revoke the new entry point to stop future attributions and
apply a reviewed forward correction if necessary.
