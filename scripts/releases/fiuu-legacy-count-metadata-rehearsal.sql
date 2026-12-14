-- Exact production count-attribution ROLLBACK rehearsal; confirm project identity first.

-- File 20261214093000_attribute_legacy_fiuu_count_losses.sql; canonical LF SHA256 57c205c0bedb6c0bdb4e5ee06cfe5d3a708f44e711eac9f92f1890d8fb26e274; no payment-specific recovery calls.

BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='2min'; SET LOCAL search_path=pg_catalog,public;

DO $legacy_dependencies$
 DECLARE expected record;actual record;target regprocedure;
 BEGIN
 FOR expected IN SELECT * FROM jsonb_to_recordset('[{"acl":"{postgres=X/postgres}","md5":"08ffb04c020190b6dd9b1fc44f95df4f","owner":"postgres","config":["search_path=pg_catalog, public","TimeZone=UTC"],"routine":"_pos_fiuu_count_portal_proof(uuid,text)"},{"acl":"{postgres=X/postgres,service_role=X/postgres}","md5":"7ddff938733436dfc034f5813bb50c0e","owner":"postgres","config":["search_path=pg_catalog, public","TimeZone=UTC"],"routine":"prepare_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid)"},{"acl":"{postgres=X/postgres,service_role=X/postgres}","md5":"93dc051c104b1eea0df323a8958a176e","owner":"postgres","config":["search_path=pg_catalog, public","TimeZone=UTC"],"routine":"resolve_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid,text,jsonb,text)"}]'::jsonb) AS x(routine text,md5 text,owner text,config text[],acl text) LOOP
  target:=to_regprocedure('public.'||expected.routine);
  IF target IS NULL THEN RAISE EXCEPTION 'Legacy prerequisite missing: %',expected.routine;END IF;
  SELECT md5(replace(pg_get_functiondef(p.oid),chr(13),'')) AS md5,pg_get_userbyid(p.proowner) AS owner,p.proconfig AS config,p.proacl::text AS acl INTO actual FROM pg_proc p WHERE p.oid=target;
  IF actual.md5 IS DISTINCT FROM expected.md5 OR actual.owner IS DISTINCT FROM expected.owner OR actual.config IS DISTINCT FROM expected.config OR actual.acl IS DISTINCT FROM expected.acl THEN RAISE EXCEPTION 'Legacy reviewed prerequisite drift: %',expected.routine;END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.pos_fiuu_vt_count_attributions'::regclass AND tgname='fiuu_count_shared_budget') THEN RAISE EXCEPTION 'Shared budget trigger already exists; inspect migration history';END IF;
 END $legacy_dependencies$;

DO $prerequisites$
DECLARE expected record; actual record; routine_oid regprocedure;
BEGIN
 FOR expected IN SELECT * FROM jsonb_to_recordset('[{"acl":"{postgres=X/postgres,service_role=X/postgres}","md5":"f7f2c0ae033eb23cbef93d7f8680485f","owner":"postgres","config":["search_path=public, pg_temp"],"routine":"append_pos_fiuu_vt_review_event(jsonb,jsonb)"},{"acl":"{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}","md5":"ab5a40689e33acea8c171a54ebf5aa49","owner":"postgres","config":["search_path=public"],"routine":"apply_stock_movement()"},{"acl":"{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}","md5":"c4d62a6c5b4818db0afbff45c3f22b0e","owner":"postgres","config":["search_path=public, pg_temp"],"routine":"consume_stock_batches_targeted(uuid,uuid,numeric,date,text)"},{"acl":"{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}","md5":"08be2ad6e1b6444d3d3803bc37317457","owner":"postgres","config":["search_path=public, pg_temp"],"routine":"generate_pos_number(text,uuid)"},{"acl":"{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}","md5":"1137bc0adfef35e9443dfba6061fc8d9","owner":"postgres","config":["search_path=public, pg_temp"],"routine":"is_roti_stock_item(uuid)"},{"acl":"{postgres=X/postgres}","md5":"1cd7755aa9d19eb67a04cfdf3c5f349d","owner":"postgres","config":["search_path=public"],"routine":"lock_stock_balance(uuid,uuid,uuid,stock_unit)"},{"acl":"{postgres=X/postgres}","md5":"17f9d45719d88440ab542b2dafc1a1f5","owner":"postgres","config":["search_path=pg_catalog, public","TimeZone=Asia/Kuala_Lumpur"],"routine":"post_pos_fiuu_vt_closed_shift_review(uuid,uuid,text,text)"},{"acl":"{postgres=X/postgres}","md5":"a0ffe3f28f2ea6565ae24f2fa0fae6d0","owner":"postgres","config":["search_path=pg_catalog, public","TimeZone=Asia/Kuala_Lumpur"],"routine":"process_pos_fiuu_vt_snapshot_sale(uuid)"},{"acl":"{postgres=X/postgres,service_role=X/postgres}","md5":"9852ab7c9b2fba5313c8306333cded64","owner":"postgres","config":["search_path=public","TimeZone=Asia/Kuala_Lumpur"],"routine":"process_pos_sale_internal(uuid,uuid,uuid,jsonb,payment_method,numeric,numeric,numeric,text,text,text)"},{"acl":"{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}","md5":"a7471c1c312d2caebbfd4cbbf061006d","owner":"postgres","config":["search_path=public, pg_temp"],"routine":"refresh_pos_daily_summary(uuid,uuid,date)"},{"acl":"{postgres=X/postgres,service_role=X/postgres}","md5":"4b4987266b76cf7db189731f01397c4a","owner":"postgres","config":["search_path=pg_catalog, public"],"routine":"resolve_pos_fiuu_vt_review_for_shift(uuid,uuid,text,text,text)"},{"acl":"{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}","md5":"06b4c15682db5034bbc6699cf9d2c17f","owner":"postgres","config":["search_path=public, pg_temp"],"routine":"sync_stock_batch_on_movement()"},{"acl":"{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}","md5":"140884526a28f4344d8799eab2e852b0","owner":"postgres","config":["search_path=public, pg_temp"],"routine":"validate_pos_sale_stock(uuid,jsonb)"}]'::jsonb) AS p(routine text,md5 text,owner text,config text[],acl text) LOOP
  routine_oid:=to_regprocedure('public.'||expected.routine);
  IF routine_oid IS NULL THEN RAISE EXCEPTION 'Missing reviewed prerequisite: %',expected.routine; END IF;
  SELECT md5(replace(pg_get_functiondef(p.oid),chr(13),'')) AS md5,pg_get_userbyid(p.proowner) AS owner,p.proconfig AS config,p.proacl::text AS acl INTO actual FROM pg_proc p WHERE p.oid=routine_oid;
  IF actual.md5 IS DISTINCT FROM expected.md5 OR actual.owner IS DISTINCT FROM expected.owner OR actual.config IS DISTINCT FROM expected.config OR actual.acl IS DISTINCT FROM expected.acl THEN
   RAISE EXCEPTION 'Reviewed definition/owner/config/ACL drift: %',expected.routine; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261214093000') THEN RAISE EXCEPTION 'Migration version already recorded; inspect before retry'; END IF;
END $prerequisites$;

-- Additive legacy approved-request attribution. No historical capture, physical
-- receiving, witnessed handoff, source-document rewrite or forced PAID state.

SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='2min';
DO $$ BEGIN
 IF to_regprocedure('public._pos_fiuu_count_portal_proof(uuid,text)') IS NULL
  OR to_regprocedure('public.resolve_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid,text,jsonb,text)') IS NULL
  OR to_regclass('public.pos_fiuu_vt_count_attributions') IS NULL THEN RAISE EXCEPTION 'Reviewed count attribution prerequisites missing'; END IF;
 IF has_function_privilege('service_role','public._pos_fiuu_count_portal_proof(uuid,text)','EXECUTE')
  OR has_function_privilege('authenticated','public.post_pos_fiuu_vt_closed_shift_review(uuid,uuid,text,text)','EXECUTE')
  OR has_function_privilege('service_role','public.post_pos_fiuu_vt_closed_shift_review(uuid,uuid,text,text)','EXECUTE') THEN RAISE EXCEPTION 'Private prerequisite privileges changed'; END IF;
END $$;

CREATE TABLE public.pos_fiuu_vt_legacy_count_attributions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id),
 payment_id uuid NOT NULL UNIQUE REFERENCES public.pos_online_payments(id),count_id uuid NOT NULL REFERENCES public.stock_counts(id),
 reviewer_id uuid NOT NULL REFERENCES public.profiles(id),provider_reference text NOT NULL,
 allocations jsonb NOT NULL CHECK(jsonb_typeof(allocations)='array' AND jsonb_array_length(allocations)=2),
 evidence_pins jsonb NOT NULL,basis text NOT NULL CHECK(basis='VERIFIED_PAID_ORDER_PARTIAL_LEGACY_APPROVED_COUNT_LOSS'),
 transaction_id uuid REFERENCES public.pos_transactions(id),result jsonb,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),completed_at timestamptz,
 CHECK((transaction_id IS NULL)=(completed_at IS NULL)),CHECK((result IS NULL)=(completed_at IS NULL))
);
CREATE TABLE public.pos_fiuu_vt_legacy_count_allocations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),attribution_id uuid NOT NULL REFERENCES public.pos_fiuu_vt_legacy_count_attributions(id),
 count_id uuid NOT NULL REFERENCES public.stock_counts(id),stock_item_id uuid NOT NULL REFERENCES public.stock_items(id),
 location_id uuid NOT NULL REFERENCES public.inventory_locations(id),quantity numeric(14,4) NOT NULL CHECK(quantity>0),unit public.stock_unit NOT NULL,
 original_negative_capacity numeric(14,4) NOT NULL CHECK(original_negative_capacity>=quantity),
 previous_count_id uuid NOT NULL REFERENCES public.stock_counts(id),source_request_id uuid NOT NULL REFERENCES public.approval_requests(id),
 corrective_movement_id uuid REFERENCES public.stock_movements(id),UNIQUE(attribution_id,stock_item_id)
);
CREATE INDEX pos_fiuu_vt_legacy_count_budget ON public.pos_fiuu_vt_legacy_count_allocations(count_id,stock_item_id,location_id,unit);
ALTER TABLE public.pos_fiuu_vt_legacy_count_attributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_fiuu_vt_legacy_count_attributions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.pos_fiuu_vt_legacy_count_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_fiuu_vt_legacy_count_allocations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_fiuu_vt_legacy_count_attributions,public.pos_fiuu_vt_legacy_count_allocations FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.pos_fiuu_vt_legacy_count_attributions,public.pos_fiuu_vt_legacy_count_allocations TO service_role;

-- Bidirectional budget protection also applies to the unchanged modern RPC.
-- Its UPDATE of completion fields does not alter reserved capacity.
CREATE FUNCTION public._check_fiuu_shared_count_budget() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_capacity numeric;v_used numeric;v_location uuid;
BEGIN
 IF TG_OP='UPDATE' THEN
  PERFORM id FROM public.stock_counts WHERE id IN(OLD.count_id,NEW.count_id) ORDER BY id FOR UPDATE;
 ELSE PERFORM id FROM public.stock_counts WHERE id=NEW.count_id FOR UPDATE; END IF;
 SELECT c.location_id INTO v_location FROM public.stock_counts c WHERE c.id=NEW.count_id AND c.status='APPROVED';
 SELECT -sum(i.variance) INTO v_capacity FROM public.stock_count_items i WHERE i.count_id=NEW.count_id AND i.stock_item_id=NEW.stock_item_id HAVING bool_and(i.unit=NEW.unit);
 IF v_location IS DISTINCT FROM NEW.location_id OR v_capacity IS NULL OR v_capacity<=0 OR NEW.quantity<=0 THEN RAISE EXCEPTION 'Shared count budget source invalid'; END IF;
 SELECT(SELECT coalesce(sum(z.quantity),0) FROM public.pos_fiuu_vt_count_attributions z WHERE z.count_id=NEW.count_id AND z.stock_item_id=NEW.stock_item_id AND z.location_id=NEW.location_id AND z.unit=NEW.unit AND(TG_TABLE_NAME<>'pos_fiuu_vt_count_attributions' OR z.id<>NEW.id))
  +(SELECT coalesce(sum(z.quantity),0) FROM public.pos_fiuu_vt_legacy_count_allocations z WHERE z.count_id=NEW.count_id AND z.stock_item_id=NEW.stock_item_id AND z.location_id=NEW.location_id AND z.unit=NEW.unit AND(TG_TABLE_NAME<>'pos_fiuu_vt_legacy_count_allocations' OR z.id<>NEW.id)) INTO v_used;
 IF v_used+NEW.quantity>v_capacity THEN RAISE EXCEPTION 'Shared negative count capacity already allocated'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._check_fiuu_shared_count_budget() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER fiuu_count_shared_budget BEFORE INSERT OR UPDATE OF count_id,stock_item_id,location_id,quantity,unit ON public.pos_fiuu_vt_count_attributions FOR EACH ROW EXECUTE FUNCTION public._check_fiuu_shared_count_budget();
CREATE TRIGGER fiuu_legacy_count_shared_budget BEFORE INSERT OR UPDATE OF count_id,stock_item_id,location_id,quantity,unit ON public.pos_fiuu_vt_legacy_count_allocations FOR EACH ROW EXECUTE FUNCTION public._check_fiuu_shared_count_budget();

CREATE FUNCTION public._pos_fiuu_legacy_count_pins(p_payment uuid,p_count uuid,p_allocations jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public SET timezone='UTC' AS $$
 WITH p AS(SELECT * FROM public.pos_online_payments WHERE id=p_payment),c AS(SELECT * FROM public.stock_counts WHERE id=p_count),
 keys AS(SELECT (x->>'stock_item_id')::uuid AS stock FROM jsonb_array_elements(p_allocations)x),
 prev AS(SELECT DISTINCT z.id,z.created_at,z.updated_at FROM p,c,keys CROSS JOIN LATERAL(
  SELECT z.* FROM public.stock_counts z WHERE z.organization_id=p.organization_id AND z.location_id=c.location_id AND z.status='APPROVED'
   AND coalesce(z.captured_at,z.created_at)<=p.created_at AND EXISTS(SELECT 1 FROM public.stock_count_items i WHERE i.count_id=z.id AND i.stock_item_id=keys.stock)
  ORDER BY coalesce(z.captured_at,z.created_at) DESC,z.id DESC LIMIT 1)z),
 docs AS(SELECT id FROM c UNION SELECT id FROM prev)
 SELECT jsonb_build_object(
 'payment',encode(sha256(convert_to(to_jsonb(p)::text,'UTF8')),'hex'),
 'count',encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex'),
 'allocations',encode(sha256(convert_to(p_allocations::text,'UTF8')),'hex'),
 'sourceItems',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.id),'[]')::text,'UTF8')),'hex') FROM public.stock_count_items i WHERE i.count_id IN(SELECT id FROM docs)),
 'previousCounts',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]')::text,'UTF8')),'hex') FROM public.stock_counts z WHERE z.id IN(SELECT id FROM prev)),
 'requests',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.id),'[]')::text,'UTF8')),'hex') FROM public.approval_requests r WHERE r.organization_id=p.organization_id AND r.entity_id IN(SELECT id FROM docs)),
 'sourceAudits',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]')::text,'UTF8')),'hex') FROM public.audit_logs a WHERE a.organization_id=p.organization_id AND a.entity_id IN(SELECT id FROM docs)),
 'sourceJournals',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.id),'[]')::text,'UTF8')),'hex') FROM public.stock_movements m WHERE m.reference_id IN(SELECT id FROM docs)),
 'periodLedger',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.id),'[]')::text,'UTF8')),'hex') FROM public.stock_movements m
  WHERE m.organization_id=p.organization_id AND m.location_id=c.location_id AND m.stock_item_id IN(SELECT stock FROM keys) AND m.created_at>=(SELECT min(created_at) FROM prev) AND m.created_at<=c.updated_at),
 'periodPayments',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id),'[]')::text,'UTF8')),'hex') FROM public.pos_online_payments q
  WHERE q.organization_id=p.organization_id AND q.branch_id=p.branch_id AND q.id<>p.id AND q.created_at>(SELECT min(created_at) FROM prev) AND q.created_at<c.created_at),
 'bom',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.id),'[]')::text,'UTF8')),'hex') FROM public.product_bom b WHERE b.product_id IN(SELECT(x->>'product_id')::uuid FROM jsonb_array_elements(p.sale_payload->'items')x)),
 'masters',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.id),'[]')::text,'UTF8')),'hex') FROM public.stock_items s WHERE s.id IN(SELECT stock FROM keys)),
 'balances',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.stock_item_id),'[]')::text,'UTF8')),'hex') FROM public.inventory_balances b WHERE b.organization_id=p.organization_id AND b.location_id=c.location_id AND b.stock_item_id IN(SELECT stock FROM keys)),
 'batches',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.id),'[]')::text,'UTF8')),'hex') FROM public.stock_batches b WHERE b.organization_id=p.organization_id AND b.location_id=c.location_id AND b.stock_item_id IN(SELECT stock FROM keys))
 ) FROM p,c WHERE c.organization_id=p.organization_id;
$$;
REVOKE ALL ON FUNCTION public._pos_fiuu_legacy_count_pins(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.prepare_pos_fiuu_vt_legacy_count_attribution(p_payment uuid,p_actor uuid,p_count uuid,p_allocations jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET timezone='UTC' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.pos_online_payments p JOIN public.profiles a ON a.organization_id=p.organization_id WHERE p.id=p_payment
  AND a.id=p_actor AND a.status='ACTIVE' AND a.role::text IN('SUPER_ADMIN','ADMIN','FINANCE')) THEN RAISE EXCEPTION 'Active same-organization Finance profile required' USING ERRCODE='42501'; END IF;
 RETURN public._pos_fiuu_legacy_count_pins(p_payment,p_count,p_allocations);
END $$;
REVOKE ALL ON FUNCTION public.prepare_pos_fiuu_vt_legacy_count_attribution(uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_pos_fiuu_vt_legacy_count_attribution(uuid,uuid,uuid,jsonb) TO service_role;

CREATE FUNCTION public.resolve_pos_fiuu_vt_legacy_count_attribution(p_payment uuid,p_actor uuid,p_count uuid,p_allocations jsonb,p_reference text,p_expected_pins jsonb,p_notes text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET timezone='UTC' AS $$
DECLARE p public.pos_online_payments;s public.pos_shifts;c public.stock_counts;v_previous public.stock_counts;
 a public.pos_fiuu_vt_legacy_count_attributions;r public.approval_requests;pr public.approval_requests;
 k record;v_bom record;v_allocation record;v_shift uuid;v_location uuid;v_id uuid;v_child uuid;v_move uuid;v_tx uuid;v_first uuid;
 v_pins jsonb;v_after jsonb;v_portal jsonb;v_paid timestamptz;v_result jsonb;v_old_audits jsonb;v_specs jsonb;
 v_baseline numeric;v_counted numeric;v_variance numeric;v_previous_counted numeric;v_needed numeric;v_posted numeric;v_used numeric;v_qty numeric;v_unit public.stock_unit;
 v_basis constant text:='VERIFIED_PAID_ORDER_PARTIAL_LEGACY_APPROVED_COUNT_LOSS';
BEGIN
 IF length(btrim(coalesce(p_notes,''))) NOT BETWEEN 10 AND 500 OR jsonb_typeof(p_expected_pins) IS DISTINCT FROM 'object'
  OR jsonb_typeof(p_allocations) IS DISTINCT FROM 'array' OR jsonb_array_length(p_allocations)<>2 THEN RAISE EXCEPTION 'Exact reviewed two-key vector and Finance note required'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_allocations)x WHERE jsonb_typeof(x)<>'object' OR x-'stock_item_id'-'quantity'-'unit'<>'{}'
  OR coalesce(x->>'stock_item_id','')!~'^[0-9a-f-]{36}$' OR coalesce(x->>'unit','') NOT IN('PCS','GRAM')
  OR coalesce(x->>'quantity','')!~'^[0-9]+(\.[0-9]{1,4})?$') THEN RAISE EXCEPTION 'Invalid allocation vector'; END IF;
 SELECT jsonb_agg(x ORDER BY x->>'stock_item_id') INTO v_specs FROM jsonb_array_elements(p_allocations)x;
 IF v_specs IS DISTINCT FROM p_allocations OR(SELECT count(DISTINCT x->>'stock_item_id') FROM jsonb_array_elements(p_allocations)x)<>2
  OR(SELECT count(*) FROM jsonb_array_elements(p_allocations)x WHERE x->>'unit'='PCS' AND(x->>'quantity')::numeric=1)<>1
  OR(SELECT count(*) FROM jsonb_array_elements(p_allocations)x WHERE x->>'unit'='GRAM' AND(x->>'quantity')::numeric BETWEEN 0.0001 AND 10000)<>1 THEN RAISE EXCEPTION 'One PCS bread and one original GRAM ingredient required in canonical vector'; END IF;
 SELECT shift_id INTO v_shift FROM public.pos_online_payments WHERE id=p_payment AND provider='fiuu_vt';
 SELECT * INTO s FROM public.pos_shifts WHERE id=v_shift FOR UPDATE;
 IF NOT FOUND OR s.status<>'CLOSED' THEN RAISE EXCEPTION 'Original CLOSED shift required'; END IF;
 SELECT * INTO p FROM public.pos_online_payments WHERE id=p_payment AND provider='fiuu_vt' FOR UPDATE;
 IF NOT FOUND OR p.shift_id IS DISTINCT FROM s.id OR p.organization_id IS DISTINCT FROM s.organization_id OR p.branch_id IS DISTINCT FROM s.branch_id THEN RAISE EXCEPTION 'Original payment scope changed'; END IF;
 PERFORM id FROM public.profiles WHERE id=p_actor AND organization_id=p.organization_id AND status='ACTIVE' AND role::text IN('SUPER_ADMIN','ADMIN','FINANCE') FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active same-organization Finance profile required' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.pos_fiuu_vt_legacy_count_attributions WHERE payment_id=p.id;
 IF FOUND THEN
  IF a.count_id IS DISTINCT FROM p_count OR a.allocations IS DISTINCT FROM p_allocations OR a.provider_reference IS DISTINCT FROM p_reference
   OR a.organization_id<>p.organization_id OR a.completed_at IS NULL OR p.status<>'PAID' OR p.transaction_id IS DISTINCT FROM a.transaction_id
   OR p.provider_transaction_id IS DISTINCT FROM p_reference OR p.gateway_ref IS DISTINCT FROM p_reference OR p.fiuu_vt_review_required
   OR NOT EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.id=a.transaction_id AND t.status='COMPLETED' AND t.organization_id=p.organization_id)
   OR(SELECT count(*) FROM public.pos_receipts z WHERE z.transaction_id=a.transaction_id)<>1
   OR(SELECT count(*) FROM public.pos_online_payments z WHERE z.transaction_id=a.transaction_id)<>1
   OR(SELECT count(*) FROM public.pos_fiuu_vt_legacy_count_allocations z WHERE z.attribution_id=a.id)<>2
   OR EXISTS(SELECT 1 FROM public.pos_fiuu_vt_legacy_count_allocations z WHERE z.attribution_id=a.id AND(
    NOT EXISTS(SELECT 1 FROM jsonb_array_elements(a.allocations)x WHERE(x->>'stock_item_id')::uuid=z.stock_item_id AND(x->>'quantity')::numeric=z.quantity AND x->>'unit'=z.unit::text)
    OR z.count_id<>a.count_id OR NOT EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.id=z.corrective_movement_id AND m.reference_type='pos_legacy_count_loss_attribution'
     AND m.reference_id=z.id AND m.organization_id=a.organization_id AND m.location_id=z.location_id AND m.stock_item_id=z.stock_item_id AND m.unit=z.unit AND m.quantity=z.quantity AND m.movement_type='COUNT'
     AND m.balance_before=0 AND m.balance_after=z.quantity AND m.created_by=a.reviewer_id)
    OR(SELECT coalesce(sum(d.quantity),0) FROM public.pos_stock_deductions d JOIN public.stock_movements m ON m.id=d.movement_id WHERE d.transaction_id=a.transaction_id
     AND d.stock_item_id=z.stock_item_id AND d.location_id=z.location_id AND d.unit=z.unit AND m.reference_type='pos_transaction' AND m.reference_id=a.transaction_id AND m.movement_type='SALE_DEDUCT'
     AND m.organization_id=a.organization_id AND m.stock_item_id=d.stock_item_id AND m.location_id=d.location_id AND m.unit=d.unit AND m.quantity=-d.quantity AND m.balance_after=m.balance_before+m.quantity)<>z.quantity)) THEN RAISE EXCEPTION 'Existing legacy attribution differs'; END IF;
  RETURN a.result||jsonb_build_object('reused',true);
 END IF;
 IF p.status IS DISTINCT FROM 'QUARANTINED' OR p.fiuu_vt_review_required IS DISTINCT FROM true
  OR p.fiuu_vt_reconciliation_state IS NULL OR p.fiuu_vt_reconciliation_state NOT IN('PROVIDER_ERROR_REVIEW','LATE_SUCCESS_REVIEW')
  OR p.transaction_id IS NOT NULL OR p.paid_at IS NOT NULL OR p.sale_payload->>'payment_method' IS DISTINCT FROM 'QR'
  OR(p.provider_transaction_id IS NOT NULL AND p.provider_transaction_id<>p_reference) OR(p.gateway_ref IS NOT NULL AND p.gateway_ref<>p_reference)
  OR coalesce(p.sale_payload->>'known_trial','false')='true' OR p.fiuu_vt_review_evidence-'events' IS DISTINCT FROM '{}'
  OR EXISTS(SELECT 1 FROM public.pos_trial_payment_markers m WHERE m.payment_id=p.id)
  OR EXISTS(SELECT 1 FROM public.pos_trial_shift_markers m WHERE m.shift_id=s.id)
  OR EXISTS(SELECT 1 FROM public.pos_fiuu_vt_count_attributions z WHERE z.payment_id=p.id)
  OR NOT EXISTS(SELECT 1 FROM public.pos_fiuu_vt_shift_closures z WHERE z.shift_id=s.id AND z.organization_id=p.organization_id AND z.branch_id=p.branch_id AND p.id=ANY(z.review_payment_ids)) THEN RAISE EXCEPTION 'Unposted original provider-error or late-success review required'; END IF;
 v_portal:=public._pos_fiuu_count_portal_proof(p.id,p_reference);
 IF v_portal IS NULL THEN RAISE EXCEPTION 'Untouched audited authenticated positive portal proof required'; END IF;
 v_paid:=((v_portal->>'providerPaidAtMyt')||'+08:00')::timestamptz;
 PERFORM id FROM public.pos_fiuu_vt_attempts WHERE payment_id=p.id ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM public.pos_fiuu_vt_attempts z WHERE z.payment_id=p.id AND(z.state='RECEIVED'
  OR(z.state IN('PREPARED','LAUNCHED') AND coalesce(z.launch_lease_expires_at,z.expires_at)>clock_timestamp())
  OR(z.processing_lease_token IS NOT NULL AND z.processing_lease_expires_at>clock_timestamp()))) THEN RAISE EXCEPTION 'Active native attempt'; END IF;
 IF EXISTS(SELECT 1 FROM(SELECT p.provider_result AS result UNION ALL SELECT z.result_json FROM public.pos_fiuu_vt_attempts z WHERE z.payment_id=p.id)z
  CROSS JOIN LATERAL jsonb_path_query(coalesce(z.result,'{}'),'$.** ? (@.opType == "VOID" || @.opType == "STATUS" || @.opType == "SALE")')x
  WHERE(x->>'opType'='VOID' AND x->>'status'='00') OR x->>'status' IN('11','44','55')
   OR(nullif(x->>'transactionId','') IS NOT NULL AND x->>'transactionId'<>p_reference)
   OR(x->>'opType' IN('SALE','STATUS') AND x->>'status'='00' AND(x->>'orderId' IS DISTINCT FROM p.provider_order_id
    OR x->>'transactionId' IS DISTINCT FROM p_reference OR x->>'currency' IS DISTINCT FROM 'MYR' OR x->>'channel' IS DISTINCT FROM 'RPP_DuitNowQR-Offline'
    OR(CASE WHEN coalesce(x->>'amountRm','')~'^[0-9]+(\.[0-9]{1,2})?$' THEN(x->>'amountRm')::numeric END) IS DISTINCT FROM p.amount_rm))) THEN RAISE EXCEPTION 'Contradictory native provider evidence'; END IF;
 IF EXISTS(SELECT 1 FROM public.pos_online_payments q WHERE q.id<>p.id AND((q.provider_transaction_id=p_reference OR q.gateway_ref=p_reference)
  OR(q.organization_id=p.organization_id AND q.branch_id=p.branch_id AND nullif(p.sale_payload->>'cart_session_id','') IS NOT NULL AND q.sale_payload->>'cart_session_id'=p.sale_payload->>'cart_session_id' AND(q.transaction_id IS NOT NULL OR q.status IN('PAID','PENDING','REPORTED','QUARANTINED'))))) THEN RAISE EXCEPTION 'Other checkout or provider reference owns this evidence'; END IF;
 IF EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.organization_id=p.organization_id AND((nullif(p.sale_payload->>'offline_id','') IS NOT NULL AND t.offline_id=p.sale_payload->>'offline_id')
  OR(t.branch_id=p.branch_id AND t.shift_id=p.shift_id AND t.status='COMPLETED' AND(t.total=p.amount_rm OR t.qr_amount=p.amount_rm)
   AND(t.created_at BETWEEN v_paid-interval '90 seconds' AND v_paid+interval '90 seconds' OR t.created_at BETWEEN p.created_at-interval '90 seconds' AND p.created_at+interval '90 seconds')))) THEN RAISE EXCEPTION 'Offline or nearby ownership review required'; END IF;
 -- Compatible with applied30000 and the official numbering/product order.
 PERFORM public.generate_pos_number('TX',p.organization_id);
 PERFORM b.id FROM public.products b WHERE b.id IN(SELECT(x->>'product_id')::uuid FROM jsonb_array_elements(p.sale_payload->'items')x) ORDER BY b.id FOR UPDATE;
 PERFORM b.id FROM public.product_bom b WHERE b.product_id IN(SELECT(x->>'product_id')::uuid FROM jsonb_array_elements(p.sale_payload->'items')x) ORDER BY b.product_id,b.stock_item_id,b.id FOR SHARE;
 PERFORM i.id FROM public.stock_items i WHERE i.id IN(SELECT b.stock_item_id FROM public.product_bom b WHERE b.product_id IN(SELECT(x->>'product_id')::uuid FROM jsonb_array_elements(p.sale_payload->'items')x)) ORDER BY i.id FOR SHARE;
 SELECT * INTO c FROM public.stock_counts WHERE id=p_count AND organization_id=p.organization_id FOR UPDATE;
 IF NOT FOUND OR c.status<>'APPROVED' OR c.capture_id IS NOT NULL OR c.captured_at IS NOT NULL OR c.staff_observation IS TRUE OR c.created_at<=greatest(p.created_at,v_paid)
  OR c.updated_at<c.created_at OR c.updated_at>clock_timestamp() OR c.approved_by IS NULL OR c.counted_by IS NULL
  OR NOT EXISTS(SELECT 1 FROM public.inventory_locations l WHERE l.id=c.location_id AND l.organization_id=p.organization_id AND l.branch_id=p.branch_id AND l.location_type='BRANCH_KIOSK') THEN RAISE EXCEPTION 'Exact approved legacy count required'; END IF;
 v_location:=c.location_id;
 IF(SELECT count(*) FROM public.profiles z WHERE z.organization_id=p.organization_id AND z.id IN(c.counted_by,c.approved_by))
   <>(CASE WHEN c.counted_by=c.approved_by THEN 1 ELSE 2 END) THEN RAISE EXCEPTION 'Legacy source actors outside organization'; END IF;
 PERFORM id FROM public.stock_count_items WHERE count_id=c.id ORDER BY id FOR SHARE;
 PERFORM id FROM public.approval_requests WHERE organization_id=p.organization_id AND entity_id=c.id ORDER BY id FOR SHARE;
 SELECT * INTO r FROM public.approval_requests z WHERE z.organization_id=p.organization_id AND z.entity_id=c.id AND z.entity_type::text='STOCK_TRANSFER';
 IF NOT FOUND OR(SELECT count(*) FROM public.approval_requests z WHERE z.organization_id=p.organization_id AND z.entity_id=c.id)<>1
  OR r.status::text<>'APPROVED' OR r.requested_by IS DISTINCT FROM c.counted_by OR r.approved_by IS DISTINCT FROM c.approved_by
  OR r.branch_id IS DISTINCT FROM p.branch_id OR r.created_at IS DISTINCT FROM c.created_at OR r.resolved_at IS DISTINCT FROM c.updated_at
  OR r.updated_at IS DISTINCT FROM r.resolved_at OR r.metadata->>'workflow' IS DISTINCT FROM 'POS_STOCK_COUNT_AI_VARIANCE'
  OR jsonb_typeof(r.metadata->'ai_variance_items') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Contemporaneous approved legacy request required'; END IF;
 IF EXISTS(SELECT 1 FROM public.product_bom b JOIN public.stock_items i ON i.id=b.stock_item_id WHERE b.product_id IN(SELECT(x->>'product_id')::uuid FROM jsonb_array_elements(p.sale_payload->'items')x)
  AND(b.organization_id<>p.organization_id OR i.organization_id<>p.organization_id OR b.created_at>p.created_at OR b.updated_at>p.created_at OR b.quantity<=0 OR b.unit<>i.base_unit)) THEN RAISE EXCEPTION 'Historical original BOM changed'; END IF;
 -- Pin prior documents under SHARE before any evidence comparison. Source row
 -- UPDATE remains the common capacity mutex shared with applied30000.
 PERFORM z.id FROM public.stock_counts z WHERE z.id IN(SELECT previous.id FROM jsonb_array_elements(p_allocations)x CROSS JOIN LATERAL(
  SELECT q.id FROM public.stock_counts q WHERE q.organization_id=p.organization_id AND q.location_id=v_location AND q.status='APPROVED'
   AND coalesce(q.captured_at,q.created_at)<=p.created_at AND EXISTS(SELECT 1 FROM public.stock_count_items i WHERE i.count_id=q.id AND i.stock_item_id=(x->>'stock_item_id')::uuid)
  ORDER BY coalesce(q.captured_at,q.created_at) DESC,q.id DESC LIMIT 1)previous) ORDER BY z.id FOR SHARE;
 PERFORM i.id FROM public.stock_count_items i WHERE i.count_id IN(SELECT z.id FROM public.stock_counts z WHERE z.organization_id=p.organization_id AND z.location_id=v_location
  AND z.status='APPROVED' AND coalesce(z.captured_at,z.created_at)<=p.created_at AND EXISTS(SELECT 1 FROM jsonb_array_elements(p_allocations)x WHERE(x->>'stock_item_id')::uuid=i.stock_item_id)) ORDER BY i.count_id,i.id FOR SHARE;
 PERFORM z.id FROM public.approval_requests z WHERE z.organization_id=p.organization_id AND z.entity_id IN(SELECT q.id FROM public.stock_counts q WHERE q.organization_id=p.organization_id AND q.location_id=v_location
  AND q.status='APPROVED' AND coalesce(q.captured_at,q.created_at)<=p.created_at) ORDER BY z.id FOR SHARE;
 FOR v_bom IN SELECT DISTINCT z.stock_item_id FROM public.product_bom z WHERE z.auto_deduct AND z.product_id IN(SELECT(x->>'product_id')::uuid FROM jsonb_array_elements(p.sale_payload->'items')x) ORDER BY z.stock_item_id LOOP
  PERFORM id FROM public.inventory_balances WHERE organization_id=p.organization_id AND location_id=v_location AND stock_item_id=v_bom.stock_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Existing inventory balance required'; END IF;
 END LOOP;
 PERFORM id FROM public.stock_batches WHERE organization_id=p.organization_id AND location_id=v_location AND stock_item_id IN(SELECT(x->>'stock_item_id')::uuid FROM jsonb_array_elements(p_allocations)x) ORDER BY stock_item_id,production_date,created_at,id FOR UPDATE;
 v_pins:=public._pos_fiuu_legacy_count_pins(p.id,c.id,p_allocations);
 IF v_pins IS DISTINCT FROM p_expected_pins OR v_pins IS NULL OR EXISTS(SELECT 1 FROM jsonb_each_text(v_pins)z WHERE z.value IS NULL OR z.value!~'^[0-9a-f]{64}$') THEN RAISE EXCEPTION 'Legacy evidence fingerprint changed'; END IF;
 INSERT INTO public.pos_fiuu_vt_legacy_count_attributions(organization_id,payment_id,count_id,reviewer_id,provider_reference,allocations,evidence_pins,basis)
 VALUES(p.organization_id,p.id,c.id,p_actor,p_reference,p_allocations,v_pins,v_basis) RETURNING id INTO v_id;
 FOR k IN SELECT(x->>'stock_item_id')::uuid AS stock,(x->>'quantity')::numeric AS qty,(x->>'unit')::public.stock_unit AS unit FROM jsonb_array_elements(p_allocations)x ORDER BY x->>'stock_item_id' LOOP
  IF NOT EXISTS(SELECT 1 FROM public.stock_items i WHERE i.id=k.stock AND i.organization_id=p.organization_id AND i.base_unit=k.unit AND(k.unit::text<>'PCS' OR public.is_roti_stock_item(i.id))) THEN RAISE EXCEPTION 'Allocated master scope/unit invalid'; END IF;
  SELECT sum(b.quantity*(x->>'quantity')::numeric) INTO v_needed FROM jsonb_array_elements(p.sale_payload->'items')x JOIN public.product_bom b ON b.product_id=(x->>'product_id')::uuid AND b.stock_item_id=k.stock AND b.auto_deduct AND b.unit=k.unit;
  IF v_needed IS DISTINCT FROM k.qty THEN RAISE EXCEPTION 'Allocation must equal exact original BOM need'; END IF;
  SELECT sum(i.system_quantity),sum(i.counted_quantity),sum(i.variance) INTO v_baseline,v_counted,v_variance FROM public.stock_count_items i WHERE i.count_id=c.id AND i.stock_item_id=k.stock HAVING count(*)>0 AND bool_and(i.unit=k.unit AND i.counted_quantity>=0);
  IF v_variance IS NULL OR v_variance>=0 OR v_variance<>v_counted-v_baseline OR -v_variance<k.qty THEN RAISE EXCEPTION 'Grouped negative source count capacity required'; END IF;
  IF(SELECT count(*) FROM jsonb_array_elements(r.metadata->'ai_variance_items')x WHERE x->>'stock_item_id'=k.stock::text AND x->>'unit'=k.unit::text AND(x->>'counted_quantity')::numeric=v_counted)<>1 THEN RAISE EXCEPTION 'Approved request physical quantity mismatch'; END IF;
  SELECT coalesce(sum(m.quantity),0) INTO v_posted FROM public.stock_movements m WHERE m.reference_id=c.id AND m.stock_item_id=k.stock;
  IF v_posted<>v_variance OR(SELECT count(*) FROM public.stock_movements m WHERE m.reference_id=c.id AND m.stock_item_id=k.stock)<>1
   OR NOT EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.reference_id=c.id AND m.stock_item_id=k.stock AND m.organization_id=p.organization_id AND m.location_id=v_location
    AND m.reference_type='stock_count' AND m.movement_type='COUNT' AND m.unit=k.unit AND m.quantity=v_variance AND m.balance_before=v_baseline AND m.balance_after=v_counted AND m.created_by=c.approved_by AND m.created_at=r.resolved_at) THEN RAISE EXCEPTION 'Exact approved legacy source journal mismatch'; END IF;
  SELECT z.id INTO v_first FROM public.stock_counts z WHERE z.organization_id=p.organization_id AND z.location_id=v_location AND z.status='APPROVED' AND coalesce(z.captured_at,z.created_at)>greatest(p.created_at,v_paid)
   AND EXISTS(SELECT 1 FROM public.stock_count_items i WHERE i.count_id=z.id AND i.stock_item_id=k.stock) ORDER BY coalesce(z.captured_at,z.created_at),z.id LIMIT 1;
  SELECT z.* INTO v_previous FROM public.stock_counts z WHERE z.organization_id=p.organization_id AND z.location_id=v_location AND z.status='APPROVED' AND coalesce(z.captured_at,z.created_at)<=p.created_at
   AND EXISTS(SELECT 1 FROM public.stock_count_items i WHERE i.count_id=z.id AND i.stock_item_id=k.stock) ORDER BY coalesce(z.captured_at,z.created_at) DESC,z.id DESC LIMIT 1;
  IF v_first IS DISTINCT FROM c.id OR v_previous.id IS NULL OR v_previous.capture_id IS NOT NULL OR v_previous.captured_at IS NOT NULL OR v_previous.staff_observation IS TRUE OR v_previous.updated_at>p.created_at THEN RAISE EXCEPTION 'Exact legacy first/prior period required'; END IF;
  IF(SELECT count(*) FROM public.profiles z WHERE z.organization_id=p.organization_id AND z.id IN(v_previous.counted_by,v_previous.approved_by))
    <>(CASE WHEN v_previous.counted_by=v_previous.approved_by THEN 1 ELSE 2 END) THEN RAISE EXCEPTION 'Legacy prior actors outside organization'; END IF;
  SELECT * INTO pr FROM public.approval_requests z WHERE z.organization_id=p.organization_id AND z.entity_id=v_previous.id AND z.entity_type::text='STOCK_TRANSFER';
  IF NOT FOUND OR(SELECT count(*) FROM public.approval_requests z WHERE z.organization_id=p.organization_id AND z.entity_id=v_previous.id)<>1 OR pr.status::text<>'APPROVED'
   OR pr.requested_by IS DISTINCT FROM v_previous.counted_by OR pr.approved_by IS DISTINCT FROM v_previous.approved_by OR pr.branch_id IS DISTINCT FROM p.branch_id
   OR pr.created_at IS DISTINCT FROM v_previous.created_at OR pr.resolved_at IS DISTINCT FROM v_previous.updated_at OR pr.updated_at IS DISTINCT FROM pr.resolved_at
   OR pr.metadata->>'workflow' IS DISTINCT FROM 'POS_STOCK_COUNT_AI_VARIANCE' THEN RAISE EXCEPTION 'Approved prior legacy period provenance required'; END IF;
  SELECT sum(i.counted_quantity) INTO v_previous_counted FROM public.stock_count_items i WHERE i.count_id=v_previous.id AND i.stock_item_id=k.stock HAVING bool_and(i.unit=k.unit AND i.counted_quantity>=0);
  IF v_previous_counted IS NULL OR EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.organization_id=p.organization_id AND m.location_id=v_location AND m.stock_item_id=k.stock
   AND m.created_at>pr.resolved_at AND m.created_at<=r.resolved_at AND(m.unit<>k.unit OR m.balance_after IS DISTINCT FROM m.balance_before+m.quantity))
   OR v_previous_counted+(SELECT coalesce(sum(m.quantity),0) FROM public.stock_movements m WHERE m.organization_id=p.organization_id AND m.location_id=v_location AND m.stock_item_id=k.stock
    AND m.created_at>pr.resolved_at AND m.created_at<=r.resolved_at AND m.reference_id IS DISTINCT FROM c.id)<>v_baseline THEN RAISE EXCEPTION 'Complete source-period stock arithmetic mismatch'; END IF;
  IF EXISTS(SELECT 1 FROM public.pos_online_payments q LEFT JOIN public.pos_transactions t ON t.id=q.transaction_id WHERE q.organization_id=p.organization_id AND q.branch_id=p.branch_id AND q.id<>p.id
   AND q.created_at>v_previous.created_at AND q.created_at<c.created_at AND(q.status IN('PENDING','REPORTED','QUARANTINED') OR(q.status='PAID' AND(t.created_at>r.resolved_at OR q.provider_confirmed_at>r.resolved_at OR EXISTS(
    SELECT 1 FROM public.stock_movements m WHERE m.organization_id=p.organization_id AND m.location_id=v_location AND m.stock_item_id=k.stock AND m.reference_type='pos_transaction' AND m.reference_id=q.transaction_id AND m.created_at>r.resolved_at))))
   AND EXISTS(SELECT 1 FROM jsonb_array_elements(q.sale_payload->'items')x JOIN public.product_bom b ON b.product_id=(x->>'product_id')::uuid WHERE b.organization_id=p.organization_id AND b.auto_deduct AND b.stock_item_id=k.stock AND b.unit=k.unit)) THEN RAISE EXCEPTION 'Competing component claim in source period'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.inventory_balances b WHERE b.organization_id=p.organization_id AND b.location_id=v_location AND b.stock_item_id=k.stock AND b.quantity=0 AND b.unit=k.unit)
   OR EXISTS(SELECT 1 FROM public.stock_batches b WHERE b.organization_id=p.organization_id AND b.location_id=v_location AND b.stock_item_id=k.stock AND b.quantity_remaining<>0) THEN RAISE EXCEPTION 'All allocated balances and batches must be zero'; END IF;
  SELECT(SELECT coalesce(sum(z.quantity),0) FROM public.pos_fiuu_vt_count_attributions z WHERE z.count_id=c.id AND z.stock_item_id=k.stock AND z.location_id=v_location AND z.unit=k.unit)
   +(SELECT coalesce(sum(z.quantity),0) FROM public.pos_fiuu_vt_legacy_count_allocations z WHERE z.count_id=c.id AND z.stock_item_id=k.stock AND z.location_id=v_location AND z.unit=k.unit) INTO v_used;
  IF v_used+k.qty>-v_variance THEN RAISE EXCEPTION 'Shared negative count capacity already allocated'; END IF;
  INSERT INTO public.pos_fiuu_vt_legacy_count_allocations(attribution_id,count_id,stock_item_id,location_id,quantity,unit,original_negative_capacity,previous_count_id,source_request_id)
   VALUES(v_id,c.id,k.stock,v_location,k.qty,k.unit,-v_variance,v_previous.id,r.id) RETURNING id INTO v_child;
  INSERT INTO public.stock_movements(organization_id,movement_type,location_id,stock_item_id,quantity,unit,reference_type,reference_id,notes,created_by)
   VALUES(p.organization_id,'COUNT',v_location,k.stock,k.qty,k.unit,'pos_legacy_count_loss_attribution',v_child,'Partial legacy approved COUNT-loss attribution to verified paid original POS order; not receiving or witnessed handoff',p_actor) RETURNING id INTO v_move;
  UPDATE public.pos_fiuu_vt_legacy_count_allocations SET corrective_movement_id=v_move WHERE id=v_child;
 END LOOP;
 SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),'[]') INTO v_old_audits FROM public.audit_logs z WHERE z.organization_id=p.organization_id AND z.entity_id=p.id;
 -- Exactly one existing official financial operation; failure rolls back ALL credits.
 v_result:=public.resolve_pos_fiuu_vt_review_for_shift(p.id,p_actor,'CONFIRMED_CHARGED',p_reference,'Partial verified paid-order attribution to otherwise unexplained approved legacy count variance. Attribution '||v_id::text||'. '||btrim(p_notes));
 SELECT transaction_id INTO v_tx FROM public.pos_online_payments WHERE id=p.id AND status='PAID' AND paid_at IS NOT NULL AND fiuu_vt_review_required=false AND provider_transaction_id=p_reference AND gateway_ref=p_reference;
 IF v_tx IS NULL OR NOT EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.id=v_tx AND t.organization_id=p.organization_id AND t.branch_id=p.branch_id AND t.shift_id=p.shift_id AND t.created_by=p.created_by AND t.status='COMPLETED' AND t.qr_amount=p.amount_rm)
  OR(SELECT count(*) FROM public.pos_online_payments q WHERE q.transaction_id=v_tx)<>1 OR(SELECT count(*) FROM public.pos_receipts receipt WHERE receipt.transaction_id=v_tx)<>1 THEN RAISE EXCEPTION 'Original unique sale/receipt postcondition failed'; END IF;
 FOR v_allocation IN SELECT * FROM public.pos_fiuu_vt_legacy_count_allocations WHERE attribution_id=v_id LOOP
  IF NOT EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.id=v_allocation.corrective_movement_id AND m.organization_id=p.organization_id AND m.location_id=v_location AND m.stock_item_id=v_allocation.stock_item_id
   AND m.unit=v_allocation.unit AND m.movement_type='COUNT' AND m.quantity=v_allocation.quantity AND m.balance_before=0 AND m.balance_after=v_allocation.quantity AND m.reference_type='pos_legacy_count_loss_attribution' AND m.reference_id=v_allocation.id AND m.created_by=p_actor)
   OR(SELECT count(*) FROM public.stock_movements m WHERE m.reference_type='pos_legacy_count_loss_attribution' AND m.reference_id=v_allocation.id)<>1 THEN RAISE EXCEPTION 'Exact corrective legacy COUNT journal postcondition failed'; END IF;
  IF(SELECT coalesce(sum(z.quantity),0) FROM public.pos_stock_deductions z JOIN public.stock_movements m ON m.id=z.movement_id WHERE z.transaction_id=v_tx AND z.stock_item_id=v_allocation.stock_item_id AND z.location_id=v_location AND z.unit=v_allocation.unit
   AND m.organization_id=p.organization_id AND m.reference_type='pos_transaction' AND m.reference_id=v_tx AND m.movement_type='SALE_DEDUCT' AND m.quantity=-z.quantity
   AND m.stock_item_id=z.stock_item_id AND m.location_id=z.location_id AND m.unit=z.unit AND m.created_by=p.created_by AND m.balance_after=m.balance_before+m.quantity)<>v_allocation.quantity
   OR EXISTS(SELECT 1 FROM public.pos_stock_deductions z LEFT JOIN public.stock_movements m ON m.id=z.movement_id WHERE z.transaction_id=v_tx AND z.stock_item_id=v_allocation.stock_item_id
    AND(z.quantity<=0 OR z.unit IS DISTINCT FROM v_allocation.unit OR z.location_id IS DISTINCT FROM v_location OR m.id IS NULL OR m.stock_item_id IS DISTINCT FROM z.stock_item_id OR m.location_id IS DISTINCT FROM z.location_id OR m.unit IS DISTINCT FROM z.unit))
   OR(SELECT quantity FROM public.inventory_balances WHERE organization_id=p.organization_id AND location_id=v_location AND stock_item_id=v_allocation.stock_item_id) IS DISTINCT FROM 0::numeric THEN RAISE EXCEPTION 'Paired legacy allocation/SALE postcondition failed'; END IF;
 END LOOP;
 v_after:=public._pos_fiuu_legacy_count_pins(p.id,c.id,p_allocations);
 IF v_after-'payment'-'balances' IS DISTINCT FROM v_pins-'payment'-'balances'
  OR NOT EXISTS(SELECT 1 FROM public.pos_online_payments q WHERE q.id=p.id AND q.sale_payload=p.sale_payload AND q.fiuu_vt_review_evidence-'events'=p.fiuu_vt_review_evidence-'events'
   AND jsonb_array_length(q.fiuu_vt_review_evidence->'events')=jsonb_array_length(p.fiuu_vt_review_evidence->'events')+1
   AND(SELECT jsonb_agg(e.value ORDER BY e.ordinality) FROM jsonb_array_elements(q.fiuu_vt_review_evidence->'events')WITH ORDINALITY e WHERE e.ordinality<=jsonb_array_length(p.fiuu_vt_review_evidence->'events'))=p.fiuu_vt_review_evidence->'events'
   AND q.fiuu_vt_review_evidence->'events'->-1->>'eventType'='FIUU_VT_LATE_QR_POSTED' AND q.fiuu_vt_review_evidence->'events'->-1->>'transactionId'=v_tx::text
   AND q.fiuu_vt_review_evidence->'events'->-1->>'providerTransactionId'=p_reference) THEN RAISE EXCEPTION 'Legacy source/BOM/batch/ordered-history pins changed'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_old_audits)old WHERE NOT EXISTS(SELECT 1 FROM public.audit_logs z WHERE z.id::text=old->>'id' AND to_jsonb(z)=old)) THEN RAISE EXCEPTION 'Original payment audit history changed'; END IF;
 INSERT INTO public.audit_logs(organization_id,user_id,action,entity_type,entity_id,old_values,new_values)
 VALUES(p.organization_id,p_actor,'FIUU_VT_LEGACY_COUNT_LOSS_ATTRIBUTED','pos_online_payments',p.id,
  jsonb_build_object('status',p.status,'reconciliationState',p.fiuu_vt_reconciliation_state,'evidence',p.fiuu_vt_review_evidence),
  jsonb_build_object('basis',v_basis,'legacyApprovedRequestSubstitutesForCapture',true,'immutableCaptureClaimed',false,'witnessedHandoffClaimed',false,
   'partialCountLossAttribution',true,'originalReviewState',p.fiuu_vt_reconciliation_state,'attributionId',v_id,'countId',c.id,'requestId',r.id,
   'allocations',p_allocations,'transactionId',v_tx,'portalEvidence',v_portal,'sourcePins',v_pins,'allocatedStockNetChange',0,'otherBomDeductions','ORDINARY_OFFICIAL_SALE','notes',btrim(p_notes)));
 v_result:=v_result||jsonb_build_object('legacy_attribution_id',v_id,'allocated_stock_net_change',0,'allocated_keys',2,'reused',false);
 UPDATE public.pos_fiuu_vt_legacy_count_attributions SET transaction_id=v_tx,result=v_result,completed_at=clock_timestamp() WHERE id=v_id;
 RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.resolve_pos_fiuu_vt_legacy_count_attribution(uuid,uuid,uuid,jsonb,text,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_pos_fiuu_vt_legacy_count_attribution(uuid,uuid,uuid,jsonb,text,jsonb,text) TO service_role;


DO $register$
DECLARE v_source text:=replace('-- Additive legacy approved-request attribution. No historical capture, physical
-- receiving, witnessed handoff, source-document rewrite or forced PAID state.
BEGIN;
SET LOCAL lock_timeout=''5s'';
SET LOCAL statement_timeout=''2min'';
DO $$ BEGIN
 IF to_regprocedure(''public._pos_fiuu_count_portal_proof(uuid,text)'') IS NULL
  OR to_regprocedure(''public.resolve_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid,text,jsonb,text)'') IS NULL
  OR to_regclass(''public.pos_fiuu_vt_count_attributions'') IS NULL THEN RAISE EXCEPTION ''Reviewed count attribution prerequisites missing''; END IF;
 IF has_function_privilege(''service_role'',''public._pos_fiuu_count_portal_proof(uuid,text)'',''EXECUTE'')
  OR has_function_privilege(''authenticated'',''public.post_pos_fiuu_vt_closed_shift_review(uuid,uuid,text,text)'',''EXECUTE'')
  OR has_function_privilege(''service_role'',''public.post_pos_fiuu_vt_closed_shift_review(uuid,uuid,text,text)'',''EXECUTE'') THEN RAISE EXCEPTION ''Private prerequisite privileges changed''; END IF;
END $$;

CREATE TABLE public.pos_fiuu_vt_legacy_count_attributions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id),
 payment_id uuid NOT NULL UNIQUE REFERENCES public.pos_online_payments(id),count_id uuid NOT NULL REFERENCES public.stock_counts(id),
 reviewer_id uuid NOT NULL REFERENCES public.profiles(id),provider_reference text NOT NULL,
 allocations jsonb NOT NULL CHECK(jsonb_typeof(allocations)=''array'' AND jsonb_array_length(allocations)=2),
 evidence_pins jsonb NOT NULL,basis text NOT NULL CHECK(basis=''VERIFIED_PAID_ORDER_PARTIAL_LEGACY_APPROVED_COUNT_LOSS''),
 transaction_id uuid REFERENCES public.pos_transactions(id),result jsonb,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),completed_at timestamptz,
 CHECK((transaction_id IS NULL)=(completed_at IS NULL)),CHECK((result IS NULL)=(completed_at IS NULL))
);
CREATE TABLE public.pos_fiuu_vt_legacy_count_allocations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),attribution_id uuid NOT NULL REFERENCES public.pos_fiuu_vt_legacy_count_attributions(id),
 count_id uuid NOT NULL REFERENCES public.stock_counts(id),stock_item_id uuid NOT NULL REFERENCES public.stock_items(id),
 location_id uuid NOT NULL REFERENCES public.inventory_locations(id),quantity numeric(14,4) NOT NULL CHECK(quantity>0),unit public.stock_unit NOT NULL,
 original_negative_capacity numeric(14,4) NOT NULL CHECK(original_negative_capacity>=quantity),
 previous_count_id uuid NOT NULL REFERENCES public.stock_counts(id),source_request_id uuid NOT NULL REFERENCES public.approval_requests(id),
 corrective_movement_id uuid REFERENCES public.stock_movements(id),UNIQUE(attribution_id,stock_item_id)
);
CREATE INDEX pos_fiuu_vt_legacy_count_budget ON public.pos_fiuu_vt_legacy_count_allocations(count_id,stock_item_id,location_id,unit);
ALTER TABLE public.pos_fiuu_vt_legacy_count_attributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_fiuu_vt_legacy_count_attributions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.pos_fiuu_vt_legacy_count_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_fiuu_vt_legacy_count_allocations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_fiuu_vt_legacy_count_attributions,public.pos_fiuu_vt_legacy_count_allocations FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.pos_fiuu_vt_legacy_count_attributions,public.pos_fiuu_vt_legacy_count_allocations TO service_role;

-- Bidirectional budget protection also applies to the unchanged modern RPC.
-- Its UPDATE of completion fields does not alter reserved capacity.
CREATE FUNCTION public._check_fiuu_shared_count_budget() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_capacity numeric;v_used numeric;v_location uuid;
BEGIN
 IF TG_OP=''UPDATE'' THEN
  PERFORM id FROM public.stock_counts WHERE id IN(OLD.count_id,NEW.count_id) ORDER BY id FOR UPDATE;
 ELSE PERFORM id FROM public.stock_counts WHERE id=NEW.count_id FOR UPDATE; END IF;
 SELECT c.location_id INTO v_location FROM public.stock_counts c WHERE c.id=NEW.count_id AND c.status=''APPROVED'';
 SELECT -sum(i.variance) INTO v_capacity FROM public.stock_count_items i WHERE i.count_id=NEW.count_id AND i.stock_item_id=NEW.stock_item_id HAVING bool_and(i.unit=NEW.unit);
 IF v_location IS DISTINCT FROM NEW.location_id OR v_capacity IS NULL OR v_capacity<=0 OR NEW.quantity<=0 THEN RAISE EXCEPTION ''Shared count budget source invalid''; END IF;
 SELECT(SELECT coalesce(sum(z.quantity),0) FROM public.pos_fiuu_vt_count_attributions z WHERE z.count_id=NEW.count_id AND z.stock_item_id=NEW.stock_item_id AND z.location_id=NEW.location_id AND z.unit=NEW.unit AND(TG_TABLE_NAME<>''pos_fiuu_vt_count_attributions'' OR z.id<>NEW.id))
  +(SELECT coalesce(sum(z.quantity),0) FROM public.pos_fiuu_vt_legacy_count_allocations z WHERE z.count_id=NEW.count_id AND z.stock_item_id=NEW.stock_item_id AND z.location_id=NEW.location_id AND z.unit=NEW.unit AND(TG_TABLE_NAME<>''pos_fiuu_vt_legacy_count_allocations'' OR z.id<>NEW.id)) INTO v_used;
 IF v_used+NEW.quantity>v_capacity THEN RAISE EXCEPTION ''Shared negative count capacity already allocated''; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._check_fiuu_shared_count_budget() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER fiuu_count_shared_budget BEFORE INSERT OR UPDATE OF count_id,stock_item_id,location_id,quantity,unit ON public.pos_fiuu_vt_count_attributions FOR EACH ROW EXECUTE FUNCTION public._check_fiuu_shared_count_budget();
CREATE TRIGGER fiuu_legacy_count_shared_budget BEFORE INSERT OR UPDATE OF count_id,stock_item_id,location_id,quantity,unit ON public.pos_fiuu_vt_legacy_count_allocations FOR EACH ROW EXECUTE FUNCTION public._check_fiuu_shared_count_budget();

CREATE FUNCTION public._pos_fiuu_legacy_count_pins(p_payment uuid,p_count uuid,p_allocations jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public SET timezone=''UTC'' AS $$
 WITH p AS(SELECT * FROM public.pos_online_payments WHERE id=p_payment),c AS(SELECT * FROM public.stock_counts WHERE id=p_count),
 keys AS(SELECT (x->>''stock_item_id'')::uuid AS stock FROM jsonb_array_elements(p_allocations)x),
 prev AS(SELECT DISTINCT z.id,z.created_at,z.updated_at FROM p,c,keys CROSS JOIN LATERAL(
  SELECT z.* FROM public.stock_counts z WHERE z.organization_id=p.organization_id AND z.location_id=c.location_id AND z.status=''APPROVED''
   AND coalesce(z.captured_at,z.created_at)<=p.created_at AND EXISTS(SELECT 1 FROM public.stock_count_items i WHERE i.count_id=z.id AND i.stock_item_id=keys.stock)
  ORDER BY coalesce(z.captured_at,z.created_at) DESC,z.id DESC LIMIT 1)z),
 docs AS(SELECT id FROM c UNION SELECT id FROM prev)
 SELECT jsonb_build_object(
 ''payment'',encode(sha256(convert_to(to_jsonb(p)::text,''UTF8'')),''hex''),
 ''count'',encode(sha256(convert_to(to_jsonb(c)::text,''UTF8'')),''hex''),
 ''allocations'',encode(sha256(convert_to(p_allocations::text,''UTF8'')),''hex''),
 ''sourceItems'',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.id),''[]'')::text,''UTF8'')),''hex'') FROM public.stock_count_items i WHERE i.count_id IN(SELECT id FROM docs)),
 ''previousCounts'',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),''[]'')::text,''UTF8'')),''hex'') FROM public.stock_counts z WHERE z.id IN(SELECT id FROM prev)),
 ''requests'',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.id),''[]'')::text,''UTF8'')),''hex'') FROM public.approval_requests r WHERE r.organization_id=p.organization_id AND r.entity_id IN(SELECT id FROM docs)),
 ''sourceAudits'',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),''[]'')::text,''UTF8'')),''hex'') FROM public.audit_logs a WHERE a.organization_id=p.organization_id AND a.entity_id IN(SELECT id FROM docs)),
 ''sourceJournals'',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.id),''[]'')::text,''UTF8'')),''hex'') FROM public.stock_movements m WHERE m.reference_id IN(SELECT id FROM docs)),
 ''periodLedger'',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.id),''[]'')::text,''UTF8'')),''hex'') FROM public.stock_movements m
  WHERE m.organization_id=p.organization_id AND m.location_id=c.location_id AND m.stock_item_id IN(SELECT stock FROM keys) AND m.created_at>=(SELECT min(created_at) FROM prev) AND m.created_at<=c.updated_at),
 ''periodPayments'',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id),''[]'')::text,''UTF8'')),''hex'') FROM public.pos_online_payments q
  WHERE q.organization_id=p.organization_id AND q.branch_id=p.branch_id AND q.id<>p.id AND q.created_at>(SELECT min(created_at) FROM prev) AND q.created_at<c.created_at),
 ''bom'',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.id),''[]'')::text,''UTF8'')),''hex'') FROM public.product_bom b WHERE b.product_id IN(SELECT(x->>''product_id'')::uuid FROM jsonb_array_elements(p.sale_payload->''items'')x)),
 ''masters'',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.id),''[]'')::text,''UTF8'')),''hex'') FROM public.stock_items s WHERE s.id IN(SELECT stock FROM keys)),
 ''balances'',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.stock_item_id),''[]'')::text,''UTF8'')),''hex'') FROM public.inventory_balances b WHERE b.organization_id=p.organization_id AND b.location_id=c.location_id AND b.stock_item_id IN(SELECT stock FROM keys)),
 ''batches'',(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.id),''[]'')::text,''UTF8'')),''hex'') FROM public.stock_batches b WHERE b.organization_id=p.organization_id AND b.location_id=c.location_id AND b.stock_item_id IN(SELECT stock FROM keys))
 ) FROM p,c WHERE c.organization_id=p.organization_id;
$$;
REVOKE ALL ON FUNCTION public._pos_fiuu_legacy_count_pins(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.prepare_pos_fiuu_vt_legacy_count_attribution(p_payment uuid,p_actor uuid,p_count uuid,p_allocations jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET timezone=''UTC'' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.pos_online_payments p JOIN public.profiles a ON a.organization_id=p.organization_id WHERE p.id=p_payment
  AND a.id=p_actor AND a.status=''ACTIVE'' AND a.role::text IN(''SUPER_ADMIN'',''ADMIN'',''FINANCE'')) THEN RAISE EXCEPTION ''Active same-organization Finance profile required'' USING ERRCODE=''42501''; END IF;
 RETURN public._pos_fiuu_legacy_count_pins(p_payment,p_count,p_allocations);
END $$;
REVOKE ALL ON FUNCTION public.prepare_pos_fiuu_vt_legacy_count_attribution(uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_pos_fiuu_vt_legacy_count_attribution(uuid,uuid,uuid,jsonb) TO service_role;

CREATE FUNCTION public.resolve_pos_fiuu_vt_legacy_count_attribution(p_payment uuid,p_actor uuid,p_count uuid,p_allocations jsonb,p_reference text,p_expected_pins jsonb,p_notes text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET timezone=''UTC'' AS $$
DECLARE p public.pos_online_payments;s public.pos_shifts;c public.stock_counts;v_previous public.stock_counts;
 a public.pos_fiuu_vt_legacy_count_attributions;r public.approval_requests;pr public.approval_requests;
 k record;v_bom record;v_allocation record;v_shift uuid;v_location uuid;v_id uuid;v_child uuid;v_move uuid;v_tx uuid;v_first uuid;
 v_pins jsonb;v_after jsonb;v_portal jsonb;v_paid timestamptz;v_result jsonb;v_old_audits jsonb;v_specs jsonb;
 v_baseline numeric;v_counted numeric;v_variance numeric;v_previous_counted numeric;v_needed numeric;v_posted numeric;v_used numeric;v_qty numeric;v_unit public.stock_unit;
 v_basis constant text:=''VERIFIED_PAID_ORDER_PARTIAL_LEGACY_APPROVED_COUNT_LOSS'';
BEGIN
 IF length(btrim(coalesce(p_notes,''''))) NOT BETWEEN 10 AND 500 OR jsonb_typeof(p_expected_pins) IS DISTINCT FROM ''object''
  OR jsonb_typeof(p_allocations) IS DISTINCT FROM ''array'' OR jsonb_array_length(p_allocations)<>2 THEN RAISE EXCEPTION ''Exact reviewed two-key vector and Finance note required''; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_allocations)x WHERE jsonb_typeof(x)<>''object'' OR x-''stock_item_id''-''quantity''-''unit''<>''{}''
  OR coalesce(x->>''stock_item_id'','''')!~''^[0-9a-f-]{36}$'' OR coalesce(x->>''unit'','''') NOT IN(''PCS'',''GRAM'')
  OR coalesce(x->>''quantity'','''')!~''^[0-9]+(\.[0-9]{1,4})?$'') THEN RAISE EXCEPTION ''Invalid allocation vector''; END IF;
 SELECT jsonb_agg(x ORDER BY x->>''stock_item_id'') INTO v_specs FROM jsonb_array_elements(p_allocations)x;
 IF v_specs IS DISTINCT FROM p_allocations OR(SELECT count(DISTINCT x->>''stock_item_id'') FROM jsonb_array_elements(p_allocations)x)<>2
  OR(SELECT count(*) FROM jsonb_array_elements(p_allocations)x WHERE x->>''unit''=''PCS'' AND(x->>''quantity'')::numeric=1)<>1
  OR(SELECT count(*) FROM jsonb_array_elements(p_allocations)x WHERE x->>''unit''=''GRAM'' AND(x->>''quantity'')::numeric BETWEEN 0.0001 AND 10000)<>1 THEN RAISE EXCEPTION ''One PCS bread and one original GRAM ingredient required in canonical vector''; END IF;
 SELECT shift_id INTO v_shift FROM public.pos_online_payments WHERE id=p_payment AND provider=''fiuu_vt'';
 SELECT * INTO s FROM public.pos_shifts WHERE id=v_shift FOR UPDATE;
 IF NOT FOUND OR s.status<>''CLOSED'' THEN RAISE EXCEPTION ''Original CLOSED shift required''; END IF;
 SELECT * INTO p FROM public.pos_online_payments WHERE id=p_payment AND provider=''fiuu_vt'' FOR UPDATE;
 IF NOT FOUND OR p.shift_id IS DISTINCT FROM s.id OR p.organization_id IS DISTINCT FROM s.organization_id OR p.branch_id IS DISTINCT FROM s.branch_id THEN RAISE EXCEPTION ''Original payment scope changed''; END IF;
 PERFORM id FROM public.profiles WHERE id=p_actor AND organization_id=p.organization_id AND status=''ACTIVE'' AND role::text IN(''SUPER_ADMIN'',''ADMIN'',''FINANCE'') FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION ''Active same-organization Finance profile required'' USING ERRCODE=''42501''; END IF;
 SELECT * INTO a FROM public.pos_fiuu_vt_legacy_count_attributions WHERE payment_id=p.id;
 IF FOUND THEN
  IF a.count_id IS DISTINCT FROM p_count OR a.allocations IS DISTINCT FROM p_allocations OR a.provider_reference IS DISTINCT FROM p_reference
   OR a.organization_id<>p.organization_id OR a.completed_at IS NULL OR p.status<>''PAID'' OR p.transaction_id IS DISTINCT FROM a.transaction_id
   OR p.provider_transaction_id IS DISTINCT FROM p_reference OR p.gateway_ref IS DISTINCT FROM p_reference OR p.fiuu_vt_review_required
   OR NOT EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.id=a.transaction_id AND t.status=''COMPLETED'' AND t.organization_id=p.organization_id)
   OR(SELECT count(*) FROM public.pos_receipts z WHERE z.transaction_id=a.transaction_id)<>1
   OR(SELECT count(*) FROM public.pos_online_payments z WHERE z.transaction_id=a.transaction_id)<>1
   OR(SELECT count(*) FROM public.pos_fiuu_vt_legacy_count_allocations z WHERE z.attribution_id=a.id)<>2
   OR EXISTS(SELECT 1 FROM public.pos_fiuu_vt_legacy_count_allocations z WHERE z.attribution_id=a.id AND(
    NOT EXISTS(SELECT 1 FROM jsonb_array_elements(a.allocations)x WHERE(x->>''stock_item_id'')::uuid=z.stock_item_id AND(x->>''quantity'')::numeric=z.quantity AND x->>''unit''=z.unit::text)
    OR z.count_id<>a.count_id OR NOT EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.id=z.corrective_movement_id AND m.reference_type=''pos_legacy_count_loss_attribution''
     AND m.reference_id=z.id AND m.organization_id=a.organization_id AND m.location_id=z.location_id AND m.stock_item_id=z.stock_item_id AND m.unit=z.unit AND m.quantity=z.quantity AND m.movement_type=''COUNT''
     AND m.balance_before=0 AND m.balance_after=z.quantity AND m.created_by=a.reviewer_id)
    OR(SELECT coalesce(sum(d.quantity),0) FROM public.pos_stock_deductions d JOIN public.stock_movements m ON m.id=d.movement_id WHERE d.transaction_id=a.transaction_id
     AND d.stock_item_id=z.stock_item_id AND d.location_id=z.location_id AND d.unit=z.unit AND m.reference_type=''pos_transaction'' AND m.reference_id=a.transaction_id AND m.movement_type=''SALE_DEDUCT''
     AND m.organization_id=a.organization_id AND m.stock_item_id=d.stock_item_id AND m.location_id=d.location_id AND m.unit=d.unit AND m.quantity=-d.quantity AND m.balance_after=m.balance_before+m.quantity)<>z.quantity)) THEN RAISE EXCEPTION ''Existing legacy attribution differs''; END IF;
  RETURN a.result||jsonb_build_object(''reused'',true);
 END IF;
 IF p.status IS DISTINCT FROM ''QUARANTINED'' OR p.fiuu_vt_review_required IS DISTINCT FROM true
  OR p.fiuu_vt_reconciliation_state IS NULL OR p.fiuu_vt_reconciliation_state NOT IN(''PROVIDER_ERROR_REVIEW'',''LATE_SUCCESS_REVIEW'')
  OR p.transaction_id IS NOT NULL OR p.paid_at IS NOT NULL OR p.sale_payload->>''payment_method'' IS DISTINCT FROM ''QR''
  OR(p.provider_transaction_id IS NOT NULL AND p.provider_transaction_id<>p_reference) OR(p.gateway_ref IS NOT NULL AND p.gateway_ref<>p_reference)
  OR coalesce(p.sale_payload->>''known_trial'',''false'')=''true'' OR p.fiuu_vt_review_evidence-''events'' IS DISTINCT FROM ''{}''
  OR EXISTS(SELECT 1 FROM public.pos_trial_payment_markers m WHERE m.payment_id=p.id)
  OR EXISTS(SELECT 1 FROM public.pos_trial_shift_markers m WHERE m.shift_id=s.id)
  OR EXISTS(SELECT 1 FROM public.pos_fiuu_vt_count_attributions z WHERE z.payment_id=p.id)
  OR NOT EXISTS(SELECT 1 FROM public.pos_fiuu_vt_shift_closures z WHERE z.shift_id=s.id AND z.organization_id=p.organization_id AND z.branch_id=p.branch_id AND p.id=ANY(z.review_payment_ids)) THEN RAISE EXCEPTION ''Unposted original provider-error or late-success review required''; END IF;
 v_portal:=public._pos_fiuu_count_portal_proof(p.id,p_reference);
 IF v_portal IS NULL THEN RAISE EXCEPTION ''Untouched audited authenticated positive portal proof required''; END IF;
 v_paid:=((v_portal->>''providerPaidAtMyt'')||''+08:00'')::timestamptz;
 PERFORM id FROM public.pos_fiuu_vt_attempts WHERE payment_id=p.id ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM public.pos_fiuu_vt_attempts z WHERE z.payment_id=p.id AND(z.state=''RECEIVED''
  OR(z.state IN(''PREPARED'',''LAUNCHED'') AND coalesce(z.launch_lease_expires_at,z.expires_at)>clock_timestamp())
  OR(z.processing_lease_token IS NOT NULL AND z.processing_lease_expires_at>clock_timestamp()))) THEN RAISE EXCEPTION ''Active native attempt''; END IF;
 IF EXISTS(SELECT 1 FROM(SELECT p.provider_result AS result UNION ALL SELECT z.result_json FROM public.pos_fiuu_vt_attempts z WHERE z.payment_id=p.id)z
  CROSS JOIN LATERAL jsonb_path_query(coalesce(z.result,''{}''),''$.** ? (@.opType == "VOID" || @.opType == "STATUS" || @.opType == "SALE")'')x
  WHERE(x->>''opType''=''VOID'' AND x->>''status''=''00'') OR x->>''status'' IN(''11'',''44'',''55'')
   OR(nullif(x->>''transactionId'','''') IS NOT NULL AND x->>''transactionId''<>p_reference)
   OR(x->>''opType'' IN(''SALE'',''STATUS'') AND x->>''status''=''00'' AND(x->>''orderId'' IS DISTINCT FROM p.provider_order_id
    OR x->>''transactionId'' IS DISTINCT FROM p_reference OR x->>''currency'' IS DISTINCT FROM ''MYR'' OR x->>''channel'' IS DISTINCT FROM ''RPP_DuitNowQR-Offline''
    OR(CASE WHEN coalesce(x->>''amountRm'','''')~''^[0-9]+(\.[0-9]{1,2})?$'' THEN(x->>''amountRm'')::numeric END) IS DISTINCT FROM p.amount_rm))) THEN RAISE EXCEPTION ''Contradictory native provider evidence''; END IF;
 IF EXISTS(SELECT 1 FROM public.pos_online_payments q WHERE q.id<>p.id AND((q.provider_transaction_id=p_reference OR q.gateway_ref=p_reference)
  OR(q.organization_id=p.organization_id AND q.branch_id=p.branch_id AND nullif(p.sale_payload->>''cart_session_id'','''') IS NOT NULL AND q.sale_payload->>''cart_session_id''=p.sale_payload->>''cart_session_id'' AND(q.transaction_id IS NOT NULL OR q.status IN(''PAID'',''PENDING'',''REPORTED'',''QUARANTINED''))))) THEN RAISE EXCEPTION ''Other checkout or provider reference owns this evidence''; END IF;
 IF EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.organization_id=p.organization_id AND((nullif(p.sale_payload->>''offline_id'','''') IS NOT NULL AND t.offline_id=p.sale_payload->>''offline_id'')
  OR(t.branch_id=p.branch_id AND t.shift_id=p.shift_id AND t.status=''COMPLETED'' AND(t.total=p.amount_rm OR t.qr_amount=p.amount_rm)
   AND(t.created_at BETWEEN v_paid-interval ''90 seconds'' AND v_paid+interval ''90 seconds'' OR t.created_at BETWEEN p.created_at-interval ''90 seconds'' AND p.created_at+interval ''90 seconds'')))) THEN RAISE EXCEPTION ''Offline or nearby ownership review required''; END IF;
 -- Compatible with applied30000 and the official numbering/product order.
 PERFORM public.generate_pos_number(''TX'',p.organization_id);
 PERFORM b.id FROM public.products b WHERE b.id IN(SELECT(x->>''product_id'')::uuid FROM jsonb_array_elements(p.sale_payload->''items'')x) ORDER BY b.id FOR UPDATE;
 PERFORM b.id FROM public.product_bom b WHERE b.product_id IN(SELECT(x->>''product_id'')::uuid FROM jsonb_array_elements(p.sale_payload->''items'')x) ORDER BY b.product_id,b.stock_item_id,b.id FOR SHARE;
 PERFORM i.id FROM public.stock_items i WHERE i.id IN(SELECT b.stock_item_id FROM public.product_bom b WHERE b.product_id IN(SELECT(x->>''product_id'')::uuid FROM jsonb_array_elements(p.sale_payload->''items'')x)) ORDER BY i.id FOR SHARE;
 SELECT * INTO c FROM public.stock_counts WHERE id=p_count AND organization_id=p.organization_id FOR UPDATE;
 IF NOT FOUND OR c.status<>''APPROVED'' OR c.capture_id IS NOT NULL OR c.captured_at IS NOT NULL OR c.staff_observation IS TRUE OR c.created_at<=greatest(p.created_at,v_paid)
  OR c.updated_at<c.created_at OR c.updated_at>clock_timestamp() OR c.approved_by IS NULL OR c.counted_by IS NULL
  OR NOT EXISTS(SELECT 1 FROM public.inventory_locations l WHERE l.id=c.location_id AND l.organization_id=p.organization_id AND l.branch_id=p.branch_id AND l.location_type=''BRANCH_KIOSK'') THEN RAISE EXCEPTION ''Exact approved legacy count required''; END IF;
 v_location:=c.location_id;
 IF(SELECT count(*) FROM public.profiles z WHERE z.organization_id=p.organization_id AND z.id IN(c.counted_by,c.approved_by))
   <>(CASE WHEN c.counted_by=c.approved_by THEN 1 ELSE 2 END) THEN RAISE EXCEPTION ''Legacy source actors outside organization''; END IF;
 PERFORM id FROM public.stock_count_items WHERE count_id=c.id ORDER BY id FOR SHARE;
 PERFORM id FROM public.approval_requests WHERE organization_id=p.organization_id AND entity_id=c.id ORDER BY id FOR SHARE;
 SELECT * INTO r FROM public.approval_requests z WHERE z.organization_id=p.organization_id AND z.entity_id=c.id AND z.entity_type::text=''STOCK_TRANSFER'';
 IF NOT FOUND OR(SELECT count(*) FROM public.approval_requests z WHERE z.organization_id=p.organization_id AND z.entity_id=c.id)<>1
  OR r.status::text<>''APPROVED'' OR r.requested_by IS DISTINCT FROM c.counted_by OR r.approved_by IS DISTINCT FROM c.approved_by
  OR r.branch_id IS DISTINCT FROM p.branch_id OR r.created_at IS DISTINCT FROM c.created_at OR r.resolved_at IS DISTINCT FROM c.updated_at
  OR r.updated_at IS DISTINCT FROM r.resolved_at OR r.metadata->>''workflow'' IS DISTINCT FROM ''POS_STOCK_COUNT_AI_VARIANCE''
  OR jsonb_typeof(r.metadata->''ai_variance_items'') IS DISTINCT FROM ''array'' THEN RAISE EXCEPTION ''Contemporaneous approved legacy request required''; END IF;
 IF EXISTS(SELECT 1 FROM public.product_bom b JOIN public.stock_items i ON i.id=b.stock_item_id WHERE b.product_id IN(SELECT(x->>''product_id'')::uuid FROM jsonb_array_elements(p.sale_payload->''items'')x)
  AND(b.organization_id<>p.organization_id OR i.organization_id<>p.organization_id OR b.created_at>p.created_at OR b.updated_at>p.created_at OR b.quantity<=0 OR b.unit<>i.base_unit)) THEN RAISE EXCEPTION ''Historical original BOM changed''; END IF;
 -- Pin prior documents under SHARE before any evidence comparison. Source row
 -- UPDATE remains the common capacity mutex shared with applied30000.
 PERFORM z.id FROM public.stock_counts z WHERE z.id IN(SELECT previous.id FROM jsonb_array_elements(p_allocations)x CROSS JOIN LATERAL(
  SELECT q.id FROM public.stock_counts q WHERE q.organization_id=p.organization_id AND q.location_id=v_location AND q.status=''APPROVED''
   AND coalesce(q.captured_at,q.created_at)<=p.created_at AND EXISTS(SELECT 1 FROM public.stock_count_items i WHERE i.count_id=q.id AND i.stock_item_id=(x->>''stock_item_id'')::uuid)
  ORDER BY coalesce(q.captured_at,q.created_at) DESC,q.id DESC LIMIT 1)previous) ORDER BY z.id FOR SHARE;
 PERFORM i.id FROM public.stock_count_items i WHERE i.count_id IN(SELECT z.id FROM public.stock_counts z WHERE z.organization_id=p.organization_id AND z.location_id=v_location
  AND z.status=''APPROVED'' AND coalesce(z.captured_at,z.created_at)<=p.created_at AND EXISTS(SELECT 1 FROM jsonb_array_elements(p_allocations)x WHERE(x->>''stock_item_id'')::uuid=i.stock_item_id)) ORDER BY i.count_id,i.id FOR SHARE;
 PERFORM z.id FROM public.approval_requests z WHERE z.organization_id=p.organization_id AND z.entity_id IN(SELECT q.id FROM public.stock_counts q WHERE q.organization_id=p.organization_id AND q.location_id=v_location
  AND q.status=''APPROVED'' AND coalesce(q.captured_at,q.created_at)<=p.created_at) ORDER BY z.id FOR SHARE;
 FOR v_bom IN SELECT DISTINCT z.stock_item_id FROM public.product_bom z WHERE z.auto_deduct AND z.product_id IN(SELECT(x->>''product_id'')::uuid FROM jsonb_array_elements(p.sale_payload->''items'')x) ORDER BY z.stock_item_id LOOP
  PERFORM id FROM public.inventory_balances WHERE organization_id=p.organization_id AND location_id=v_location AND stock_item_id=v_bom.stock_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION ''Existing inventory balance required''; END IF;
 END LOOP;
 PERFORM id FROM public.stock_batches WHERE organization_id=p.organization_id AND location_id=v_location AND stock_item_id IN(SELECT(x->>''stock_item_id'')::uuid FROM jsonb_array_elements(p_allocations)x) ORDER BY stock_item_id,production_date,created_at,id FOR UPDATE;
 v_pins:=public._pos_fiuu_legacy_count_pins(p.id,c.id,p_allocations);
 IF v_pins IS DISTINCT FROM p_expected_pins OR v_pins IS NULL OR EXISTS(SELECT 1 FROM jsonb_each_text(v_pins)z WHERE z.value IS NULL OR z.value!~''^[0-9a-f]{64}$'') THEN RAISE EXCEPTION ''Legacy evidence fingerprint changed''; END IF;
 INSERT INTO public.pos_fiuu_vt_legacy_count_attributions(organization_id,payment_id,count_id,reviewer_id,provider_reference,allocations,evidence_pins,basis)
 VALUES(p.organization_id,p.id,c.id,p_actor,p_reference,p_allocations,v_pins,v_basis) RETURNING id INTO v_id;
 FOR k IN SELECT(x->>''stock_item_id'')::uuid AS stock,(x->>''quantity'')::numeric AS qty,(x->>''unit'')::public.stock_unit AS unit FROM jsonb_array_elements(p_allocations)x ORDER BY x->>''stock_item_id'' LOOP
  IF NOT EXISTS(SELECT 1 FROM public.stock_items i WHERE i.id=k.stock AND i.organization_id=p.organization_id AND i.base_unit=k.unit AND(k.unit::text<>''PCS'' OR public.is_roti_stock_item(i.id))) THEN RAISE EXCEPTION ''Allocated master scope/unit invalid''; END IF;
  SELECT sum(b.quantity*(x->>''quantity'')::numeric) INTO v_needed FROM jsonb_array_elements(p.sale_payload->''items'')x JOIN public.product_bom b ON b.product_id=(x->>''product_id'')::uuid AND b.stock_item_id=k.stock AND b.auto_deduct AND b.unit=k.unit;
  IF v_needed IS DISTINCT FROM k.qty THEN RAISE EXCEPTION ''Allocation must equal exact original BOM need''; END IF;
  SELECT sum(i.system_quantity),sum(i.counted_quantity),sum(i.variance) INTO v_baseline,v_counted,v_variance FROM public.stock_count_items i WHERE i.count_id=c.id AND i.stock_item_id=k.stock HAVING count(*)>0 AND bool_and(i.unit=k.unit AND i.counted_quantity>=0);
  IF v_variance IS NULL OR v_variance>=0 OR v_variance<>v_counted-v_baseline OR -v_variance<k.qty THEN RAISE EXCEPTION ''Grouped negative source count capacity required''; END IF;
  IF(SELECT count(*) FROM jsonb_array_elements(r.metadata->''ai_variance_items'')x WHERE x->>''stock_item_id''=k.stock::text AND x->>''unit''=k.unit::text AND(x->>''counted_quantity'')::numeric=v_counted)<>1 THEN RAISE EXCEPTION ''Approved request physical quantity mismatch''; END IF;
  SELECT coalesce(sum(m.quantity),0) INTO v_posted FROM public.stock_movements m WHERE m.reference_id=c.id AND m.stock_item_id=k.stock;
  IF v_posted<>v_variance OR(SELECT count(*) FROM public.stock_movements m WHERE m.reference_id=c.id AND m.stock_item_id=k.stock)<>1
   OR NOT EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.reference_id=c.id AND m.stock_item_id=k.stock AND m.organization_id=p.organization_id AND m.location_id=v_location
    AND m.reference_type=''stock_count'' AND m.movement_type=''COUNT'' AND m.unit=k.unit AND m.quantity=v_variance AND m.balance_before=v_baseline AND m.balance_after=v_counted AND m.created_by=c.approved_by AND m.created_at=r.resolved_at) THEN RAISE EXCEPTION ''Exact approved legacy source journal mismatch''; END IF;
  SELECT z.id INTO v_first FROM public.stock_counts z WHERE z.organization_id=p.organization_id AND z.location_id=v_location AND z.status=''APPROVED'' AND coalesce(z.captured_at,z.created_at)>greatest(p.created_at,v_paid)
   AND EXISTS(SELECT 1 FROM public.stock_count_items i WHERE i.count_id=z.id AND i.stock_item_id=k.stock) ORDER BY coalesce(z.captured_at,z.created_at),z.id LIMIT 1;
  SELECT z.* INTO v_previous FROM public.stock_counts z WHERE z.organization_id=p.organization_id AND z.location_id=v_location AND z.status=''APPROVED'' AND coalesce(z.captured_at,z.created_at)<=p.created_at
   AND EXISTS(SELECT 1 FROM public.stock_count_items i WHERE i.count_id=z.id AND i.stock_item_id=k.stock) ORDER BY coalesce(z.captured_at,z.created_at) DESC,z.id DESC LIMIT 1;
  IF v_first IS DISTINCT FROM c.id OR v_previous.id IS NULL OR v_previous.capture_id IS NOT NULL OR v_previous.captured_at IS NOT NULL OR v_previous.staff_observation IS TRUE OR v_previous.updated_at>p.created_at THEN RAISE EXCEPTION ''Exact legacy first/prior period required''; END IF;
  IF(SELECT count(*) FROM public.profiles z WHERE z.organization_id=p.organization_id AND z.id IN(v_previous.counted_by,v_previous.approved_by))
    <>(CASE WHEN v_previous.counted_by=v_previous.approved_by THEN 1 ELSE 2 END) THEN RAISE EXCEPTION ''Legacy prior actors outside organization''; END IF;
  SELECT * INTO pr FROM public.approval_requests z WHERE z.organization_id=p.organization_id AND z.entity_id=v_previous.id AND z.entity_type::text=''STOCK_TRANSFER'';
  IF NOT FOUND OR(SELECT count(*) FROM public.approval_requests z WHERE z.organization_id=p.organization_id AND z.entity_id=v_previous.id)<>1 OR pr.status::text<>''APPROVED''
   OR pr.requested_by IS DISTINCT FROM v_previous.counted_by OR pr.approved_by IS DISTINCT FROM v_previous.approved_by OR pr.branch_id IS DISTINCT FROM p.branch_id
   OR pr.created_at IS DISTINCT FROM v_previous.created_at OR pr.resolved_at IS DISTINCT FROM v_previous.updated_at OR pr.updated_at IS DISTINCT FROM pr.resolved_at
   OR pr.metadata->>''workflow'' IS DISTINCT FROM ''POS_STOCK_COUNT_AI_VARIANCE'' THEN RAISE EXCEPTION ''Approved prior legacy period provenance required''; END IF;
  SELECT sum(i.counted_quantity) INTO v_previous_counted FROM public.stock_count_items i WHERE i.count_id=v_previous.id AND i.stock_item_id=k.stock HAVING bool_and(i.unit=k.unit AND i.counted_quantity>=0);
  IF v_previous_counted IS NULL OR EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.organization_id=p.organization_id AND m.location_id=v_location AND m.stock_item_id=k.stock
   AND m.created_at>pr.resolved_at AND m.created_at<=r.resolved_at AND(m.unit<>k.unit OR m.balance_after IS DISTINCT FROM m.balance_before+m.quantity))
   OR v_previous_counted+(SELECT coalesce(sum(m.quantity),0) FROM public.stock_movements m WHERE m.organization_id=p.organization_id AND m.location_id=v_location AND m.stock_item_id=k.stock
    AND m.created_at>pr.resolved_at AND m.created_at<=r.resolved_at AND m.reference_id IS DISTINCT FROM c.id)<>v_baseline THEN RAISE EXCEPTION ''Complete source-period stock arithmetic mismatch''; END IF;
  IF EXISTS(SELECT 1 FROM public.pos_online_payments q LEFT JOIN public.pos_transactions t ON t.id=q.transaction_id WHERE q.organization_id=p.organization_id AND q.branch_id=p.branch_id AND q.id<>p.id
   AND q.created_at>v_previous.created_at AND q.created_at<c.created_at AND(q.status IN(''PENDING'',''REPORTED'',''QUARANTINED'') OR(q.status=''PAID'' AND(t.created_at>r.resolved_at OR q.provider_confirmed_at>r.resolved_at OR EXISTS(
    SELECT 1 FROM public.stock_movements m WHERE m.organization_id=p.organization_id AND m.location_id=v_location AND m.stock_item_id=k.stock AND m.reference_type=''pos_transaction'' AND m.reference_id=q.transaction_id AND m.created_at>r.resolved_at))))
   AND EXISTS(SELECT 1 FROM jsonb_array_elements(q.sale_payload->''items'')x JOIN public.product_bom b ON b.product_id=(x->>''product_id'')::uuid WHERE b.organization_id=p.organization_id AND b.auto_deduct AND b.stock_item_id=k.stock AND b.unit=k.unit)) THEN RAISE EXCEPTION ''Competing component claim in source period''; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.inventory_balances b WHERE b.organization_id=p.organization_id AND b.location_id=v_location AND b.stock_item_id=k.stock AND b.quantity=0 AND b.unit=k.unit)
   OR EXISTS(SELECT 1 FROM public.stock_batches b WHERE b.organization_id=p.organization_id AND b.location_id=v_location AND b.stock_item_id=k.stock AND b.quantity_remaining<>0) THEN RAISE EXCEPTION ''All allocated balances and batches must be zero''; END IF;
  SELECT(SELECT coalesce(sum(z.quantity),0) FROM public.pos_fiuu_vt_count_attributions z WHERE z.count_id=c.id AND z.stock_item_id=k.stock AND z.location_id=v_location AND z.unit=k.unit)
   +(SELECT coalesce(sum(z.quantity),0) FROM public.pos_fiuu_vt_legacy_count_allocations z WHERE z.count_id=c.id AND z.stock_item_id=k.stock AND z.location_id=v_location AND z.unit=k.unit) INTO v_used;
  IF v_used+k.qty>-v_variance THEN RAISE EXCEPTION ''Shared negative count capacity already allocated''; END IF;
  INSERT INTO public.pos_fiuu_vt_legacy_count_allocations(attribution_id,count_id,stock_item_id,location_id,quantity,unit,original_negative_capacity,previous_count_id,source_request_id)
   VALUES(v_id,c.id,k.stock,v_location,k.qty,k.unit,-v_variance,v_previous.id,r.id) RETURNING id INTO v_child;
  INSERT INTO public.stock_movements(organization_id,movement_type,location_id,stock_item_id,quantity,unit,reference_type,reference_id,notes,created_by)
   VALUES(p.organization_id,''COUNT'',v_location,k.stock,k.qty,k.unit,''pos_legacy_count_loss_attribution'',v_child,''Partial legacy approved COUNT-loss attribution to verified paid original POS order; not receiving or witnessed handoff'',p_actor) RETURNING id INTO v_move;
  UPDATE public.pos_fiuu_vt_legacy_count_allocations SET corrective_movement_id=v_move WHERE id=v_child;
 END LOOP;
 SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.id),''[]'') INTO v_old_audits FROM public.audit_logs z WHERE z.organization_id=p.organization_id AND z.entity_id=p.id;
 -- Exactly one existing official financial operation; failure rolls back ALL credits.
 v_result:=public.resolve_pos_fiuu_vt_review_for_shift(p.id,p_actor,''CONFIRMED_CHARGED'',p_reference,''Partial verified paid-order attribution to otherwise unexplained approved legacy count variance. Attribution ''||v_id::text||''. ''||btrim(p_notes));
 SELECT transaction_id INTO v_tx FROM public.pos_online_payments WHERE id=p.id AND status=''PAID'' AND paid_at IS NOT NULL AND fiuu_vt_review_required=false AND provider_transaction_id=p_reference AND gateway_ref=p_reference;
 IF v_tx IS NULL OR NOT EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.id=v_tx AND t.organization_id=p.organization_id AND t.branch_id=p.branch_id AND t.shift_id=p.shift_id AND t.created_by=p.created_by AND t.status=''COMPLETED'' AND t.qr_amount=p.amount_rm)
  OR(SELECT count(*) FROM public.pos_online_payments q WHERE q.transaction_id=v_tx)<>1 OR(SELECT count(*) FROM public.pos_receipts receipt WHERE receipt.transaction_id=v_tx)<>1 THEN RAISE EXCEPTION ''Original unique sale/receipt postcondition failed''; END IF;
 FOR v_allocation IN SELECT * FROM public.pos_fiuu_vt_legacy_count_allocations WHERE attribution_id=v_id LOOP
  IF NOT EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.id=v_allocation.corrective_movement_id AND m.organization_id=p.organization_id AND m.location_id=v_location AND m.stock_item_id=v_allocation.stock_item_id
   AND m.unit=v_allocation.unit AND m.movement_type=''COUNT'' AND m.quantity=v_allocation.quantity AND m.balance_before=0 AND m.balance_after=v_allocation.quantity AND m.reference_type=''pos_legacy_count_loss_attribution'' AND m.reference_id=v_allocation.id AND m.created_by=p_actor)
   OR(SELECT count(*) FROM public.stock_movements m WHERE m.reference_type=''pos_legacy_count_loss_attribution'' AND m.reference_id=v_allocation.id)<>1 THEN RAISE EXCEPTION ''Exact corrective legacy COUNT journal postcondition failed''; END IF;
  IF(SELECT coalesce(sum(z.quantity),0) FROM public.pos_stock_deductions z JOIN public.stock_movements m ON m.id=z.movement_id WHERE z.transaction_id=v_tx AND z.stock_item_id=v_allocation.stock_item_id AND z.location_id=v_location AND z.unit=v_allocation.unit
   AND m.organization_id=p.organization_id AND m.reference_type=''pos_transaction'' AND m.reference_id=v_tx AND m.movement_type=''SALE_DEDUCT'' AND m.quantity=-z.quantity
   AND m.stock_item_id=z.stock_item_id AND m.location_id=z.location_id AND m.unit=z.unit AND m.created_by=p.created_by AND m.balance_after=m.balance_before+m.quantity)<>v_allocation.quantity
   OR EXISTS(SELECT 1 FROM public.pos_stock_deductions z LEFT JOIN public.stock_movements m ON m.id=z.movement_id WHERE z.transaction_id=v_tx AND z.stock_item_id=v_allocation.stock_item_id
    AND(z.quantity<=0 OR z.unit IS DISTINCT FROM v_allocation.unit OR z.location_id IS DISTINCT FROM v_location OR m.id IS NULL OR m.stock_item_id IS DISTINCT FROM z.stock_item_id OR m.location_id IS DISTINCT FROM z.location_id OR m.unit IS DISTINCT FROM z.unit))
   OR(SELECT quantity FROM public.inventory_balances WHERE organization_id=p.organization_id AND location_id=v_location AND stock_item_id=v_allocation.stock_item_id) IS DISTINCT FROM 0::numeric THEN RAISE EXCEPTION ''Paired legacy allocation/SALE postcondition failed''; END IF;
 END LOOP;
 v_after:=public._pos_fiuu_legacy_count_pins(p.id,c.id,p_allocations);
 IF v_after-''payment''-''balances'' IS DISTINCT FROM v_pins-''payment''-''balances''
  OR NOT EXISTS(SELECT 1 FROM public.pos_online_payments q WHERE q.id=p.id AND q.sale_payload=p.sale_payload AND q.fiuu_vt_review_evidence-''events''=p.fiuu_vt_review_evidence-''events''
   AND jsonb_array_length(q.fiuu_vt_review_evidence->''events'')=jsonb_array_length(p.fiuu_vt_review_evidence->''events'')+1
   AND(SELECT jsonb_agg(e.value ORDER BY e.ordinality) FROM jsonb_array_elements(q.fiuu_vt_review_evidence->''events'')WITH ORDINALITY e WHERE e.ordinality<=jsonb_array_length(p.fiuu_vt_review_evidence->''events''))=p.fiuu_vt_review_evidence->''events''
   AND q.fiuu_vt_review_evidence->''events''->-1->>''eventType''=''FIUU_VT_LATE_QR_POSTED'' AND q.fiuu_vt_review_evidence->''events''->-1->>''transactionId''=v_tx::text
   AND q.fiuu_vt_review_evidence->''events''->-1->>''providerTransactionId''=p_reference) THEN RAISE EXCEPTION ''Legacy source/BOM/batch/ordered-history pins changed''; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_old_audits)old WHERE NOT EXISTS(SELECT 1 FROM public.audit_logs z WHERE z.id::text=old->>''id'' AND to_jsonb(z)=old)) THEN RAISE EXCEPTION ''Original payment audit history changed''; END IF;
 INSERT INTO public.audit_logs(organization_id,user_id,action,entity_type,entity_id,old_values,new_values)
 VALUES(p.organization_id,p_actor,''FIUU_VT_LEGACY_COUNT_LOSS_ATTRIBUTED'',''pos_online_payments'',p.id,
  jsonb_build_object(''status'',p.status,''reconciliationState'',p.fiuu_vt_reconciliation_state,''evidence'',p.fiuu_vt_review_evidence),
  jsonb_build_object(''basis'',v_basis,''legacyApprovedRequestSubstitutesForCapture'',true,''immutableCaptureClaimed'',false,''witnessedHandoffClaimed'',false,
   ''partialCountLossAttribution'',true,''originalReviewState'',p.fiuu_vt_reconciliation_state,''attributionId'',v_id,''countId'',c.id,''requestId'',r.id,
   ''allocations'',p_allocations,''transactionId'',v_tx,''portalEvidence'',v_portal,''sourcePins'',v_pins,''allocatedStockNetChange'',0,''otherBomDeductions'',''ORDINARY_OFFICIAL_SALE'',''notes'',btrim(p_notes)));
 v_result:=v_result||jsonb_build_object(''legacy_attribution_id'',v_id,''allocated_stock_net_change'',0,''allocated_keys'',2,''reused'',false);
 UPDATE public.pos_fiuu_vt_legacy_count_attributions SET transaction_id=v_tx,result=v_result,completed_at=clock_timestamp() WHERE id=v_id;
 RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.resolve_pos_fiuu_vt_legacy_count_attribution(uuid,uuid,uuid,jsonb,text,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_pos_fiuu_vt_legacy_count_attribution(uuid,uuid,uuid,jsonb,text,jsonb,text) TO service_role;
COMMIT;
',chr(13),'');
BEGIN
 IF encode(sha256(convert_to(v_source,'UTF8')),'hex')<>'57c205c0bedb6c0bdb4e5ee06cfe5d3a708f44e711eac9f92f1890d8fb26e274' THEN RAISE EXCEPTION 'Canonical migration source checksum changed'; END IF;
 INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES('20261214093000','attribute_legacy_fiuu_count_losses',ARRAY[v_source]);
 IF NOT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261214093000' AND name='attribute_legacy_fiuu_count_losses'
  AND cardinality(statements)=1 AND statements[1]=v_source AND encode(sha256(convert_to(statements[1],'UTF8')),'hex')='57c205c0bedb6c0bdb4e5ee06cfe5d3a708f44e711eac9f92f1890d8fb26e274') THEN
  RAISE EXCEPTION 'Exact migration version/name/statements/source verification failed'; END IF;
END $register$;

DO $verify$ BEGIN
 IF has_function_privilege('authenticated','public.resolve_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid,text,jsonb,text)','EXECUTE')
  OR has_function_privilege('anon','public.prepare_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid)','EXECUTE')
  OR NOT has_function_privilege('service_role','public.resolve_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid,text,jsonb,text)','EXECUTE')
  OR has_function_privilege('service_role','public._pos_fiuu_count_portal_proof(uuid,text)','EXECUTE')
  OR has_function_privilege('service_role','public._pos_fiuu_count_attribution_pins(uuid,uuid,uuid)','EXECUTE')
  OR has_table_privilege('service_role','public.pos_fiuu_vt_count_attributions','INSERT')
  OR NOT(SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid='public.pos_fiuu_vt_count_attributions'::regclass) THEN RAISE EXCEPTION 'Attribution ACL/RLS verification failed'; END IF;
 END $verify$;

DO $legacy_verify$ BEGIN
 IF has_function_privilege('authenticated','public.resolve_pos_fiuu_vt_legacy_count_attribution(uuid,uuid,uuid,jsonb,text,jsonb,text)','EXECUTE')
  OR has_function_privilege('anon','public.prepare_pos_fiuu_vt_legacy_count_attribution(uuid,uuid,uuid,jsonb)','EXECUTE')
  OR NOT has_function_privilege('service_role','public.resolve_pos_fiuu_vt_legacy_count_attribution(uuid,uuid,uuid,jsonb,text,jsonb,text)','EXECUTE')
  OR has_function_privilege('service_role','public._pos_fiuu_legacy_count_pins(uuid,uuid,jsonb)','EXECUTE')
  OR has_function_privilege('service_role','public._check_fiuu_shared_count_budget()','EXECUTE')
  OR has_table_privilege('service_role','public.pos_fiuu_vt_legacy_count_allocations','INSERT')
  OR has_table_privilege('authenticated','public.pos_fiuu_vt_legacy_count_attributions','SELECT')
  OR(SELECT count(*) FROM pg_class WHERE oid IN('public.pos_fiuu_vt_legacy_count_attributions'::regclass,'public.pos_fiuu_vt_legacy_count_allocations'::regclass) AND relrowsecurity AND relforcerowsecurity)<>2
  OR(SELECT count(*) FROM pg_trigger WHERE tgname IN('fiuu_count_shared_budget','fiuu_legacy_count_shared_budget') AND tgenabled='O' AND tgfoid='public._check_fiuu_shared_count_budget()'::regprocedure)<>2 THEN RAISE EXCEPTION 'Legacy attribution ACL/RLS/shared-trigger verification failed';END IF;
 END $legacy_verify$;

SELECT 'LEGACY_COUNT_ATTRIBUTION_REHEARSAL_PASS' AS result,'20261214093000' AS exact_version;

ROLLBACK;