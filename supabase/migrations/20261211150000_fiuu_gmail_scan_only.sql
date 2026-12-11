-- Scan-only release: no actor (including a service worker) can post Gmail evidence.
-- Fail on unexpected existing posting-enabled rows rather than assuming this rollout is safe.
SET lock_timeout = '5s';

ALTER TABLE fiuu_gmail.controls
  ADD CONSTRAINT fiuu_gmail_scan_only_no_posting CHECK (NOT posting_enabled);

CREATE OR REPLACE FUNCTION public.fiuu_gmail_post(
  p_organization_id uuid, p_message_id text, p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT '{"status":"DISABLED"}'::jsonb;
$$;

RESET lock_timeout;
