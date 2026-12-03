-- Staging-only PostgreSQL rehearsal. The runner inserts the exact original
-- review-lease function, production supersession DDL and proposed migration
-- at the marked positions before executing this single transaction.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '45s';

ALTER TABLE public.pos_online_payments
  ADD COLUMN IF NOT EXISTS fiuu_vt_review_required BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.pos_fiuu_vt_attempts
  ADD COLUMN IF NOT EXISTS launched_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS abandoned_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS launch_error_code TEXT,
  ADD COLUMN IF NOT EXISTS launch_lease_token UUID,
  ADD COLUMN IF NOT EXISTS launch_lease_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS launch_lease_generation INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS processing_lease_token UUID,
  ADD COLUMN IF NOT EXISTS processing_lease_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reconciliation_purpose TEXT;

-- {{SUPERSESSION_DDL}}
-- {{BASE_REVIEW_RPC}}

CREATE TEMP TABLE _br014_review_rehearsal (
  payment_id UUID, actor_id UUID, old_status_id UUID, new_status_id UUID,
  old_void_id UUID, old_snapshot JSONB, payment_snapshot JSONB, old_rpc_md5 TEXT
) ON COMMIT DROP;

DO $fixture$
DECLARE
  s public.pos_shifts%ROWTYPE;
  d public.pos_devices%ROWTYPE;
  v_branch_code TEXT;
  v_actor UUID;
  p_id UUID := gen_random_uuid();
  sale_id UUID := gen_random_uuid();
  old_id UUID := gen_random_uuid();
  void_id UUID := gen_random_uuid();
  fresh_id UUID := gen_random_uuid();
  order_id TEXT := 'RKJ_' || upper(replace(p_id::text, '-', ''));
  v_constraint TEXT;
BEGIN
  SELECT device.* INTO STRICT d FROM public.pos_devices device
    JOIN public.branches b ON (b.id,b.organization_id)=(device.branch_id,device.organization_id)
    JOIN public.organizations o ON o.id=b.organization_id
    WHERE b.branch_code ~ '^BR(00[1-9]|0[12][0-9]|03[0-6])$' AND b.status='ACTIVE' AND o.status='ACTIVE'
    ORDER BY (device.status='ACTIVE') DESC, (b.branch_code='BR001') DESC, device.created_at LIMIT 1;
  SELECT branch_code INTO STRICT v_branch_code FROM public.branches WHERE id=d.branch_id;
  SELECT id INTO STRICT v_actor FROM public.profiles WHERE organization_id=d.organization_id AND status='ACTIVE'
    ORDER BY (role::text='SUPER_ADMIN') DESC, id LIMIT 1;
  UPDATE public.pos_devices SET status='ACTIVE', asset_verified_at=now(), asset_verified_by=v_actor,
    serial_number='STAGE-STATUS-REHEARSAL', imei='990000000000011',
    metadata=coalesce(metadata,'{}'::jsonb) || '{"official_hardware_profile":"SAMSUNG_TAB_S10_LITE_5G_128"}'::jsonb
    WHERE id=d.id RETURNING * INTO d;
  SELECT * INTO s FROM public.pos_shifts WHERE organization_id=d.organization_id AND branch_id=d.branch_id AND status='OPEN'
    ORDER BY opened_at DESC LIMIT 1;
  IF NOT FOUND THEN
    INSERT INTO public.pos_shifts (organization_id,branch_id,shift_number,opened_by,status,opening_cash)
      VALUES (d.organization_id,d.branch_id,'STATUS-LEASE-STAGE-' || left(p_id::text,8),v_actor,'OPEN',0) RETURNING * INTO s;
  END IF;
  INSERT INTO public.pos_online_payments (id, organization_id, branch_id, shift_id, amount_rm,
    status, provider, sale_payload, expires_at, provider_order_id)
    VALUES (p_id, s.organization_id, s.branch_id, s.id, 10, 'PENDING', 'fiuu_vt',
      jsonb_build_object('branchId',s.branch_id,'shiftId',s.id,'qr_amount',10,'fiuu_branch_code',v_branch_code,
        'fiuu_device_id',d.id,'fiuu_device_code',d.device_code,'fiuu_enrollment_generation',d.enrollment_generation),
      now() - interval '1 hour', order_id);
  INSERT INTO public.pos_fiuu_vt_attempts (id, payment_id, provider_order_id, op_type, callback_host, state,
    expires_at, received_at, consumed_at)
    VALUES (sale_id, p_id, order_id, 'SALE', 'a-' || replace(sale_id::text,'-','') || '.fiuu-vt.rkj.one',
      'CONSUMED', now() - interval '1 hour', now() - interval '2 hours', now() - interval '2 hours'),
    (void_id, p_id, order_id, 'VOID', 'a-' || replace(void_id::text,'-','') || '.fiuu-vt.rkj.one',
      'CONSUMED', now() - interval '1 hour', now() - interval '2 hours', now() - interval '2 hours');
  INSERT INTO public.pos_fiuu_vt_attempts (id, payment_id, provider_order_id, op_type, callback_host, state,
    expires_at, expired_at, superseded_at, superseded_by_attempt_id, supersession_reason)
    VALUES (old_id, p_id, order_id, 'STATUS', 'a-' || replace(old_id::text,'-','') || '.fiuu-vt.rkj.one',
      'EXPIRED', now() - interval '1 hour', now() - interval '1 hour', now() - interval '1 hour', void_id, 'VOID_REQUESTED');
  SET CONSTRAINTS ALL IMMEDIATE;

  BEGIN
    PERFORM public.claim_pos_fiuu_vt_review_status_lease(p_id, fresh_id,
      'a-' || replace(fresh_id::text,'-','') || '.fiuu-vt.rkj.one', gen_random_uuid(), v_actor);
    RAISE EXCEPTION 'Baseline did not reproduce the rejected STATUS renewal';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint IS DISTINCT FROM 'pos_fiuu_vt_attempts_supersession_check' THEN RAISE; END IF;
  END;
  INSERT INTO _br014_review_rehearsal
    SELECT p_id,v_actor,old_id,fresh_id,void_id,
      (SELECT to_jsonb(a) FROM public.pos_fiuu_vt_attempts a WHERE a.id=old_id),
      (SELECT to_jsonb(p) FROM public.pos_online_payments p WHERE p.id=p_id),
      md5(pg_get_functiondef('public.claim_pos_fiuu_vt_review_status_lease(uuid,uuid,text,uuid,uuid)'::regprocedure));
END;
$fixture$;

-- {{PATCH_MIGRATION}}

DO $test$
DECLARE
  f _br014_review_rehearsal%ROWTYPE;
  r JSONB;
  retry_id UUID := gen_random_uuid();
BEGIN
  SELECT * INTO STRICT f FROM _br014_review_rehearsal;
  r := public.claim_pos_fiuu_vt_review_status_lease(f.payment_id, f.new_status_id,
    'a-' || replace(f.new_status_id::text,'-','') || '.fiuu-vt.rkj.one', gen_random_uuid(), f.actor_id);
  IF r->>'outcome' IS DISTINCT FROM 'LAUNCH' OR r#>>'{attempt,id}' IS DISTINCT FROM f.new_status_id::text
    OR r#>>'{attempt,op_type}' IS DISTINCT FROM 'STATUS' OR r->>'reused' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Expected a fresh STATUS lease: %', r;
  END IF;
  r := public.claim_pos_fiuu_vt_review_status_lease(f.payment_id, retry_id,
    'a-' || replace(retry_id::text,'-','') || '.fiuu-vt.rkj.one', gen_random_uuid(), f.actor_id);
  IF r->>'outcome' IS DISTINCT FROM 'ACTIVE' OR r#>>'{active_operation,id}' IS DISTINCT FROM f.new_status_id::text THEN
    RAISE EXCEPTION 'Duplicate request did not respect the existing STATUS lease: %', r;
  END IF;
  IF (SELECT to_jsonb(a) FROM public.pos_fiuu_vt_attempts a WHERE a.id=f.old_status_id) IS DISTINCT FROM f.old_snapshot
    OR (SELECT to_jsonb(p) FROM public.pos_online_payments p WHERE p.id=f.payment_id) IS DISTINCT FROM f.payment_snapshot
    OR (SELECT count(*) FROM public.pos_fiuu_vt_attempts WHERE payment_id=f.payment_id) <> 4
    OR (SELECT count(*) FROM public.pos_fiuu_vt_attempts WHERE payment_id=f.payment_id AND op_type IN ('SALE','VOID')) <> 2 THEN
    RAISE EXCEPTION 'Original evidence or sale/VOID history changed';
  END IF;
END;
$test$;

SELECT 'passed: baseline constraint reproduced; fresh read-only STATUS; duplicate blocked; history and payment unchanged' AS rehearsal,
 old_rpc_md5, md5(pg_get_functiondef('public.claim_pos_fiuu_vt_review_status_lease(uuid,uuid,text,uuid,uuid)'::regprocedure)) AS patched_rpc_md5
FROM _br014_review_rehearsal;
ROLLBACK;
