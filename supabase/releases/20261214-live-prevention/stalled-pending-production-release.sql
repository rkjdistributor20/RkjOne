-- Exact production stalled-pending operational DDL release.
-- No provider, lane, payment, attempt, sale, receipt, stock or shift writes.
BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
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
COMMIT;
