-- Shared shift-first boundary for exact same-cart payment creation. No history
-- is changed. Exact request replays return before INSERT and do not enter here.
BEGIN;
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
COMMIT;
