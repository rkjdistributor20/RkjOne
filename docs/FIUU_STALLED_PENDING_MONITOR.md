# Aged Fiuu VT PENDING operational attention

An expired intent can remain PENDING when the tablet disappears before a
callback or cashier release. This is not proof of failure, cancellation or no
charge. The added observer never launches a provider operation and never changes
payment, attempt, lane, sale, receipt, shift or inventory state.

The service-only inspector reads at most 101 aged candidates per active branch,
across at most 36 canonical branch codes. It reports the first 100 and a separate
truncated-branch counter. Expiry must be at least 20 minutes old; a missing expiry
requires creation at least 35 minutes old. QUARANTINED historical reviews are
excluded. Active launch/processing leases, received callbacks and a recent exact
stored success defer operational notification while normal recovery works.
After five minutes, a still-PENDING stored success is attention-worthy too.

The per-organization observation retains the union of the current requested
roster and previously observed active branches. A healthy subset cannot clear
another branch's existing alert. The actual inspection roster is stored in
`pos_fiuu_vt_stalled_pending_monitor.branch_codes`. The worker's ordinary
observation `branch_codes` continues to describe its configured callback-recovery
run; the separate `stalled_*` counters describe the retained organizational
inspection scope. They are bounded observations, not exact global backlog counts
when truncation is nonzero. Monitoring failure returns HTTP503 after ordinary
recovery, rather than publishing a false successful heartbeat.

Notifications go only to active SUPER_ADMIN, ADMIN and FINANCE profiles of the
same organization. One batch per organization per hour is allowed; resolution
and a later recurrence can open a new batch. Notifications contain no payment
identity or callback payload. Only the private operational table and notification
records are written. Both the table and inspector deny direct ordinary-client
access; service_role may inspect and read the result table, not update it.

Finance retains the actual PENDING status and exposes aged rows even when no
callback exists. Its message explicitly keeps the final outcome unknown. This
visibility does not enable a new financial resolution or declare provider failure.

Deploy the strict metadata migration before the worker/API code. The builder
requires the exact reviewed existing observation routine, owner, ACL and config,
extends only its numeric counter whitelist, verifies complete remaining identity,
and registers canonical LF migration source atomically. Staging missing that
baseline must stop; do not weaken the prerequisite check. Rehearsal artifacts
end in ROLLBACK and make no persistent operational or financial change.
