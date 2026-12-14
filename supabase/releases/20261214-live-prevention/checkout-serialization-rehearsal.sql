-- production exact checkout insert guard ROLLBACK rehearsal; no financial calls.
-- Canonical migration SHA256 57bb9a00dc3320d48cae17e566dfe99ef2c9476a62a08bd8dafecbdab882feb5
BEGIN;SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='30s';SET LOCAL search_path=pg_catalog,public;
DO $prerequisites$
DECLARE r jsonb;actual record;
BEGIN
 FOR r IN SELECT value FROM jsonb_array_elements('[{"rls":true,"owner":"postgres","table":"pos_online_payments","forced_rls":false},{"rls":true,"owner":"postgres","table":"pos_shifts","forced_rls":false},{"rls":true,"owner":"postgres","table":"pos_transactions","forced_rls":false}]'::jsonb) LOOP
 SELECT pg_get_userbyid(c.relowner) owner,c.relrowsecurity rls,c.relforcerowsecurity forced_rls INTO actual FROM pg_class c WHERE c.oid=to_regclass('public.'||(r->>'table'));
 IF actual.owner IS DISTINCT FROM r->>'owner' OR actual.rls IS DISTINCT FROM(r->>'rls')::boolean OR actual.forced_rls IS DISTINCT FROM(r->>'forced_rls')::boolean THEN RAISE EXCEPTION 'Checkout table metadata drift';END IF;
 END LOOP;
 FOR r IN SELECT value FROM jsonb_array_elements('[{"table":"pos_online_payments","name":"guard_fiuu_vt_payment_active_device","enabled":"O","function":"guard_fiuu_vt_payment_active_device()","functionMd5":"7ebabc477da4a3cbeb02e0a2285b4a84","definitionMd5":"00fe788e2ea014b1ed5751b670e48087"},{"table":"pos_online_payments","name":"guard_fiuu_vt_reported_open_shift","enabled":"O","function":"guard_fiuu_vt_reported_open_shift()","functionMd5":"8a405060df0165d3acb163a813100e0d","definitionMd5":"43d50767330a8a72748ced05e39b476a"},{"table":"pos_online_payments","name":"guard_pending_payment_open_shift","enabled":"O","function":"guard_pending_payment_open_shift()","functionMd5":"9cfb932e73fbd92c96b8b05eb4f0705f","definitionMd5":"cd9c42af557382be186c238e474e8360"},{"table":"pos_online_payments","name":"guard_pos_fiuu_cloudecr_br001_payment_mapping","enabled":"O","function":"guard_pos_fiuu_cloudecr_br001_payment_mapping()","functionMd5":"f0dbffc826c8549c0d9f2b2bf2c2058c","definitionMd5":"3195d17f3fe2e606e335727340515997"},{"table":"pos_online_payments","name":"guard_pos_fiuu_cloudecr_review_fulfillment","enabled":"O","function":"guard_pos_fiuu_cloudecr_review_fulfillment()","functionMd5":"5cbf87fd40aaf0fc5a49280288b77b8b","definitionMd5":"86bcba4c3a8f3ba18de40ff43008dc64"},{"table":"pos_online_payments","name":"guard_pos_fiuu_opa_payment_identity","enabled":"O","function":"guard_pos_fiuu_opa_payment_identity()","functionMd5":"02ff5e88c096670a6cfec8f96aa78456","definitionMd5":"d4d3e7690040a80aff4608989a17af2d"},{"table":"pos_online_payments","name":"guard_pos_fiuu_vt_branch_payment","enabled":"O","function":"guard_pos_fiuu_vt_branch_payment()","functionMd5":"d0303239e7cd2a86485d972f7cf7a03b","definitionMd5":"937d3c3a26fe20153521d99fccc3a5e7"},{"table":"pos_shifts","name":"guard_pos_shift_close_pending_payments","enabled":"O","function":"guard_pos_shift_close_pending_payments()","functionMd5":"6a7d568c78b6b5725a2f650f2a4d6261","definitionMd5":"98444780e75aaebfdfd1ac8f0047af76"},{"table":"pos_shifts","name":"set_updated_at","enabled":"O","function":"trigger_set_updated_at()","functionMd5":"bef09e5ea12f65cb898d185b958c801b","definitionMd5":"00bc63369725a90eeb65685d8fcc190d"},{"table":"pos_transactions","name":"guard_offline_pos_transaction_insert","enabled":"O","function":"guard_offline_pos_transaction_insert()","functionMd5":"73dca913631ef58d27832803bef2fbed","definitionMd5":"914c4c4236b2b8ec4c071dcbf9f65930"},{"table":"pos_transactions","name":"guard_pos_mixed_payment_exact","enabled":"O","function":"guard_pos_mixed_payment_exact()","functionMd5":"d7fd139e695604bb6291a0a582ce4c0c","definitionMd5":"7c0ddba1c0a8acf9205fb93a7e03394a"},{"table":"pos_transactions","name":"set_updated_at","enabled":"O","function":"trigger_set_updated_at()","functionMd5":"bef09e5ea12f65cb898d185b958c801b","definitionMd5":"b0248a333bbbe35f89abfe40cd8e40ac"}]'::jsonb) LOOP
 SELECT t.tgenabled::text enabled,t.tgfoid,md5(replace(pg_get_triggerdef(t.oid),chr(13),'')) definition_md5,
 md5(replace(pg_get_functiondef(t.tgfoid),chr(13),'')) function_md5 INTO actual FROM pg_trigger t
 WHERE t.tgrelid=to_regclass('public.'||(r->>'table')) AND t.tgname=r->>'name' AND NOT t.tgisinternal;
 IF NOT FOUND OR actual.enabled IS DISTINCT FROM r->>'enabled' OR actual.definition_md5 IS DISTINCT FROM r->>'definitionMd5'
 OR actual.function_md5 IS DISTINCT FROM r->>'functionMd5' OR actual.tgfoid IS DISTINCT FROM to_regprocedure('public.'||(r->>'function')) THEN RAISE EXCEPTION 'Checkout trigger baseline drift: %',r->>'name';END IF;
 END LOOP;
 IF(SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN('public.pos_online_payments'::regclass,'public.pos_transactions'::regclass,'public.pos_shifts'::regclass))<>12
 OR to_regprocedure('public.guard_pos_checkout_payment_creation()') IS NOT NULL
 OR EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261214114000') THEN RAISE EXCEPTION 'Checkout trigger catalog/version already changed';END IF;
 IF(SELECT to_jsonb(array_agg(enumlabel ORDER BY enumsortorder)) FROM pg_enum WHERE enumtypid='public.payment_method'::regtype) IS DISTINCT FROM '["CASH","QR","MIXED"]'::jsonb THEN RAISE EXCEPTION 'Checkout payment method type drift';END IF;
 IF NOT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261214113000' AND cardinality(statements)=1
 AND encode(sha256(convert_to(replace(statements[1],chr(13),''),'UTF8')),'hex')='a26676745e63ded306716872e44b7837cc44f10ac23dfbe8a00a46c8d9bd4570') THEN RAISE EXCEPTION 'Exact reviewed CASH checkout migration registration required';END IF;
END;$prerequisites$;
-- Shared shift-first boundary for exact same-cart payment creation. No history
-- is changed. Exact request replays return before INSERT and do not enter here.
SET LOCAL lock_timeout='5s';
DO $guard$
DECLARE r record;p pg_proc%ROWTYPE;
BEGIN
 FOR r IN SELECT * FROM(VALUES
 ('public._pos_cash_checkout_request(jsonb)','a248f6a6d5f16ebee5c974e8fee744a1'),
 ('public.process_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)','3d9b15fa7cb72321dec03caa007ad132'),
 ('public.replay_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)','1b7f7ca02dd78e19a5a427568902b839'))v(signature,expected_md5) LOOP
 SELECT * INTO p FROM pg_proc WHERE oid=to_regprocedure(r.signature);
 IF NOT FOUND OR md5(replace(pg_get_functiondef(p.oid),chr(13),'')) IS DISTINCT FROM r.expected_md5
 OR pg_get_userbyid(p.proowner)<>'postgres' THEN RAISE EXCEPTION 'Reviewed checkout prerequisite drift: %',r.signature;END IF;
 END LOOP;
END;$guard$;

CREATE FUNCTION public.guard_pos_checkout_payment_creation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_cart text;v_org uuid;v_branch uuid;v_shift uuid;v_current_payment uuid;v_current_tx uuid;v_parts text[];
BEGIN
 IF TG_RELID='public.pos_online_payments'::regclass THEN
  IF NOT coalesce(NEW.provider IN('fiuu','fiuu_vt','fiuu_cloudecr'),false) OR NOT coalesce(NEW.status IN('PENDING','REPORTED'),false)
   OR NOT(coalesce(NEW.sale_payload,'{}'::jsonb) ? 'cart_session_id') THEN RETURN NEW;END IF;
  IF jsonb_typeof(NEW.sale_payload->'cart_session_id') IS DISTINCT FROM 'string' THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Identiti troli QR tidak sah';END IF;
  v_cart:=lower(NEW.sale_payload->>'cart_session_id');
  v_org:=NEW.organization_id;v_branch:=NEW.branch_id;v_shift:=NEW.shift_id;v_current_payment:=NEW.id;
 ELSIF TG_RELID='public.pos_transactions'::regclass THEN
  IF NEW.offline_id IS NULL OR split_part(NEW.offline_id,':',1) NOT IN('cash-cart','manual-qr') THEN RETURN NEW;END IF;
  v_parts:=string_to_array(NEW.offline_id,':');
  IF cardinality(v_parts)<>3 OR v_parts[2] IS DISTINCT FROM NEW.shift_id::text THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Identiti transaksi troli tidak sah';END IF;
  v_cart:=lower(v_parts[3]);v_org:=NEW.organization_id;v_branch:=NEW.branch_id;v_shift:=NEW.shift_id;v_current_tx:=NEW.id;
 ELSE RAISE EXCEPTION 'Unexpected checkout creation trigger target';END IF;
 IF nullif(v_cart,'') IS NULL OR length(v_cart)>128 THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Identiti troli tidak sah';END IF;
 -- The post-lock queries require READ COMMITTED statement snapshots. A stale
 -- repeatable-read snapshot must not approve a second tender after waiting.
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION USING ERRCODE='25001',MESSAGE='Transaksi troli baharu memerlukan READ COMMITTED';END IF;
 PERFORM 1 FROM public.pos_shifts s WHERE s.id=v_shift AND s.organization_id=v_org
  AND s.branch_id=v_branch AND s.status='OPEN' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Syif troli baharu tidak sah atau telah ditutup';END IF;
 -- Both creation routes hold the same exact shift row before these fresh reads.
 IF EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.organization_id=v_org AND t.branch_id=v_branch AND t.shift_id=v_shift
  AND t.id IS DISTINCT FROM v_current_tx AND t.offline_id IN('cash-cart:'||v_shift::text||':'||v_cart,'manual-qr:'||v_shift::text||':'||v_cart))
 OR EXISTS(SELECT 1 FROM public.pos_online_payments q WHERE q.organization_id=v_org AND q.branch_id=v_branch AND q.shift_id=v_shift
  AND q.id IS DISTINCT FROM v_current_payment AND lower(q.sale_payload->>'cart_session_id')=v_cart
  AND(q.transaction_id IS NOT NULL OR q.paid_at IS NOT NULL OR q.provider_sale_reported_at IS NOT NULL
   OR q.status IN('PENDING','REPORTED','PAID','QUARANTINED') OR q.fiuu_vt_review_required)) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Troli ini mempunyai transaksi atau bayaran asal. Semak pesanan dan resit asal; jangan caj semula pelanggan yang sama';
 END IF;
 RETURN NEW;
END;$$;
REVOKE ALL ON FUNCTION public.guard_pos_checkout_payment_creation() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_pos_online_checkout_creation_guard BEFORE INSERT ON public.pos_online_payments
 FOR EACH ROW EXECUTE FUNCTION public.guard_pos_checkout_payment_creation();
CREATE TRIGGER a_pos_transaction_checkout_creation_guard BEFORE INSERT ON public.pos_transactions
 FOR EACH ROW EXECUTE FUNCTION public.guard_pos_checkout_payment_creation();

DO $verify$
DECLARE r jsonb;actual record;
BEGIN
 FOR r IN SELECT value FROM jsonb_array_elements('[{"rls":true,"owner":"postgres","table":"pos_online_payments","forced_rls":false},{"rls":true,"owner":"postgres","table":"pos_shifts","forced_rls":false},{"rls":true,"owner":"postgres","table":"pos_transactions","forced_rls":false}]'::jsonb) LOOP
 SELECT pg_get_userbyid(c.relowner) owner,c.relrowsecurity rls,c.relforcerowsecurity forced_rls INTO actual FROM pg_class c WHERE c.oid=to_regclass('public.'||(r->>'table'));
 IF actual.owner IS DISTINCT FROM r->>'owner' OR actual.rls IS DISTINCT FROM(r->>'rls')::boolean OR actual.forced_rls IS DISTINCT FROM(r->>'forced_rls')::boolean THEN RAISE EXCEPTION 'Checkout table metadata drift';END IF;
 END LOOP;
 FOR r IN SELECT value FROM jsonb_array_elements('[{"table":"pos_online_payments","name":"guard_fiuu_vt_payment_active_device","enabled":"O","function":"guard_fiuu_vt_payment_active_device()","functionMd5":"7ebabc477da4a3cbeb02e0a2285b4a84","definitionMd5":"00fe788e2ea014b1ed5751b670e48087"},{"table":"pos_online_payments","name":"guard_fiuu_vt_reported_open_shift","enabled":"O","function":"guard_fiuu_vt_reported_open_shift()","functionMd5":"8a405060df0165d3acb163a813100e0d","definitionMd5":"43d50767330a8a72748ced05e39b476a"},{"table":"pos_online_payments","name":"guard_pending_payment_open_shift","enabled":"O","function":"guard_pending_payment_open_shift()","functionMd5":"9cfb932e73fbd92c96b8b05eb4f0705f","definitionMd5":"cd9c42af557382be186c238e474e8360"},{"table":"pos_online_payments","name":"guard_pos_fiuu_cloudecr_br001_payment_mapping","enabled":"O","function":"guard_pos_fiuu_cloudecr_br001_payment_mapping()","functionMd5":"f0dbffc826c8549c0d9f2b2bf2c2058c","definitionMd5":"3195d17f3fe2e606e335727340515997"},{"table":"pos_online_payments","name":"guard_pos_fiuu_cloudecr_review_fulfillment","enabled":"O","function":"guard_pos_fiuu_cloudecr_review_fulfillment()","functionMd5":"5cbf87fd40aaf0fc5a49280288b77b8b","definitionMd5":"86bcba4c3a8f3ba18de40ff43008dc64"},{"table":"pos_online_payments","name":"guard_pos_fiuu_opa_payment_identity","enabled":"O","function":"guard_pos_fiuu_opa_payment_identity()","functionMd5":"02ff5e88c096670a6cfec8f96aa78456","definitionMd5":"d4d3e7690040a80aff4608989a17af2d"},{"table":"pos_online_payments","name":"guard_pos_fiuu_vt_branch_payment","enabled":"O","function":"guard_pos_fiuu_vt_branch_payment()","functionMd5":"d0303239e7cd2a86485d972f7cf7a03b","definitionMd5":"937d3c3a26fe20153521d99fccc3a5e7"},{"table":"pos_shifts","name":"guard_pos_shift_close_pending_payments","enabled":"O","function":"guard_pos_shift_close_pending_payments()","functionMd5":"6a7d568c78b6b5725a2f650f2a4d6261","definitionMd5":"98444780e75aaebfdfd1ac8f0047af76"},{"table":"pos_shifts","name":"set_updated_at","enabled":"O","function":"trigger_set_updated_at()","functionMd5":"bef09e5ea12f65cb898d185b958c801b","definitionMd5":"00bc63369725a90eeb65685d8fcc190d"},{"table":"pos_transactions","name":"guard_offline_pos_transaction_insert","enabled":"O","function":"guard_offline_pos_transaction_insert()","functionMd5":"73dca913631ef58d27832803bef2fbed","definitionMd5":"914c4c4236b2b8ec4c071dcbf9f65930"},{"table":"pos_transactions","name":"guard_pos_mixed_payment_exact","enabled":"O","function":"guard_pos_mixed_payment_exact()","functionMd5":"d7fd139e695604bb6291a0a582ce4c0c","definitionMd5":"7c0ddba1c0a8acf9205fb93a7e03394a"},{"table":"pos_transactions","name":"set_updated_at","enabled":"O","function":"trigger_set_updated_at()","functionMd5":"bef09e5ea12f65cb898d185b958c801b","definitionMd5":"b0248a333bbbe35f89abfe40cd8e40ac"}]'::jsonb) LOOP
 SELECT t.tgenabled::text enabled,t.tgfoid,md5(replace(pg_get_triggerdef(t.oid),chr(13),'')) definition_md5,
 md5(replace(pg_get_functiondef(t.tgfoid),chr(13),'')) function_md5 INTO actual FROM pg_trigger t
 WHERE t.tgrelid=to_regclass('public.'||(r->>'table')) AND t.tgname=r->>'name' AND NOT t.tgisinternal;
 IF NOT FOUND OR actual.enabled IS DISTINCT FROM r->>'enabled' OR actual.definition_md5 IS DISTINCT FROM r->>'definitionMd5'
 OR actual.function_md5 IS DISTINCT FROM r->>'functionMd5' OR actual.tgfoid IS DISTINCT FROM to_regprocedure('public.'||(r->>'function')) THEN RAISE EXCEPTION 'Checkout trigger baseline drift: %',r->>'name';END IF;
 END LOOP;
 IF(SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN('public.pos_online_payments'::regclass,'public.pos_transactions'::regclass,'public.pos_shifts'::regclass))<>14 THEN RAISE EXCEPTION 'Unexpected checkout trigger count';END IF;
 FOR r IN SELECT * FROM jsonb_array_elements('[{"table":"pos_online_payments","name":"a_pos_online_checkout_creation_guard"},{"table":"pos_transactions","name":"a_pos_transaction_checkout_creation_guard"}]'::jsonb) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('public.'||(r->>'table')) AND tgname=r->>'name' AND tgtype=7 AND tgenabled='O'
 AND tgfoid='public.guard_pos_checkout_payment_creation()'::regprocedure)
 OR(SELECT tgname::text FROM pg_trigger WHERE tgrelid=to_regclass('public.'||(r->>'table')) AND NOT tgisinternal AND(tgtype & 2)=2 AND(tgtype & 4)=4 ORDER BY tgname LIMIT 1) IS DISTINCT FROM r->>'name' THEN RAISE EXCEPTION 'Checkout guard is not first BEFORE INSERT row trigger';END IF;
 END LOOP;
 IF has_function_privilege('anon','public.guard_pos_checkout_payment_creation()','EXECUTE') OR has_function_privilege('authenticated','public.guard_pos_checkout_payment_creation()','EXECUTE') OR has_function_privilege('service_role','public.guard_pos_checkout_payment_creation()','EXECUTE') THEN RAISE EXCEPTION 'Unexpected direct trigger RPC access';END IF;
END;$verify$;
DO $register$
DECLARE source text:=replace('-- Shared shift-first boundary for exact same-cart payment creation. No history
-- is changed. Exact request replays return before INSERT and do not enter here.
BEGIN;
SET LOCAL lock_timeout=''5s'';
DO $guard$
DECLARE r record;p pg_proc%ROWTYPE;
BEGIN
 FOR r IN SELECT * FROM(VALUES
 (''public._pos_cash_checkout_request(jsonb)'',''a248f6a6d5f16ebee5c974e8fee744a1''),
 (''public.process_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)'',''3d9b15fa7cb72321dec03caa007ad132''),
 (''public.replay_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)'',''1b7f7ca02dd78e19a5a427568902b839''))v(signature,expected_md5) LOOP
 SELECT * INTO p FROM pg_proc WHERE oid=to_regprocedure(r.signature);
 IF NOT FOUND OR md5(replace(pg_get_functiondef(p.oid),chr(13),'''')) IS DISTINCT FROM r.expected_md5
 OR pg_get_userbyid(p.proowner)<>''postgres'' THEN RAISE EXCEPTION ''Reviewed checkout prerequisite drift: %'',r.signature;END IF;
 END LOOP;
END;$guard$;

CREATE FUNCTION public.guard_pos_checkout_payment_creation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_cart text;v_org uuid;v_branch uuid;v_shift uuid;v_current_payment uuid;v_current_tx uuid;v_parts text[];
BEGIN
 IF TG_RELID=''public.pos_online_payments''::regclass THEN
  IF NOT coalesce(NEW.provider IN(''fiuu'',''fiuu_vt'',''fiuu_cloudecr''),false) OR NOT coalesce(NEW.status IN(''PENDING'',''REPORTED''),false)
   OR NOT(coalesce(NEW.sale_payload,''{}''::jsonb) ? ''cart_session_id'') THEN RETURN NEW;END IF;
  IF jsonb_typeof(NEW.sale_payload->''cart_session_id'') IS DISTINCT FROM ''string'' THEN
   RAISE EXCEPTION USING ERRCODE=''22023'',MESSAGE=''Identiti troli QR tidak sah'';END IF;
  v_cart:=lower(NEW.sale_payload->>''cart_session_id'');
  v_org:=NEW.organization_id;v_branch:=NEW.branch_id;v_shift:=NEW.shift_id;v_current_payment:=NEW.id;
 ELSIF TG_RELID=''public.pos_transactions''::regclass THEN
  IF NEW.offline_id IS NULL OR split_part(NEW.offline_id,'':'',1) NOT IN(''cash-cart'',''manual-qr'') THEN RETURN NEW;END IF;
  v_parts:=string_to_array(NEW.offline_id,'':'');
  IF cardinality(v_parts)<>3 OR v_parts[2] IS DISTINCT FROM NEW.shift_id::text THEN
   RAISE EXCEPTION USING ERRCODE=''22023'',MESSAGE=''Identiti transaksi troli tidak sah'';END IF;
  v_cart:=lower(v_parts[3]);v_org:=NEW.organization_id;v_branch:=NEW.branch_id;v_shift:=NEW.shift_id;v_current_tx:=NEW.id;
 ELSE RAISE EXCEPTION ''Unexpected checkout creation trigger target'';END IF;
 IF nullif(v_cart,'''') IS NULL OR length(v_cart)>128 THEN
  RAISE EXCEPTION USING ERRCODE=''22023'',MESSAGE=''Identiti troli tidak sah'';END IF;
 -- The post-lock queries require READ COMMITTED statement snapshots. A stale
 -- repeatable-read snapshot must not approve a second tender after waiting.
 IF current_setting(''transaction_isolation'')<>''read committed'' THEN
  RAISE EXCEPTION USING ERRCODE=''25001'',MESSAGE=''Transaksi troli baharu memerlukan READ COMMITTED'';END IF;
 PERFORM 1 FROM public.pos_shifts s WHERE s.id=v_shift AND s.organization_id=v_org
  AND s.branch_id=v_branch AND s.status=''OPEN'' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE=''22023'',MESSAGE=''Syif troli baharu tidak sah atau telah ditutup'';END IF;
 -- Both creation routes hold the same exact shift row before these fresh reads.
 IF EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.organization_id=v_org AND t.branch_id=v_branch AND t.shift_id=v_shift
  AND t.id IS DISTINCT FROM v_current_tx AND t.offline_id IN(''cash-cart:''||v_shift::text||'':''||v_cart,''manual-qr:''||v_shift::text||'':''||v_cart))
 OR EXISTS(SELECT 1 FROM public.pos_online_payments q WHERE q.organization_id=v_org AND q.branch_id=v_branch AND q.shift_id=v_shift
  AND q.id IS DISTINCT FROM v_current_payment AND lower(q.sale_payload->>''cart_session_id'')=v_cart
  AND(q.transaction_id IS NOT NULL OR q.paid_at IS NOT NULL OR q.provider_sale_reported_at IS NOT NULL
   OR q.status IN(''PENDING'',''REPORTED'',''PAID'',''QUARANTINED'') OR q.fiuu_vt_review_required)) THEN
  RAISE EXCEPTION USING ERRCODE=''22023'',MESSAGE=''Troli ini mempunyai transaksi atau bayaran asal. Semak pesanan dan resit asal; jangan caj semula pelanggan yang sama'';
 END IF;
 RETURN NEW;
END;$$;
REVOKE ALL ON FUNCTION public.guard_pos_checkout_payment_creation() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_pos_online_checkout_creation_guard BEFORE INSERT ON public.pos_online_payments
 FOR EACH ROW EXECUTE FUNCTION public.guard_pos_checkout_payment_creation();
CREATE TRIGGER a_pos_transaction_checkout_creation_guard BEFORE INSERT ON public.pos_transactions
 FOR EACH ROW EXECUTE FUNCTION public.guard_pos_checkout_payment_creation();
COMMIT;
',chr(13),'');
BEGIN
 IF encode(sha256(convert_to(source,'UTF8')),'hex')<>'57bb9a00dc3320d48cae17e566dfe99ef2c9476a62a08bd8dafecbdab882feb5' THEN RAISE EXCEPTION 'Checkout serialization source checksum changed';END IF;
 INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES('20261214114000','serialize_pos_checkout_payment_creation',ARRAY[source]);
 IF NOT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261214114000' AND cardinality(statements)=1 AND statements[1]=source) THEN RAISE EXCEPTION 'Checkout source registration mismatch';END IF;
END;$register$;
SELECT 'POS_CHECKOUT_SERIALIZATION_REHEARSAL_PASS' result,'20261214114000' version;
ROLLBACK;