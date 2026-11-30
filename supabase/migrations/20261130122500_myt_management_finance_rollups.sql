-- Switch readers and the explicit report generator only. This migration does
-- not post, repair, backfill or otherwise write any existing business rows.
BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE FUNCTION public.read_myt_pos_rollups(p_org_id uuid, p_branch_ids uuid[], p_from date, p_to date)
RETURNS TABLE (branch_id uuid, summary_date date, total_sales numeric, total_cash numeric,
  total_qr numeric, transaction_count bigint, void_count bigint, refund_count bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS $rollup$
 WITH date_bounds AS (
  SELECT p_from::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur' AS start_at,
    (p_to + 1)::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur' AS end_at
  WHERE p_from >= DATE '1900-01-01' AND p_to <= DATE '9999-12-31'
    AND p_to >= p_from AND p_to::timestamp - p_from::timestamp <= INTERVAL '62 days'
 ), scope AS MATERIALIZED (
  SELECT b.id, b.organization_id FROM public.branches b
  WHERE b.organization_id = p_org_id AND (p_branch_ids IS NULL OR b.id = ANY(p_branch_ids))
    AND (current_user = 'service_role' OR
      (b.organization_id = (SELECT public.organization_id()) AND public.has_branch_access(b.id)))
 ), candidates AS (
  SELECT t.id FROM scope b JOIN public.pos_transactions t ON (t.organization_id,t.branch_id) = (b.organization_id,b.id)
  CROSS JOIN date_bounds w WHERE t.created_at >= w.start_at AND t.created_at < w.end_at
  UNION
  -- A recovered QR can post after midnight. Include the original attempt
  -- and validate all identifiers, tender and checkout evidence below.
  SELECT p.transaction_id FROM scope b JOIN public.pos_online_payments p
    ON (p.organization_id,p.branch_id) = (b.organization_id,b.id)
  CROSS JOIN date_bounds w WHERE p.created_at >= w.start_at AND p.created_at < w.end_at
    AND p.transaction_id IS NOT NULL AND p.paid_at IS NOT NULL AND p.provider <> 'manual_qr'
 )
 SELECT t.branch_id, (sold.at AT TIME ZONE 'Asia/Kuala_Lumpur')::date,
   coalesce(sum(t.total) FILTER (WHERE t.status = 'COMPLETED'), 0),
   coalesce(sum(tender.cash) FILTER (WHERE t.status = 'COMPLETED'), 0),
   coalesce(sum(greatest(0, least(t.total - tender.cash, t.qr_amount)))
     FILTER (WHERE t.status = 'COMPLETED' AND proof.paid), 0),
   count(*) FILTER (WHERE t.status = 'COMPLETED'),
   count(*) FILTER (WHERE t.status = 'VOIDED'), count(*) FILTER (WHERE t.status = 'REFUNDED')
 FROM candidates c JOIN public.pos_operational_transactions t ON t.id = c.id
 JOIN scope b ON (t.organization_id,t.branch_id) = (b.organization_id,b.id)
 CROSS JOIN date_bounds w
 CROSS JOIN LATERAL (
  SELECT coalesce(bool_or(p.status = 'PAID' AND p.paid_at IS NOT NULL),false) AS paid,
   min(p.created_at) FILTER (WHERE checkout.valid) AS original_at,
   count(DISTINCT p.created_at) FILTER (WHERE checkout.valid) AS checkout_times
  FROM public.pos_online_payments p
  CROSS JOIN LATERAL (SELECT p.provider <> 'manual_qr' AND p.paid_at IS NOT NULL
    AND p.created_by = t.created_by AND p.created_at <= t.created_at AS valid) checkout
  WHERE (p.transaction_id,p.organization_id,p.branch_id,p.shift_id) = (t.id,t.organization_id,t.branch_id,t.shift_id)
    AND t.payment_method IN ('QR','MIXED') AND t.qr_amount > 0 AND p.amount_rm = t.qr_amount
 ) proof
 CROSS JOIN LATERAL (SELECT coalesce(CASE WHEN proof.checkout_times = 1 THEN proof.original_at END,t.created_at) AS at) sold
 CROSS JOIN LATERAL (SELECT CASE WHEN t.payment_method IN ('CASH','MIXED')
   THEN greatest(0, least(t.total, t.cash_amount - t.change_amount)) ELSE 0 END AS cash) tender
 WHERE sold.at >= w.start_at AND sold.at < w.end_at
   AND NOT EXISTS (SELECT 1 FROM public.pos_trial_shift_markers m WHERE m.shift_id = t.shift_id)
 GROUP BY t.branch_id, (sold.at AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
$rollup$;

REVOKE ALL ON FUNCTION public.read_myt_pos_rollups(uuid,uuid[],date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.read_myt_pos_rollups(uuid,uuid[],date,date) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_dashboard_snapshot(p_org_id uuid, p_branch_ids uuid[] DEFAULT NULL)
RETURNS TABLE (organization_id uuid, sales_today numeric, sales_this_week numeric, sales_this_month numeric,
  pending_approvals bigint, critical_stock_count bigint, low_stock_count bigint, outstanding_cash numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $snapshot$
 WITH params AS (
  SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS today,
    date_trunc('week',now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS monday,
    date_trunc('month',now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS month_start
 )
 SELECT p_org_id,
   coalesce(sum(r.total_sales) FILTER (WHERE r.summary_date = p.today),0),
   coalesce(sum(r.total_sales) FILTER (WHERE r.summary_date >= p.monday),0),
   coalesce(sum(r.total_sales) FILTER (WHERE r.summary_date >= p.month_start),0),
   (SELECT count(*) FROM public.approval_requests a WHERE a.organization_id=p_org_id AND a.status='PENDING'
     AND (p_branch_ids IS NULL OR a.branch_id=ANY(p_branch_ids))),
   0::bigint, 0::bigint,
   (SELECT coalesce(sum(c.amount),0) FROM public.finance_collections c
     WHERE c.organization_id=p_org_id AND c.status='PENDING' AND (p_branch_ids IS NULL OR c.branch_id=ANY(p_branch_ids)))
 FROM params p LEFT JOIN LATERAL public.read_myt_pos_rollups(p_org_id,p_branch_ids,least(p.monday,p.month_start),p.today) r ON true;
$snapshot$;
-- Existing dashboard_stats SELECT for service_role also needs the lateral RPC.
GRANT EXECUTE ON FUNCTION public.get_dashboard_snapshot(uuid,uuid[]) TO service_role;

CREATE OR REPLACE VIEW public.dashboard_stats WITH (security_invoker=true) AS
 SELECT o.id AS organization_id, snap.sales_today, snap.sales_this_week, snap.sales_this_month,
  snap.pending_approvals,
  (SELECT count(*) FROM public.inventory_balances b JOIN public.stock_items s ON s.id=b.stock_item_id
   WHERE b.organization_id=o.id AND s.critical_threshold IS NOT NULL AND b.quantity<=s.critical_threshold) AS critical_stock_count,
  (SELECT count(*) FROM public.inventory_balances b JOIN public.stock_items s ON s.id=b.stock_item_id
   WHERE b.organization_id=o.id AND s.min_threshold IS NOT NULL AND b.quantity<=s.min_threshold
    AND (s.critical_threshold IS NULL OR b.quantity>s.critical_threshold)) AS low_stock_count,
  snap.outstanding_cash
 FROM public.organizations o
 CROSS JOIN LATERAL public.get_dashboard_snapshot(o.id,NULL) snap
 WHERE o.status='ACTIVE';

CREATE OR REPLACE FUNCTION public.generate_daily_financial_report(p_report_date date, p_branch_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $finance$
DECLARE
 v_user_id uuid := auth.uid();
 v_org_id uuid := public.organization_id();
 v_total_qr numeric;
 v_total_cash numeric;
 v_total_banked numeric;
 v_total_verified numeric;
 v_outstanding numeric;
 v_id uuid;
 v_start timestamptz;
 v_end timestamptz;
 v_metadata jsonb;
BEGIN
 IF v_user_id IS NULL OR v_org_id IS NULL OR public.user_role() IS NULL OR
    public.user_role() NOT IN ('SUPER_ADMIN','ADMIN','FINANCE','OPERATION_MANAGER') THEN
  RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Akses laporan kewangan ditolak';
 END IF;
 IF p_report_date IS NULL OR p_report_date < DATE '1900-01-01' OR
   p_report_date > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date THEN
  RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Tarikh laporan MYT tidak sah';
 END IF;
 IF p_branch_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM public.branches b WHERE b.organization_id=v_org_id AND b.id=p_branch_id AND public.has_branch_access(b.id)
 ) THEN
  RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Akses cawangan laporan ditolak';
 END IF;
 v_start := p_report_date::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur';
 v_end := (p_report_date + 1)::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur';
 SELECT coalesce(sum(r.total_qr),0),coalesce(sum(r.total_cash),0) INTO v_total_qr,v_total_cash
 FROM public.read_myt_pos_rollups(v_org_id,
   CASE WHEN p_branch_id IS NULL THEN NULL ELSE ARRAY[p_branch_id] END,p_report_date,p_report_date) r;
 SELECT coalesce(sum(b.amount),0),coalesce(sum(b.amount) FILTER (WHERE b.verified_at IS NOT NULL),0)
 INTO v_total_banked,v_total_verified
 FROM public.bank_in_records b JOIN public.finance_collections c
  ON (c.id,c.organization_id)=(b.collection_id,b.organization_id)
 WHERE b.organization_id=v_org_id AND b.banked_at >= v_start AND b.banked_at < v_end
  AND b.status IN ('BANKED','VERIFIED') AND public.has_branch_access(c.branch_id)
  AND (p_branch_id IS NULL OR c.branch_id=p_branch_id)
  AND (c.shift_id IS NULL OR EXISTS (
   SELECT 1 FROM public.pos_operational_shifts s
   WHERE (s.id,s.organization_id,s.branch_id)=(c.shift_id,c.organization_id,c.branch_id)
  ));
 SELECT coalesce(sum(c.amount),0) INTO v_outstanding FROM public.finance_collections c
 WHERE c.organization_id=v_org_id AND c.status IN ('PENDING','COLLECTED')
  AND ((c.branch_id IS NOT NULL AND public.has_branch_access(c.branch_id)
       AND (p_branch_id IS NULL OR c.branch_id=p_branch_id))
    OR (p_branch_id IS NULL AND c.branch_id IS NULL))
  AND (c.shift_id IS NULL OR EXISTS (
   SELECT 1 FROM public.pos_operational_shifts s
   WHERE (s.id,s.organization_id,s.branch_id)=(c.shift_id,c.organization_id,c.branch_id)
  ));

 v_metadata := jsonb_build_object('basis','MYT_LEDGER_V1','time_zone','Asia/Kuala_Lumpur',
   'generated_by',v_user_id,'branch_filter',p_branch_id);

 -- Manual generation only. Keep prior unscoped legacy rows as history and
 -- serialize re-generation of NULL-branch MYT rows (ordinary UNIQUE permits NULL).
 IF p_branch_id IS NULL THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(v_org_id::text || ':' || p_report_date::text || ':finance-myt',0));
  SELECT r.id INTO v_id FROM public.daily_financial_reports r
   WHERE r.organization_id=v_org_id AND r.report_date=p_report_date AND r.branch_id IS NULL
    AND r.report_data->>'basis'='MYT_LEDGER_V1'
   ORDER BY r.generated_at DESC,r.id LIMIT 1;
  IF v_id IS NOT NULL THEN
   UPDATE public.daily_financial_reports SET total_qr=v_total_qr,total_cash_collected=v_total_cash,
     total_banked=v_total_banked,total_verified=v_total_verified,outstanding_cash=v_outstanding,
     report_data=v_metadata,generated_at=now() WHERE id=v_id;
  END IF;
 END IF;
 IF v_id IS NULL THEN
  INSERT INTO public.daily_financial_reports(organization_id,report_date,branch_id,total_qr,
    total_cash_collected,total_banked,total_verified,outstanding_cash,report_data)
  VALUES (v_org_id,p_report_date,p_branch_id,v_total_qr,v_total_cash,v_total_banked,v_total_verified,v_outstanding,v_metadata)
  ON CONFLICT (organization_id,report_date,branch_id) DO UPDATE SET
    total_qr=excluded.total_qr,total_cash_collected=excluded.total_cash_collected,
    total_banked=excluded.total_banked,total_verified=excluded.total_verified,
    outstanding_cash=excluded.outstanding_cash,report_data=excluded.report_data,generated_at=now()
  RETURNING id INTO v_id;
 END IF;
 RETURN jsonb_build_object('report_id',v_id,'report_date',p_report_date,'total_qr',v_total_qr,
   'total_cash',v_total_cash,'total_banked',v_total_banked,'outstanding_cash',v_outstanding,'basis','MYT_LEDGER_V1');
END;
$finance$;

REVOKE EXECUTE ON FUNCTION public.generate_daily_financial_report(date,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_daily_financial_report(date,uuid) TO authenticated;
COMMIT;
