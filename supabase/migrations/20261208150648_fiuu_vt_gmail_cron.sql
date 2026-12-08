SET lock_timeout = '5s';
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE FUNCTION fiuu_gmail.dispatch()
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  v_url text;
  v_key text;
  v_organization text;
  v_previous_id bigint;
  v_current_id bigint;
  v_error text;
BEGIN
  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'fiuu_gmail_worker_url';
  SELECT decrypted_secret INTO v_key FROM vault.decrypted_secrets WHERE name = 'fiuu_gmail_worker_key';
  SELECT decrypted_secret INTO v_organization FROM vault.decrypted_secrets WHERE name = 'fiuu_gmail_organization_id';
  IF v_url IS NULL OR v_url !~ '^https://[a-z0-9]{20}\.supabase\.co/functions/v1/fiuu-gmail$'
    OR v_key IS NULL OR v_key !~ '^[A-Za-z0-9_-]{43,128}$'
    OR v_organization IS NULL OR v_organization !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    THEN RETURN; END IF;

  SELECT scheduler_request_id INTO v_previous_id FROM fiuu_gmail.controls
    WHERE organization_id = v_organization::uuid FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF v_previous_id IS NOT NULL THEN
    SELECT CASE WHEN timed_out THEN 'WORKER_TIMEOUT' WHEN error_msg IS NOT NULL THEN 'WORKER_NETWORK_ERROR'
      WHEN status_code NOT BETWEEN 200 AND 299 THEN 'WORKER_HTTP_' || status_code END
      INTO v_error FROM net._http_response WHERE id = v_previous_id;
    IF NOT FOUND THEN v_error := 'WORKER_RESPONSE_MISSING'; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM fiuu_gmail.controls WHERE organization_id = v_organization::uuid
    AND NOT emergency_stopped AND (automation_enabled OR scan_requested) AND COALESCE(retry_after, '-infinity') <= now()) THEN
    SELECT net.http_post(url := v_url, body := '{}'::jsonb,
      headers := jsonb_build_object('content-type','application/json','x-fiuu-worker-key',v_key),
      timeout_milliseconds := 55000) INTO v_current_id;
  END IF;
  UPDATE fiuu_gmail.controls SET scheduler_heartbeat = clock_timestamp(), scheduler_request_id = v_current_id,
    scheduler_error = CASE WHEN v_previous_id IS NOT NULL THEN v_error ELSE scheduler_error END
    WHERE organization_id = v_organization::uuid;
END;
$$;
REVOKE ALL ON FUNCTION fiuu_gmail.dispatch() FROM PUBLIC, anon, authenticated, service_role;

-- Install the schedule in an inactive state. Activate after credentials and a
-- health check on the deployed Edge Function have both passed.
SELECT cron.alter_job(cron.schedule('fiuu-gmail-scan', '* * * * *', 'select fiuu_gmail.dispatch()'), active := false);
