SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION report_internal.operational_sales(
  p_branches uuid[], p_start timestamptz, p_end timestamptz, p_shifts uuid[],
  p_staff uuid, p_transaction uuid, p_trial boolean
) RETURNS TABLE (
  transaction_id uuid, branch_id uuid, shift_id uuid, cashier_id uuid,
  transaction_number text, status text, sold_at timestamptz, payment_confirmed_at timestamptz,
  reversed_at timestamptz, reversal_reason text, transaction_total numeric, discount_amount numeric, recorded_sales numeric,
  net_sales numeric, cash numeric, qr numeric, other numeric, confirmed numeric,
  sales_count integer, qr_expected numeric, tender_incomplete boolean, payment_duplicate boolean
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS $sales$
  WITH scope AS MATERIALIZED (
    SELECT b.id, b.organization_id FROM report_internal.branches(NULL) b
    WHERE b.id = ANY(p_branches) AND (SELECT public.user_role()) IN ('SUPER_ADMIN', 'ADMIN', 'AREA_MANAGER')
  ),
  late_checkouts AS (
    SELECT DISTINCT p.transaction_id
    FROM scope b JOIN public.pos_online_payments p ON (p.organization_id,p.branch_id) = (b.organization_id,b.id)
    WHERE p_start IS NOT NULL AND p.created_at >= p_start AND p.created_at < p_end
      AND p.paid_at IS NOT NULL AND p.provider <> 'manual_qr' AND p.transaction_id IS NOT NULL
      AND (p_transaction IS NULL OR p.transaction_id = p_transaction)
      AND (p_shifts IS NULL OR p.shift_id = ANY(p_shifts))
      AND (p_staff IS NULL OR p.created_by = p_staff)
  ),
  candidates AS MATERIALIZED (
    SELECT t.id, t.organization_id, t.branch_id, t.shift_id, t.created_by, t.transaction_number,
      t.status, t.created_at, t.voided_at, t.refunded_at, t.void_reason, t.refund_reason,
      t.total, t.discount, t.payment_method, t.cash_amount, t.change_amount, t.qr_amount
    FROM scope b JOIN public.pos_transactions t ON (t.organization_id,t.branch_id) = (b.organization_id,b.id)
    WHERE ((p_start IS NOT NULL AND t.created_at >= p_start AND t.created_at < p_end
       AND (p_shifts IS NULL OR t.shift_id = ANY(p_shifts)))
       OR (p_start IS NULL AND p_end IS NULL AND t.shift_id = ANY(p_shifts)))
      AND (p_transaction IS NULL OR t.id = p_transaction)
      AND (p_staff IS NULL OR t.created_by = p_staff)
    UNION ALL
    SELECT t.id, t.organization_id, t.branch_id, t.shift_id, t.created_by, t.transaction_number,
      t.status, t.created_at, t.voided_at, t.refunded_at, t.void_reason, t.refund_reason,
      t.total, t.discount, t.payment_method, t.cash_amount, t.change_amount, t.qr_amount
    FROM late_checkouts l JOIN public.pos_transactions t ON t.id = l.transaction_id
    JOIN scope b ON (t.organization_id,t.branch_id) = (b.organization_id,b.id)
    -- Checkout evidence may move a sale earlier, so only later postings
    -- outside the first query's window can produce additional in-range rows.
    WHERE t.created_at >= p_end
      AND (p_shifts IS NULL OR t.shift_id = ANY(p_shifts))
      AND (p_staff IS NULL OR t.created_by = p_staff)
  ),
  trial_sales AS MATERIALIZED (SELECT transaction_id FROM public.pos_trial_sale_markers),
  trial_shifts AS MATERIALIZED (
    SELECT s.id, s.organization_id, s.branch_id FROM public.pos_trial_shift_markers m
    JOIN public.pos_shifts s ON s.id = m.shift_id
  ),
  trial_payments AS MATERIALIZED (SELECT payment_id FROM public.pos_trial_payment_markers),
  linked_payments AS MATERIALIZED (
    SELECT p.id, p.organization_id, p.branch_id, p.shift_id, p.transaction_id, p.paid_at,
      p.created_at, p.created_by, p.status, p.provider, p.amount_rm
    FROM public.pos_online_payments p
    WHERE p.organization_id = (SELECT public.organization_id()) AND p.transaction_id IS NOT NULL
      AND p.shift_id IN (SELECT DISTINCT shift_id FROM candidates)
  ),
  payment_proof AS (
    SELECT t.id, bool_or(m.payment_id IS NOT NULL) AS is_trial,
      min(p.paid_at) FILTER (WHERE proof.confirmed) AS paid_at,
      count(*) FILTER (WHERE proof.confirmed) AS paid_matches,
      min(p.created_at) FILTER (WHERE proof.original_checkout) AS first_checkout,
      count(DISTINCT p.created_at) FILTER (WHERE proof.original_checkout) AS checkout_times
    FROM candidates t JOIN linked_payments p
      ON (p.transaction_id,p.organization_id,p.branch_id,p.shift_id) = (t.id,t.organization_id,t.branch_id,t.shift_id)
    LEFT JOIN trial_payments m ON m.payment_id = p.id
    CROSS JOIN LATERAL (SELECT t.payment_method IN ('QR', 'MIXED')
      AND t.qr_amount > 0 AND p.amount_rm = t.qr_amount AS exact_tender) tender
    CROSS JOIN LATERAL (SELECT
      tender.exact_tender AND p.status = 'PAID' AND p.paid_at IS NOT NULL AS confirmed,
      tender.exact_tender AND p.provider <> 'manual_qr' AND p.paid_at IS NOT NULL
        AND p.created_by = t.created_by AND p.created_at <= t.created_at AS original_checkout
    ) proof
    GROUP BY t.id
  )
  SELECT t.id, t.branch_id, t.shift_id, t.created_by, t.transaction_number, t.status::text,
    basis.sold_at, payment.paid_at,
    CASE t.status WHEN 'VOIDED' THEN t.voided_at WHEN 'REFUNDED' THEN t.refunded_at END,
    CASE t.status WHEN 'VOIDED' THEN t.void_reason WHEN 'REFUNDED' THEN t.refund_reason END,
    t.total, t.discount, CASE WHEN t.status = 'COMPLETED' THEN t.total ELSE 0 END,
    CASE WHEN t.status = 'COMPLETED' AND valid.tender AND parts.cash + parts.qr = t.total THEN t.total ELSE 0 END,
    parts.cash, parts.qr, 0::numeric, parts.cash + parts.qr,
    (t.status = 'COMPLETED')::integer, tender.qr, t.status = 'COMPLETED' AND NOT valid.tender,
    coalesce(payment.paid_matches > 1 OR payment.checkout_times > 1, false)
  FROM candidates t LEFT JOIN payment_proof payment ON payment.id = t.id
  LEFT JOIN trial_sales sale_marker ON sale_marker.transaction_id = t.id
  LEFT JOIN trial_shifts shift_marker
    ON (shift_marker.id,shift_marker.organization_id,shift_marker.branch_id) = (t.shift_id,t.organization_id,t.branch_id)
  -- Conflicting original checkout timestamps cannot safely move a legacy
  -- sale to a different day. Keep its recorded timestamp and flag the case.
  CROSS JOIN LATERAL (
    SELECT coalesce(CASE WHEN payment.checkout_times = 1 THEN payment.first_checkout END, t.created_at) AS sold_at
  ) basis
  CROSS JOIN LATERAL (
    SELECT CASE WHEN t.payment_method IN ('CASH', 'MIXED')
      THEN greatest(0, t.cash_amount - t.change_amount) ELSE 0 END AS cash,
      CASE WHEN t.payment_method IN ('QR', 'MIXED') THEN greatest(0, t.qr_amount) ELSE 0 END AS qr
  ) tender
  CROSS JOIN LATERAL (
    SELECT t.total >= 0 AND t.cash_amount >= t.change_amount AND t.change_amount >= 0 AND t.qr_amount >= 0
      AND tender.cash + tender.qr = t.total
      AND CASE t.payment_method
        WHEN 'CASH' THEN t.qr_amount = 0
        WHEN 'QR' THEN t.cash_amount = 0 AND t.change_amount = 0
        WHEN 'MIXED' THEN tender.cash > 0 AND tender.qr > 0
        ELSE false END AS tender
  ) valid
  CROSS JOIN LATERAL (
    -- Net total already includes discounts. Reversals change the original
    -- status and write inventory movements, not a second financial sale.
    -- A part is counted once even if several payment attempts match.
    SELECT CASE WHEN t.status = 'COMPLETED' THEN greatest(0, least(t.total, tender.cash)) ELSE 0 END AS cash
  ) cash_part
  CROSS JOIN LATERAL (
    SELECT cash_part.cash, CASE WHEN t.status = 'COMPLETED' AND payment.paid_at IS NOT NULL
      THEN greatest(0, least(t.total - cash_part.cash, tender.qr)) ELSE 0 END AS qr
  ) parts
  WHERE (sale_marker.transaction_id IS NOT NULL OR shift_marker.id IS NOT NULL OR payment.is_trial IS TRUE) = p_trial
    AND (p_start IS NULL OR (basis.sold_at >= p_start AND basis.sold_at < p_end))
    AND (p_shifts IS NULL OR t.shift_id = ANY(p_shifts))
    AND (p_staff IS NULL OR t.created_by = p_staff)
$sales$;

-- Reuse the authorized shift rows across sales, attendance, and review cases.
-- Select candidate payment rows in one pass. An exact sale link still takes
-- precedence so attempts for an in-scope sale can lie outside the date window.
DO $report_plan$
DECLARE
 v_definition text := pg_get_functiondef(
  'public.read_operational_report(text,date,date,uuid,uuid,uuid,uuid,uuid,text,integer,integer,text)'::regprocedure);
 v_optimized text;
 v_attempts text := $attempts$
  attempts AS MATERIALIZED (
    SELECT p.id, p.branch_id, p.shift_id, p.transaction_id, p.created_by, p.status, p.amount_rm,
      p.created_at, p.paid_at, p.fiuu_vt_review_required
    FROM public.pos_online_payments p
    WHERE p.organization_id = v_org AND p.branch_id = ANY(v_branches)
      AND (p.status IN ('PENDING', 'REPORTED', 'QUARANTINED', 'PAID') OR p.fiuu_vt_review_required)
      AND (
        (p.created_at >= v_start AND p.created_at < v_end
          AND (p_shift_id IS NULL OR p.shift_id = p_shift_id)
          AND (p_transaction_id IS NULL OR p.transaction_id = p_transaction_id))
        OR p.transaction_id IN (SELECT transaction_id FROM sales)
      )
  ),
$attempts$;
 v_attempt_start integer := strpos(v_definition, '  attempt_ids AS (');
 v_attempt_end integer := strpos(v_definition, '  attempt_cases AS MATERIALIZED (');
BEGIN
 IF v_attempt_start = 0 OR v_attempt_end <= v_attempt_start
   OR strpos(v_definition, 'known_shifts AS NOT MATERIALIZED (') = 0
   OR strpos(v_definition, 'FROM attempt_ids a JOIN public.pos_online_payments p ON p.id = a.id') = 0
   OR strpos(v_definition, 'WHERE flags.case_type IS NOT NULL') = 0 THEN
  RAISE EXCEPTION 'Operational report differs from the reviewed definition';
 END IF;
 v_optimized := left(v_definition, v_attempt_start - 1) || v_attempts || substr(v_definition, v_attempt_end);
 v_optimized := replace(v_optimized, 'known_shifts AS NOT MATERIALIZED (', 'known_shifts AS MATERIALIZED (');
 v_optimized := replace(v_optimized,
  'FROM attempt_ids a JOIN public.pos_online_payments p ON p.id = a.id', 'FROM attempts p');
 v_optimized := replace(v_optimized, 'WHERE flags.case_type IS NOT NULL',
  $within$WHERE flags.case_type IS NOT NULL
      AND (s.transaction_id IS NOT NULL OR (p.created_at >= v_start AND p.created_at < v_end
        AND (p_shift_id IS NULL OR p.shift_id = p_shift_id)
        AND (p_transaction_id IS NULL OR p.transaction_id = p_transaction_id)))$within$);
 EXECUTE v_optimized;
END;
$report_plan$;

-- Month-wide results have large intermediate sets whose row counts are
-- underestimated by the generic function plan. Prefer set joins for this RPC.
ALTER FUNCTION public.read_operational_report(text,date,date,uuid,uuid,uuid,uuid,uuid,text,integer,integer,text)
 SET enable_nestloop TO off;
ALTER FUNCTION public.read_operational_report(text,date,date,uuid,uuid,uuid,uuid,uuid,text,integer,integer,text)
 SET jit TO off;
