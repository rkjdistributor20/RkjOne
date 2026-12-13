BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Both sale processors pass the MYT business date to the existing daily
-- aggregator, whose created_at::date predicate uses the caller's timezone.
-- Scope MYT to these routines (including nested calls), then PostgreSQL restores
-- the caller's setting. Do not change global/session defaults or the aggregator's
-- contract for other callers. This migration changes no financial records.
ALTER FUNCTION public.process_pos_fiuu_vt_snapshot_sale(uuid)
  SET timezone = 'Asia/Kuala_Lumpur';
ALTER FUNCTION public.process_pos_sale_internal(
  uuid, uuid, uuid, jsonb, public.payment_method,
  numeric, numeric, numeric, text, text, text
) SET timezone = 'Asia/Kuala_Lumpur';

COMMIT;
