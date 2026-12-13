-- Read-only POS evidence audit; no provider operations or financial mutations.
-- Categories describe DB evidence, not independent settlement confirmation.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
SELECT clock_timestamp() AS observed_at,count(*) AS migration_count,max(version) AS latest_version
FROM supabase_migrations.schema_migrations;
SELECT *,clock_timestamp()-last_success_at AS age FROM public.pos_fiuu_vt_recovery_heartbeat;
WITH classified AS (
 SELECT CASE
  WHEN p.status='PAID' AND (p.transaction_id IS NULL OR t.id IS NULL
    OR t.organization_id IS DISTINCT FROM p.organization_id
    OR t.branch_id IS DISTINCT FROM p.branch_id OR t.shift_id IS DISTINCT FROM p.shift_id
    OR t.created_by IS DISTINCT FROM p.created_by OR t.qr_amount IS DISTINCT FROM p.amount_rm)
    THEN 'Financial Mismatch'
  WHEN p.fiuu_vt_review_required OR p.status='QUARANTINED' THEN 'Manual Review Required'
  WHEN p.status='PAID' AND p.fiuu_vt_review_resolution='CONFIRMED_CHARGED' THEN 'Recovered'
  WHEN p.status='PAID' AND t.id IS NOT NULL THEN 'Confirmed Paid (POS ledger)'
  WHEN p.status='CANCELLED' AND p.fiuu_vt_review_resolution='CONFIRMED_NOT_CHARGED'
    THEN 'Confirmed Failed (official HQ resolution)'
  ELSE 'Pending Verification' END AS evidence_category,p.amount_rm
 FROM public.pos_online_payments p LEFT JOIN public.pos_transactions t ON t.id=p.transaction_id
 WHERE p.provider='fiuu_vt'
)
SELECT evidence_category,count(*) AS payments,sum(amount_rm) AS qr_amount_rm
FROM classified GROUP BY evidence_category ORDER BY evidence_category;
SELECT b.branch_code,b.status AS branch_status,count(p.id) AS payments,
 count(p.id) FILTER(WHERE p.status='PAID') AS paid,
 count(p.id) FILTER(WHERE p.status IN('PENDING','REPORTED')) AS unresolved,
 count(p.id) FILTER(WHERE p.fiuu_vt_review_required) AS finance_review,
 min(p.created_at) FILTER(WHERE p.status IN('PENDING','REPORTED') OR p.fiuu_vt_review_required) AS oldest_unresolved,
 (SELECT count(*) FROM public.pos_devices d WHERE d.branch_id=b.id AND d.organization_id=b.organization_id AND d.status='ACTIVE' AND d.asset_verified_at IS NOT NULL) AS verified_active_devices,
 (SELECT max(d.last_seen_at) FROM public.pos_devices d WHERE d.branch_id=b.id AND d.organization_id=b.organization_id AND d.status='ACTIVE') AS last_device_seen
FROM public.branches b LEFT JOIN public.pos_online_payments p
 ON p.branch_id=b.id AND p.organization_id=b.organization_id AND p.provider='fiuu_vt'
GROUP BY b.id,b.branch_code,b.status ORDER BY b.branch_code;
COMMIT;
