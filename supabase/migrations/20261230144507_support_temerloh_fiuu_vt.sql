-- Extend only the Fiuu VT branch bounds. No environment roster, rollout or merchant is enabled here.
SET LOCAL lock_timeout = '2s';

DO $migration$
DECLARE
  routine regprocedure;
  before_definition text;
  after_definition text;
  current_check text;
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'public.guard_pos_fiuu_vt_branch_payment()'::regprocedure,
    'public.guard_fiuu_vt_payment_active_device()'::regprocedure,
    'public._pos_fiuu_count_portal_proof(uuid,text)'::regprocedure,
    'public.is_pos_fiuu_vt_foreign_portal_match(uuid,uuid,text)'::regprocedure,
    'public.resolve_pos_fiuu_vt_related_foreign_failed_internal(uuid,uuid,text,text)'::regprocedure,
    'public.import_pos_fiuu_vt_review_evidence(uuid,text,text,jsonb,boolean)'::regprocedure,
    'public.record_pos_fiuu_vt_recovery_observation(text[],integer,jsonb)'::regprocedure,
    'public.inspect_pos_fiuu_vt_stalled_pending(text[])'::regprocedure,
    'public.handoff_stalled_fiuu_vt_sale(uuid[])'::regprocedure
  ] LOOP
    before_definition := pg_get_functiondef(routine);
    after_definition := replace(before_definition, '^BR(00[1-9]|0[12][0-9]|03[0-6])$', '^BR(00[1-9]|0[12][0-9]|03[0-8])$');
    after_definition := replace(after_definition, 'BR001-BR036', 'BR001-BR038');
    after_definition := replace(after_definition, 'NOT BETWEEN 1 AND 36', 'NOT BETWEEN 1 AND 38');
    after_definition := replace(after_definition, 'cardinality(p_branch_codes) > 36', 'cardinality(p_branch_codes) > 38');
    after_definition := replace(after_definition, 'cardinality(v_codes)>36', 'cardinality(v_codes)>38');
    IF after_definition = before_definition THEN
      RAISE EXCEPTION 'Unexpected Fiuu VT definition for %', routine;
    END IF;
    EXECUTE after_definition;
  END LOOP;

  SELECT pg_get_constraintdef(oid) INTO STRICT current_check
    FROM pg_constraint WHERE conrelid='public.pos_online_payments'::regclass
      AND conname='pos_online_payments_fiuu_vt_branch_payload' AND convalidated;
  IF strpos(current_check, '03[0-6]') = 0 THEN
    RAISE EXCEPTION 'Unexpected VT payment payload constraint';
  END IF;
  -- The previous validated, narrower constraint already covers all earlier rows.
  -- The new constraint checks every future write immediately. Validate separately.
  EXECUTE 'ALTER TABLE public.pos_online_payments ADD CONSTRAINT pos_online_payments_fiuu_vt_branch_payload_v2 '
    || replace(current_check, '03[0-6]', '03[0-8]') || ' NOT VALID';
  ALTER TABLE public.pos_online_payments DROP CONSTRAINT pos_online_payments_fiuu_vt_branch_payload;
  ALTER TABLE public.pos_online_payments RENAME CONSTRAINT pos_online_payments_fiuu_vt_branch_payload_v2
    TO pos_online_payments_fiuu_vt_branch_payload;
END;
$migration$;
