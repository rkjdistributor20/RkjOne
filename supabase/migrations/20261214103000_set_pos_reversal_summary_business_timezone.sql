-- Forward metadata repair only. A UTC void/refund previously chose the UTC date
-- of an early-MYT sale, refreshed that cache and left the MYT day stale. No sale,
-- stock, shift, historical summary or review row is changed by this migration.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $business_timezone$
DECLARE signature text;target regprocedure;v_before jsonb;v_after jsonb;v_before_config text[];v_after_config text[];
BEGIN
 FOREACH signature IN ARRAY ARRAY[
  'public.void_pos_transaction_internal(uuid,text,uuid)',
  'public.refund_pos_transaction_internal(uuid,text,uuid)',
  'public.refresh_pos_daily_summary(uuid,uuid,date)'
 ] LOOP
  target:=to_regprocedure(signature);
  IF target IS NULL THEN RAISE EXCEPTION 'POS business timezone prerequisite missing: %',signature;END IF;
  SELECT to_jsonb(p)-'proconfig',ARRAY(SELECT e FROM unnest(p.proconfig)e WHERE lower(split_part(e,'=',1))<>'timezone') INTO v_before,v_before_config FROM pg_proc p WHERE p.oid=target;
  EXECUTE format('ALTER FUNCTION %s SET timezone = %L',target,'Asia/Kuala_Lumpur');
  SELECT to_jsonb(p)-'proconfig',ARRAY(SELECT e FROM unnest(p.proconfig)e WHERE lower(split_part(e,'=',1))<>'timezone') INTO v_after,v_after_config FROM pg_proc p WHERE p.oid=target;
  IF v_before IS DISTINCT FROM v_after OR v_before_config IS DISTINCT FROM v_after_config
   OR(SELECT count(*) FROM pg_proc p CROSS JOIN LATERAL unnest(p.proconfig)e WHERE p.oid=target AND lower(split_part(e,'=',1))='timezone' AND split_part(e,'=',2)='Asia/Kuala_Lumpur')<>1 THEN
   RAISE EXCEPTION 'Function body/owner/ACL/security/config preservation failed: %',signature;
  END IF;
 END LOOP;
END $business_timezone$;
COMMIT;
