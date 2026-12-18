SET LOCAL lock_timeout = '3s';

-- The reporting RPC serves both individual receipts and month-wide aggregates.
-- Replan for the supplied filters and allow the REST call to finish during peak load.
ALTER FUNCTION public.read_operational_report(text,date,date,uuid,uuid,uuid,uuid,uuid,text,integer,integer,text)
 SET plan_cache_mode TO force_custom_plan;
ALTER FUNCTION public.read_operational_report(text,date,date,uuid,uuid,uuid,uuid,uuid,text,integer,integer,text)
 SET statement_timeout TO '20s';

NOTIFY pgrst, 'reload schema';
