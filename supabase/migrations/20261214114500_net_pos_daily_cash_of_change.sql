-- Reporting-only forward fix. Gross cash tender remains immutable on receipts
-- and transactions. Daily cash reports cash retained after change, as existing
-- shift/management rollups already do. No historical rows are refreshed here.
BEGIN;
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
COMMIT;
