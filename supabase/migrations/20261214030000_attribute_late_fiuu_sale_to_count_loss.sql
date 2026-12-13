-- Reclassify a strictly evidenced historical COUNT loss as its verified paid
-- original POS sale. Never invent receiving stock, edit a physical count or
-- bypass the ordinary sale resolver. No actual merchant/payment data here.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='2min';

DO $dependencies$
DECLARE signature text; target regprocedure;
BEGIN
 FOREACH signature IN ARRAY ARRAY[
  'public.resolve_pos_fiuu_vt_review_for_shift(uuid,uuid,text,text,text)',
  'public.post_pos_fiuu_vt_closed_shift_review(uuid,uuid,text,text)',
  'public.process_pos_fiuu_vt_snapshot_sale(uuid)',
  'public.validate_pos_sale_stock(uuid,jsonb)',
  'public.append_pos_fiuu_vt_review_event(jsonb,jsonb)',
  'public.generate_pos_number(text,uuid)',
  'public.is_roti_stock_item(uuid)',
  'public.apply_stock_movement()',
  'public.lock_stock_balance(uuid,uuid,uuid,stock_unit)',
  'public.sync_stock_batch_on_movement()',
  'public.consume_stock_batches_targeted(uuid,uuid,numeric,date,text)'
 ] LOOP
  IF to_regprocedure(signature) IS NULL THEN RAISE EXCEPTION 'Attribution prerequisite missing: %',signature; END IF;
 END LOOP;
 target:=to_regprocedure('public.post_pos_fiuu_vt_closed_shift_review(uuid,uuid,text,text)');
 IF has_function_privilege('anon',target,'EXECUTE') OR has_function_privilege('authenticated',target,'EXECUTE')
  OR has_function_privilege('service_role',target,'EXECUTE') THEN RAISE EXCEPTION 'Private official closed-shift helper grants changed'; END IF;
END;
$dependencies$;

CREATE TABLE public.pos_fiuu_vt_count_attributions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 payment_id uuid NOT NULL UNIQUE REFERENCES public.pos_online_payments(id),
 count_id uuid NOT NULL REFERENCES public.stock_counts(id),
 stock_item_id uuid NOT NULL REFERENCES public.stock_items(id),
 location_id uuid NOT NULL REFERENCES public.inventory_locations(id),
 quantity numeric(14,4) NOT NULL CHECK(quantity=1),
 unit public.stock_unit NOT NULL CHECK(unit::text='PCS'),
 original_negative_capacity numeric(14,4) NOT NULL CHECK(original_negative_capacity>=quantity),
 provider_reference text NOT NULL,
 reviewer_id uuid NOT NULL REFERENCES public.profiles(id),
 basis text NOT NULL CHECK(basis='VERIFIED_PAID_ORDER_UNEXPLAINED_FIRST_PERIOD_COUNT_LOSS'),
 evidence_pins jsonb NOT NULL CHECK(jsonb_typeof(evidence_pins)='object'),
 corrective_movement_id uuid REFERENCES public.stock_movements(id),
 transaction_id uuid REFERENCES public.pos_transactions(id),
 result jsonb,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 completed_at timestamptz,
 CHECK((transaction_id IS NULL)=(completed_at IS NULL)),
 CHECK((result IS NULL)=(completed_at IS NULL))
);
CREATE INDEX pos_fiuu_vt_count_attributions_budget ON public.pos_fiuu_vt_count_attributions(count_id,stock_item_id,location_id,unit);
ALTER TABLE public.pos_fiuu_vt_count_attributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_fiuu_vt_count_attributions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_fiuu_vt_count_attributions FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.pos_fiuu_vt_count_attributions TO service_role;

-- UTC is part of the fingerprint contract (including timestamps nested in row
-- JSON). Read-only preparation is not proof that the later guarded write passes.
CREATE FUNCTION public._pos_fiuu_count_attribution_pins(p_payment_id uuid,p_count_id uuid,p_stock_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public SET timezone='UTC' AS $$
 SELECT jsonb_build_object(
  'payment',encode(sha256(convert_to(to_jsonb(p)::text,'UTF8')),'hex'),
  'stockItem',(SELECT encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex') FROM public.stock_items s WHERE s.id=p_stock_id AND s.organization_id=p.organization_id),
  'count',encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex'),
  'items',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.id),'[]'::jsonb)::text,'UTF8')),'hex') FROM public.stock_count_items i WHERE i.count_id=c.id AND i.stock_item_id=p_stock_id),
  'capture',(SELECT encode(sha256(convert_to(to_jsonb(z)::text,'UTF8')),'hex') FROM public.pos_stock_count_captures z WHERE z.id=c.capture_id),
  'balance',(SELECT encode(sha256(convert_to(to_jsonb(b)::text,'UTF8')),'hex') FROM public.inventory_balances b WHERE b.organization_id=p.organization_id AND b.location_id=c.location_id AND b.stock_item_id=p_stock_id),
  'bom',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.product_id,b.stock_item_id,b.id),'[]'::jsonb)::text,'UTF8')),'hex') FROM public.product_bom b WHERE b.product_id IN(SELECT (x->>'product_id')::uuid FROM jsonb_array_elements(p.sale_payload->'items') x)),
  'batches',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.production_date,b.created_at,b.id),'[]'::jsonb)::text,'UTF8')),'hex') FROM public.stock_batches b WHERE b.organization_id=p.organization_id AND b.location_id=c.location_id AND b.stock_item_id=p_stock_id),
  'countAudit',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.created_at,a.id),'[]'::jsonb)::text,'UTF8')),'hex') FROM public.audit_logs a WHERE a.organization_id=p.organization_id AND a.entity_id=c.id AND a.entity_type='stock_count'),
  'countMovements',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.created_at,m.id),'[]'::jsonb)::text,'UTF8')),'hex') FROM public.stock_movements m WHERE m.organization_id=p.organization_id AND m.location_id=c.location_id AND m.stock_item_id=p_stock_id AND m.reference_id=c.id)
 ) FROM public.pos_online_payments p JOIN public.stock_counts c ON c.id=p_count_id AND c.organization_id=p.organization_id
 WHERE p.id=p_payment_id;
$$;
REVOKE ALL ON FUNCTION public._pos_fiuu_count_attribution_pins(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.prepare_pos_fiuu_vt_count_attribution(p_payment_id uuid,p_actor_id uuid,p_count_id uuid,p_stock_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET timezone='UTC' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.pos_online_payments p JOIN public.profiles a ON a.organization_id=p.organization_id
   WHERE p.id=p_payment_id AND a.id=p_actor_id AND a.status='ACTIVE' AND a.role::text IN('SUPER_ADMIN','ADMIN','FINANCE')) THEN
  RAISE EXCEPTION 'Active same-organization Finance profile required' USING ERRCODE='42501'; END IF;
 RETURN public._pos_fiuu_count_attribution_pins(p_payment_id,p_count_id,p_stock_id);
END;
$$;
REVOKE ALL ON FUNCTION public.prepare_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid) TO service_role;

-- Returns the actual previously audited positive portal event. This does not
-- turn an unsigned native callback into verified evidence or decide a payment
-- from a client-provided status string.
CREATE FUNCTION public._pos_fiuu_count_portal_proof(p_payment_id uuid,p_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET timezone='UTC' AS $$
DECLARE p public.pos_online_payments; e jsonb; paid timestamptz; branch text;
BEGIN
 SELECT * INTO p FROM public.pos_online_payments WHERE id=p_payment_id;
 SELECT branch_code INTO branch FROM public.branches WHERE id=p.branch_id AND organization_id=p.organization_id;
 IF branch !~ '^BR(00[1-9]|0[12][0-9]|03[0-6])$' OR p.provider_order_id IS DISTINCT FROM 'RKJ_'||upper(replace(p.id::text,'-',''))
  OR coalesce(p_reference,'') !~ '^[0-9]{6,30}$'
  OR jsonb_typeof(p.fiuu_vt_review_evidence->'events') IS DISTINCT FROM 'array'
  OR jsonb_array_length(p.fiuu_vt_review_evidence->'events') NOT BETWEEN 1 AND 48 THEN RETURN NULL; END IF;
 FOR e IN SELECT value FROM jsonb_array_elements(p.fiuu_vt_review_evidence->'events') LOOP
  IF e->>'eventType' IS DISTINCT FROM 'HQ_PORTAL_RECONCILIATION_EVIDENCE'
   OR e->>'source' IS DISTINCT FROM 'AUTHENTICATED_FIUU_PORTAL_EXPORT'
   OR e->>'providerProofClass' IS DISTINCT FROM 'POSITIVE_CAPTURE_OR_SETTLEMENT'
   OR e->>'holdingReason' IS DISTINCT FROM 'CURRENT_STOCK_SHORTAGE_AS_OF_EXPORTED_GUARD'
   OR e->>'originalOrderId' IS DISTINCT FROM p.provider_order_id
   OR e->>'portalMerchantId' IS DISTINCT FROM 'masterkayajunus'||right(branch,2)
   OR e->>'providerReference' IS DISTINCT FROM p_reference
   OR e->'nativeCallbackVerified' IS DISTINCT FROM 'false'::jsonb
   OR e->'salePosted' IS DISTINCT FROM 'false'::jsonb
   OR e->'financialResolutionPerformed' IS DISTINCT FROM 'false'::jsonb
   OR coalesce(e->>'sourceZipSha256','') !~ '^[0-9a-f]{64}$'
   OR coalesce(e->>'annotationManifestSha256','') !~ '^[0-9a-f]{64}$'
   OR coalesce(e->>'grossAmountMyr','') !~ '^[0-9]+([.][0-9]{1,2})?$'
   OR coalesce(e->>'providerPaidAtMyt','') !~ '^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$' THEN CONTINUE; END IF;
  IF (e->>'grossAmountMyr')::numeric IS DISTINCT FROM p.amount_rm
   OR e->>'evidenceKey' IS DISTINCT FROM 'OMEGA_PORTAL_EVIDENCE:'||p.id::text||':'||p_reference||':'||(e->>'sourceZipSha256') THEN CONTINUE; END IF;
  paid:=((e->>'providerPaidAtMyt')||'+08:00')::timestamptz;
  IF NOT isfinite(paid) OR paid>clock_timestamp() OR p.expires_at IS NULL
   OR paid<p.created_at-interval '1 minute' OR paid>p.expires_at
   OR to_char(paid AT TIME ZONE 'Asia/Kuala_Lumpur','YYYY-MM-DD HH24:MI:SS')<>e->>'providerPaidAtMyt' THEN CONTINUE; END IF;
  IF EXISTS(SELECT 1 FROM public.audit_logs a JOIN public.profiles reviewer ON reviewer.id=a.user_id
   WHERE a.organization_id=p.organization_id AND a.entity_type='pos_online_payments' AND a.entity_id=p.id
    AND a.action='FIUU_VT_PORTAL_EVIDENCE_RECORDED' AND a.user_id::text=e->>'reviewerId'
    AND reviewer.organization_id=p.organization_id AND reviewer.status='ACTIVE' AND reviewer.role::text IN('SUPER_ADMIN','ADMIN','FINANCE')
    AND a.new_values->'portalEvidence'=e AND a.new_values->'reviewEvidence'=p.fiuu_vt_review_evidence
    AND a.new_values->'financialFieldsUnchanged'='true'::jsonb
    AND a.new_values->>'evidenceKey'=e->>'evidenceKey'
    AND a.new_values->>'annotationManifestSha256'=e->>'annotationManifestSha256'
    AND a.old_values->>'nonEvidenceFingerprint'=a.new_values->>'nonEvidenceFingerprint'
    AND a.new_values->>'nonEvidenceFingerprint'=md5((to_jsonb(p)-'fiuu_vt_review_evidence'-'updated_at')::text)) THEN RETURN e; END IF;
 END LOOP;
 RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._pos_fiuu_count_portal_proof(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.resolve_pos_fiuu_vt_count_attribution(
 p_payment_id uuid,p_actor_id uuid,p_count_id uuid,p_stock_id uuid,p_reference text,p_expected_pins jsonb,p_notes text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET timezone='UTC' AS $$
DECLARE
 p public.pos_online_payments; s public.pos_shifts; c public.stock_counts; capture public.pos_stock_count_captures;
 a public.pos_fiuu_vt_count_attributions; v_shift uuid; v_location uuid; v_previous uuid; v_first uuid;
 v_branch text; v_pins jsonb; v_postpins jsonb; v_portal jsonb; v_paid timestamptz; v_previous_at timestamptz;
 v_baseline numeric; v_counted numeric; v_variance numeric; v_posted numeric; v_used numeric; v_needed numeric;
 v_unit public.stock_unit; v_balance public.inventory_balances; v_id uuid; v_movement uuid; v_tx uuid; v_result jsonb;
 v_bom record; v_event jsonb; v_old_payment_audits jsonb; v_basis constant text:='VERIFIED_PAID_ORDER_UNEXPLAINED_FIRST_PERIOD_COUNT_LOSS';
BEGIN
 IF length(btrim(coalesce(p_notes,''))) NOT BETWEEN 10 AND 500 OR jsonb_typeof(p_expected_pins) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'Reviewed evidence pins and a 10-500 character Finance note required'; END IF;
 SELECT shift_id INTO v_shift FROM public.pos_online_payments WHERE id=p_payment_id AND provider='fiuu_vt';
 SELECT * INTO s FROM public.pos_shifts WHERE id=v_shift FOR UPDATE;
 IF NOT FOUND OR s.status<>'CLOSED' THEN RAISE EXCEPTION 'Original CLOSED shift required'; END IF;
 SELECT * INTO p FROM public.pos_online_payments WHERE id=p_payment_id AND provider='fiuu_vt' FOR UPDATE;
 IF NOT FOUND OR p.shift_id IS DISTINCT FROM s.id OR p.organization_id IS DISTINCT FROM s.organization_id OR p.branch_id IS DISTINCT FROM s.branch_id THEN
  RAISE EXCEPTION 'Original payment scope changed'; END IF;
 PERFORM id FROM public.profiles WHERE id=p_actor_id AND organization_id=p.organization_id AND status='ACTIVE' AND role::text IN('SUPER_ADMIN','ADMIN','FINANCE') FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active same-organization Finance profile required' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.pos_fiuu_vt_count_attributions WHERE payment_id=p_payment_id;
 IF FOUND THEN
  IF a.count_id IS DISTINCT FROM p_count_id OR a.stock_item_id IS DISTINCT FROM p_stock_id OR a.provider_reference IS DISTINCT FROM p_reference
   OR a.organization_id<>p.organization_id OR a.completed_at IS NULL OR p.status<>'PAID' OR p.transaction_id IS DISTINCT FROM a.transaction_id
   OR p.provider_transaction_id IS DISTINCT FROM p_reference OR p.gateway_ref IS DISTINCT FROM p_reference OR p.fiuu_vt_review_required
   OR NOT EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.id=a.transaction_id AND t.status='COMPLETED' AND t.organization_id=p.organization_id) THEN
   RAISE EXCEPTION 'Existing attribution differs or requires review'; END IF;
  RETURN a.result||jsonb_build_object('reused',true);
 END IF;
 IF p.status IS DISTINCT FROM 'QUARANTINED' OR p.fiuu_vt_review_required IS DISTINCT FROM true
  OR p.fiuu_vt_reconciliation_state IS NULL OR p.fiuu_vt_reconciliation_state NOT IN('PROVIDER_ERROR_REVIEW','LATE_SUCCESS_REVIEW')
  OR p.transaction_id IS NOT NULL OR p.paid_at IS NOT NULL OR p.sale_payload->>'payment_method' IS DISTINCT FROM 'QR'
  OR (p.provider_transaction_id IS NOT NULL AND p.provider_transaction_id<>p_reference)
  OR (p.gateway_ref IS NOT NULL AND p.gateway_ref<>p_reference)
  OR coalesce(p.sale_payload->>'known_trial','false')='true'
  -- The existing official appender preserves the ordered event stream, but
  -- does not retain unrelated top-level keys. Fail before any journal credit
  -- rather than allowing that legacy behavior to erase future metadata.
  OR p.fiuu_vt_review_evidence-'events' IS DISTINCT FROM '{}'::jsonb
  OR EXISTS(SELECT 1 FROM public.pos_trial_payment_markers m WHERE m.payment_id=p.id)
  OR EXISTS(SELECT 1 FROM public.pos_trial_shift_markers m WHERE m.shift_id=s.id)
  OR NOT EXISTS(SELECT 1 FROM public.pos_fiuu_vt_shift_closures z WHERE z.shift_id=s.id AND z.organization_id=p.organization_id AND z.branch_id=p.branch_id AND p.id=ANY(z.review_payment_ids)) THEN
  RAISE EXCEPTION 'Unposted original provider-error or late-success review required'; END IF;
 v_portal:=public._pos_fiuu_count_portal_proof(p.id,p_reference);
 IF v_portal IS NULL THEN RAISE EXCEPTION 'Untouched audited authenticated positive portal proof required'; END IF;
 v_paid:=((v_portal->>'providerPaidAtMyt')||'+08:00')::timestamptz;
 IF EXISTS(SELECT 1 FROM jsonb_path_query(coalesce(p.provider_result,'{}'::jsonb),'$.** ? (@.opType == "VOID" || @.opType == "STATUS" || @.opType == "SALE")') x
  WHERE(x->>'opType'='VOID' AND x->>'status'='00') OR x->>'status' IN('11','44','55')
   OR(nullif(x->>'transactionId','') IS NOT NULL AND x->>'transactionId'<>p_reference)) THEN RAISE EXCEPTION 'Contradictory stored provider result'; END IF;
 PERFORM id FROM public.pos_fiuu_vt_attempts WHERE payment_id=p.id ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM public.pos_fiuu_vt_attempts z WHERE z.payment_id=p.id AND (z.state='RECEIVED'
  OR (z.state IN('PREPARED','LAUNCHED') AND coalesce(z.launch_lease_expires_at,z.expires_at)>clock_timestamp())
  OR(z.processing_lease_token IS NOT NULL AND z.processing_lease_expires_at>clock_timestamp())
  OR EXISTS(SELECT 1 FROM jsonb_path_query(coalesce(z.result_json,'{}'::jsonb),'$.** ? (@.opType == "VOID" || @.opType == "STATUS" || @.opType == "SALE")') x
    WHERE(x->>'opType'='VOID' AND x->>'status'='00') OR x->>'status' IN('11','44','55')
     OR(nullif(x->>'transactionId','') IS NOT NULL AND x->>'transactionId'<>p_reference)))) THEN RAISE EXCEPTION 'Active or contradictory native evidence'; END IF;
 IF EXISTS(SELECT 1 FROM public.pos_online_payments q WHERE q.id<>p.id
  AND((q.provider_transaction_id=p_reference OR q.gateway_ref=p_reference)
   OR(q.organization_id=p.organization_id AND q.branch_id=p.branch_id AND nullif(p.sale_payload->>'cart_session_id','') IS NOT NULL AND q.sale_payload->>'cart_session_id'=p.sale_payload->>'cart_session_id'
    AND(q.transaction_id IS NOT NULL OR q.status IN('PAID','PENDING','REPORTED','QUARANTINED'))))) THEN RAISE EXCEPTION 'Other checkout or provider reference owns this evidence'; END IF;
 IF EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.organization_id=p.organization_id
  AND((nullif(p.sale_payload->>'offline_id','') IS NOT NULL AND t.offline_id=p.sale_payload->>'offline_id')
   OR(t.branch_id=p.branch_id AND t.shift_id=p.shift_id AND t.status='COMPLETED' AND(t.total=p.amount_rm OR t.qr_amount=p.amount_rm)
    AND(t.created_at BETWEEN v_paid-interval '90 seconds' AND v_paid+interval '90 seconds'
     OR t.created_at BETWEEN p.created_at-interval '90 seconds' AND p.created_at+interval '90 seconds')))) THEN
  RAISE EXCEPTION 'Existing offline or nearby cross-tender sale requires ownership review'; END IF;
 -- Never hold stock and then wait for the POS numbering lock.
 PERFORM public.generate_pos_number('TX',p.organization_id);
 PERFORM b.id FROM public.products b WHERE b.id IN(SELECT(x->>'product_id')::uuid FROM jsonb_array_elements(p.sale_payload->'items') x) ORDER BY b.id FOR UPDATE;
 PERFORM b.id FROM public.product_bom b WHERE b.product_id IN(SELECT(x->>'product_id')::uuid FROM jsonb_array_elements(p.sale_payload->'items') x) ORDER BY b.product_id,b.stock_item_id,b.id FOR SHARE;
 SELECT * INTO c FROM public.stock_counts WHERE id=p_count_id AND organization_id=p.organization_id FOR UPDATE;
 IF NOT FOUND OR c.status<>'APPROVED' OR c.staff_observation IS DISTINCT FROM true OR c.captured_at IS NULL OR c.captured_at>clock_timestamp() OR c.captured_at<=greatest(p.created_at,v_paid)
  OR NOT EXISTS(SELECT 1 FROM public.inventory_locations l WHERE l.id=c.location_id AND l.organization_id=p.organization_id AND l.branch_id=p.branch_id AND l.location_type='BRANCH_KIOSK')
  OR NOT public.is_roti_stock_item(p_stock_id)
  OR NOT EXISTS(SELECT 1 FROM public.stock_items i WHERE i.id=p_stock_id AND i.organization_id=p.organization_id AND i.base_unit::text='PCS') THEN RAISE EXCEPTION 'Exact approved first physical PCS bread count required'; END IF;
 v_location:=c.location_id;
 FOR v_bom IN SELECT DISTINCT b.stock_item_id FROM public.product_bom b WHERE b.auto_deduct AND b.product_id IN(SELECT(x->>'product_id')::uuid FROM jsonb_array_elements(p.sale_payload->'items') x) ORDER BY b.stock_item_id LOOP
  PERFORM id FROM public.inventory_balances WHERE organization_id=p.organization_id AND location_id=v_location AND stock_item_id=v_bom.stock_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Existing inventory balance required'; END IF;
 END LOOP;
 PERFORM id FROM public.stock_batches WHERE organization_id=p.organization_id AND location_id=v_location AND stock_item_id=p_stock_id ORDER BY production_date,created_at,id FOR UPDATE;
 v_pins:=public._pos_fiuu_count_attribution_pins(p.id,c.id,p_stock_id);
 IF v_pins IS DISTINCT FROM p_expected_pins OR EXISTS(SELECT 1 FROM jsonb_each_text(v_pins) k WHERE k.value IS NULL OR k.value !~ '^[0-9a-f]{64}$') THEN RAISE EXCEPTION 'Attribution evidence fingerprint changed'; END IF;
 SELECT * INTO capture FROM public.pos_stock_count_captures WHERE id=c.capture_id AND location_id=v_location AND captured_by=c.counted_by AND captured_at=c.captured_at FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Immutable count capture required'; END IF;
 SELECT sum(i.system_quantity),sum(i.counted_quantity),sum(i.variance),min(i.unit::text)::public.stock_unit INTO v_baseline,v_counted,v_variance,v_unit
 FROM public.stock_count_items i WHERE i.count_id=c.id AND i.stock_item_id=p_stock_id HAVING count(*)>0 AND bool_and(i.unit::text='PCS');
 IF v_variance IS NULL OR v_variance>=0 OR v_counted<0 OR v_variance<>v_counted-v_baseline
  OR capture.items->p_stock_id::text->>'unit' IS DISTINCT FROM 'PCS'
  OR (capture.items->p_stock_id::text->>'quantity')::numeric IS DISTINCT FROM v_baseline THEN RAISE EXCEPTION 'Exact negative captured count variance required'; END IF;
 SELECT coalesce(sum(m.quantity),0) INTO v_posted FROM public.stock_movements m WHERE m.organization_id=p.organization_id AND m.location_id=v_location AND m.stock_item_id=p_stock_id AND m.reference_id=c.id;
 IF v_posted<>v_variance OR EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.reference_id=c.id AND m.stock_item_id=p_stock_id AND(m.reference_type<>'stock_count' OR m.movement_type<>'COUNT' OR m.quantity>=0 OR m.unit<>v_unit OR m.organization_id<>p.organization_id OR m.location_id<>v_location)) THEN
  RAISE EXCEPTION 'Original negative count postings do not match'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.audit_logs z CROSS JOIN LATERAL jsonb_array_elements(z.new_values->'items') i WHERE z.organization_id=p.organization_id
  AND z.entity_type='stock_count' AND z.entity_id=c.id AND z.action='STOCK_COUNT_APPROVE' AND z.user_id=c.approved_by
  AND i->>'stock_item_id'=p_stock_id::text AND i->>'unit'=v_unit::text AND(i->>'snapshot_balance')::numeric=v_baseline
  AND(i->>'counted_quantity')::numeric=v_counted AND(i->>'delta')::numeric=v_variance) THEN RAISE EXCEPTION 'Original count approval audit mismatch'; END IF;
 SELECT z.id INTO v_first FROM public.stock_counts z WHERE z.organization_id=p.organization_id AND z.location_id=v_location AND z.status='APPROVED'
  AND coalesce(z.captured_at,z.created_at)>greatest(p.created_at,v_paid) AND EXISTS(SELECT 1 FROM public.stock_count_items i WHERE i.count_id=z.id AND i.stock_item_id=p_stock_id)
  ORDER BY coalesce(z.captured_at,z.created_at),z.id LIMIT 1;
 SELECT z.id,coalesce(z.captured_at,z.created_at) INTO v_previous,v_previous_at FROM public.stock_counts z WHERE z.organization_id=p.organization_id AND z.location_id=v_location AND z.status='APPROVED'
  AND coalesce(z.captured_at,z.created_at)<=p.created_at AND EXISTS(SELECT 1 FROM public.stock_count_items i WHERE i.count_id=z.id AND i.stock_item_id=p_stock_id)
  ORDER BY coalesce(z.captured_at,z.created_at) DESC,z.id DESC LIMIT 1;
 IF v_first IS DISTINCT FROM c.id OR v_previous IS NULL THEN RAISE EXCEPTION 'First count or preceding period anchor changed'; END IF;
 IF EXISTS(SELECT 1 FROM public.product_bom b JOIN public.stock_items i ON i.id=b.stock_item_id WHERE b.product_id IN(SELECT(x->>'product_id')::uuid FROM jsonb_array_elements(p.sale_payload->'items') x)
  AND(b.organization_id<>p.organization_id OR i.organization_id<>p.organization_id OR b.created_at>p.created_at OR b.updated_at>p.created_at)) THEN RAISE EXCEPTION 'Historical BOM is not unchanged'; END IF;
 SELECT sum(b.quantity*(x->>'quantity')::numeric) INTO v_needed FROM jsonb_array_elements(p.sale_payload->'items') x
 JOIN public.product_bom b ON b.product_id=(x->>'product_id')::uuid AND b.stock_item_id=p_stock_id AND b.auto_deduct AND b.unit=v_unit;
 IF v_needed IS DISTINCT FROM 1::numeric THEN RAISE EXCEPTION 'Only exact one-unit original bread attribution supported'; END IF;
 IF EXISTS(SELECT 1 FROM public.pos_online_payments q WHERE q.organization_id=p.organization_id AND q.branch_id=p.branch_id AND q.id<>p.id
  AND q.created_at>v_previous_at AND q.created_at<c.captured_at
  AND(q.status IN('PENDING','REPORTED','QUARANTINED') OR(q.status='PAID' AND q.provider_confirmed_at>c.captured_at))
  AND EXISTS(SELECT 1 FROM jsonb_array_elements(q.sale_payload->'items') x JOIN public.product_bom b ON b.product_id=(x->>'product_id')::uuid WHERE b.auto_deduct AND b.stock_item_id=p_stock_id)) THEN
  RAISE EXCEPTION 'Competing unresolved or late-recovered stock claim in count period'; END IF;
 SELECT * INTO v_balance FROM public.inventory_balances WHERE organization_id=p.organization_id AND location_id=v_location AND stock_item_id=p_stock_id;
 IF v_balance.quantity IS DISTINCT FROM 0::numeric OR v_balance.unit IS DISTINCT FROM v_unit
  OR EXISTS(SELECT 1 FROM public.stock_batches b WHERE b.organization_id=p.organization_id AND b.location_id=v_location AND b.stock_item_id=p_stock_id AND b.quantity_remaining<>0) THEN
  RAISE EXCEPTION 'Allocated balance and all batch quantities must be zero'; END IF;
 SELECT coalesce(sum(quantity),0) INTO v_used FROM public.pos_fiuu_vt_count_attributions WHERE count_id=c.id AND stock_item_id=p_stock_id AND location_id=v_location AND unit=v_unit;
 IF v_used+v_needed>-v_variance THEN RAISE EXCEPTION 'Negative count attribution capacity already allocated'; END IF;
 INSERT INTO public.pos_fiuu_vt_count_attributions(organization_id,payment_id,count_id,stock_item_id,location_id,quantity,unit,original_negative_capacity,provider_reference,reviewer_id,basis,evidence_pins)
 VALUES(p.organization_id,p.id,c.id,p_stock_id,v_location,v_needed,v_unit,-v_variance,p_reference,p_actor_id,v_basis,v_pins) RETURNING id INTO v_id;
 INSERT INTO public.stock_movements(organization_id,movement_type,location_id,stock_item_id,quantity,unit,reference_type,reference_id,notes,created_by)
 VALUES(p.organization_id,'COUNT',v_location,p_stock_id,v_needed,v_unit,'pos_count_loss_attribution',v_id,
  'Finance attribution of verified paid original POS order to unexplained first-period COUNT loss; no physical receiving or witnessed handoff asserted',p_actor_id) RETURNING id INTO v_movement;
 SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]'::jsonb) INTO v_old_payment_audits FROM public.audit_logs z WHERE z.organization_id=p.organization_id AND z.entity_id=p.id;
 -- Ordinary official resolver retains all snapshot, receipt, stock, shift,
 -- audit and closure checks. No direct PAID/status/receipt write occurs here.
 v_result:=public.resolve_pos_fiuu_vt_review_for_shift(p.id,p_actor_id,'CONFIRMED_CHARGED',p_reference,
  'Verified paid original POS order allocated to otherwise unexplained same-period negative count variance. Allocation '||v_id::text||'. '||btrim(p_notes));
 SELECT transaction_id INTO v_tx FROM public.pos_online_payments WHERE id=p.id AND status='PAID' AND paid_at IS NOT NULL AND fiuu_vt_review_required=false AND provider_transaction_id=p_reference AND gateway_ref=p_reference;
 IF v_tx IS NULL OR NOT EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.id=v_tx AND t.organization_id=p.organization_id AND t.branch_id=p.branch_id AND t.shift_id=p.shift_id AND t.created_by=p.created_by AND t.status='COMPLETED' AND t.qr_amount=p.amount_rm)
  OR(SELECT count(*) FROM public.pos_online_payments q WHERE q.transaction_id=v_tx)<>1
  OR(SELECT count(*) FROM public.pos_receipts r WHERE r.transaction_id=v_tx)<>1 THEN RAISE EXCEPTION 'Original unique sale/receipt postcondition failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.id=v_movement AND m.organization_id=p.organization_id
   AND m.location_id=v_location AND m.stock_item_id=p_stock_id AND m.unit=v_unit AND m.movement_type='COUNT'
   AND m.quantity=v_needed AND m.balance_before=0 AND m.balance_after=v_needed
   AND m.reference_type='pos_count_loss_attribution' AND m.reference_id=v_id AND m.created_by=p_actor_id)
  OR(SELECT count(*) FROM public.stock_movements m WHERE m.reference_type='pos_count_loss_attribution' AND m.reference_id=v_id)<>1 THEN
  RAISE EXCEPTION 'Corrective COUNT journal postcondition failed'; END IF;
 IF(SELECT coalesce(sum(d.quantity),0) FROM public.pos_stock_deductions d JOIN public.stock_movements m ON m.id=d.movement_id
  WHERE d.transaction_id=v_tx AND d.stock_item_id=p_stock_id AND d.location_id=v_location AND d.unit=v_unit
   AND m.organization_id=p.organization_id AND m.reference_type='pos_transaction' AND m.reference_id=v_tx AND m.movement_type='SALE_DEDUCT' AND m.quantity=-d.quantity
   AND m.stock_item_id=d.stock_item_id AND m.location_id=d.location_id AND m.unit=d.unit AND m.created_by=p.created_by
   AND m.balance_after=m.balance_before+m.quantity)<>v_needed
  OR EXISTS(SELECT 1 FROM public.pos_stock_deductions d LEFT JOIN public.stock_movements m ON m.id=d.movement_id
   WHERE d.transaction_id=v_tx AND d.stock_item_id=p_stock_id AND(d.quantity<=0 OR d.unit IS DISTINCT FROM v_unit OR d.location_id IS DISTINCT FROM v_location
    OR m.id IS NULL OR m.stock_item_id IS DISTINCT FROM d.stock_item_id OR m.location_id IS DISTINCT FROM d.location_id OR m.unit IS DISTINCT FROM d.unit))
  OR(SELECT quantity FROM public.inventory_balances WHERE organization_id=p.organization_id AND location_id=v_location AND stock_item_id=p_stock_id) IS DISTINCT FROM 0::numeric THEN
  RAISE EXCEPTION 'Paired allocation/sale quantities do not preserve allocated balance'; END IF;
 v_postpins:=public._pos_fiuu_count_attribution_pins(p.id,c.id,p_stock_id);
 IF v_postpins-'payment'-'balance' IS DISTINCT FROM v_pins-'payment'-'balance'
  OR NOT EXISTS(SELECT 1 FROM public.pos_online_payments q WHERE q.id=p.id AND q.sale_payload=p.sale_payload
    AND q.fiuu_vt_review_evidence-'events'=p.fiuu_vt_review_evidence-'events'
    AND jsonb_array_length(q.fiuu_vt_review_evidence->'events')=jsonb_array_length(p.fiuu_vt_review_evidence->'events')+1
    AND(SELECT jsonb_agg(e.value ORDER BY e.ordinality) FROM jsonb_array_elements(q.fiuu_vt_review_evidence->'events') WITH ORDINALITY e
      WHERE e.ordinality<=jsonb_array_length(p.fiuu_vt_review_evidence->'events'))=p.fiuu_vt_review_evidence->'events'
    AND q.fiuu_vt_review_evidence->'events'->-1->>'eventType'='FIUU_VT_LATE_QR_POSTED'
    AND q.fiuu_vt_review_evidence->'events'->-1->>'transactionId'=v_tx::text
    AND q.fiuu_vt_review_evidence->'events'->-1->>'providerTransactionId'=p_reference) THEN RAISE EXCEPTION 'Immutable count/capture/batch/BOM/evidence history changed'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_old_payment_audits) old WHERE NOT EXISTS(
  SELECT 1 FROM public.audit_logs z WHERE z.id::text=old->>'id' AND to_jsonb(z)=old)) THEN RAISE EXCEPTION 'Original payment audit history changed'; END IF;
 v_event:=jsonb_build_object('basis',v_basis,'originalReviewState',p.fiuu_vt_reconciliation_state,'allocationId',v_id,'countId',c.id,'previousCountId',v_previous,'stockItemId',p_stock_id,'locationId',v_location,
  'quantity',v_needed,'unit',v_unit,'originalNegativeVariance',v_variance,'usedBefore',v_used,'correctiveMovementId',v_movement,'transactionId',v_tx,
  'providerTransactionId',p_reference,'portalEvidence',v_portal,'sourcePins',v_pins,'allocatedStockNetChange',0,'otherBomDeductions','ORDINARY_OFFICIAL_SALE','witnessedHandoffClaimed',false,'notes',btrim(p_notes));
 INSERT INTO public.audit_logs(organization_id,user_id,action,entity_type,entity_id,old_values,new_values)
 VALUES(p.organization_id,p_actor_id,'FIUU_VT_COUNT_LOSS_ATTRIBUTED','pos_online_payments',p.id,jsonb_build_object('status',p.status,'reconciliationState',p.fiuu_vt_reconciliation_state,'evidence',p.fiuu_vt_review_evidence),v_event);
 v_result:=v_result||jsonb_build_object('attribution_id',v_id,'allocated_stock_net_change',0,'reused',false);
 UPDATE public.pos_fiuu_vt_count_attributions SET corrective_movement_id=v_movement,transaction_id=v_tx,result=v_result,completed_at=clock_timestamp() WHERE id=v_id;
 RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.resolve_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid,text,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid,text,jsonb,text) TO service_role;
COMMIT;
