-- Reviewed live POS prevention: five strict controllers, one REHEARSAL transaction.
BEGIN;
-- production exact POS business-timezone metadata release.
-- Canonical migration SHA256 eeeffeaec7d43aec45afccb6f6b68e26d595fb7043014fa645398d2e97965f24; no historical data refresh or financial calls.
SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='30s';SET LOCAL search_path=pg_catalog,public;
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
SELECT 'POS_BUSINESS_TIMEZONE_RELEASE_PASS'AS result,'20261214103000'AS exact_version;

-- Exact production stalled-pending operational DDL release.
-- No provider, lane, payment, attempt, sale, receipt, stock or shift writes.
 SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
CREATE TEMP TABLE omega_stalled_observation_baseline ON COMMIT DROP AS
 SELECT pg_get_functiondef(p.oid) AS definition,to_jsonb(p)-'prosrc' AS identity
 FROM pg_proc p WHERE p.oid=to_regprocedure('public.record_pos_fiuu_vt_recovery_observation(text[],integer,jsonb)');
DO $preflight$
DECLARE p record;
BEGIN
 SELECT md5(replace(pg_get_functiondef(z.oid),chr(13),'')) AS md5,pg_get_userbyid(z.proowner) AS owner,z.proconfig,z.proacl::text AS acl,z.prosecdef
 INTO p FROM pg_proc z WHERE z.oid=to_regprocedure('public.record_pos_fiuu_vt_recovery_observation(text[],integer,jsonb)');
 IF p.md5 IS DISTINCT FROM '82888fa94f70c4b4bcf885fb25d645e7' OR p.owner IS DISTINCT FROM 'postgres'
 OR p.proconfig IS DISTINCT FROM ARRAY['search_path=public, pg_temp']::text[]
 OR p.acl IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}' OR p.prosecdef IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'Exact observation prerequisite owner/ACL/config/body drift'; END IF;
 IF EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261214104500')
 OR to_regclass('public.pos_fiuu_vt_stalled_pending_monitor') IS NOT NULL
 OR to_regprocedure('public.inspect_pos_fiuu_vt_stalled_pending(text[])') IS NOT NULL THEN RAISE EXCEPTION 'Operational migration already present; inspect before retry'; END IF;
END $preflight$;
-- Operational attention only. Never infer a provider outcome or change a lane,
-- payment, callback, shift, transaction, receipt, inventory or historical review.

SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE TABLE public.pos_fiuu_vt_stalled_pending_monitor(
 organization_id uuid PRIMARY KEY REFERENCES public.organizations(id),
 observed_at timestamptz NOT NULL,
 branch_codes text[] NOT NULL,
 metrics jsonb NOT NULL CHECK(jsonb_typeof(metrics)='object'),
 last_alerted_at timestamptz,
 resolved_at timestamptz
);
ALTER TABLE public.pos_fiuu_vt_stalled_pending_monitor ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_fiuu_vt_stalled_pending_monitor FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_fiuu_vt_stalled_pending_monitor FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.pos_fiuu_vt_stalled_pending_monitor TO service_role;
CREATE INDEX pos_fiuu_vt_stalled_pending_scan ON public.pos_online_payments(organization_id,branch_id,expires_at NULLS FIRST,created_at,id)
 WHERE provider='fiuu_vt' AND status='PENDING' AND fiuu_vt_review_required=false AND fiuu_vt_cashier_released_at IS NULL AND transaction_id IS NULL AND paid_at IS NULL;

CREATE FUNCTION public.inspect_pos_fiuu_vt_stalled_pending(p_branch_codes text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET timezone='UTC' AS $$
DECLARE v_now timestamptz:=clock_timestamp();v_org uuid;v_codes text[];v_metrics jsonb;
 v_before public.pos_fiuu_vt_stalled_pending_monitor;v_examined integer:=0;v_attention integer:=0;v_deferred integer:=0;v_truncated integer:=0;
BEGIN
 IF p_branch_codes IS NULL OR cardinality(p_branch_codes) NOT BETWEEN 1 AND 36
  OR array_position(p_branch_codes,NULL) IS NOT NULL
  OR(SELECT count(DISTINCT x) FROM unnest(p_branch_codes)x)<>cardinality(p_branch_codes)
  OR EXISTS(SELECT 1 FROM unnest(p_branch_codes)x WHERE x!~'^BR(00[1-9]|0[12][0-9]|03[0-6])$')
  OR EXISTS(SELECT 1 FROM unnest(p_branch_codes)x LEFT JOIN public.branches b ON b.branch_code=x AND b.status='ACTIVE' GROUP BY x HAVING count(b.id)<>1)
 THEN RAISE EXCEPTION 'Exact active configured branch roster required'; END IF;
 -- Shared observation mutex avoids duplicate notification batches from concurrent cron calls.
 PERFORM pg_advisory_xact_lock(hashtext('rkj_fiuu_vt_stalled_pending_monitor'));
 FOR v_org IN SELECT DISTINCT organization_id FROM public.branches WHERE branch_code=ANY(p_branch_codes) AND status='ACTIVE' ORDER BY organization_id LOOP
  SELECT * INTO v_before FROM public.pos_fiuu_vt_stalled_pending_monitor WHERE organization_id=v_org FOR UPDATE;
  -- A partial run must not clear another branch's existing organizational alert.
  -- Retain and reinspect the prior active roster; never replace it with a subset.
  SELECT array_agg(b.branch_code ORDER BY b.branch_code) INTO v_codes FROM public.branches b
   WHERE b.organization_id=v_org AND b.status='ACTIVE'
    AND(b.branch_code=ANY(p_branch_codes) OR b.branch_code=ANY(coalesce(v_before.branch_codes,ARRAY[]::text[])));
  IF cardinality(v_codes)>36 OR EXISTS(SELECT 1 FROM unnest(v_codes)x LEFT JOIN public.branches b ON b.branch_code=x AND b.status='ACTIVE' GROUP BY x HAVING count(b.id)<>1)
   THEN RAISE EXCEPTION 'Previously observed branch roster is ambiguous'; END IF;
  -- At most 101 candidates per branch, rather than one global oldest-first page.
  -- The extra row reports truncation; every configured branch participates.
  WITH candidates AS MATERIALIZED(
   SELECT z.*,b.branch_code,row_number()OVER(PARTITION BY b.id ORDER BY z.expires_at NULLS FIRST,z.created_at,z.id) AS n
   FROM public.branches b CROSS JOIN LATERAL(
    SELECT p.id,p.provider_result,p.provider_order_id,p.provider_transaction_id,p.amount_rm,p.provider_status_checked_at,p.provider_sale_reported_at,
      p.expires_at,p.created_at
    FROM public.pos_online_payments p WHERE p.organization_id=b.organization_id AND p.branch_id=b.id AND p.provider='fiuu_vt'
     AND p.status='PENDING' AND p.fiuu_vt_review_required=false AND p.fiuu_vt_cashier_released_at IS NULL
     AND p.transaction_id IS NULL AND p.paid_at IS NULL
     AND(p.expires_at<=v_now-interval '20 minutes' OR(p.expires_at IS NULL AND p.created_at<=v_now-interval '35 minutes'))
    ORDER BY p.expires_at NULLS FIRST,p.created_at,p.id LIMIT 101
   )z WHERE b.organization_id=v_org AND b.branch_code=ANY(v_codes) AND b.status='ACTIVE'
  ), classified AS(
   SELECT c.*,EXISTS(SELECT 1 FROM public.pos_fiuu_vt_attempts a WHERE a.payment_id=c.id AND(
     a.state='RECEIVED'
     OR(a.state IN('PREPARED','LAUNCHED') AND coalesce(a.launch_lease_expires_at,a.expires_at)>v_now)
     OR(a.processing_lease_token IS NOT NULL AND a.processing_lease_expires_at>v_now)))
     OR(c.provider_result->>'opType' IN('SALE','STATUS') AND c.provider_result->>'status'='00'
       AND c.provider_result->>'orderId'=c.provider_order_id
       AND c.provider_result->>'transactionId'=c.provider_transaction_id
       AND c.provider_result->>'currency'='MYR' AND c.provider_result->>'channel'='RPP_DuitNowQR-Offline'
       AND CASE WHEN coalesce(c.provider_result->>'amountRm','')~'^[0-9]+([.][0-9]{1,2})?$' THEN(c.provider_result->>'amountRm')::numeric END=c.amount_rm
       AND greatest(c.provider_status_checked_at,c.provider_sale_reported_at)>=v_now-interval '5 minutes') AS deferred
   FROM candidates c
  )
  SELECT jsonb_build_object('examined',count(*)FILTER(WHERE n<=100),
   'attention',count(*)FILTER(WHERE n<=100 AND NOT coalesce(deferred,false)),
   'deferred',count(*)FILTER(WHERE n<=100 AND coalesce(deferred,false)),
   'truncatedBranches',count(*)FILTER(WHERE n=101)) INTO v_metrics FROM classified;
  INSERT INTO public.pos_fiuu_vt_stalled_pending_monitor(organization_id,observed_at,branch_codes,metrics,last_alerted_at,resolved_at)
   VALUES(v_org,v_now,v_codes,v_metrics,NULL,CASE WHEN(v_metrics->>'attention')::int=0 AND(v_metrics->>'truncatedBranches')::int=0 THEN v_now END)
   ON CONFLICT(organization_id) DO UPDATE SET observed_at=EXCLUDED.observed_at,branch_codes=EXCLUDED.branch_codes,metrics=EXCLUDED.metrics,
    resolved_at=CASE WHEN(EXCLUDED.metrics->>'attention')::int=0 AND(EXCLUDED.metrics->>'truncatedBranches')::int=0 THEN v_now ELSE NULL END;
  IF((v_metrics->>'attention')::int>0 OR(v_metrics->>'truncatedBranches')::int>0) AND(v_before.last_alerted_at IS NULL OR v_before.last_alerted_at<=v_now-interval '1 hour' OR v_before.resolved_at IS NOT NULL) THEN
   UPDATE public.pos_fiuu_vt_stalled_pending_monitor SET last_alerted_at=v_now WHERE organization_id=v_org;
   INSERT INTO public.notifications(organization_id,recipient_id,type,title,message,link,entity_type)
    SELECT p.organization_id,p.id,'PENDING_APPROVAL','Transaksi Fiuu VT lama belum selesai',
     'Transaksi kaunter masih PENDING selepas tempoh callback. Semak pesanan asal di Finance dan tablet. Ini perhatian operasi, bukan bukti gagal atau tidak dicaj. Jangan caj semula pelanggan berdasarkan timeout.',
     '/finance','fiuu_vt_stalled_pending' FROM public.profiles p WHERE p.organization_id=v_org AND p.status='ACTIVE' AND p.role IN('SUPER_ADMIN','ADMIN','FINANCE');
  END IF;
  v_examined:=v_examined+(v_metrics->>'examined')::int;v_attention:=v_attention+(v_metrics->>'attention')::int;
  v_deferred:=v_deferred+(v_metrics->>'deferred')::int;v_truncated:=v_truncated+(v_metrics->>'truncatedBranches')::int;
 END LOOP;
 RETURN jsonb_build_object('examined',v_examined,'attention',v_attention,'deferred',v_deferred,'truncatedBranches',v_truncated);
END $$;
REVOKE ALL ON FUNCTION public.inspect_pos_fiuu_vt_stalled_pending(text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inspect_pos_fiuu_vt_stalled_pending(text[]) TO service_role;

-- Retain the existing observation implementation/ACL and add only bounded counters.
DO $extend$
DECLARE target regprocedure:='public.record_pos_fiuu_vt_recovery_observation(text[],integer,jsonb)'::regprocedure;definition text;
 anchor text:=$anchor$'review_unavailable','configuration_invalid']$anchor$;
BEGIN
 definition:=pg_get_functiondef(target);
 IF md5(replace(definition,chr(13),''))<>'82888fa94f70c4b4bcf885fb25d645e7' THEN RAISE EXCEPTION 'Reviewed recovery observation definition drift'; END IF;
 IF array_length(string_to_array(definition,anchor),1)<>2 THEN RAISE EXCEPTION 'Recovery observation counter contract drift'; END IF;
 EXECUTE replace(definition,anchor,$new$'review_unavailable','configuration_invalid','stalled_examined','stalled_attention','stalled_deferred','stalled_truncated_branches']$new$);
END $extend$;

DO $verify$
DECLARE original text;current_definition text;old_anchor text:=$old$'review_unavailable','configuration_invalid']$old$;
 new_anchor text:=$new$'review_unavailable','configuration_invalid','stalled_examined','stalled_attention','stalled_deferred','stalled_truncated_branches']$new$;
BEGIN
 SELECT definition INTO STRICT original FROM omega_stalled_observation_baseline;
 SELECT pg_get_functiondef(p.oid) INTO current_definition FROM pg_proc p WHERE p.oid=to_regprocedure('public.record_pos_fiuu_vt_recovery_observation(text[],integer,jsonb)');
 IF current_definition IS DISTINCT FROM replace(original,old_anchor,new_anchor)
 OR(SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=to_regprocedure('public.record_pos_fiuu_vt_recovery_observation(text[],integer,jsonb)')) IS DISTINCT FROM(SELECT identity FROM omega_stalled_observation_baseline)
 THEN RAISE EXCEPTION 'Observation changed beyond exact numeric counter extension'; END IF;
 IF has_function_privilege('anon','public.inspect_pos_fiuu_vt_stalled_pending(text[])','EXECUTE')
 OR has_function_privilege('authenticated','public.inspect_pos_fiuu_vt_stalled_pending(text[])','EXECUTE')
 OR NOT has_function_privilege('service_role','public.inspect_pos_fiuu_vt_stalled_pending(text[])','EXECUTE')
 OR has_table_privilege('service_role','public.pos_fiuu_vt_stalled_pending_monitor','UPDATE')
 OR NOT(SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid='public.pos_fiuu_vt_stalled_pending_monitor'::regclass)
 THEN RAISE EXCEPTION 'Operational RLS/grant verification failed'; END IF;
END $verify$;
DO $register$
DECLARE source text:=replace('-- Operational attention only. Never infer a provider outcome or change a lane,
-- payment, callback, shift, transaction, receipt, inventory or historical review.
BEGIN;
SET LOCAL lock_timeout=''5s'';
SET LOCAL statement_timeout=''30s'';
CREATE TABLE public.pos_fiuu_vt_stalled_pending_monitor(
 organization_id uuid PRIMARY KEY REFERENCES public.organizations(id),
 observed_at timestamptz NOT NULL,
 branch_codes text[] NOT NULL,
 metrics jsonb NOT NULL CHECK(jsonb_typeof(metrics)=''object''),
 last_alerted_at timestamptz,
 resolved_at timestamptz
);
ALTER TABLE public.pos_fiuu_vt_stalled_pending_monitor ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_fiuu_vt_stalled_pending_monitor FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_fiuu_vt_stalled_pending_monitor FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.pos_fiuu_vt_stalled_pending_monitor TO service_role;
CREATE INDEX pos_fiuu_vt_stalled_pending_scan ON public.pos_online_payments(organization_id,branch_id,expires_at NULLS FIRST,created_at,id)
 WHERE provider=''fiuu_vt'' AND status=''PENDING'' AND fiuu_vt_review_required=false AND fiuu_vt_cashier_released_at IS NULL AND transaction_id IS NULL AND paid_at IS NULL;

CREATE FUNCTION public.inspect_pos_fiuu_vt_stalled_pending(p_branch_codes text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET timezone=''UTC'' AS $$
DECLARE v_now timestamptz:=clock_timestamp();v_org uuid;v_codes text[];v_metrics jsonb;
 v_before public.pos_fiuu_vt_stalled_pending_monitor;v_examined integer:=0;v_attention integer:=0;v_deferred integer:=0;v_truncated integer:=0;
BEGIN
 IF p_branch_codes IS NULL OR cardinality(p_branch_codes) NOT BETWEEN 1 AND 36
  OR array_position(p_branch_codes,NULL) IS NOT NULL
  OR(SELECT count(DISTINCT x) FROM unnest(p_branch_codes)x)<>cardinality(p_branch_codes)
  OR EXISTS(SELECT 1 FROM unnest(p_branch_codes)x WHERE x!~''^BR(00[1-9]|0[12][0-9]|03[0-6])$'')
  OR EXISTS(SELECT 1 FROM unnest(p_branch_codes)x LEFT JOIN public.branches b ON b.branch_code=x AND b.status=''ACTIVE'' GROUP BY x HAVING count(b.id)<>1)
 THEN RAISE EXCEPTION ''Exact active configured branch roster required''; END IF;
 -- Shared observation mutex avoids duplicate notification batches from concurrent cron calls.
 PERFORM pg_advisory_xact_lock(hashtext(''rkj_fiuu_vt_stalled_pending_monitor''));
 FOR v_org IN SELECT DISTINCT organization_id FROM public.branches WHERE branch_code=ANY(p_branch_codes) AND status=''ACTIVE'' ORDER BY organization_id LOOP
  SELECT * INTO v_before FROM public.pos_fiuu_vt_stalled_pending_monitor WHERE organization_id=v_org FOR UPDATE;
  -- A partial run must not clear another branch''s existing organizational alert.
  -- Retain and reinspect the prior active roster; never replace it with a subset.
  SELECT array_agg(b.branch_code ORDER BY b.branch_code) INTO v_codes FROM public.branches b
   WHERE b.organization_id=v_org AND b.status=''ACTIVE''
    AND(b.branch_code=ANY(p_branch_codes) OR b.branch_code=ANY(coalesce(v_before.branch_codes,ARRAY[]::text[])));
  IF cardinality(v_codes)>36 OR EXISTS(SELECT 1 FROM unnest(v_codes)x LEFT JOIN public.branches b ON b.branch_code=x AND b.status=''ACTIVE'' GROUP BY x HAVING count(b.id)<>1)
   THEN RAISE EXCEPTION ''Previously observed branch roster is ambiguous''; END IF;
  -- At most 101 candidates per branch, rather than one global oldest-first page.
  -- The extra row reports truncation; every configured branch participates.
  WITH candidates AS MATERIALIZED(
   SELECT z.*,b.branch_code,row_number()OVER(PARTITION BY b.id ORDER BY z.expires_at NULLS FIRST,z.created_at,z.id) AS n
   FROM public.branches b CROSS JOIN LATERAL(
    SELECT p.id,p.provider_result,p.provider_order_id,p.provider_transaction_id,p.amount_rm,p.provider_status_checked_at,p.provider_sale_reported_at,
      p.expires_at,p.created_at
    FROM public.pos_online_payments p WHERE p.organization_id=b.organization_id AND p.branch_id=b.id AND p.provider=''fiuu_vt''
     AND p.status=''PENDING'' AND p.fiuu_vt_review_required=false AND p.fiuu_vt_cashier_released_at IS NULL
     AND p.transaction_id IS NULL AND p.paid_at IS NULL
     AND(p.expires_at<=v_now-interval ''20 minutes'' OR(p.expires_at IS NULL AND p.created_at<=v_now-interval ''35 minutes''))
    ORDER BY p.expires_at NULLS FIRST,p.created_at,p.id LIMIT 101
   )z WHERE b.organization_id=v_org AND b.branch_code=ANY(v_codes) AND b.status=''ACTIVE''
  ), classified AS(
   SELECT c.*,EXISTS(SELECT 1 FROM public.pos_fiuu_vt_attempts a WHERE a.payment_id=c.id AND(
     a.state=''RECEIVED''
     OR(a.state IN(''PREPARED'',''LAUNCHED'') AND coalesce(a.launch_lease_expires_at,a.expires_at)>v_now)
     OR(a.processing_lease_token IS NOT NULL AND a.processing_lease_expires_at>v_now)))
     OR(c.provider_result->>''opType'' IN(''SALE'',''STATUS'') AND c.provider_result->>''status''=''00''
       AND c.provider_result->>''orderId''=c.provider_order_id
       AND c.provider_result->>''transactionId''=c.provider_transaction_id
       AND c.provider_result->>''currency''=''MYR'' AND c.provider_result->>''channel''=''RPP_DuitNowQR-Offline''
       AND CASE WHEN coalesce(c.provider_result->>''amountRm'','''')~''^[0-9]+([.][0-9]{1,2})?$'' THEN(c.provider_result->>''amountRm'')::numeric END=c.amount_rm
       AND greatest(c.provider_status_checked_at,c.provider_sale_reported_at)>=v_now-interval ''5 minutes'') AS deferred
   FROM candidates c
  )
  SELECT jsonb_build_object(''examined'',count(*)FILTER(WHERE n<=100),
   ''attention'',count(*)FILTER(WHERE n<=100 AND NOT coalesce(deferred,false)),
   ''deferred'',count(*)FILTER(WHERE n<=100 AND coalesce(deferred,false)),
   ''truncatedBranches'',count(*)FILTER(WHERE n=101)) INTO v_metrics FROM classified;
  INSERT INTO public.pos_fiuu_vt_stalled_pending_monitor(organization_id,observed_at,branch_codes,metrics,last_alerted_at,resolved_at)
   VALUES(v_org,v_now,v_codes,v_metrics,NULL,CASE WHEN(v_metrics->>''attention'')::int=0 AND(v_metrics->>''truncatedBranches'')::int=0 THEN v_now END)
   ON CONFLICT(organization_id) DO UPDATE SET observed_at=EXCLUDED.observed_at,branch_codes=EXCLUDED.branch_codes,metrics=EXCLUDED.metrics,
    resolved_at=CASE WHEN(EXCLUDED.metrics->>''attention'')::int=0 AND(EXCLUDED.metrics->>''truncatedBranches'')::int=0 THEN v_now ELSE NULL END;
  IF((v_metrics->>''attention'')::int>0 OR(v_metrics->>''truncatedBranches'')::int>0) AND(v_before.last_alerted_at IS NULL OR v_before.last_alerted_at<=v_now-interval ''1 hour'' OR v_before.resolved_at IS NOT NULL) THEN
   UPDATE public.pos_fiuu_vt_stalled_pending_monitor SET last_alerted_at=v_now WHERE organization_id=v_org;
   INSERT INTO public.notifications(organization_id,recipient_id,type,title,message,link,entity_type)
    SELECT p.organization_id,p.id,''PENDING_APPROVAL'',''Transaksi Fiuu VT lama belum selesai'',
     ''Transaksi kaunter masih PENDING selepas tempoh callback. Semak pesanan asal di Finance dan tablet. Ini perhatian operasi, bukan bukti gagal atau tidak dicaj. Jangan caj semula pelanggan berdasarkan timeout.'',
     ''/finance'',''fiuu_vt_stalled_pending'' FROM public.profiles p WHERE p.organization_id=v_org AND p.status=''ACTIVE'' AND p.role IN(''SUPER_ADMIN'',''ADMIN'',''FINANCE'');
  END IF;
  v_examined:=v_examined+(v_metrics->>''examined'')::int;v_attention:=v_attention+(v_metrics->>''attention'')::int;
  v_deferred:=v_deferred+(v_metrics->>''deferred'')::int;v_truncated:=v_truncated+(v_metrics->>''truncatedBranches'')::int;
 END LOOP;
 RETURN jsonb_build_object(''examined'',v_examined,''attention'',v_attention,''deferred'',v_deferred,''truncatedBranches'',v_truncated);
END $$;
REVOKE ALL ON FUNCTION public.inspect_pos_fiuu_vt_stalled_pending(text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inspect_pos_fiuu_vt_stalled_pending(text[]) TO service_role;

-- Retain the existing observation implementation/ACL and add only bounded counters.
DO $extend$
DECLARE target regprocedure:=''public.record_pos_fiuu_vt_recovery_observation(text[],integer,jsonb)''::regprocedure;definition text;
 anchor text:=$anchor$''review_unavailable'',''configuration_invalid'']$anchor$;
BEGIN
 definition:=pg_get_functiondef(target);
 IF md5(replace(definition,chr(13),''''))<>''82888fa94f70c4b4bcf885fb25d645e7'' THEN RAISE EXCEPTION ''Reviewed recovery observation definition drift''; END IF;
 IF array_length(string_to_array(definition,anchor),1)<>2 THEN RAISE EXCEPTION ''Recovery observation counter contract drift''; END IF;
 EXECUTE replace(definition,anchor,$new$''review_unavailable'',''configuration_invalid'',''stalled_examined'',''stalled_attention'',''stalled_deferred'',''stalled_truncated_branches'']$new$);
END $extend$;
COMMIT;
',chr(13),'');
BEGIN
 IF encode(sha256(convert_to(source,'UTF8')),'hex')<>'17c47494b74731f0cf6275002c1274a3811c9fb1324be81bb3ddcb2d515f3394' THEN RAISE EXCEPTION 'Canonical source checksum mismatch'; END IF;
 INSERT INTO supabase_migrations.schema_migrations(version,name,statements)VALUES('20261214104500','monitor_stalled_fiuu_pending',ARRAY[source]);
 IF NOT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261214104500' AND name='monitor_stalled_fiuu_pending' AND statements=ARRAY[source]
 AND encode(sha256(convert_to(statements[1],'UTF8')),'hex')='17c47494b74731f0cf6275002c1274a3811c9fb1324be81bb3ddcb2d515f3394')THEN RAISE EXCEPTION 'Exact operational source registration failed';END IF;
END $register$;
SELECT 'STALLED_PENDING_RELEASE_PASS' AS result,'20261214104500' AS version;

-- production additive CASH checkout metadata release; no financial calls.
-- Canonical migration SHA256 a26676745e63ded306716872e44b7837cc44f10ac23dfbe8a00a46c8d9bd4570
SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='30s';SET LOCAL search_path=pg_catalog,public;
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
SELECT 'POS_CASH_CHECKOUT_RELEASE_PASS' result,'20261214113000' version;

-- production exact checkout insert guard metadata release; no financial calls.
-- Canonical migration SHA256 57bb9a00dc3320d48cae17e566dfe99ef2c9476a62a08bd8dafecbdab882feb5
SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='30s';SET LOCAL search_path=pg_catalog,public;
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
SELECT 'POS_CHECKOUT_SERIALIZATION_RELEASE_PASS' result,'20261214114000' version;

-- production net-cash reporting metadata release; no financial or refresh calls.
-- Canonical migration SHA256 e93bc2421974895951ab3d63ae9eb7d81a369ade6c97d45b1fcda50d9a6817fb
SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='30s';SET LOCAL search_path=pg_catalog,public;
DO $prerequisites$
DECLARE p pg_proc%ROWTYPE;
BEGIN
 SELECT*INTO p FROM pg_proc WHERE oid=to_regprocedure('public.refresh_pos_daily_summary(uuid,uuid,date)');
 IF NOT FOUND OR md5(replace(p.prosrc,chr(13),''))<>'af0de36cf5551bd66b651adba3546e8a'
  OR pg_get_userbyid(p.proowner) IS DISTINCT FROM 'postgres' OR p.proacl::text IS DISTINCT FROM '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'
  OR p.proconfig IS DISTINCT FROM ARRAY['search_path=public, pg_temp','TimeZone=Asia/Kuala_Lumpur']::text[] THEN RAISE EXCEPTION 'Net-cash prerequisite body/owner/ACL or earlier timezone migration missing';END IF;
 IF EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261214114500')THEN RAISE EXCEPTION 'Net-cash migration already recorded';END IF;
END $prerequisites$;
-- Reporting-only forward fix. Gross cash tender remains immutable on receipts
-- and transactions. Daily cash reports cash retained after change, as existing
-- shift/management rollups already do. No historical rows are refreshed here.

SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $net_cash$
DECLARE target regprocedure;v_before pg_proc%ROWTYPE;v_after pg_proc%ROWTYPE;v_definition text;v_original_definition text;
 v_anchor constant text:='COALESCE(SUM(CASE WHEN status = ''COMPLETED'' THEN cash_amount ELSE 0 END), 0)';
 v_replacement constant text:='COALESCE(SUM(CASE WHEN status = ''COMPLETED'' AND payment_method IN (''CASH'', ''MIXED'') THEN greatest(0, least(total, cash_amount - change_amount)) ELSE 0 END), 0)';
BEGIN
 target:=to_regprocedure('public.refresh_pos_daily_summary(uuid,uuid,date)');
 IF target IS NULL THEN RAISE EXCEPTION 'Reviewed daily cash aggregator missing';END IF;
 SELECT * INTO v_before FROM pg_proc WHERE oid=target;
 v_definition:=pg_get_functiondef(target);
 -- The exact reviewed original source plus only the earlier103000 scoped
 -- timezone setting is accepted. Unknown body/config/security drift aborts.
 v_original_definition:=replace(replace(v_definition,chr(13),''),E' SET "TimeZone" TO ''Asia/Kuala_Lumpur''\n','');
 IF md5(v_original_definition)<>'a7471c1c312d2caebbfd4cbbf061006d'
  OR md5(replace(v_before.prosrc,chr(13),''))<>'af0de36cf5551bd66b651adba3546e8a'
  OR pg_get_userbyid(v_before.proowner)<>'postgres'
  OR v_before.proacl::text IS DISTINCT FROM '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'
  OR v_before.proconfig IS DISTINCT FROM ARRAY['search_path=public, pg_temp','TimeZone=Asia/Kuala_Lumpur']::text[]
  OR v_before.prosecdef OR v_before.prorettype<>'void'::regtype
  OR(length(v_before.prosrc)-length(replace(v_before.prosrc,v_anchor,'')))<>length(v_anchor) THEN
  RAISE EXCEPTION 'Reviewed daily cash body/owner/ACL/timezone/config prerequisite changed';
 END IF;
 EXECUTE replace(v_definition,v_anchor,v_replacement);
 SELECT * INTO v_after FROM pg_proc WHERE oid=target;
 IF(to_jsonb(v_before)-'prosrc') IS DISTINCT FROM(to_jsonb(v_after)-'prosrc')
  OR v_after.prosrc IS DISTINCT FROM replace(v_before.prosrc,v_anchor,v_replacement) THEN
  RAISE EXCEPTION 'Daily net cash changed more than the reviewed cash aggregation';
 END IF;
END $net_cash$;

DO $register$
DECLARE v_source text:=replace('-- Reporting-only forward fix. Gross cash tender remains immutable on receipts
-- and transactions. Daily cash reports cash retained after change, as existing
-- shift/management rollups already do. No historical rows are refreshed here.
BEGIN;
SET LOCAL lock_timeout=''5s'';
SET LOCAL statement_timeout=''30s'';
DO $net_cash$
DECLARE target regprocedure;v_before pg_proc%ROWTYPE;v_after pg_proc%ROWTYPE;v_definition text;v_original_definition text;
 v_anchor constant text:=''COALESCE(SUM(CASE WHEN status = ''''COMPLETED'''' THEN cash_amount ELSE 0 END), 0)'';
 v_replacement constant text:=''COALESCE(SUM(CASE WHEN status = ''''COMPLETED'''' AND payment_method IN (''''CASH'''', ''''MIXED'''') THEN greatest(0, least(total, cash_amount - change_amount)) ELSE 0 END), 0)'';
BEGIN
 target:=to_regprocedure(''public.refresh_pos_daily_summary(uuid,uuid,date)'');
 IF target IS NULL THEN RAISE EXCEPTION ''Reviewed daily cash aggregator missing'';END IF;
 SELECT * INTO v_before FROM pg_proc WHERE oid=target;
 v_definition:=pg_get_functiondef(target);
 -- The exact reviewed original source plus only the earlier103000 scoped
 -- timezone setting is accepted. Unknown body/config/security drift aborts.
 v_original_definition:=replace(replace(v_definition,chr(13),''''),E'' SET "TimeZone" TO ''''Asia/Kuala_Lumpur''''\n'','''');
 IF md5(v_original_definition)<>''a7471c1c312d2caebbfd4cbbf061006d''
  OR md5(replace(v_before.prosrc,chr(13),''''))<>''af0de36cf5551bd66b651adba3546e8a''
  OR pg_get_userbyid(v_before.proowner)<>''postgres''
  OR v_before.proacl::text IS DISTINCT FROM ''{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}''
  OR v_before.proconfig IS DISTINCT FROM ARRAY[''search_path=public, pg_temp'',''TimeZone=Asia/Kuala_Lumpur'']::text[]
  OR v_before.prosecdef OR v_before.prorettype<>''void''::regtype
  OR(length(v_before.prosrc)-length(replace(v_before.prosrc,v_anchor,'''')))<>length(v_anchor) THEN
  RAISE EXCEPTION ''Reviewed daily cash body/owner/ACL/timezone/config prerequisite changed'';
 END IF;
 EXECUTE replace(v_definition,v_anchor,v_replacement);
 SELECT * INTO v_after FROM pg_proc WHERE oid=target;
 IF(to_jsonb(v_before)-''prosrc'') IS DISTINCT FROM(to_jsonb(v_after)-''prosrc'')
  OR v_after.prosrc IS DISTINCT FROM replace(v_before.prosrc,v_anchor,v_replacement) THEN
  RAISE EXCEPTION ''Daily net cash changed more than the reviewed cash aggregation'';
 END IF;
END $net_cash$;
COMMIT;
',chr(13),'');
BEGIN
 IF encode(sha256(convert_to(v_source,'UTF8')),'hex')<>'e93bc2421974895951ab3d63ae9eb7d81a369ade6c97d45b1fcda50d9a6817fb' THEN RAISE EXCEPTION 'Canonical net-cash source checksum changed';END IF;
 INSERT INTO supabase_migrations.schema_migrations(version,name,statements)VALUES('20261214114500','net_pos_daily_cash_of_change',ARRAY[v_source]);
 IF NOT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261214114500' AND name='net_pos_daily_cash_of_change' AND cardinality(statements)=1 AND statements[1]=v_source AND encode(sha256(convert_to(statements[1],'UTF8')),'hex')='e93bc2421974895951ab3d63ae9eb7d81a369ade6c97d45b1fcda50d9a6817fb')THEN RAISE EXCEPTION 'Exact net-cash migration registration failed';END IF;
END $register$;
SELECT 'POS_NET_CASH_RELEASE_PASS'AS result,'20261214114500'AS exact_version;

NOTIFY pgrst, 'reload schema';
SELECT 'LIVE_PREVENTION_REHEARSAL_PASS' AS result, jsonb_agg(jsonb_build_object('version',version,'name',name,'source_sha256',encode(sha256(convert_to(statements[1],'UTF8')),'hex')) ORDER BY version) AS migrations FROM supabase_migrations.schema_migrations WHERE version IN ('20261214103000','20261214104500','20261214113000','20261214114000','20261214114500');
ROLLBACK;
