-- production exact POS business-timezone metadata ROLLBACK rehearsal.
-- Canonical migration SHA256 eeeffeaec7d43aec45afccb6f6b68e26d595fb7043014fa645398d2e97965f24; no historical data refresh or financial calls.
BEGIN;SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='30s';SET LOCAL search_path=pg_catalog,public;
DO $prerequisites$
DECLARE expected record;actual record;target regprocedure;
BEGIN
 FOR expected IN SELECT*FROM jsonb_to_recordset('[{"acl":"{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}","md5":"a7471c1c312d2caebbfd4cbbf061006d","owner":"postgres","config":["search_path=public, pg_temp"],"routine":"refresh_pos_daily_summary(uuid,uuid,date)","security_definer":false},{"acl":"{postgres=X/postgres,service_role=X/postgres}","md5":"13adf62a1340ddbc10f780c1ab24436e","owner":"postgres","config":["search_path=pg_catalog, public"],"routine":"refund_pos_transaction_internal(uuid,text,uuid)","security_definer":true},{"acl":"{postgres=X/postgres,service_role=X/postgres}","md5":"45cd99a196930a086627318f63d62e49","owner":"postgres","config":["search_path=pg_catalog, public"],"routine":"void_pos_transaction_internal(uuid,text,uuid)","security_definer":true}]'::jsonb)AS x(routine text,md5 text,owner text,config text[],acl text)LOOP
  target:=to_regprocedure('public.'||expected.routine);
  IF target IS NULL THEN RAISE EXCEPTION 'Missing reviewed timezone prerequisite: %',expected.routine;END IF;
  SELECT md5(replace(pg_get_functiondef(p.oid),chr(13),''))AS md5,pg_get_userbyid(p.proowner)AS owner,p.proconfig AS config,p.proacl::text AS acl INTO actual FROM pg_proc p WHERE p.oid=target;
  IF actual.md5 IS DISTINCT FROM expected.md5 OR actual.owner IS DISTINCT FROM expected.owner OR actual.config IS DISTINCT FROM expected.config OR actual.acl IS DISTINCT FROM expected.acl THEN RAISE EXCEPTION 'Reviewed timezone prerequisite drift: %',expected.routine;END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261214103000')THEN RAISE EXCEPTION 'Timezone migration version already recorded';END IF;
END $prerequisites$;
-- Forward metadata repair only. A UTC void/refund previously chose the UTC date
-- of an early-MYT sale, refreshed that cache and left the MYT day stale. No sale,
-- stock, shift, historical summary or review row is changed by this migration.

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

DO $register$
DECLARE v_source text:=replace('-- Forward metadata repair only. A UTC void/refund previously chose the UTC date
-- of an early-MYT sale, refreshed that cache and left the MYT day stale. No sale,
-- stock, shift, historical summary or review row is changed by this migration.
BEGIN;
SET LOCAL lock_timeout=''5s'';
SET LOCAL statement_timeout=''30s'';
DO $business_timezone$
DECLARE signature text;target regprocedure;v_before jsonb;v_after jsonb;v_before_config text[];v_after_config text[];
BEGIN
 FOREACH signature IN ARRAY ARRAY[
  ''public.void_pos_transaction_internal(uuid,text,uuid)'',
  ''public.refund_pos_transaction_internal(uuid,text,uuid)'',
  ''public.refresh_pos_daily_summary(uuid,uuid,date)''
 ] LOOP
  target:=to_regprocedure(signature);
  IF target IS NULL THEN RAISE EXCEPTION ''POS business timezone prerequisite missing: %'',signature;END IF;
  SELECT to_jsonb(p)-''proconfig'',ARRAY(SELECT e FROM unnest(p.proconfig)e WHERE lower(split_part(e,''='',1))<>''timezone'') INTO v_before,v_before_config FROM pg_proc p WHERE p.oid=target;
  EXECUTE format(''ALTER FUNCTION %s SET timezone = %L'',target,''Asia/Kuala_Lumpur'');
  SELECT to_jsonb(p)-''proconfig'',ARRAY(SELECT e FROM unnest(p.proconfig)e WHERE lower(split_part(e,''='',1))<>''timezone'') INTO v_after,v_after_config FROM pg_proc p WHERE p.oid=target;
  IF v_before IS DISTINCT FROM v_after OR v_before_config IS DISTINCT FROM v_after_config
   OR(SELECT count(*) FROM pg_proc p CROSS JOIN LATERAL unnest(p.proconfig)e WHERE p.oid=target AND lower(split_part(e,''='',1))=''timezone'' AND split_part(e,''='',2)=''Asia/Kuala_Lumpur'')<>1 THEN
   RAISE EXCEPTION ''Function body/owner/ACL/security/config preservation failed: %'',signature;
  END IF;
 END LOOP;
END $business_timezone$;
COMMIT;
',chr(13),'');
BEGIN
 IF encode(sha256(convert_to(v_source,'UTF8')),'hex')<>'eeeffeaec7d43aec45afccb6f6b68e26d595fb7043014fa645398d2e97965f24' THEN RAISE EXCEPTION 'Canonical timezone migration source checksum changed';END IF;
 INSERT INTO supabase_migrations.schema_migrations(version,name,statements)VALUES('20261214103000','set_pos_reversal_summary_business_timezone',ARRAY[v_source]);
 IF NOT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261214103000' AND name='set_pos_reversal_summary_business_timezone' AND cardinality(statements)=1 AND statements[1]=v_source AND encode(sha256(convert_to(statements[1],'UTF8')),'hex')='eeeffeaec7d43aec45afccb6f6b68e26d595fb7043014fa645398d2e97965f24') THEN RAISE EXCEPTION 'Exact timezone migration registration failed';END IF;
END $register$;
SELECT 'POS_BUSINESS_TIMEZONE_REHEARSAL_PASS'AS result,'20261214103000'AS exact_version;
ROLLBACK;