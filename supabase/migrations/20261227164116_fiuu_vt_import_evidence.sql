BEGIN;
CREATE FUNCTION public.import_pos_fiuu_vt_review_evidence(
 p_actor uuid,p_source text,p_sha text,p_rows jsonb,p_record boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public SET timezone='UTC' SET lock_timeout='2s' AS $$
DECLARE
 org uuid;
 item record;
 payment public.pos_online_payments%ROWTYPE;
 event jsonb;
 result jsonb := '[]'::jsonb;
 reason text;
 saved boolean;
 shift_closed boolean;
 nearby boolean;
BEGIN
 SELECT organization_id INTO org FROM public.profiles WHERE id=p_actor AND status='ACTIVE'
  AND role IN ('SUPER_ADMIN','ADMIN','FINANCE') FOR SHARE;
 IF org IS NULL THEN RAISE EXCEPTION 'Active Finance access required' USING ERRCODE='42501'; END IF;
 IF p_source NOT IN ('FIUU_SETTLEMENT_UPLOAD','FIUU_STATUS_UPLOAD') OR p_source IS NULL
  OR p_sha IS NULL OR p_sha !~ '^[0-9a-f]{64}$' OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array'
  OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 750 OR p_record IS NULL THEN
  RAISE EXCEPTION 'Invalid import';
 END IF;
 FOR item IN SELECT * FROM jsonb_to_recordset(p_rows) AS data("order" text,branch text,reference text,cents int,status text,"providerAt" timestamptz,"reportDate" text) ORDER BY "order" LOOP
  IF item."order" IS NULL OR item."order" !~ '^RKJ_[0-9A-F]{32}$'
   OR item.branch IS NULL OR item.branch !~ '^BR(00[1-9]|0[12][0-9]|03[0-6])$'
   OR item.reference IS NULL OR item.reference !~ '^[0-9]{6,30}$'
   OR item.cents IS NULL OR item.cents NOT BETWEEN 1 AND 999999999
   OR item.status IS NULL OR item.status NOT IN ('SETTLED','CAPTURED','FAILED','REFUNDED','VOIDED','PENDING')
   OR (p_source='FIUU_SETTLEMENT_UPLOAD' AND (item.status<>'SETTLED' OR coalesce(item."reportDate",'') !~ '^[0-9]{8}$'))
   OR item."providerAt" IS NULL OR NOT isfinite(item."providerAt") THEN RAISE EXCEPTION 'Invalid import row'; END IF;

  reason := NULL; saved := false;
  IF p_record THEN
   SELECT * INTO payment FROM public.pos_online_payments WHERE organization_id=org AND provider='fiuu_vt'
    AND provider_order_id=item."order" FOR UPDATE;
  ELSE
   SELECT * INTO payment FROM public.pos_online_payments WHERE organization_id=org AND provider='fiuu_vt'
    AND provider_order_id=item."order";
  END IF;
  IF NOT FOUND OR NOT payment.fiuu_vt_review_required OR payment.fiuu_vt_review_resolved_at IS NOT NULL THEN
   reason := 'OUTSIDE_OPEN_QUEUE';
  ELSIF NOT EXISTS(SELECT 1 FROM public.branches b WHERE (b.id,b.organization_id)=(payment.branch_id,org) AND b.branch_code=item.branch) THEN
   reason := 'BRANCH_MISMATCH';
  ELSIF payment.amount_rm*100 <> item.cents THEN reason := 'AMOUNT_MISMATCH';
  ELSIF item."providerAt"<payment.created_at-interval '1 minute' OR item."providerAt">payment.created_at+interval '1 hour'
   OR item."providerAt">now() THEN reason := 'TIME_MISMATCH';
  ELSIF (payment.provider_transaction_id IS NOT NULL AND payment.provider_transaction_id<>item.reference)
   OR (payment.gateway_ref IS NOT NULL AND payment.gateway_ref NOT IN (item.reference,item."order"))
   OR EXISTS(SELECT 1 FROM public.pos_online_payments x WHERE x.organization_id=org AND x.id<>payment.id
    AND x.provider='fiuu_vt' AND (x.provider_transaction_id=item.reference OR x.gateway_ref=item.reference)) THEN
   reason := 'REFERENCE_CONFLICT';
  ELSE
   SELECT s.status='CLOSED' INTO shift_closed FROM public.pos_shifts s
    WHERE (s.id,s.organization_id,s.branch_id)=(payment.shift_id,org,payment.branch_id);
   SELECT EXISTS(SELECT 1 FROM public.pos_transactions t WHERE (t.organization_id,t.branch_id,t.shift_id)=(org,payment.branch_id,payment.shift_id)
    AND t.status='COMPLETED' AND t.total=payment.amount_rm AND t.created_at BETWEEN
    item."providerAt"-interval '2 minutes' AND item."providerAt"+interval '2 minutes'
    AND t.id IS DISTINCT FROM payment.transaction_id) INTO nearby;
   reason := CASE WHEN item.status='PENDING' THEN 'WAIT_PROVIDER'
    WHEN item.status IN ('FAILED','REFUNDED','VOIDED') THEN 'VERIFY_FINAL_PROVIDER_OUTCOME'
    WHEN payment.transaction_id IS NOT NULL THEN 'VERIFY_LINKED_SALE'
    WHEN nearby THEN 'CHECK_REPLACEMENT_SALE'
    WHEN shift_closed IS DISTINCT FROM false THEN 'REVIEW_ORIGINAL_SHIFT'
    ELSE 'VERIFY_CURRENT_STATUS_AND_SALE' END;
   event := jsonb_build_object('eventType','HQ_FIUU_UPLOAD_MATCHED','source',p_source,'fileSha256',p_sha,
    'branchCode',item.branch,'providerOrderId',item."order",'providerReference',item.reference,'amountSen',item.cents,
    'currency','MYR','reportedStatus',item.status,'providerAt',item."providerAt",'reportDate',item."reportDate",
    'recordedAt',clock_timestamp(),'resolutionAuthority','FINANCE_HQ','nextAction',reason,
    'providerFinalOutcomeConfirmed',false,'ledgerPosted',false);
   IF p_record AND NOT EXISTS(SELECT 1 FROM public.audit_logs a WHERE a.organization_id=org AND a.entity_id=payment.id
    AND a.action='FIUU_VT_HQ_UPLOAD_MATCHED' AND a.new_values->>'providerReference'=item.reference
    AND a.new_values->>'reportedStatus'=item.status AND a.new_values->'providerAt'=event->'providerAt') THEN
    -- Uploaded statements remain supporting evidence. Keep the payment's
    -- authoritative evidence and all financial state unchanged.
    INSERT INTO public.audit_logs(organization_id,user_id,action,entity_type,entity_id,new_values)
    VALUES(org,p_actor,'FIUU_VT_HQ_UPLOAD_MATCHED','pos_online_payments',payment.id,event);
    saved := true;
   END IF;
  END IF;
  result := result || jsonb_build_array(jsonb_build_object('order',item."order",'branch',item.branch,
   'status',item.status,'reason',reason,'saved',saved));
 END LOOP;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.import_pos_fiuu_vt_review_evidence(uuid,text,text,jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.import_pos_fiuu_vt_review_evidence(uuid,text,text,jsonb,boolean) TO service_role;
COMMIT;
