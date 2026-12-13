BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- An exact final Failed original order can be resolved independently of a
-- different order's callback that caused a related-payment quarantine. This
-- private official path preserves that foreign provenance and never posts a sale.
CREATE FUNCTION public.resolve_pos_fiuu_vt_related_foreign_failed_internal(
 p_payment_id uuid,p_actor_id uuid,p_provider_transaction_id text,p_notes text
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public SET timezone='UTC'
AS $$
DECLARE
 v_shift_id uuid; v_shift public.pos_shifts%ROWTYPE;
 v_payment public.pos_online_payments%ROWTYPE; v_after public.pos_online_payments%ROWTYPE;
 v_related jsonb; v_callback jsonb; v_portal jsonb; v_success jsonb;
 v_events jsonb; v_created timestamptz; v_reference text; v_branch text;
 v_event jsonb; v_now timestamptz:=clock_timestamp();
BEGIN
 IF p_provider_transaction_id IS NOT NULL OR length(btrim(COALESCE(p_notes,''))) NOT BETWEEN 5 AND 1000 THEN
  RAISE EXCEPTION 'Negative Foreign review requires notes and no paid provider reference'; END IF;
 SELECT shift_id INTO v_shift_id FROM public.pos_online_payments WHERE id=p_payment_id AND provider='fiuu_vt';
 SELECT * INTO v_shift FROM public.pos_shifts WHERE id=v_shift_id FOR UPDATE;
 SELECT * INTO v_payment FROM public.pos_online_payments WHERE id=p_payment_id AND provider='fiuu_vt' FOR UPDATE;
 IF v_payment.id IS NULL OR v_payment.shift_id IS DISTINCT FROM v_shift_id
  OR v_shift.organization_id IS DISTINCT FROM v_payment.organization_id OR v_shift.branch_id IS DISTINCT FROM v_payment.branch_id
  OR v_shift.status::text NOT IN ('OPEN','CLOSED') THEN RAISE EXCEPTION 'Original Foreign payment shift scope invalid'; END IF;
 PERFORM 1 FROM public.profiles WHERE id=p_actor_id AND organization_id=v_payment.organization_id
  AND status='ACTIVE' AND role::text IN ('SUPER_ADMIN','ADMIN','FINANCE') FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active Finance or administrator required'; END IF;
 PERFORM id FROM public.pos_fiuu_vt_attempts WHERE payment_id=v_payment.id ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM public.pos_fiuu_vt_attempts a WHERE a.payment_id=v_payment.id AND
  (a.state='RECEIVED' OR (a.state IN ('PREPARED','LAUNCHED') AND COALESCE(a.launch_lease_expires_at,a.expires_at)>clock_timestamp())
   OR (a.processing_lease_token IS NOT NULL AND a.processing_lease_expires_at>clock_timestamp())
   OR jsonb_path_exists(COALESCE(a.result_json,'{}'::jsonb),'$.**.status ? (@ == "00")'))) THEN
  RAISE EXCEPTION 'Own Foreign callback success or active processing blocks no charge'; END IF;
 IF v_payment.status='CANCELLED' AND NOT v_payment.fiuu_vt_review_required
  AND v_payment.fiuu_vt_reconciliation_state='FOREIGN_CALLBACK_RESOLVED_NOT_CHARGED'
  AND v_payment.fiuu_vt_review_resolution='CONFIRMED_NOT_CHARGED'
  AND v_payment.transaction_id IS NULL AND v_payment.paid_at IS NULL
  AND v_payment.provider_transaction_id IS NULL AND v_payment.gateway_ref IS NULL AND v_payment.provider_sale_reported_at IS NULL
  AND NOT jsonb_path_exists(COALESCE(v_payment.provider_result,'{}'::jsonb),'$.**.status ? (@ == "00")') THEN
  RETURN jsonb_build_object('payment_id',v_payment.id,'status','CANCELLED','resolution','CONFIRMED_NOT_CHARGED','transaction_id',NULL,'reused',true);
 END IF;
 IF v_payment.status IS DISTINCT FROM 'QUARANTINED' OR v_payment.fiuu_vt_review_required IS DISTINCT FROM true
  OR v_payment.fiuu_vt_reconciliation_state IS DISTINCT FROM 'FOREIGN_CALLBACK_REVIEW'
  OR v_payment.provider_order_id IS DISTINCT FROM 'RKJ_'||upper(replace(v_payment.id::text,'-',''))
  OR v_payment.transaction_id IS NOT NULL OR v_payment.paid_at IS NOT NULL
  OR v_payment.provider_transaction_id IS NOT NULL OR v_payment.gateway_ref IS NOT NULL
  OR v_payment.provider_sale_reported_at IS NOT NULL OR v_payment.provider_confirmed_at IS NOT NULL
  OR v_payment.provider_confirmed_by IS NOT NULL OR v_payment.fiuu_vt_review_resolution IS NOT NULL
  OR v_payment.expires_at IS NULL OR v_payment.expires_at>=clock_timestamp()
  OR jsonb_path_exists(COALESCE(v_payment.provider_result,'{}'::jsonb),'$.**.status ? (@ == "00")') THEN
  RAISE EXCEPTION 'Foreign original payment is not eligible for a negative review'; END IF;
 SELECT branch_code INTO v_branch FROM public.branches WHERE id=v_payment.branch_id AND organization_id=v_payment.organization_id;
 IF NOT FOUND OR v_branch !~ '^BR(00[1-9]|0[12][0-9]|03[0-6])$' THEN RAISE EXCEPTION 'Foreign branch scope invalid'; END IF;
 PERFORM 1 FROM public.profiles WHERE id=v_payment.created_by AND organization_id=v_payment.organization_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original Foreign actor scope invalid'; END IF;
 IF jsonb_typeof(v_payment.fiuu_vt_review_evidence) IS DISTINCT FROM 'object'
  OR jsonb_typeof(v_payment.fiuu_vt_review_evidence->'events') IS DISTINCT FROM 'array'
  OR v_payment.fiuu_vt_review_evidence-'events'<>'{}'::jsonb THEN RAISE EXCEPTION 'Foreign review evidence shape cannot lose provenance'; END IF;
 v_events:=v_payment.fiuu_vt_review_evidence->'events';
 IF jsonb_array_length(v_events) NOT BETWEEN 2 AND 49
  OR (SELECT count(*) FROM jsonb_array_elements(v_events) e WHERE e->>'eventType'='RELATED_ACTIVE_PAYMENT_AT_REVIEW')<>1
  OR (SELECT count(*) FROM jsonb_array_elements(v_events) e WHERE e->>'eventType'='HQ_PORTAL_FINAL_FAILED_EVIDENCE')<>1 THEN
  RAISE EXCEPTION 'Exactly one related Foreign context and audited final Failed proof required'; END IF;
 SELECT e INTO v_related FROM jsonb_array_elements(v_events) e WHERE e->>'eventType'='RELATED_ACTIVE_PAYMENT_AT_REVIEW';
 v_callback:=v_related#>'{sourceEvidence,callback}';
 IF v_related#>>'{sourceEvidence,reason}' IS DISTINCT FROM 'NATIVE_CALLBACK_HOST_MISMATCH'
  OR v_callback->>'opType' IS DISTINCT FROM 'SALE' OR v_callback->>'status' IS DISTINCT FROM '00'
  OR v_callback->>'currency' IS DISTINCT FROM 'MYR' OR v_callback->>'channel' IS DISTINCT FROM 'RPP_DuitNowQR-Offline'
  OR COALESCE(v_callback->>'transactionId','') !~ '^[0-9]{6,30}$'
  OR COALESCE(v_callback->>'amountRm','') !~ '^[0-9]+([.][0-9]{1,2})?$'
  OR NOT EXISTS(SELECT 1 FROM public.pos_online_payments source WHERE source.id::text=v_related->>'sourcePaymentId'
   AND source.id<>v_payment.id AND source.provider='fiuu_vt' AND source.organization_id=v_payment.organization_id
   AND source.branch_id=v_payment.branch_id AND source.provider_order_id=v_callback->>'orderId'
   AND source.provider_order_id='RKJ_'||upper(replace(source.id::text,'-',''))
   AND source.amount_rm=(v_callback->>'amountRm')::numeric
   AND (source.provider_transaction_id IS NULL OR source.provider_transaction_id=v_callback->>'transactionId')
   AND (source.gateway_ref IS NULL OR source.gateway_ref=v_callback->>'transactionId')
   AND (source.status='QUARANTINED'
    OR (source.status='PAID' AND source.provider_transaction_id=v_callback->>'transactionId'
     AND source.gateway_ref=v_callback->>'transactionId' AND source.transaction_id IS NOT NULL AND source.paid_at IS NOT NULL
     AND source.fiuu_vt_review_required=false))) THEN
  RAISE EXCEPTION 'Foreign success must belong to the exact different related original order'; END IF;
 -- Only this preserved, different order's callback may carry success in review history.
 FOR v_success IN SELECT x FROM jsonb_path_query(v_events,'$.** ? (@.status == "00")') x LOOP
  IF v_success IS DISTINCT FROM v_callback THEN RAISE EXCEPTION 'Unadjudicated success exists in Foreign history'; END IF;
 END LOOP;
 SELECT e INTO v_portal FROM jsonb_array_elements(v_events) e WHERE e->>'eventType'='HQ_PORTAL_FINAL_FAILED_EVIDENCE';
 v_reference:=v_portal->>'providerReference';
 IF v_portal->>'source' IS DISTINCT FROM 'AUTHENTICATED_FIUU_PORTAL_EXPORT'
  OR v_portal->>'providerProofClass' IS DISTINCT FROM 'EXACT_FINAL_FAILED'
  OR v_portal->>'providerStatus' IS DISTINCT FROM 'Failed' OR v_portal->>'currency' IS DISTINCT FROM 'MYR'
  OR v_portal->>'providerChannel' IS DISTINCT FROM 'DuitNow QR Offline'
  OR v_portal->>'originalOrderId' IS DISTINCT FROM v_payment.provider_order_id
  OR v_portal->>'portalMerchantId' IS DISTINCT FROM 'masterkayajunus'||right(v_branch,2)
  OR COALESCE(v_reference,'') !~ '^[0-9]{6,30}$' OR v_reference=v_callback->>'transactionId'
  OR v_portal->'providerPaidAtMyt' IS DISTINCT FROM 'null'::jsonb
  OR v_portal->'providerSettlementAtMyt' IS DISTINCT FROM 'null'::jsonb
  OR v_portal->'providerRelatedReference' IS DISTINCT FROM 'null'::jsonb
  OR v_portal->'nativeCallbackVerified' IS DISTINCT FROM 'false'::jsonb
  OR v_portal->'salePosted' IS DISTINCT FROM 'false'::jsonb
  OR v_portal->'financialResolutionPerformed' IS DISTINCT FROM 'false'::jsonb
  OR COALESCE(v_portal->>'sourceZipSha256','') !~ '^[0-9a-f]{64}$'
  OR COALESCE(v_portal->>'annotationManifestSha256','') !~ '^[0-9a-f]{64}$'
  OR COALESCE(v_portal->>'grossAmountMyr','') !~ '^[0-9]+([.][0-9]{1,2})?$'
  OR COALESCE(v_portal->>'providerCreatedAtMyt','') !~ '^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$' THEN
  RAISE EXCEPTION 'Exact final Failed merchant report proof required'; END IF;
 IF (v_portal->>'grossAmountMyr')::numeric IS DISTINCT FROM v_payment.amount_rm
  OR v_portal->>'evidenceKey' IS DISTINCT FROM 'OMEGA_FINAL_FAILED_EVIDENCE:'||v_payment.id::text||':'||v_reference||':'||(v_portal->>'sourceZipSha256') THEN
  RAISE EXCEPTION 'Final Failed proof identity or gross amount mismatch'; END IF;
 v_created:=((v_portal->>'providerCreatedAtMyt')||'+08:00')::timestamptz;
 IF NOT isfinite(v_created) OR to_char(v_created AT TIME ZONE 'Asia/Kuala_Lumpur','YYYY-MM-DD HH24:MI:SS')<>v_portal->>'providerCreatedAtMyt'
  OR v_created>clock_timestamp() OR v_created<v_payment.created_at-interval '1 minute' OR v_created>v_payment.expires_at THEN
  RAISE EXCEPTION 'Final Failed provider order creation time mismatch'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.audit_logs a WHERE a.organization_id=v_payment.organization_id
  AND a.entity_type='pos_online_payments' AND a.entity_id=v_payment.id AND a.action='FIUU_VT_FINAL_FAILED_EVIDENCE_RECORDED'
  AND a.user_id=p_actor_id AND a.user_id::text=v_portal->>'reviewerId'
  AND a.new_values->'portalEvidence'=v_portal AND a.new_values->'reviewEvidence'=v_payment.fiuu_vt_review_evidence
  AND a.new_values->'financialFieldsUnchanged'='true'::jsonb
  AND a.new_values->>'evidenceKey'=v_portal->>'evidenceKey'
  AND a.new_values->>'annotationManifestSha256'=v_portal->>'annotationManifestSha256'
  AND a.old_values->>'nonEvidenceFingerprint'=a.new_values->>'nonEvidenceFingerprint'
  AND a.new_values->>'nonEvidenceFingerprint'=md5((to_jsonb(v_payment)-'fiuu_vt_review_evidence'-'updated_at')::text)
  AND a.old_values->'reviewEvidence'->'events' @> jsonb_build_array(v_related)) THEN
  RAISE EXCEPTION 'Current original Foreign payment is not bound to an authorized audited report proof'; END IF;
 IF EXISTS(SELECT 1 FROM public.pos_online_payments q WHERE q.provider_transaction_id=v_reference OR q.gateway_ref=v_reference) THEN
  RAISE EXCEPTION 'Final Failed report reference already owned'; END IF;
 v_event:=jsonb_build_object('eventType','FOREIGN_CALLBACK_RESOLVED_NOT_CHARGED','originalReviewState','FOREIGN_CALLBACK_REVIEW',
  'resolvedAt',v_now,'resolvedBy',p_actor_id,'notes',btrim(p_notes),'providerFailedReference',v_reference,
  'evidenceKey',v_portal->>'evidenceKey','sourceZipSha256',v_portal->>'sourceZipSha256',
  'nativeCallbackVerified',false,'foreignCallbackProvenancePreserved',true,'salePosted',false);
 UPDATE public.pos_online_payments SET status='CANCELLED',failed_at=v_now,fiuu_vt_review_required=false,
  fiuu_vt_reconciliation_state='FOREIGN_CALLBACK_RESOLVED_NOT_CHARGED',
  fiuu_vt_review_evidence=public.append_pos_fiuu_vt_review_event(fiuu_vt_review_evidence,v_event),
  fiuu_vt_review_resolved_at=v_now,fiuu_vt_review_resolved_by=p_actor_id,
  fiuu_vt_review_resolution='CONFIRMED_NOT_CHARGED',fiuu_vt_review_resolution_note=btrim(p_notes),updated_at=v_now
 WHERE id=v_payment.id RETURNING * INTO v_after;
 IF (to_jsonb(v_after)-ARRAY['status','failed_at','fiuu_vt_review_required','fiuu_vt_reconciliation_state','fiuu_vt_review_evidence',
   'fiuu_vt_review_resolved_at','fiuu_vt_review_resolved_by','fiuu_vt_review_resolution','fiuu_vt_review_resolution_note','updated_at'])
  IS DISTINCT FROM (to_jsonb(v_payment)-ARRAY['status','failed_at','fiuu_vt_review_required','fiuu_vt_reconciliation_state','fiuu_vt_review_evidence',
   'fiuu_vt_review_resolved_at','fiuu_vt_review_resolved_by','fiuu_vt_review_resolution','fiuu_vt_review_resolution_note','updated_at'])
  OR ((v_after.fiuu_vt_review_evidence->'events')-jsonb_array_length(v_events)) IS DISTINCT FROM v_events THEN
  RAISE EXCEPTION 'Foreign negative review changed financial fields or original history'; END IF;
 INSERT INTO public.audit_logs(organization_id,user_id,action,entity_type,entity_id,old_values,new_values)
 VALUES(v_payment.organization_id,p_actor_id,'FIUU_VT_FOREIGN_REVIEW_RESOLVED_NOT_CHARGED','pos_online_payments',v_payment.id,
  jsonb_build_object('status',v_payment.status,'reviewState',v_payment.fiuu_vt_reconciliation_state,'reviewEvidence',v_payment.fiuu_vt_review_evidence),
  jsonb_build_object('status','CANCELLED','outcome','CONFIRMED_NOT_CHARGED','originalReviewState','FOREIGN_CALLBACK_REVIEW',
   'reviewEvidence',v_after.fiuu_vt_review_evidence,'providerFailedReference',v_reference,'evidenceKey',v_portal->>'evidenceKey',
   'nativeCallbackVerified',false,'foreignCallbackProvenancePreserved',true,'salePosted',false,'transactionId',NULL,'notes',btrim(p_notes)));
 RETURN jsonb_build_object('payment_id',v_payment.id,'status','CANCELLED','resolution','CONFIRMED_NOT_CHARGED','transaction_id',NULL,'reused',false);
END;
$$;
REVOKE ALL ON FUNCTION public.resolve_pos_fiuu_vt_related_foreign_failed_internal(uuid,uuid,text,text)
 FROM PUBLIC,anon,authenticated,service_role;

-- Exact existing metadata guards: neither broaden an unknown check nor rewrite
-- another resolver revision. Unexpected production drift rolls back everything.
DO $migration$
DECLARE
 v_wrapper regprocedure:='public.resolve_pos_fiuu_vt_review_for_shift(uuid,uuid,text,text,text)'::regprocedure;
 v_definition text; v_constraint oid;
 v_anchor text:=$anchor$  IF p_outcome = 'CONFIRMED_CHARGED' AND v_status = 'CLOSED' THEN$anchor$;
BEGIN
 SELECT oid INTO v_constraint FROM pg_constraint WHERE conrelid='public.pos_online_payments'::regclass
  AND conname='pos_online_payments_fiuu_vt_reconciliation_state_check' AND convalidated;
 IF v_constraint IS NULL OR md5(pg_get_constraintdef(v_constraint))<>'be760cf13c5eff35d0d0e61778d7e878' THEN
  RAISE EXCEPTION 'Unexpected Fiuu review state constraint'; END IF;
 v_definition:=replace(pg_get_functiondef(v_wrapper),chr(13)||chr(10),chr(10));
 IF md5(v_definition)<>'edd92ce397f2eacc5d19466136fe784d'
  OR array_length(string_to_array(v_definition,v_anchor),1)<>2 THEN RAISE EXCEPTION 'Unexpected official Fiuu review wrapper definition'; END IF;
 ALTER TABLE public.pos_online_payments DROP CONSTRAINT pos_online_payments_fiuu_vt_reconciliation_state_check;
 ALTER TABLE public.pos_online_payments ADD CONSTRAINT pos_online_payments_fiuu_vt_reconciliation_state_check CHECK(
  fiuu_vt_reconciliation_state IS NULL OR fiuu_vt_reconciliation_state IN ('LATE_SUCCESS_REVIEW','REVERSAL_REVIEW','FOREIGN_CALLBACK_REVIEW',
   'PROVIDER_ERROR_REVIEW','PROVIDER_ERROR_RESOLVED_NOT_CHARGED','PROVIDER_ERROR_RESOLVED_CHARGED','FOREIGN_CALLBACK_RESOLVED_NOT_CHARGED')) NOT VALID;
 ALTER TABLE public.pos_online_payments VALIDATE CONSTRAINT pos_online_payments_fiuu_vt_reconciliation_state_check;
 v_definition:=replace(v_definition,v_anchor,$dispatch$  IF p_outcome='CONFIRMED_NOT_CHARGED' AND EXISTS(SELECT 1 FROM public.pos_online_payments p
    WHERE p.id=p_payment_id AND p.fiuu_vt_reconciliation_state IN ('FOREIGN_CALLBACK_REVIEW','FOREIGN_CALLBACK_RESOLVED_NOT_CHARGED')) THEN
    RETURN public.resolve_pos_fiuu_vt_related_foreign_failed_internal(p_payment_id,p_actor_id,p_provider_transaction_id,p_notes);
  END IF;
$dispatch$||v_anchor);
 EXECUTE v_definition;
END;
$migration$;
COMMIT;
