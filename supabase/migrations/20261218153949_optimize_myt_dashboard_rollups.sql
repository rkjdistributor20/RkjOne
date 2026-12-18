SET LOCAL lock_timeout = '3s';

-- Keep the existing RLS and ledger rules while reading the month in sets.
CREATE OR REPLACE FUNCTION public.read_myt_pos_rollups(p_org_id uuid, p_branch_ids uuid[], p_from date, p_to date)
RETURNS TABLE (branch_id uuid, summary_date date, total_sales numeric, total_cash numeric,
 total_qr numeric, transaction_count bigint, void_count bigint, refund_count bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS $rollup$
 WITH date_bounds AS MATERIALIZED (
  SELECT CASE WHEN valid THEN p_from::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur' END AS start_at,
   CASE WHEN valid THEN (p_to + 1)::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur' END AS end_at
  FROM (SELECT CASE WHEN p_from >= DATE '1900-01-01' AND p_to <= DATE '9999-12-31'
   AND p_to >= p_from THEN p_to - p_from <= 62 END AS valid) dates
  WHERE valid
 ), scope AS MATERIALIZED (
  SELECT b.id, b.organization_id FROM public.branches b
  WHERE b.organization_id = p_org_id AND (p_branch_ids IS NULL OR b.id = ANY(p_branch_ids))
   AND (current_user = 'service_role' OR
    (b.organization_id = (SELECT public.organization_id()) AND public.has_branch_access(b.id)))
 ), late_checkout_ids AS (
  SELECT DISTINCT p.transaction_id
  FROM scope b JOIN public.pos_online_payments p
   ON (p.organization_id, p.branch_id) = (b.organization_id, b.id)
  CROSS JOIN date_bounds w
  WHERE p.created_at >= w.start_at AND p.created_at < w.end_at
   AND p.transaction_id IS NOT NULL AND p.paid_at IS NOT NULL AND p.provider <> 'manual_qr'
 ), candidates AS MATERIALIZED (
  SELECT t.id, t.organization_id, t.branch_id, t.shift_id, t.status, t.created_at, t.created_by,
   t.payment_method, t.total, t.cash_amount, t.change_amount, t.qr_amount
  FROM scope b JOIN public.pos_transactions t ON (t.organization_id, t.branch_id) = (b.organization_id, b.id)
  CROSS JOIN date_bounds w
  WHERE t.created_at >= w.start_at AND t.created_at < w.end_at
  UNION ALL
  SELECT t.id, t.organization_id, t.branch_id, t.shift_id, t.status, t.created_at, t.created_by,
   t.payment_method, t.total, t.cash_amount, t.change_amount, t.qr_amount
  FROM late_checkout_ids l JOIN public.pos_transactions t ON t.id = l.transaction_id
  JOIN scope b ON (t.organization_id, t.branch_id) = (b.organization_id, b.id)
  CROSS JOIN date_bounds w
  -- A valid checkout cannot be later than its sale. Only sales posted after the
  -- range can be recovered here, since sales inside the range are already selected.
  WHERE t.created_at >= CASE WHEN p_to <= DATE '9999-12-31'
   THEN (p_to + 1)::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur' END
 ), trial_sales AS MATERIALIZED (
  SELECT transaction_id FROM public.pos_trial_sale_markers
 ), trial_shifts AS MATERIALIZED (
  SELECT shift_id FROM public.pos_trial_shift_markers
 ), trial_payments AS MATERIALIZED (
  SELECT payment_id FROM public.pos_trial_payment_markers
 ), linked_payments AS MATERIALIZED (
  SELECT p.id, p.transaction_id, p.organization_id, p.branch_id, p.shift_id, p.status,
   p.paid_at, p.created_at, p.created_by, p.provider, p.amount_rm
  FROM public.pos_online_payments p
  WHERE p.organization_id = p_org_id AND p.transaction_id IS NOT NULL
   AND p.shift_id IN (SELECT DISTINCT shift_id FROM candidates)
 ), payment_proof AS (
  SELECT t.id,
   bool_or(m.payment_id IS NOT NULL) AS is_trial,
   bool_or(tender.exact AND p.status = 'PAID' AND p.paid_at IS NOT NULL) AS paid,
   min(p.created_at) FILTER (WHERE checkout.original) AS earliest_checkout,
   max(p.created_at) FILTER (WHERE checkout.original) AS latest_checkout
  FROM candidates t
  JOIN linked_payments p
   ON (p.transaction_id, p.organization_id, p.branch_id, p.shift_id) = (t.id, t.organization_id, t.branch_id, t.shift_id)
  LEFT JOIN trial_payments m ON m.payment_id = p.id
  CROSS JOIN LATERAL (SELECT t.payment_method IN ('QR', 'MIXED')
   AND t.qr_amount > 0 AND p.amount_rm = t.qr_amount AS exact) tender
  CROSS JOIN LATERAL (SELECT tender.exact AND p.provider <> 'manual_qr' AND p.paid_at IS NOT NULL
   AND p.created_by = t.created_by AND p.created_at <= t.created_at AS original) checkout
  GROUP BY t.id
 )
 SELECT t.branch_id, (sold.at AT TIME ZONE 'Asia/Kuala_Lumpur')::date,
  coalesce(sum(t.total) FILTER (WHERE t.status = 'COMPLETED'), 0),
  coalesce(sum(tender.cash) FILTER (WHERE t.status = 'COMPLETED'), 0),
  coalesce(sum(greatest(0, least(t.total - tender.cash, t.qr_amount)))
   FILTER (WHERE t.status = 'COMPLETED' AND proof.paid), 0),
  count(*) FILTER (WHERE t.status = 'COMPLETED'),
  count(*) FILTER (WHERE t.status = 'VOIDED'), count(*) FILTER (WHERE t.status = 'REFUNDED')
 FROM candidates t
 LEFT JOIN payment_proof proof ON proof.id = t.id
 CROSS JOIN date_bounds w
 CROSS JOIN LATERAL (SELECT coalesce(CASE WHEN proof.earliest_checkout = proof.latest_checkout
  THEN proof.earliest_checkout END, t.created_at) AS at) sold
 CROSS JOIN LATERAL (SELECT CASE WHEN t.payment_method IN ('CASH', 'MIXED')
  THEN greatest(0, least(t.total, t.cash_amount - t.change_amount)) ELSE 0 END AS cash) tender
 WHERE sold.at >= w.start_at AND sold.at < w.end_at AND proof.is_trial IS NOT TRUE
  AND NOT EXISTS (SELECT 1 FROM trial_sales m WHERE m.transaction_id = t.id)
  AND NOT EXISTS (SELECT 1 FROM trial_shifts m WHERE m.shift_id = t.shift_id)
 GROUP BY t.branch_id, (sold.at AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
$rollup$;
