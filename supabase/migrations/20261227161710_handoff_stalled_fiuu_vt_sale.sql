-- Transfer a small, exact class of expired QR orders to HQ review. This is
-- a lane/shift handoff and never records a sale or a final provider outcome.
BEGIN;
CREATE FUNCTION public.handoff_stalled_fiuu_vt_sale(p_branch_ids uuid[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public SET lock_timeout='2s' AS $$
DECLARE
 candidate record;
 payment public.pos_online_payments%ROWTYPE;
 sale public.pos_fiuu_vt_attempts%ROWTYPE;
 event jsonb;
 moved integer := 0;
 cutoff timestamptz := clock_timestamp()-interval '20 minutes';
BEGIN
 IF coalesce(cardinality(p_branch_ids),0) NOT BETWEEN 1 AND 36 THEN RETURN 0; END IF;
 FOR candidate IN
  SELECT p.id,p.shift_id,p.branch_id,p.organization_id,p.updated_at,b.branch_code
  FROM public.pos_online_payments p
  JOIN public.branches b ON (b.id,b.organization_id)=(p.branch_id,p.organization_id)
  JOIN public.pos_fiuu_vt_shift_close_rollout r ON r.branch_id=p.branch_id
  JOIN public.pos_shifts s ON (s.id,s.branch_id,s.organization_id)=(p.shift_id,p.branch_id,p.organization_id)
  WHERE p.branch_id=ANY(p_branch_ids) AND b.status='ACTIVE' AND s.status='OPEN'
   AND p.provider='fiuu_vt' AND p.status='PENDING' AND NOT p.fiuu_vt_review_required
   AND p.fiuu_vt_cashier_released_at IS NULL AND p.transaction_id IS NULL AND p.paid_at IS NULL
   AND p.expires_at<cutoff AND p.provider_result->>'opType'='SALE' AND p.provider_result->>'status'='00'
   AND p.sale_payload->>'payment_method'='QR' AND p.sale_payload->>'cash_amount' IN ('0','0.0','0.00')
   AND EXISTS(SELECT 1 FROM public.pos_fiuu_vt_attempts a WHERE a.payment_id=p.id
    AND a.op_type='STATUS' AND a.launched_at IS NOT NULL)
   AND NOT EXISTS(SELECT 1 FROM public.pos_fiuu_vt_attempts a WHERE a.payment_id=p.id AND a.op_type<>'SALE'
    AND (a.result_json IS NOT NULL OR a.state NOT IN ('EXPIRED','LAUNCHED')
     OR coalesce(a.launch_lease_expires_at,a.expires_at)>=clock_timestamp()))
  ORDER BY p.expires_at,p.id LIMIT 72
 LOOP
  EXIT WHEN moved>=12;
  -- Same lock order as the cashier release and original shift close paths.
  PERFORM 1 FROM public.pos_shifts s WHERE (s.id,s.branch_id,s.organization_id)=
   (candidate.shift_id,candidate.branch_id,candidate.organization_id) AND s.status='OPEN' FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN CONTINUE; END IF;
  SELECT p.* INTO payment FROM public.pos_online_payments p WHERE p.id=candidate.id
   AND (p.shift_id,p.branch_id,p.organization_id)=(candidate.shift_id,candidate.branch_id,candidate.organization_id)
   AND p.updated_at=candidate.updated_at AND p.status='PENDING' AND NOT p.fiuu_vt_review_required
   AND p.provider='fiuu_vt' AND p.fiuu_vt_cashier_released_at IS NULL AND p.transaction_id IS NULL AND p.paid_at IS NULL
   AND p.fiuu_vt_review_resolution IS NULL AND p.fiuu_vt_reconciliation_state IS NULL
   AND p.expires_at<cutoff AND p.provider_sale_reported_at IS NOT NULL AND p.amount_rm>0
   AND p.provider_order_id='RKJ_'||upper(replace(p.id::text,'-',''))
   AND p.sale_payload->>'payment_method'='QR' AND p.sale_payload->>'cash_amount' IN ('0','0.0','0.00')
   AND p.sale_payload->>'fiuu_branch_code'=candidate.branch_code
   AND p.provider_transaction_id ~ '^[0-9]{6,30}$'
   AND (p.gateway_ref IS NULL OR p.gateway_ref=p.provider_transaction_id)
   AND p.provider_result->>'opType'='SALE' AND p.provider_result->>'status'='00'
   AND p.provider_result->>'transactionId'=p.provider_transaction_id
   AND NOT EXISTS(SELECT 1 FROM public.pos_trial_payment_markers m WHERE m.payment_id=p.id)
   AND NOT EXISTS(SELECT 1 FROM public.pos_trial_shift_markers m WHERE m.shift_id=p.shift_id)
   AND EXISTS(SELECT 1 FROM public.pos_devices d WHERE d.id::text=p.sale_payload->>'fiuu_device_id'
    AND d.device_code=p.sale_payload->>'fiuu_device_code' AND (d.branch_id,d.organization_id)=(p.branch_id,p.organization_id)
    AND d.enrollment_generation::text=p.sale_payload->>'fiuu_enrollment_generation'
    AND d.status='ACTIVE' AND d.asset_verified_at IS NOT NULL AND d.asset_verified_by IS NOT NULL
    AND d.enrolled_at IS NOT NULL AND d.secret_hash IS NOT NULL)
   FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN CONTINUE; END IF;

  PERFORM a.id FROM public.pos_fiuu_vt_attempts a WHERE a.payment_id=payment.id ORDER BY a.id FOR UPDATE;
  SELECT a.* INTO sale FROM public.pos_fiuu_vt_attempts a
   WHERE a.payment_id=payment.id AND a.provider_order_id=payment.provider_order_id
   AND a.op_type='SALE' AND a.state='CONSUMED' AND a.received_at<cutoff
   AND a.result_fingerprint ~ '^[0-9a-f]{64}$'
   AND a.result_json->>'callbackAttemptId'=a.id::text AND a.result_json->>'callbackHost'=a.callback_host
   AND a.result_json->>'opType'='SALE' AND a.result_json->>'status'='00'
   AND a.result_json->>'orderId'=payment.provider_order_id
   AND a.result_json->>'transactionId'=payment.provider_transaction_id
   AND a.result_json->>'currency'='MYR' AND a.result_json->>'channel'='RPP_DuitNowQR-Offline'
   AND CASE WHEN a.result_json->>'amountRm' ~ '^[0-9]{1,10}([.][0-9]{1,2})?$'
    THEN (a.result_json->>'amountRm')::numeric=payment.amount_rm ELSE false END;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.pos_fiuu_vt_attempts a
     WHERE a.payment_id=payment.id AND a.op_type='STATUS' AND a.launched_at IS NOT NULL)
   OR EXISTS(SELECT 1 FROM public.pos_fiuu_vt_attempts a WHERE a.payment_id=payment.id AND (
    (a.processing_lease_token IS NOT NULL AND a.processing_lease_expires_at>clock_timestamp())
    OR (a.id<>sale.id AND NOT coalesce(a.op_type IN ('STATUS','VOID')
     AND a.state IN ('EXPIRED','LAUNCHED') AND a.result_json IS NULL
     AND coalesce(a.launch_lease_expires_at,a.expires_at)<clock_timestamp(),false))))
   OR EXISTS(SELECT 1 FROM public.pos_online_payments p WHERE p.id<>payment.id AND p.provider='fiuu_vt'
    AND (p.provider_order_id=payment.provider_order_id OR p.provider_transaction_id=payment.provider_transaction_id
     OR p.gateway_ref=payment.provider_transaction_id)) THEN CONTINUE;
  END IF;

  event := jsonb_build_object('eventType','STALE_SALE_EVIDENCE_HANDED_TO_HQ',
   'source','REGISTERED_VT_SALE_CALLBACK','reason','STATUS_EXPIRED_WITHOUT_FINAL_RESULT',
   'branchCode',candidate.branch_code,'saleAttemptId',sale.id,'providerOrderId',payment.provider_order_id,
   'providerReference',payment.provider_transaction_id,'amountRm',payment.amount_rm,'currency','MYR',
   'recordedAt',clock_timestamp(),'recordedAtMyt',clock_timestamp() AT TIME ZONE 'Asia/Kuala_Lumpur',
   'providerFinalOutcomeConfirmed',false,'ledgerPosted',false,'resolutionAuthority','FINANCE_HQ',
   'nextAction','VERIFY_CURRENT_PROVIDER_STATUS_AND_ORIGINAL_SALE');
  UPDATE public.pos_online_payments SET status='QUARANTINED',fiuu_vt_review_required=true,
   fiuu_vt_reconciliation_state='LATE_SUCCESS_REVIEW',
   fiuu_vt_review_evidence=public.append_pos_fiuu_vt_review_event(fiuu_vt_review_evidence,event),
   fiuu_vt_recovery_next_at=NULL,updated_at=clock_timestamp() WHERE id=payment.id;

  INSERT INTO public.audit_logs(organization_id,action,entity_type,entity_id,old_values,new_values)
  VALUES(payment.organization_id,'FIUU_VT_STALE_SALE_EVIDENCE_HANDED_TO_HQ','pos_online_payments',payment.id,
   jsonb_build_object('status',payment.status,'reviewRequired',false),event);
  INSERT INTO public.notifications(organization_id,recipient_id,type,title,message,link,entity_type,entity_id)
  SELECT p.organization_id,p.id,'PENDING_APPROVAL','Semakan QR Fiuu VT diperlukan',
   format('%s · RM%s · %s. Bukti SALE tersedia. Semak status muktamad Fiuu dan jualan asal.',
    candidate.branch_code,payment.amount_rm,payment.provider_order_id),
   '/finance?orderId='||payment.provider_order_id,'pos_online_payments',payment.id
  FROM public.profiles p WHERE p.organization_id=payment.organization_id AND p.status='ACTIVE'
   AND p.role IN ('SUPER_ADMIN','ADMIN','FINANCE');
  moved := moved+1;
 END LOOP;
 RETURN moved;
END $$;
REVOKE ALL ON FUNCTION public.handoff_stalled_fiuu_vt_sale(uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.handoff_stalled_fiuu_vt_sale(uuid[]) TO service_role;
COMMIT;
