-- Finance-only posting of already captured DuitNow VT payments when local
-- STATUS retries failed. The original authenticated SALE and external portal
-- evidence must agree; this is neither a provider call nor a synthetic callback.
CREATE OR REPLACE FUNCTION public.resolve_pos_fiuu_vt_portal_capture(
  p_payment_id UUID,
  p_actor_id UUID,
  p_order_id TEXT,
  p_provider_transaction_id TEXT,
  p_amount_rm NUMERIC,
  p_provider_paid_at TIMESTAMPTZ,
  p_notes TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_shift_id UUID;
  v_shift public.pos_shifts%ROWTYPE;
  v_payment public.pos_online_payments%ROWTYPE;
  v_now TIMESTAMPTZ := clock_timestamp();
  v_sale_attempt UUID;
  v_result JSONB;
  v_receipt_number TEXT;
BEGIN
  IF p_payment_id IS NULL OR p_actor_id IS NULL
    OR p_order_id IS DISTINCT FROM 'RKJ_' || upper(replace(p_payment_id::text, '-', ''))
    OR COALESCE(p_provider_transaction_id, '') !~ '^[0-9]{6,30}$'
    OR p_amount_rm IS NULL OR p_amount_rm <= 0 OR p_amount_rm <> round(p_amount_rm, 2)
    OR p_provider_paid_at IS NULL OR NOT isfinite(p_provider_paid_at)
    OR p_provider_paid_at > v_now OR length(btrim(COALESCE(p_notes, ''))) NOT BETWEEN 10 AND 1000 THEN
    RAISE EXCEPTION 'Invalid Fiuu Portal capture evidence';
  END IF;
  SELECT shift_id INTO v_shift_id FROM public.pos_online_payments
  WHERE id = p_payment_id AND provider = 'fiuu_vt';
  SELECT * INTO v_shift FROM public.pos_shifts WHERE id = v_shift_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original Fiuu VT shift not found'; END IF;
  SELECT * INTO v_payment FROM public.pos_online_payments
  WHERE id = p_payment_id AND shift_id = v_shift.id AND provider = 'fiuu_vt'
    AND branch_id = v_shift.branch_id AND organization_id = v_shift.organization_id
  FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_actor_id AND organization_id = v_shift.organization_id
      AND status = 'ACTIVE' AND role::TEXT IN ('SUPER_ADMIN', 'ADMIN', 'FINANCE')
  ) THEN
    RAISE EXCEPTION 'Payment not found in an authorized Finance organization';
  END IF;
  IF v_payment.provider_order_id IS DISTINCT FROM p_order_id
    OR v_payment.provider_transaction_id IS DISTINCT FROM p_provider_transaction_id
    OR v_payment.amount_rm IS DISTINCT FROM p_amount_rm
    OR p_provider_paid_at < v_payment.created_at - INTERVAL '1 minute'
    OR v_payment.expires_at IS NULL OR p_provider_paid_at > v_payment.expires_at THEN
    RAISE EXCEPTION 'Portal reference, amount or time does not match original Fiuu payment';
  END IF;
  IF v_payment.status = 'PAID' AND v_payment.transaction_id IS NOT NULL
    AND NOT v_payment.fiuu_vt_review_required THEN
    RETURN jsonb_build_object('payment_id', v_payment.id, 'status', 'PAID',
      'transaction_id', v_payment.transaction_id, 'reused', true);
  END IF;
  IF v_shift.status <> 'OPEN' OR v_payment.status <> 'PENDING'
    OR v_payment.expires_at > v_now OR v_payment.fiuu_vt_review_required
    OR v_payment.fiuu_vt_cashier_released_at IS NOT NULL
    OR v_payment.provider_sale_reported_at IS NULL
    OR COALESCE(v_payment.fiuu_vt_provider_error_count, 0) < 1
    OR v_payment.paid_at IS NOT NULL OR v_payment.transaction_id IS NOT NULL
    OR v_payment.provider_confirmed_at IS NOT NULL
    OR v_payment.sale_payload->>'payment_method' IS DISTINCT FROM 'QR'
    OR v_payment.sale_payload->'cash_amount' IS DISTINCT FROM '0'::JSONB
    OR v_payment.sale_payload->'qr_amount' IS DISTINCT FROM to_jsonb(p_amount_rm)
    OR COALESCE(jsonb_typeof(v_payment.sale_payload->'pricing_snapshot'), '') <> 'array' THEN
    RAISE EXCEPTION 'Payment is not an expired unresolved QR checkout on its original open shift';
  END IF;
  -- Same lock order as native callback intake and cashier recovery. A racing
  -- authoritative STATUS must finish on its own, not be overwritten.
  PERFORM id FROM public.pos_fiuu_vt_attempts
  WHERE payment_id = v_payment.id ORDER BY id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.pos_fiuu_vt_attempts a
    WHERE a.payment_id = v_payment.id AND (
      a.state = 'RECEIVED'
      OR (a.state IN ('PREPARED','LAUNCHED') AND COALESCE(a.launch_lease_expires_at,a.expires_at) > v_now)
      OR (a.processing_lease_token IS NOT NULL AND a.processing_lease_expires_at > v_now)
      OR (a.op_type IN ('STATUS','VOID') AND a.state IN ('CONSUMED','QUARANTINED') AND (
        a.result_json->>'status' IN ('11','44','55')
        OR a.result_json#>>'{first,status}' IN ('11','44','55')
        OR a.result_json#>>'{replay,status}' IN ('11','44','55')
      ))
    )
  ) THEN
    RAISE EXCEPTION 'Callback active or provider evidence conflicts with the portal capture';
  END IF;
  SELECT a.id INTO v_sale_attempt FROM public.pos_fiuu_vt_attempts a
  WHERE a.payment_id = v_payment.id AND a.provider_order_id = p_order_id
    AND a.op_type = 'SALE' AND a.state = 'CONSUMED' AND a.launched_at IS NOT NULL
    AND a.result_fingerprint IS NOT NULL AND a.result_json->>'opType' = 'SALE'
    AND a.result_json->>'status' = '00' AND a.result_json->>'orderId' = p_order_id
    AND a.result_json->>'transactionId' = p_provider_transaction_id
    AND a.result_json->>'currency' = 'MYR' AND a.result_json->>'channel' = 'RPP_DuitNowQR-Offline'
    AND CASE WHEN a.result_json->>'amountRm' ~ '^[0-9]+([.][0-9]{1,2})?$'
      THEN (a.result_json->>'amountRm')::NUMERIC = p_amount_rm ELSE false END
  ORDER BY a.created_at ASC LIMIT 1;
  IF v_sale_attempt IS NULL THEN
    RAISE EXCEPTION 'Original authenticated Fiuu SALE does not match the portal capture';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.pos_online_payments p
    WHERE p.id <> v_payment.id AND p.organization_id = v_payment.organization_id
      AND (p.provider_transaction_id = p_provider_transaction_id OR p.gateway_ref = p_provider_transaction_id)
  ) OR EXISTS (
    SELECT 1 FROM public.pos_transactions t
    WHERE t.organization_id = v_payment.organization_id AND t.branch_id = v_payment.branch_id
      AND t.shift_id = v_payment.shift_id AND t.status = 'COMPLETED'
      AND t.qr_amount = p_amount_rm
      AND t.created_at BETWEEN p_provider_paid_at - INTERVAL '90 seconds' AND p_provider_paid_at + INTERVAL '90 seconds'
  ) THEN
    RAISE EXCEPTION 'A possible duplicate must be reconciled before posting';
  END IF;

  -- Stage the exact source for the existing official Finance resolver in the
  -- same transaction. Never use the generic review routine that may affect
  -- related checkouts. Nothing is committed if sale/stock/receipt validation fails.
  UPDATE public.pos_online_payments
  SET status = 'QUARANTINED', fiuu_vt_review_required = true,
      fiuu_vt_reconciliation_state = 'LATE_SUCCESS_REVIEW',
      fiuu_vt_review_evidence = public.append_pos_fiuu_vt_review_event(
        fiuu_vt_review_evidence, jsonb_build_object(
          'eventType','FINANCE_MATCHED_FIUU_PORTAL_CAPTURE','source','FIUU_MERCHANT_PORTAL',
          'providerOrderId',p_order_id,'providerTransactionId',p_provider_transaction_id,
          'providerPaidAt',p_provider_paid_at,'amountRm',p_amount_rm,'currency','MYR',
          'saleAttemptId',v_sale_attempt,'verifiedBy',p_actor_id,'recordedAt',v_now
        )
      ),
      updated_at = v_now
  WHERE id = v_payment.id;
  v_result := public.resolve_pos_fiuu_vt_review_for_shift(
    v_payment.id, p_actor_id, 'CONFIRMED_CHARGED', p_provider_transaction_id, p_notes
  );
  SELECT r.receipt_number INTO STRICT v_receipt_number
  FROM public.pos_online_payments p JOIN public.pos_transactions t ON t.id = p.transaction_id
  JOIN public.pos_receipts r ON r.transaction_id = t.id
  WHERE p.id = v_payment.id AND p.status = 'PAID' AND NOT p.fiuu_vt_review_required
    AND t.organization_id = v_payment.organization_id AND t.branch_id = v_payment.branch_id
    AND t.shift_id = v_payment.shift_id AND t.status = 'COMPLETED'
    AND t.payment_method = 'QR' AND t.total = p_amount_rm AND t.qr_amount = p_amount_rm
    AND t.cash_amount = 0;
  RETURN v_result || jsonb_build_object('receipt_number', v_receipt_number);
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_pos_fiuu_vt_portal_capture(
  UUID, UUID, TEXT, TEXT, NUMERIC, TIMESTAMPTZ, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_pos_fiuu_vt_portal_capture(
  UUID, UUID, TEXT, TEXT, NUMERIC, TIMESTAMPTZ, TEXT
) TO service_role;
