BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Finance may adjudicate a SALE result delivered under a later STATUS/VOID
-- callback identity using separately audited merchant-portal evidence. This
-- predicate never authenticates the native callback or mutates payment state.
CREATE FUNCTION public.is_pos_fiuu_vt_foreign_portal_match(
  p_payment_id uuid, p_actor_id uuid, p_reference text
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
-- Portal annotation fingerprints were recorded by the UTC SQL connection.
-- Keep serialization stable even when called inside the MYT posting helper.
SET timezone = 'UTC'
AS $$
DECLARE
  v_payment public.pos_online_payments%ROWTYPE;
  v_branch text;
  v_portal jsonb;
  v_foreign jsonb;
  v_paid timestamptz;
  v_events jsonb;
BEGIN
  SELECT * INTO v_payment FROM public.pos_online_payments WHERE id=p_payment_id;
  IF NOT FOUND OR v_payment.provider IS DISTINCT FROM 'fiuu_vt' OR v_payment.status IS DISTINCT FROM 'QUARANTINED'
    OR v_payment.fiuu_vt_review_required IS DISTINCT FROM true
    OR v_payment.fiuu_vt_reconciliation_state IS DISTINCT FROM 'FOREIGN_CALLBACK_REVIEW'
    OR v_payment.transaction_id IS NOT NULL OR v_payment.paid_at IS NOT NULL
    OR COALESCE(p_reference,'') !~ '^[0-9]{6,30}$'
    OR v_payment.provider_order_id IS DISTINCT FROM 'RKJ_'||upper(replace(p_payment_id::text,'-',''))
    OR (v_payment.provider_transaction_id IS NOT NULL AND v_payment.provider_transaction_id<>p_reference)
    OR (v_payment.gateway_ref IS NOT NULL AND v_payment.gateway_ref<>p_reference)
    OR (v_payment.provider_result IS NOT NULL AND v_payment.provider_result<>'{}'::jsonb)
    OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor_id
      AND organization_id=v_payment.organization_id AND status='ACTIVE'
      AND role::text IN ('SUPER_ADMIN','ADMIN','FINANCE')) THEN RETURN false; END IF;
  SELECT branch_code INTO v_branch FROM public.branches
    WHERE id=v_payment.branch_id AND organization_id=v_payment.organization_id;
  IF NOT FOUND OR v_branch !~ '^BR(00[1-9]|0[12][0-9]|03[0-6])$' THEN RETURN false; END IF;
  IF jsonb_typeof(v_payment.fiuu_vt_review_evidence) IS DISTINCT FROM 'object'
    OR jsonb_typeof(v_payment.fiuu_vt_review_evidence->'events') IS DISTINCT FROM 'array'
    OR v_payment.fiuu_vt_review_evidence-'events'<>'{}'::jsonb THEN RETURN false; END IF;
  v_events:=v_payment.fiuu_vt_review_evidence->'events';
  IF jsonb_array_length(v_events) NOT BETWEEN 2 AND 49 THEN RETURN false; END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(v_events) event
      WHERE event->>'eventType'='FOREIGN_CALLBACK_REVIEW')<>1 THEN RETURN false; END IF;

  -- The caller already holds shift -> payment. Retain attempt locks through
  -- posting, and reject any real reversal, active processing or other charge.
  PERFORM id FROM public.pos_fiuu_vt_attempts WHERE payment_id=p_payment_id ORDER BY id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.pos_fiuu_vt_attempts a WHERE a.payment_id=p_payment_id AND (
    a.state='RECEIVED'
    OR (a.state IN ('PREPARED','LAUNCHED') AND COALESCE(a.launch_lease_expires_at,a.expires_at)>clock_timestamp())
    OR (a.processing_lease_token IS NOT NULL AND a.processing_lease_expires_at>clock_timestamp())
    OR jsonb_path_exists(COALESCE(a.result_json,'{}'::jsonb),'$.** ? (@.opType == "VOID")')
    OR EXISTS(SELECT 1 FROM jsonb_path_query(COALESCE(a.result_json,'{}'::jsonb),'$.** ? (@.opType == "STATUS" || @.opType == "SALE")') result
      WHERE result->>'status' IN ('11','44','55')
        OR (NULLIF(result->>'transactionId','') IS NOT NULL AND result->>'transactionId'<>p_reference))
  )) THEN RETURN false; END IF;

  FOR v_foreign IN SELECT event FROM jsonb_array_elements(v_events) event
    WHERE event->>'eventType'='FOREIGN_CALLBACK_REVIEW'
      AND event->>'reason'='NATIVE_CALLBACK_HOST_MISMATCH'
  LOOP
    IF v_foreign#>>'{callback,opType}' IS DISTINCT FROM 'SALE'
      OR v_foreign#>>'{callback,status}' IS DISTINCT FROM '00'
      OR v_foreign#>>'{callback,orderId}' IS DISTINCT FROM v_payment.provider_order_id
      OR v_foreign#>>'{callback,transactionId}' IS DISTINCT FROM p_reference
      OR v_foreign#>>'{callback,currency}' IS DISTINCT FROM 'MYR'
      OR v_foreign#>>'{callback,channel}' IS DISTINCT FROM 'RPP_DuitNowQR-Offline'
      OR COALESCE(v_foreign#>>'{callback,amountRm}','') !~ '^[0-9]+([.][0-9]{1,2})?$' THEN CONTINUE; END IF;
    IF (v_foreign#>>'{callback,amountRm}')::numeric IS DISTINCT FROM v_payment.amount_rm THEN CONTINUE; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.pos_fiuu_vt_attempts a
      WHERE a.payment_id=p_payment_id AND a.id::text=v_foreign->>'attemptId'
        AND a.id::text=v_foreign#>>'{callback,callbackAttemptId}'
        AND a.provider_order_id=v_payment.provider_order_id
        AND a.op_type IN ('STATUS','VOID') AND a.state='QUARANTINED' AND a.launched_at IS NOT NULL
        AND a.result_fingerprint IS NOT NULL
        AND a.callback_host=v_foreign#>>'{callback,callbackHost}'
        AND a.result_json=v_foreign->'callback') THEN CONTINUE; END IF;

    FOR v_portal IN SELECT event FROM jsonb_array_elements(v_events) event
      WHERE event->>'eventType'='HQ_PORTAL_RECONCILIATION_EVIDENCE'
        AND event->>'source'='AUTHENTICATED_FIUU_PORTAL_EXPORT'
        AND event->>'providerProofClass'='POSITIVE_CAPTURE_OR_SETTLEMENT'
        AND event->>'holdingReason'='FOREIGN_CALLBACK_REVIEW'
        AND event->>'originalOrderId'=v_payment.provider_order_id
        AND event->>'portalMerchantId'='masterkayajunus'||right(v_branch,2)
        AND event->>'providerReference'=p_reference
        AND event->'nativeCallbackVerified'='false'::jsonb
        AND event->'salePosted'='false'::jsonb
        AND event->'financialResolutionPerformed'='false'::jsonb
        AND COALESCE(event->>'sourceZipSha256','') ~ '^[0-9a-f]{64}$'
        AND COALESCE(event->>'annotationManifestSha256','') ~ '^[0-9a-f]{64}$'
        AND COALESCE(event->>'grossAmountMyr','') ~ '^[0-9]+([.][0-9]{1,2})?$'
        AND COALESCE(event->>'providerPaidAtMyt','') ~ '^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$'
    LOOP
      IF (v_portal->>'grossAmountMyr')::numeric IS DISTINCT FROM v_payment.amount_rm THEN CONTINUE; END IF;
      IF v_portal->>'evidenceKey' IS DISTINCT FROM 'OMEGA_PORTAL_EVIDENCE:'||p_payment_id::text||':'||p_reference||':'||(v_portal->>'sourceZipSha256') THEN CONTINUE; END IF;
      v_paid:=((v_portal->>'providerPaidAtMyt')||'+08:00')::timestamptz;
      IF to_char(v_paid AT TIME ZONE 'Asia/Kuala_Lumpur','YYYY-MM-DD HH24:MI:SS')<>v_portal->>'providerPaidAtMyt'
        OR NOT isfinite(v_paid) OR v_paid>clock_timestamp() OR v_payment.expires_at IS NULL
        OR v_paid<v_payment.created_at-interval '1 minute' OR v_paid>v_payment.expires_at THEN CONTINUE; END IF;
      -- Match the actual audited event and its untouched before/after context,
      -- not a client-provided flag or a provider-status label alone.
      IF NOT EXISTS(SELECT 1 FROM public.audit_logs audit
        JOIN public.profiles reviewer ON reviewer.id=audit.user_id
        WHERE audit.organization_id=v_payment.organization_id AND audit.entity_type='pos_online_payments'
          AND audit.action='FIUU_VT_PORTAL_EVIDENCE_RECORDED'
          AND audit.entity_id=p_payment_id AND audit.user_id::text=v_portal->>'reviewerId'
          AND reviewer.organization_id=v_payment.organization_id AND reviewer.status='ACTIVE'
          AND reviewer.role::text IN ('SUPER_ADMIN','ADMIN','FINANCE')
          AND audit.new_values->'portalEvidence'=v_portal
          AND audit.new_values->'reviewEvidence'=v_payment.fiuu_vt_review_evidence
          AND audit.new_values->'financialFieldsUnchanged'='true'::jsonb
          AND audit.new_values->>'evidenceKey'=v_portal->>'evidenceKey'
          AND audit.new_values->>'annotationManifestSha256'=v_portal->>'annotationManifestSha256'
          AND audit.old_values->>'nonEvidenceFingerprint'=audit.new_values->>'nonEvidenceFingerprint'
          AND audit.new_values->>'nonEvidenceFingerprint'=
            md5((to_jsonb(v_payment)-'fiuu_vt_review_evidence'-'updated_at')::text)
          AND audit.old_values->'reviewEvidence'->'events' @> jsonb_build_array(v_foreign)
      ) THEN CONTINUE; END IF;
      IF EXISTS(SELECT 1 FROM public.pos_online_payments q WHERE q.organization_id=v_payment.organization_id
        AND q.id<>p_payment_id AND (q.provider_transaction_id=p_reference OR q.gateway_ref=p_reference
          OR (q.branch_id=v_payment.branch_id AND NULLIF(v_payment.sale_payload->>'cart_session_id','') IS NOT NULL
            AND q.sale_payload->>'cart_session_id'=v_payment.sale_payload->>'cart_session_id'
            AND (q.transaction_id IS NOT NULL OR q.paid_at IS NOT NULL OR q.status IN ('PAID','PENDING','REPORTED','QUARANTINED')))))
        OR EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.organization_id=v_payment.organization_id
          AND NULLIF(v_payment.sale_payload->>'offline_id','') IS NOT NULL
          AND t.offline_id=v_payment.sale_payload->>'offline_id') THEN RETURN false; END IF;
      IF EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.organization_id=v_payment.organization_id
        AND t.branch_id=v_payment.branch_id AND t.shift_id=v_payment.shift_id AND t.status='COMPLETED'
        AND (t.total=v_payment.amount_rm OR t.qr_amount=v_payment.amount_rm)
        AND (t.created_at BETWEEN v_paid-interval '90 seconds' AND v_paid+interval '90 seconds'
          OR t.created_at BETWEEN v_payment.created_at-interval '90 seconds' AND v_payment.created_at+interval '90 seconds'))
        THEN RETURN false; END IF;
      RETURN true;
    END LOOP;
  END LOOP;
  RETURN false;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation OR numeric_value_out_of_range THEN
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.is_pos_fiuu_vt_foreign_portal_match(uuid,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the full existing posting implementation and its ACL/owner/timezone.
-- Only eligibility and explicit resolution provenance change. Unexpected source
-- or duplicate replacement targets aborts the whole metadata transaction.
DO $migration$
DECLARE
  v_target regprocedure:='public.post_pos_fiuu_vt_closed_shift_review(uuid,uuid,text,text)'::regprocedure;
  v_definition text;
  v_old_guard text:=$guard$v_payment.fiuu_vt_reconciliation_state NOT IN ('PROVIDER_ERROR_REVIEW', 'LATE_SUCCESS_REVIEW')$guard$;
  v_new_guard text:=$guard$(v_payment.fiuu_vt_reconciliation_state NOT IN ('PROVIDER_ERROR_REVIEW', 'LATE_SUCCESS_REVIEW')
      AND NOT public.is_pos_fiuu_vt_foreign_portal_match(v_payment.id,p_reviewer_id,p_provider_transaction_id))$guard$;
  v_event_anchor text:=$event$  UPDATE public.pos_online_payments
  SET status = 'PAID', provider_transaction_id = p_provider_transaction_id,$event$;
BEGIN
  v_definition:=replace(pg_get_functiondef(v_target),chr(13)||chr(10),chr(10));
  v_event_anchor:=replace(v_event_anchor,chr(13)||chr(10),chr(10));
  IF md5(v_definition)<>'39e8970d5c7eba03d2fbb7d22008fe9e' THEN
    RAISE EXCEPTION 'Closed-shift posting definition drift: abort foreign portal workflow';
  END IF;
  IF array_length(string_to_array(v_definition,v_old_guard),1)<>2
    OR array_length(string_to_array(v_definition,v_event_anchor),1)<>2
    OR array_length(string_to_array(v_definition,'''FIUU_VT_LATE_QR_POSTED'','),1)<>3 THEN
    RAISE EXCEPTION 'Unexpected closed-shift eligibility or provenance anchors'; END IF;
  v_definition:=replace(v_definition,v_old_guard,v_new_guard);
  v_definition:=replace(v_definition,v_event_anchor,$event$  IF v_payment.fiuu_vt_reconciliation_state='FOREIGN_CALLBACK_REVIEW' THEN
    v_event:=v_event||jsonb_build_object('eventType','FIUU_VT_FOREIGN_PORTAL_MATCH_POSTED',
      'originalReviewState','FOREIGN_CALLBACK_REVIEW','evidenceSource','AUTHENTICATED_FIUU_PORTAL_EXPORT',
      'nativeCallbackVerified',false,'foreignCallbackProvenancePreserved',true);
  END IF;
$event$||v_event_anchor);
  v_definition:=replace(v_definition,$audit$p_reviewer_id, 'FIUU_VT_LATE_QR_POSTED',$audit$,
    $audit$p_reviewer_id, CASE WHEN v_payment.fiuu_vt_reconciliation_state='FOREIGN_CALLBACK_REVIEW'
      THEN 'FIUU_VT_FOREIGN_PORTAL_MATCH_POSTED' ELSE 'FIUU_VT_LATE_QR_POSTED' END,$audit$);
  EXECUTE v_definition;
END;
$migration$;
COMMIT;
