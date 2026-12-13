-- Independent operational evidence; never mutate financial or lane state.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '2min';

CREATE TABLE public.pos_fiuu_vt_recovery_observation (
 worker_name text PRIMARY KEY CHECK (worker_name = 'fiuu_vt_recovery'),
 observed_at timestamptz NOT NULL,
 run_status integer NOT NULL CHECK (run_status IN (200, 503)),
 branch_codes text[] NOT NULL,
 metrics jsonb NOT NULL CHECK (jsonb_typeof(metrics) = 'object')
);
CREATE TABLE public.pos_fiuu_vt_recovery_org_monitor (
 organization_id uuid PRIMARY KEY REFERENCES public.organizations(id),
 observed_at timestamptz NOT NULL,
 unresolved_reviews integer NOT NULL CHECK (unresolved_reviews >= 0)
);
CREATE TABLE public.pos_fiuu_vt_recovery_alerts (
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 issue text NOT NULL CHECK (issue IN ('RUN_FAILED','BRANCH_COVERAGE','REVIEW_SCAN_FAILED','FINANCE_REVIEW','SCHEDULER_STALE')),
 last_alerted_at timestamptz NOT NULL,
 resolved_at timestamptz,
 PRIMARY KEY (organization_id, issue)
);

ALTER TABLE public.pos_fiuu_vt_recovery_observation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_fiuu_vt_recovery_observation FORCE ROW LEVEL SECURITY;
ALTER TABLE public.pos_fiuu_vt_recovery_org_monitor ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_fiuu_vt_recovery_org_monitor FORCE ROW LEVEL SECURITY;
ALTER TABLE public.pos_fiuu_vt_recovery_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_fiuu_vt_recovery_alerts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_fiuu_vt_recovery_observation, public.pos_fiuu_vt_recovery_org_monitor, public.pos_fiuu_vt_recovery_alerts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.pos_fiuu_vt_recovery_observation, public.pos_fiuu_vt_recovery_org_monitor, public.pos_fiuu_vt_recovery_alerts TO service_role;

-- Establish the participating tenant roster independently of valid runtime
-- configuration or a first successful worker invocation. No other tenants join.
INSERT INTO public.pos_fiuu_vt_recovery_org_monitor(organization_id,observed_at,unresolved_reviews)
SELECT organization_id,clock_timestamp(),count(*) FILTER(WHERE fiuu_vt_review_required=true)::integer
FROM public.pos_online_payments WHERE provider='fiuu_vt' GROUP BY organization_id;

CREATE FUNCTION public.notify_pos_fiuu_vt_recovery_issue(p_organization_id uuid, p_issue text, p_active boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_count integer; v_now timestamptz := clock_timestamp();
BEGIN
 IF NOT p_active THEN
  UPDATE public.pos_fiuu_vt_recovery_alerts SET resolved_at = v_now
   WHERE organization_id = p_organization_id AND issue = p_issue AND resolved_at IS NULL;
  RETURN;
 END IF;
 -- Concurrent cron/watchdog passes claim one notification batch atomically.
 INSERT INTO public.pos_fiuu_vt_recovery_alerts(organization_id, issue, last_alerted_at)
 VALUES (p_organization_id, p_issue, v_now)
 ON CONFLICT (organization_id, issue) DO UPDATE
  SET last_alerted_at = EXCLUDED.last_alerted_at, resolved_at = NULL
  WHERE pos_fiuu_vt_recovery_alerts.last_alerted_at <= v_now - interval '1 hour'
   OR pos_fiuu_vt_recovery_alerts.resolved_at IS NOT NULL;
 GET DIAGNOSTICS v_count = ROW_COUNT;
 IF v_count = 0 THEN RETURN; END IF;
 INSERT INTO public.notifications(organization_id, recipient_id, type, title, message, link, entity_type)
 SELECT p.organization_id, p.id, 'PENDING_APPROVAL', 'Semakan operasi Fiuu VT',
  CASE p_issue
   WHEN 'RUN_FAILED' THEN 'Recovery backend tidak lengkap. Admin Teknikal perlu semak log dan Finance perlu semak pesanan asal.'
   WHEN 'BRANCH_COVERAGE' THEN 'Sebahagian pemetaan cawangan recovery tidak tersedia. Admin Teknikal perlu semak liputan cawangan.'
   WHEN 'REVIEW_SCAN_FAILED' THEN 'Semakan bukti automatik tidak tersedia. Finance perlu semak senarai pesanan asal.'
   WHEN 'FINANCE_REVIEW' THEN 'Terdapat transaksi belum pasti untuk semakan Finance HQ. Padankan bukti pembayaran melalui aliran rasmi.'
   WHEN 'SCHEDULER_STALE' THEN 'Tiada pemerhatian recovery backend terkini. Admin Teknikal perlu semak scheduler.'
  END || ' Jangan caj semula pelanggan berdasarkan timeout.',
  '/finance', 'fiuu_vt_recovery'
 FROM public.profiles p
 WHERE p.organization_id = p_organization_id AND p.status = 'ACTIVE'
  AND p.role IN ('SUPER_ADMIN','ADMIN','FINANCE');
END;
$$;
REVOKE ALL ON FUNCTION public.notify_pos_fiuu_vt_recovery_issue(uuid,text,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notify_pos_fiuu_vt_recovery_issue(uuid,text,boolean) TO service_role;

CREATE FUNCTION public.record_pos_fiuu_vt_recovery_observation(p_branch_codes text[], p_run_status integer, p_metrics jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
 v_now timestamptz := clock_timestamp(); v_metrics jsonb := '{}'; v_key text;
 v_org uuid; v_reviews integer; v_coverage_bad boolean;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('rkj_fiuu_vt_recovery_monitor'));
 IF p_run_status IS NULL OR p_run_status NOT IN (200,503) OR p_branch_codes IS NULL
  OR cardinality(p_branch_codes) > 36 OR array_position(p_branch_codes,NULL) IS NOT NULL
  OR EXISTS (SELECT 1 FROM unnest(p_branch_codes) code WHERE code !~ '^BR(00[1-9]|0[12][0-9]|03[0-6])$')
  OR p_metrics IS NULL OR jsonb_typeof(p_metrics) <> 'object' OR octet_length(p_metrics::text) > 2048 THEN
  RAISE EXCEPTION 'Invalid recovery observation';
 END IF;
 -- Persist only bounded integer counters, never free text, IDs, evidence or credentials.
 FOREACH v_key IN ARRAY ARRAY['duration_ms','examined','received_examined','released_examined','rotated','quarantined','skipped_branches','review_unavailable','configuration_invalid'] LOOP
  IF p_metrics ? v_key THEN
   IF jsonb_typeof(p_metrics->v_key) <> 'number' OR (p_metrics->>v_key) !~ '^[0-9]{1,7}$'
    OR (p_metrics->>v_key)::integer > 1000000 THEN RAISE EXCEPTION 'Invalid recovery counter'; END IF;
   v_metrics := v_metrics || jsonb_build_object(v_key,(p_metrics->>v_key)::integer);
  END IF;
 END LOOP;
 INSERT INTO public.pos_fiuu_vt_recovery_observation(worker_name,observed_at,run_status,branch_codes,metrics)
 VALUES('fiuu_vt_recovery',v_now,p_run_status,p_branch_codes,v_metrics)
 ON CONFLICT(worker_name) DO UPDATE SET observed_at=EXCLUDED.observed_at,run_status=EXCLUDED.run_status,branch_codes=EXCLUDED.branch_codes,metrics=EXCLUDED.metrics;
 v_coverage_bad := cardinality(p_branch_codes)=0 OR EXISTS (
  SELECT code FROM unnest(p_branch_codes) code LEFT JOIN public.branches b ON b.branch_code=code AND b.status='ACTIVE'
  GROUP BY code HAVING count(b.id)<>1
 );
 FOR v_org IN
  SELECT b.organization_id FROM public.branches b WHERE b.branch_code=ANY(p_branch_codes)
  UNION SELECT m.organization_id FROM public.pos_fiuu_vt_recovery_org_monitor m
 LOOP
  SELECT count(*)::integer INTO v_reviews FROM public.pos_online_payments p
   WHERE p.organization_id=v_org AND p.provider='fiuu_vt' AND p.fiuu_vt_review_required=true;
  INSERT INTO public.pos_fiuu_vt_recovery_org_monitor(organization_id,observed_at,unresolved_reviews)
  VALUES(v_org,v_now,v_reviews) ON CONFLICT(organization_id) DO UPDATE SET observed_at=EXCLUDED.observed_at,unresolved_reviews=EXCLUDED.unresolved_reviews;
  PERFORM public.notify_pos_fiuu_vt_recovery_issue(v_org,'RUN_FAILED',p_run_status<>200);
  PERFORM public.notify_pos_fiuu_vt_recovery_issue(v_org,'BRANCH_COVERAGE',v_coverage_bad OR COALESCE((v_metrics->>'skipped_branches')::integer,0)>0);
  PERFORM public.notify_pos_fiuu_vt_recovery_issue(v_org,'REVIEW_SCAN_FAILED',COALESCE((v_metrics->>'review_unavailable')::integer,0)>0);
  PERFORM public.notify_pos_fiuu_vt_recovery_issue(v_org,'FINANCE_REVIEW',v_reviews>0);
  PERFORM public.notify_pos_fiuu_vt_recovery_issue(v_org,'SCHEDULER_STALE',false);
 END LOOP;
 RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.record_pos_fiuu_vt_recovery_observation(text[],integer,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_pos_fiuu_vt_recovery_observation(text[],integer,jsonb) TO service_role;

CREATE FUNCTION public.check_pos_fiuu_vt_recovery_monitor()
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid; v_stale boolean;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('rkj_fiuu_vt_recovery_monitor'));
 SELECT NOT EXISTS(SELECT 1 FROM public.pos_fiuu_vt_recovery_observation
  WHERE observed_at >= clock_timestamp()-interval '180 seconds'
   AND observed_at <= clock_timestamp()+interval '30 seconds') INTO v_stale;
 FOR v_org IN SELECT organization_id FROM public.pos_fiuu_vt_recovery_org_monitor LOOP
  PERFORM public.notify_pos_fiuu_vt_recovery_issue(v_org,'SCHEDULER_STALE',v_stale);
 END LOOP;
 RETURN NOT v_stale;
END;
$$;
REVOKE ALL ON FUNCTION public.check_pos_fiuu_vt_recovery_monitor() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_pos_fiuu_vt_recovery_monitor() TO service_role;

-- Invoked by the separate authenticated Vercel monitor cron. It detects a
-- stopped recovery job, but cannot detect an outage of the entire platform.
COMMIT;
