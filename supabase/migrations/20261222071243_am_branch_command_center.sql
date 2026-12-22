SET LOCAL lock_timeout = '3s';

-- Keep branchless personal records and existing write policies. Restrict
-- branch-linked reads for AMs to the effective branch grants.
CREATE POLICY am_pos_payments_assigned_read ON public.pos_online_payments
 AS RESTRICTIVE FOR SELECT TO authenticated
 USING ((SELECT public.user_role()) IS DISTINCT FROM 'AREA_MANAGER' OR public.has_branch_access(branch_id));
CREATE POLICY am_maintenance_assigned_read ON public.maintenance_reports
 AS RESTRICTIVE FOR SELECT TO authenticated
 USING ((SELECT public.user_role()) IS DISTINCT FROM 'AREA_MANAGER' OR branch_id IS NULL OR public.has_branch_access(branch_id));
CREATE POLICY am_bookings_assigned_read ON public.bookings
 AS RESTRICTIVE FOR SELECT TO authenticated
 USING ((SELECT public.user_role()) IS DISTINCT FROM 'AREA_MANAGER' OR branch_id IS NULL OR public.has_branch_access(branch_id));
CREATE POLICY am_approvals_assigned_read ON public.approval_requests
 AS RESTRICTIVE FOR SELECT TO authenticated
 USING ((SELECT public.user_role()) IS DISTINCT FROM 'AREA_MANAGER' OR branch_id IS NULL OR public.has_branch_access(branch_id));

-- Read-only projection of the current checkout and close guard. Only counts
-- leave this routine. No device identifiers, payment payloads or attempt
-- credentials are exposed, and the shift close procedure is unmodified.
CREATE FUNCTION public.read_am_qr_position()
RETURNS TABLE (branch_id uuid, active bigint, blocked bigint, hq bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
 WITH scope AS MATERIALIZED (
  SELECT b.id,b.organization_id,rollout.branch_id IS NOT NULL AS defer
  FROM public.profiles u JOIN public.profile_branch_access g ON g.profile_id=u.id
  JOIN public.branches b ON b.id=g.branch_id AND b.organization_id=u.organization_id AND b.status='ACTIVE'
  LEFT JOIN public.pos_fiuu_vt_shift_close_rollout rollout ON rollout.branch_id=b.id
  WHERE u.id=auth.uid() AND u.role='AREA_MANAGER' AND u.status='ACTIVE'
 ), candidates AS MATERIALIZED (
  SELECT p.id,p.branch_id,p.status,p.expires_at,p.provider,p.sale_payload,p.transaction_id,p.paid_at,
   p.fiuu_vt_cashier_released_at,p.fiuu_vt_review_required,p.amount_rm,s.status='OPEN' AS open_shift,b.defer,
   EXISTS (SELECT 1 FROM public.pos_fiuu_vt_attempts a WHERE a.payment_id=p.id AND a.op_type='SALE'
    AND ((a.state IN ('PREPARED','LAUNCHED') AND coalesce(a.launch_lease_expires_at,a.expires_at)>statement_timestamp())
     OR (a.processing_lease_token IS NOT NULL AND a.processing_lease_expires_at>statement_timestamp()))) AS live_sale,
   EXISTS (SELECT 1 FROM public.pos_transactions t
     WHERE p.provider='manual_qr' AND (t.id,t.branch_id,t.shift_id,t.organization_id)=(p.transaction_id,p.branch_id,p.shift_id,p.organization_id)
     AND t.status='COMPLETED' AND t.payment_method IN ('QR','MIXED') AND t.qr_amount=p.amount_rm) AS posted_manual
  FROM scope b JOIN public.pos_online_payments p ON (p.branch_id,p.organization_id)=(b.id,b.organization_id)
  JOIN public.pos_shifts s ON (s.id,s.branch_id,s.organization_id)=(p.shift_id,p.branch_id,p.organization_id)
  WHERE (p.status IN ('PENDING','REPORTED','QUARANTINED','EXPIRED') OR p.fiuu_vt_review_required)
   AND (s.status='OPEN' OR p.fiuu_vt_review_required)
   AND NOT EXISTS (SELECT 1 FROM public.pos_trial_payment_markers m WHERE m.payment_id=p.id)
   AND NOT EXISTS (SELECT 1 FROM public.pos_trial_shift_markers m WHERE m.shift_id=s.id)
 ), classified AS (
  SELECT p.branch_id,p.open_shift,
   (p.fiuu_vt_review_required OR
     (p.provider='fiuu_vt' AND p.status IN ('PENDING','REPORTED') AND p.fiuu_vt_cashier_released_at IS NOT NULL)
     OR (p.posted_manual AND p.status IN ('PENDING','REPORTED','QUARANTINED') AND p.paid_at IS NULL AND p.amount_rm>0)
   ) AS hq,
   (p.status IN ('PENDING','REPORTED') AND (p.live_sale OR p.expires_at>statement_timestamp())) AS active,
   NOT coalesce((p.defer AND (
    (p.provider='fiuu_vt' AND p.sale_payload->>'payment_method'='QR'
     AND p.sale_payload->>'cash_amount' IN ('0','0.0','0.00') AND p.transaction_id IS NULL AND p.paid_at IS NULL
     AND ((p.status='QUARANTINED' AND p.fiuu_vt_review_required)
       OR (p.status IN ('PENDING','REPORTED') AND p.fiuu_vt_cashier_released_at IS NOT NULL)) AND NOT p.live_sale)
     OR (p.posted_manual AND p.status IN ('PENDING','REPORTED','QUARANTINED') AND p.paid_at IS NULL AND p.amount_rm>0)
   )),false) AND (
    p.status='REPORTED' OR (p.provider='fiuu' AND p.status='PENDING')
    OR (p.status='PENDING' AND coalesce(p.expires_at,'infinity'::timestamptz)>statement_timestamp())
    OR (p.provider IN ('fiuu','fiuu_vt','fiuu_cloudecr') AND p.status IN ('PENDING','EXPIRED') AND p.expires_at+interval '20 minutes'>statement_timestamp())
    OR (p.provider='fiuu_vt' AND p.status='QUARANTINED' AND p.fiuu_vt_review_required)
    OR (p.defer AND p.provider='fiuu_vt' AND p.status='PENDING')
   ) AS blocks_close
  FROM candidates p
 )
 SELECT b.id,count(*) FILTER (WHERE p.open_shift AND p.active AND p.blocks_close),
  count(*) FILTER (WHERE p.open_shift AND p.blocks_close AND p.active IS NOT TRUE),
  count(*) FILTER (WHERE p.hq)
 FROM scope b LEFT JOIN classified p ON p.branch_id=b.id GROUP BY b.id;
$$;
REVOKE ALL ON FUNCTION public.read_am_qr_position() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.read_am_qr_position() TO authenticated;
