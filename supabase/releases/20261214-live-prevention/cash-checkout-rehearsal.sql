-- production additive CASH checkout ROLLBACK rehearsal; no financial calls.
-- Canonical migration SHA256 a26676745e63ded306716872e44b7837cc44f10ac23dfbe8a00a46c8d9bd4570
BEGIN;SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='30s';SET LOCAL search_path=pg_catalog,public;
DO $prerequisites$
DECLARE r record;p pg_proc%ROWTYPE;
BEGIN
 FOR r IN SELECT * FROM jsonb_to_recordset('[{"signature":"public.process_pos_sale(uuid,uuid,jsonb,public.payment_method,numeric,numeric,numeric,text,text,text)","md5Lf":"5d65e9787cf2765a09529c95144dc7f0","owner":"postgres","config":["search_path=public"],"acl":["postgres=X/postgres","service_role=X/postgres"]},{"signature":"public.process_registered_pos_cash_sale(uuid,uuid,integer,uuid,uuid,jsonb)","md5Lf":"24bc90ca9080f52c0e12f7e75854c0c6","owner":"postgres","config":["search_path=pg_catalog, public"],"acl":["postgres=X/postgres","service_role=X/postgres"]},{"signature":"public.validate_pos_server_actor_device(uuid,uuid,integer,uuid)","md5Lf":"8053c204af2b65d7f61670137cb96175","owner":"postgres","config":["search_path=pg_catalog, public"],"acl":["postgres=X/postgres"]}]'::jsonb) AS x(signature text,"md5Lf" text,owner text,config jsonb,acl jsonb) LOOP
 SELECT * INTO p FROM pg_proc WHERE oid=to_regprocedure(r.signature);
 IF NOT FOUND OR md5(replace(pg_get_functiondef(p.oid),chr(13)||chr(10),chr(10))) IS DISTINCT FROM r."md5Lf"
 OR pg_get_userbyid(p.proowner) IS DISTINCT FROM r.owner OR to_jsonb(p.proconfig) IS DISTINCT FROM r.config
 OR to_jsonb(p.proacl::text[]) IS DISTINCT FROM r.acl THEN RAISE EXCEPTION 'Reviewed CASH prerequisite drift: %',r.signature;END IF;
 END LOOP;
 IF to_regclass('private_rkj.pos_cash_checkout_replays') IS NOT NULL
 OR to_regprocedure('public.process_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)') IS NOT NULL
 OR to_regprocedure('public.replay_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)') IS NOT NULL
 OR to_regprocedure('public._pos_cash_checkout_request(jsonb)') IS NOT NULL
 OR EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261214113000') THEN RAISE EXCEPTION 'CASH checkout metadata already present; inspect before retry';END IF;
 IF pg_get_indexdef(to_regclass('public.idx_pos_tx_offline_org_unique')) IS DISTINCT FROM
 'CREATE UNIQUE INDEX idx_pos_tx_offline_org_unique ON public.pos_transactions USING btree (organization_id, offline_id) WHERE (offline_id IS NOT NULL)' THEN RAISE EXCEPTION 'Reviewed CASH unique index drift';END IF;
END;$prerequisites$;
-- Online CASH request identity survives response loss. Existing financial processors
-- remain authoritative; a replay never revalidates/reprices or posts another sale.
SET LOCAL lock_timeout='5s';
DO $guard$
DECLARE r record;p pg_proc%ROWTYPE;
BEGIN
 FOR r IN SELECT * FROM(VALUES
 ('public.process_pos_sale(uuid,uuid,jsonb,public.payment_method,numeric,numeric,numeric,text,text,text)','5d65e9787cf2765a09529c95144dc7f0',true),
 ('public.process_registered_pos_cash_sale(uuid,uuid,integer,uuid,uuid,jsonb)','24bc90ca9080f52c0e12f7e75854c0c6',true),
 ('public.validate_pos_server_actor_device(uuid,uuid,integer,uuid)','8053c204af2b65d7f61670137cb96175',false))v(signature,expected_md5,service_execute) LOOP
 SELECT * INTO p FROM pg_proc WHERE oid=to_regprocedure(r.signature);
 IF NOT FOUND OR md5(replace(pg_get_functiondef(p.oid),chr(13)||chr(10),chr(10))) IS DISTINCT FROM r.expected_md5
 OR pg_get_userbyid(p.proowner)<>'postgres' OR NOT p.prosecdef
 OR has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE')
 OR has_function_privilege('service_role',p.oid,'EXECUTE') IS DISTINCT FROM r.service_execute THEN
 RAISE EXCEPTION 'Unexpected cash checkout prerequisite: %',r.signature;END IF;
 END LOOP;
 IF pg_get_indexdef(to_regclass('public.idx_pos_tx_offline_org_unique')) IS DISTINCT FROM
 'CREATE UNIQUE INDEX idx_pos_tx_offline_org_unique ON public.pos_transactions USING btree (organization_id, offline_id) WHERE (offline_id IS NOT NULL)' THEN
 RAISE EXCEPTION 'Unexpected cash replay unique index';END IF;
END;$guard$;
CREATE SCHEMA IF NOT EXISTS private_rkj;

CREATE TABLE private_rkj.pos_cash_checkout_replays (
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 checkout_key text NOT NULL,
 branch_id uuid NOT NULL REFERENCES public.branches(id),
 shift_id uuid NOT NULL REFERENCES public.pos_shifts(id),
 actor_id uuid NOT NULL REFERENCES public.profiles(id),
 device_id uuid NOT NULL REFERENCES public.pos_devices(id),
 enrollment_generation integer NOT NULL,
 request_identity jsonb NOT NULL CHECK(jsonb_typeof(request_identity)='object'),
 transaction_id uuid NOT NULL UNIQUE REFERENCES public.pos_transactions(id),
 result jsonb NOT NULL CHECK(jsonb_typeof(result)='object'),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,checkout_key)
);
ALTER TABLE private_rkj.pos_cash_checkout_replays ENABLE ROW LEVEL SECURITY;
ALTER TABLE private_rkj.pos_cash_checkout_replays FORCE ROW LEVEL SECURITY;
REVOKE ALL ON private_rkj.pos_cash_checkout_replays FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public._pos_cash_checkout_request(p_sale jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE v_items jsonb;v_cash numeric;v_discount numeric;v_cart text;
BEGIN
 IF jsonb_typeof(p_sale) IS DISTINCT FROM 'object' OR p_sale->>'payment_method' IS DISTINCT FROM 'CASH'
 OR jsonb_typeof(p_sale->'cash_amount') IS DISTINCT FROM 'number'
 OR jsonb_typeof(p_sale->'qr_amount') IS DISTINCT FROM 'number'
 OR(p_sale->>'qr_amount')::numeric<>0
 OR jsonb_typeof(p_sale->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p_sale->'items')=0
 OR nullif(p_sale->>'offline_id','') IS NOT NULL THEN RETURN NULL;END IF;
 v_cart:=p_sale->>'cart_session_id';
 IF v_cart IS NULL OR v_cart !~* '^(cart-[0-9]{10,16}-[a-z0-9]{1,12}|[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12})$'
 OR jsonb_typeof(p_sale->'branchId') IS DISTINCT FROM 'string' OR jsonb_typeof(p_sale->'shiftId') IS DISTINCT FROM 'string'
 OR(p_sale ? 'discount' AND jsonb_typeof(p_sale->'discount') IS DISTINCT FROM 'number')
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['receipt_email','receipt_phone']) k
 WHERE p_sale ? k AND p_sale->k<>'null'::jsonb AND jsonb_typeof(p_sale->k)<>'string') THEN RETURN NULL;END IF;
 v_cash:=(p_sale->>'cash_amount')::numeric;v_discount:=coalesce((p_sale->>'discount')::numeric,0);
 IF v_cash<0 OR v_cash>1000000 OR v_cash<>round(v_cash,2) OR v_discount<0 OR v_discount>1000000
 OR v_discount<>round(v_discount,2) THEN RETURN NULL;END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_sale->'items') i WHERE jsonb_typeof(i)<>'object'
 OR jsonb_typeof(i->'product_id') IS DISTINCT FROM 'string' OR jsonb_typeof(i->'quantity') IS DISTINCT FROM 'number'
 OR(i->>'quantity')::numeric<>trunc((i->>'quantity')::numeric) OR(i->>'quantity')::numeric NOT BETWEEN 1 AND 1000)
 OR(SELECT count(*)<>count(DISTINCT(i->>'product_id')::uuid) FROM jsonb_array_elements(p_sale->'items')i) THEN RETURN NULL;END IF;
 SELECT jsonb_agg(jsonb_build_object('product_id',(i->>'product_id')::uuid,'quantity',(i->>'quantity')::integer)
 ORDER BY(i->>'product_id')::uuid) INTO v_items FROM jsonb_array_elements(p_sale->'items')i;
 RETURN jsonb_build_object('branchId',(p_sale->>'branchId')::uuid,'shiftId',(p_sale->>'shiftId')::uuid,
 'cart_session_id',lower(v_cart),'payment_method','CASH','cash_cents',v_cash*100,'qr_cents',0,
 'discount_cents',v_discount*100,'items',v_items,'receipt_email',nullif(p_sale->>'receipt_email',''),
 'receipt_phone',nullif(p_sale->>'receipt_phone',''));
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN NULL;
END;$$;
REVOKE ALL ON FUNCTION public._pos_cash_checkout_request(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.replay_registered_pos_cash_checkout(
 p_actor_id uuid,p_device_id uuid,p_enrollment_generation integer,p_shift_id uuid,p_branch_id uuid,p_sale jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a public.profiles%ROWTYPE;r private_rkj.pos_cash_checkout_replays%ROWTYPE;v_request jsonb;v_key text;
BEGIN
 a:=public.validate_pos_server_actor_device(p_actor_id,p_device_id,p_enrollment_generation,p_branch_id);
 v_request:=public._pos_cash_checkout_request(p_sale);
 IF v_request IS NULL OR(v_request->>'branchId')::uuid IS DISTINCT FROM p_branch_id
 OR(v_request->>'shiftId')::uuid IS DISTINCT FROM p_shift_id THEN
 RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Identiti troli tunai tidak sah';END IF;
 v_key:='cash-cart:'||p_shift_id::text||':'||(v_request->>'cart_session_id');
 SELECT * INTO r FROM private_rkj.pos_cash_checkout_replays
 WHERE organization_id=a.organization_id AND checkout_key=v_key;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF r.actor_id IS DISTINCT FROM p_actor_id OR r.device_id IS DISTINCT FROM p_device_id
 OR r.enrollment_generation IS DISTINCT FROM p_enrollment_generation OR r.branch_id IS DISTINCT FROM p_branch_id
 OR r.shift_id IS DISTINCT FROM p_shift_id OR r.request_identity IS DISTINCT FROM v_request THEN
 RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Troli tunai telah digunakan untuk permintaan berbeza';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.id=r.transaction_id AND t.organization_id=r.organization_id
 AND t.branch_id=r.branch_id AND t.shift_id=r.shift_id AND t.created_by=r.actor_id AND t.payment_method='CASH'
 AND t.status='COMPLETED' AND t.offline_id=v_key) THEN
 RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Transaksi asal telah berubah. Semak Sejarah; jangan rekod semula';END IF;
 RETURN r.result;
END;$$;

CREATE FUNCTION public.process_registered_pos_cash_checkout(
 p_actor_id uuid,p_device_id uuid,p_enrollment_generation integer,p_shift_id uuid,p_branch_id uuid,p_sale jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a public.profiles%ROWTYPE;v_request jsonb;v_key text;v_result jsonb;v_tx uuid;
BEGIN
 a:=public.validate_pos_server_actor_device(p_actor_id,p_device_id,p_enrollment_generation,p_branch_id);
 v_request:=public._pos_cash_checkout_request(p_sale);
 IF v_request IS NULL OR(v_request->>'branchId')::uuid IS DISTINCT FROM p_branch_id
 OR(v_request->>'shiftId')::uuid IS DISTINCT FROM p_shift_id THEN
 RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Identiti troli tunai tidak sah';END IF;
 -- Match the ordinary sale's shift-first order; serialize first create and retry.
 PERFORM 1 FROM public.pos_shifts WHERE id=p_shift_id AND organization_id=a.organization_id AND branch_id=p_branch_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Syif asal tidak sah';END IF;
 v_result:=public.replay_registered_pos_cash_checkout(p_actor_id,p_device_id,p_enrollment_generation,p_shift_id,p_branch_id,p_sale);
 IF v_result IS NOT NULL THEN RETURN v_result;END IF;
 -- Exact checkout identity only. A similar basket or another customer's cart
 -- must never block a new sale. A prior ambiguous/paid QR is not a cash retry.
 IF EXISTS(SELECT 1 FROM public.pos_online_payments q WHERE q.organization_id=a.organization_id
 AND q.branch_id=p_branch_id AND q.shift_id=p_shift_id
 AND lower(q.sale_payload->>'cart_session_id')=v_request->>'cart_session_id'
 AND(q.transaction_id IS NOT NULL OR q.paid_at IS NOT NULL OR q.provider_sale_reported_at IS NOT NULL
 OR q.status IN('PENDING','REPORTED','PAID','QUARANTINED') OR q.fiuu_vt_review_required))
 OR EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.organization_id=a.organization_id
 AND t.branch_id=p_branch_id AND t.shift_id=p_shift_id
 AND t.offline_id='manual-qr:'||p_shift_id::text||':'||(v_request->>'cart_session_id')) THEN
 RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Troli ini mempunyai bayaran QR asal. Semak pesanan dan resit asal; jangan caj tunai semula pelanggan yang sama';END IF;
 v_key:='cash-cart:'||p_shift_id::text||':'||(v_request->>'cart_session_id');
 PERFORM pg_advisory_xact_lock(hashtextextended(a.organization_id::text||':'||v_key,0));
 IF EXISTS(SELECT 1 FROM public.pos_transactions WHERE organization_id=a.organization_id AND offline_id=v_key) THEN
 RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Identiti transaksi lama belum mempunyai ikatan troli. Semak Sejarah';END IF;
 v_result:=public.process_registered_pos_cash_sale(p_actor_id,p_device_id,p_enrollment_generation,p_shift_id,p_branch_id,
 p_sale||jsonb_build_object('offline_id',v_key));
 v_tx:=(v_result->>'transaction_id')::uuid;
 IF v_tx IS NULL OR NOT EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.id=v_tx AND t.organization_id=a.organization_id
 AND t.branch_id=p_branch_id AND t.shift_id=p_shift_id AND t.created_by=p_actor_id AND t.payment_method='CASH'
 AND t.status='COMPLETED' AND t.offline_id=v_key) THEN RAISE EXCEPTION 'Transaksi tunai asal tidak sepadan';END IF;
 INSERT INTO private_rkj.pos_cash_checkout_replays(organization_id,checkout_key,branch_id,shift_id,actor_id,device_id,
 enrollment_generation,request_identity,transaction_id,result)
 VALUES(a.organization_id,v_key,p_branch_id,p_shift_id,p_actor_id,p_device_id,p_enrollment_generation,v_request,v_tx,v_result);
 RETURN v_result;
END;$$;
REVOKE ALL ON FUNCTION public.replay_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb),
 public.process_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.replay_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb),
 public.process_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb) TO service_role;

DO $verify$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='private_rkj.pos_cash_checkout_replays'::regclass AND relrowsecurity AND relforcerowsecurity)
 OR has_function_privilege('anon','public.process_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)','EXECUTE')
 OR has_function_privilege('authenticated','public.replay_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.process_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)','EXECUTE')
 OR EXISTS(SELECT 1 FROM private_rkj.pos_cash_checkout_replays) THEN RAISE EXCEPTION 'CASH checkout metadata postcondition failed';END IF;
END;$verify$;
DO $register$
DECLARE source text:=replace('-- Online CASH request identity survives response loss. Existing financial processors
-- remain authoritative; a replay never revalidates/reprices or posts another sale.
BEGIN;
SET LOCAL lock_timeout=''5s'';
DO $guard$
DECLARE r record;p pg_proc%ROWTYPE;
BEGIN
 FOR r IN SELECT * FROM(VALUES
 (''public.process_pos_sale(uuid,uuid,jsonb,public.payment_method,numeric,numeric,numeric,text,text,text)'',''5d65e9787cf2765a09529c95144dc7f0'',true),
 (''public.process_registered_pos_cash_sale(uuid,uuid,integer,uuid,uuid,jsonb)'',''24bc90ca9080f52c0e12f7e75854c0c6'',true),
 (''public.validate_pos_server_actor_device(uuid,uuid,integer,uuid)'',''8053c204af2b65d7f61670137cb96175'',false))v(signature,expected_md5,service_execute) LOOP
 SELECT * INTO p FROM pg_proc WHERE oid=to_regprocedure(r.signature);
 IF NOT FOUND OR md5(replace(pg_get_functiondef(p.oid),chr(13)||chr(10),chr(10))) IS DISTINCT FROM r.expected_md5
 OR pg_get_userbyid(p.proowner)<>''postgres'' OR NOT p.prosecdef
 OR has_function_privilege(''anon'',p.oid,''EXECUTE'') OR has_function_privilege(''authenticated'',p.oid,''EXECUTE'')
 OR has_function_privilege(''service_role'',p.oid,''EXECUTE'') IS DISTINCT FROM r.service_execute THEN
 RAISE EXCEPTION ''Unexpected cash checkout prerequisite: %'',r.signature;END IF;
 END LOOP;
 IF pg_get_indexdef(to_regclass(''public.idx_pos_tx_offline_org_unique'')) IS DISTINCT FROM
 ''CREATE UNIQUE INDEX idx_pos_tx_offline_org_unique ON public.pos_transactions USING btree (organization_id, offline_id) WHERE (offline_id IS NOT NULL)'' THEN
 RAISE EXCEPTION ''Unexpected cash replay unique index'';END IF;
END;$guard$;
CREATE SCHEMA IF NOT EXISTS private_rkj;

CREATE TABLE private_rkj.pos_cash_checkout_replays (
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 checkout_key text NOT NULL,
 branch_id uuid NOT NULL REFERENCES public.branches(id),
 shift_id uuid NOT NULL REFERENCES public.pos_shifts(id),
 actor_id uuid NOT NULL REFERENCES public.profiles(id),
 device_id uuid NOT NULL REFERENCES public.pos_devices(id),
 enrollment_generation integer NOT NULL,
 request_identity jsonb NOT NULL CHECK(jsonb_typeof(request_identity)=''object''),
 transaction_id uuid NOT NULL UNIQUE REFERENCES public.pos_transactions(id),
 result jsonb NOT NULL CHECK(jsonb_typeof(result)=''object''),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,checkout_key)
);
ALTER TABLE private_rkj.pos_cash_checkout_replays ENABLE ROW LEVEL SECURITY;
ALTER TABLE private_rkj.pos_cash_checkout_replays FORCE ROW LEVEL SECURITY;
REVOKE ALL ON private_rkj.pos_cash_checkout_replays FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public._pos_cash_checkout_request(p_sale jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE v_items jsonb;v_cash numeric;v_discount numeric;v_cart text;
BEGIN
 IF jsonb_typeof(p_sale) IS DISTINCT FROM ''object'' OR p_sale->>''payment_method'' IS DISTINCT FROM ''CASH''
 OR jsonb_typeof(p_sale->''cash_amount'') IS DISTINCT FROM ''number''
 OR jsonb_typeof(p_sale->''qr_amount'') IS DISTINCT FROM ''number''
 OR(p_sale->>''qr_amount'')::numeric<>0
 OR jsonb_typeof(p_sale->''items'') IS DISTINCT FROM ''array'' OR jsonb_array_length(p_sale->''items'')=0
 OR nullif(p_sale->>''offline_id'','''') IS NOT NULL THEN RETURN NULL;END IF;
 v_cart:=p_sale->>''cart_session_id'';
 IF v_cart IS NULL OR v_cart !~* ''^(cart-[0-9]{10,16}-[a-z0-9]{1,12}|[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12})$''
 OR jsonb_typeof(p_sale->''branchId'') IS DISTINCT FROM ''string'' OR jsonb_typeof(p_sale->''shiftId'') IS DISTINCT FROM ''string''
 OR(p_sale ? ''discount'' AND jsonb_typeof(p_sale->''discount'') IS DISTINCT FROM ''number'')
 OR EXISTS(SELECT 1 FROM unnest(ARRAY[''receipt_email'',''receipt_phone'']) k
 WHERE p_sale ? k AND p_sale->k<>''null''::jsonb AND jsonb_typeof(p_sale->k)<>''string'') THEN RETURN NULL;END IF;
 v_cash:=(p_sale->>''cash_amount'')::numeric;v_discount:=coalesce((p_sale->>''discount'')::numeric,0);
 IF v_cash<0 OR v_cash>1000000 OR v_cash<>round(v_cash,2) OR v_discount<0 OR v_discount>1000000
 OR v_discount<>round(v_discount,2) THEN RETURN NULL;END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_sale->''items'') i WHERE jsonb_typeof(i)<>''object''
 OR jsonb_typeof(i->''product_id'') IS DISTINCT FROM ''string'' OR jsonb_typeof(i->''quantity'') IS DISTINCT FROM ''number''
 OR(i->>''quantity'')::numeric<>trunc((i->>''quantity'')::numeric) OR(i->>''quantity'')::numeric NOT BETWEEN 1 AND 1000)
 OR(SELECT count(*)<>count(DISTINCT(i->>''product_id'')::uuid) FROM jsonb_array_elements(p_sale->''items'')i) THEN RETURN NULL;END IF;
 SELECT jsonb_agg(jsonb_build_object(''product_id'',(i->>''product_id'')::uuid,''quantity'',(i->>''quantity'')::integer)
 ORDER BY(i->>''product_id'')::uuid) INTO v_items FROM jsonb_array_elements(p_sale->''items'')i;
 RETURN jsonb_build_object(''branchId'',(p_sale->>''branchId'')::uuid,''shiftId'',(p_sale->>''shiftId'')::uuid,
 ''cart_session_id'',lower(v_cart),''payment_method'',''CASH'',''cash_cents'',v_cash*100,''qr_cents'',0,
 ''discount_cents'',v_discount*100,''items'',v_items,''receipt_email'',nullif(p_sale->>''receipt_email'',''''),
 ''receipt_phone'',nullif(p_sale->>''receipt_phone'',''''));
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN NULL;
END;$$;
REVOKE ALL ON FUNCTION public._pos_cash_checkout_request(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.replay_registered_pos_cash_checkout(
 p_actor_id uuid,p_device_id uuid,p_enrollment_generation integer,p_shift_id uuid,p_branch_id uuid,p_sale jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a public.profiles%ROWTYPE;r private_rkj.pos_cash_checkout_replays%ROWTYPE;v_request jsonb;v_key text;
BEGIN
 a:=public.validate_pos_server_actor_device(p_actor_id,p_device_id,p_enrollment_generation,p_branch_id);
 v_request:=public._pos_cash_checkout_request(p_sale);
 IF v_request IS NULL OR(v_request->>''branchId'')::uuid IS DISTINCT FROM p_branch_id
 OR(v_request->>''shiftId'')::uuid IS DISTINCT FROM p_shift_id THEN
 RAISE EXCEPTION USING ERRCODE=''22023'',MESSAGE=''Identiti troli tunai tidak sah'';END IF;
 v_key:=''cash-cart:''||p_shift_id::text||'':''||(v_request->>''cart_session_id'');
 SELECT * INTO r FROM private_rkj.pos_cash_checkout_replays
 WHERE organization_id=a.organization_id AND checkout_key=v_key;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF r.actor_id IS DISTINCT FROM p_actor_id OR r.device_id IS DISTINCT FROM p_device_id
 OR r.enrollment_generation IS DISTINCT FROM p_enrollment_generation OR r.branch_id IS DISTINCT FROM p_branch_id
 OR r.shift_id IS DISTINCT FROM p_shift_id OR r.request_identity IS DISTINCT FROM v_request THEN
 RAISE EXCEPTION USING ERRCODE=''22023'',MESSAGE=''Troli tunai telah digunakan untuk permintaan berbeza'';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.id=r.transaction_id AND t.organization_id=r.organization_id
 AND t.branch_id=r.branch_id AND t.shift_id=r.shift_id AND t.created_by=r.actor_id AND t.payment_method=''CASH''
 AND t.status=''COMPLETED'' AND t.offline_id=v_key) THEN
 RAISE EXCEPTION USING ERRCODE=''22023'',MESSAGE=''Transaksi asal telah berubah. Semak Sejarah; jangan rekod semula'';END IF;
 RETURN r.result;
END;$$;

CREATE FUNCTION public.process_registered_pos_cash_checkout(
 p_actor_id uuid,p_device_id uuid,p_enrollment_generation integer,p_shift_id uuid,p_branch_id uuid,p_sale jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a public.profiles%ROWTYPE;v_request jsonb;v_key text;v_result jsonb;v_tx uuid;
BEGIN
 a:=public.validate_pos_server_actor_device(p_actor_id,p_device_id,p_enrollment_generation,p_branch_id);
 v_request:=public._pos_cash_checkout_request(p_sale);
 IF v_request IS NULL OR(v_request->>''branchId'')::uuid IS DISTINCT FROM p_branch_id
 OR(v_request->>''shiftId'')::uuid IS DISTINCT FROM p_shift_id THEN
 RAISE EXCEPTION USING ERRCODE=''22023'',MESSAGE=''Identiti troli tunai tidak sah'';END IF;
 -- Match the ordinary sale''s shift-first order; serialize first create and retry.
 PERFORM 1 FROM public.pos_shifts WHERE id=p_shift_id AND organization_id=a.organization_id AND branch_id=p_branch_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE=''42501'',MESSAGE=''Syif asal tidak sah'';END IF;
 v_result:=public.replay_registered_pos_cash_checkout(p_actor_id,p_device_id,p_enrollment_generation,p_shift_id,p_branch_id,p_sale);
 IF v_result IS NOT NULL THEN RETURN v_result;END IF;
 -- Exact checkout identity only. A similar basket or another customer''s cart
 -- must never block a new sale. A prior ambiguous/paid QR is not a cash retry.
 IF EXISTS(SELECT 1 FROM public.pos_online_payments q WHERE q.organization_id=a.organization_id
 AND q.branch_id=p_branch_id AND q.shift_id=p_shift_id
 AND lower(q.sale_payload->>''cart_session_id'')=v_request->>''cart_session_id''
 AND(q.transaction_id IS NOT NULL OR q.paid_at IS NOT NULL OR q.provider_sale_reported_at IS NOT NULL
 OR q.status IN(''PENDING'',''REPORTED'',''PAID'',''QUARANTINED'') OR q.fiuu_vt_review_required))
 OR EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.organization_id=a.organization_id
 AND t.branch_id=p_branch_id AND t.shift_id=p_shift_id
 AND t.offline_id=''manual-qr:''||p_shift_id::text||'':''||(v_request->>''cart_session_id'')) THEN
 RAISE EXCEPTION USING ERRCODE=''22023'',MESSAGE=''Troli ini mempunyai bayaran QR asal. Semak pesanan dan resit asal; jangan caj tunai semula pelanggan yang sama'';END IF;
 v_key:=''cash-cart:''||p_shift_id::text||'':''||(v_request->>''cart_session_id'');
 PERFORM pg_advisory_xact_lock(hashtextextended(a.organization_id::text||'':''||v_key,0));
 IF EXISTS(SELECT 1 FROM public.pos_transactions WHERE organization_id=a.organization_id AND offline_id=v_key) THEN
 RAISE EXCEPTION USING ERRCODE=''22023'',MESSAGE=''Identiti transaksi lama belum mempunyai ikatan troli. Semak Sejarah'';END IF;
 v_result:=public.process_registered_pos_cash_sale(p_actor_id,p_device_id,p_enrollment_generation,p_shift_id,p_branch_id,
 p_sale||jsonb_build_object(''offline_id'',v_key));
 v_tx:=(v_result->>''transaction_id'')::uuid;
 IF v_tx IS NULL OR NOT EXISTS(SELECT 1 FROM public.pos_transactions t WHERE t.id=v_tx AND t.organization_id=a.organization_id
 AND t.branch_id=p_branch_id AND t.shift_id=p_shift_id AND t.created_by=p_actor_id AND t.payment_method=''CASH''
 AND t.status=''COMPLETED'' AND t.offline_id=v_key) THEN RAISE EXCEPTION ''Transaksi tunai asal tidak sepadan'';END IF;
 INSERT INTO private_rkj.pos_cash_checkout_replays(organization_id,checkout_key,branch_id,shift_id,actor_id,device_id,
 enrollment_generation,request_identity,transaction_id,result)
 VALUES(a.organization_id,v_key,p_branch_id,p_shift_id,p_actor_id,p_device_id,p_enrollment_generation,v_request,v_tx,v_result);
 RETURN v_result;
END;$$;
REVOKE ALL ON FUNCTION public.replay_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb),
 public.process_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.replay_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb),
 public.process_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb) TO service_role;
COMMIT;
',chr(13),'');
BEGIN
 IF encode(sha256(convert_to(source,'UTF8')),'hex')<>'a26676745e63ded306716872e44b7837cc44f10ac23dfbe8a00a46c8d9bd4570' THEN RAISE EXCEPTION 'CASH migration source checksum changed';END IF;
 INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES('20261214113000','bind_pos_cash_checkout_replays',ARRAY[source]);
 IF NOT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261214113000' AND name='bind_pos_cash_checkout_replays' AND cardinality(statements)=1
 AND statements[1]=source AND encode(sha256(convert_to(statements[1],'UTF8')),'hex')='a26676745e63ded306716872e44b7837cc44f10ac23dfbe8a00a46c8d9bd4570') THEN RAISE EXCEPTION 'Exact CASH migration registration failed';END IF;
END;$register$;
SELECT 'POS_CASH_CHECKOUT_REHEARSAL_PASS' result,'20261214113000' version;
ROLLBACK;