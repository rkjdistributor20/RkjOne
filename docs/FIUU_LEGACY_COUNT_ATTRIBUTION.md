# Legacy approved-count attribution for a verified Fiuu sale

Some historical stock counts predate immutable POS count captures. Their absence
does not erase an original approved request, the staff quantities it records, or
the corresponding posted stock journal. The existing capture-based attribution
migration remains unchanged. A separate restricted workflow handles the narrow
legacy case and records its different evidence basis explicitly.

This workflow does not establish a witnessed goods handoff. Its accounting basis
is a verified original paid order allocated partially to otherwise unexplained
negative stock-count variance in the same first count period. It must never be
used to manufacture a goods receipt or to label an uncertain payment successful.

## Required evidence

- An untouched, audited, authenticated Fiuu portal proof matching the original
  order, merchant, gross MYR amount and provider reference.
- The original closed shift, original cashier, captured item prices and an
  unresolved review attached to the shift closure.
- A legacy approved count and its contemporaneous approved request, with matching
  organization, branch, actors, timestamps and recorded physical quantities.
- The first approved count after both the original intent and provider payment,
  plus the preceding approved count and complete intervening ledger arithmetic.
- The entire grouped stock-count item vector and actual posted COUNT delta.
  Positive and negative batch lines must be summed before deriving capacity.
  AI estimates and a selected negative line are not allocation capacity.
- An unchanged original BOM, no competing unresolved or late-posted stock claim
  in the period, and no provider reversal, active attempt or nearby sale requiring
  separate ownership review.

## Restricted operation

The allocation vector contains exactly one 1 PCS bread requirement and one GRAM
ingredient requirement from the original BOM. Each allocated current balance and
every allocated batch quantity must be zero. Other BOM components pass through
the ordinary official sale deductions and may consume their existing batches.

Under source-count and inventory locks, each allocated component receives one
audited corrective COUNT credit, followed by one call to the existing official
closed-shift resolver. That resolver creates the original sale, tender, receipt
and deductions. Each allocated balance returns to zero. Any failed guard or
postcondition rolls back the entire operation, including both credits.

Allocation budgets include the existing capture-based allocation table and the
new legacy allocation table. Budget enforcement must apply in both directions;
the same original count loss cannot fund another sale through a different route.

The workflow preserves original count documents, requests, item rows, journals,
payment evidence order and allocated batch projections. It appends an audit that
identifies the legacy request as its source and explicitly denies any claim of
immutable capture or witnessed handoff. Repeated identical calls return the
verified existing result; conflicting or corrupted results require review.

## Release and financial verification

Use the exact reviewed migration and metadata prerequisites. Rehearse DDL with
rollback, verify registration and privileges, and keep service-role users unable
to write either allocation table directly. No ordinary authenticated or anonymous
caller may execute the recovery functions.

The additive migration is
`20261214093000_attribute_legacy_fiuu_count_losses.sql`, reviewed LF SHA256
`57c205c0bedb6c0bdb4e5ee06cfe5d3a708f44e711eac9f92f1890d8fb26e274`.
`scripts/build-legacy-count-attribution-release.mjs` validates that source and
sixteen exact routine definitions, owners, configurations and ACLs. The frozen
metadata-only rehearsal is
`scripts/releases/fiuu-legacy-count-metadata-rehearsal.sql`; it ends in rollback
and invokes no payment-specific recovery.

Before a real recovery, export the exact prepared evidence pins and source rows.
Run the actual financial operation inside a transaction ending in rollback and
independently verify original cashier/branch/shift, captured item prices, one
receipt, one tender, two corrective journals, ordinary BOM deductions, unchanged
source documents and the permitted closed-shift counter increments. Verify that
the rollback restores the original records. Only then execute and independently
verify the single eligible recovery through the same official workflow.
`scripts/templates/fiuu-legacy-count-financial-verification.sql` contains the
independent verification body with named placeholders. Keep reviewed real case
values and all resulting financial exports outside Git.

This workflow supplies no authority for a second nearby basket without goods or
replacement-payment evidence. Zero or positive grouped count variance cannot be
turned into negative capacity. Missing provider records, timeout and expiry are
also insufficient to confirm that a customer was not charged.

## Stop further recovery safely

If a critical anomaly appears, revoke service-role execution of the new prepare
and resolve functions and stop invoking this route. Retain both allocation audit
tables, their recorded source pins and the shared capacity protection. Do not
delete a valid sale, undo its financial entries, erase attribution history or
remove the budget protection as a software rollback. Reconcile any discrepancy
through the official Finance workflow using the original evidence.

The change is a backend-only recovery path. It introduces no Android protocol,
cashier checkout behavior, payment-provider call or new customer charge.

## Observed Production release

On 14 December 2026 MYT, source release `08b1992` was observed through the live
release API and health returned ready. The exact migration was registered with
source MD5 `363e10e11569543f76d2cc8ef5fe594c` after a successful Production DDL
rollback rehearsal. The executed release controller matched the separate builder
output SHA256 `158b80ff4b567c5a85818636f6409e6e6724cf21e4b8593a413af01aa02db130`.

One recovery passed an actual complete financial rollback rehearsal and was then
committed at 09:40:55. Independent postverification confirmed two captured-price
items, one receipt/tender, six ordinary SALE movements, two corrective credits,
unchanged source and allocated batches, full history prefix and all raw and
operational daily metrics. Private case identifiers and exports remain outside Git.
At 09:46:31, organization checks found no missing paid receipts, duplicate sale
links, duplicate receipts or negative stock. The independent backend heartbeat
covered all 36 branches with HTTP200 and no configuration/review errors.
