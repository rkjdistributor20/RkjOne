-- Run after 20261203110500 in a transaction on staging or a disposable database.
-- Synthetic identities have no passwords and all fixtures must be rolled back.
DO $test$
DECLARE
 v_org uuid;
 v_region uuid;
 v_new_region uuid;
 v_a uuid;
 v_b uuid;
 v_c uuid;
 v_om uuid := gen_random_uuid();
 v_am uuid := gen_random_uuid();
 v_user uuid := gen_random_uuid();
 v_staff uuid;
 v_unlinked uuid;
 v_open uuid;
 v_other_shift uuid;
 v_pay uuid;
 v_device uuid;
 v_response jsonb;
 v_key text := replace(gen_random_uuid()::text,'-','');
BEGIN
 IF has_function_privilege('authenticated','public.update_staff_branch_placement(uuid,uuid,uuid,uuid,uuid,jsonb)','EXECUTE')
  OR has_function_privilege('anon','public.update_staff_branch_placement(uuid,uuid,uuid,uuid,uuid,jsonb)','EXECUTE')
  OR NOT has_function_privilege('service_role','public.update_staff_branch_placement(uuid,uuid,uuid,uuid,uuid,jsonb)','EXECUTE') THEN
  RAISE EXCEPTION 'Incorrect placement function grants';
 END IF;
 PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
 PERFORM set_config('request.jwt.claim.role','service_role',true);
 INSERT INTO public.organizations(code,name) VALUES ('TEST-'||v_key,'Synthetic staff placement') RETURNING id INTO v_org;
 INSERT INTO public.regions(organization_id,code,name) VALUES (v_org,'UTARA','Synthetic area A') RETURNING id INTO v_region;
 INSERT INTO public.regions(organization_id,code,name) VALUES (v_org,'SELATAN','Synthetic area B') RETURNING id INTO v_new_region;
 INSERT INTO public.branches(organization_id,region_id,branch_code,branch_name)
 VALUES(v_org,v_region,'TA-'||v_key,'Synthetic source') RETURNING id INTO v_a;
 INSERT INTO public.branches(organization_id,region_id,branch_code,branch_name)
 VALUES(v_org,v_new_region,'TB-'||v_key,'Synthetic destination') RETURNING id INTO v_b;
 INSERT INTO public.branches(organization_id,region_id,branch_code,branch_name)
 VALUES(v_org,v_new_region,'TC-'||v_key,'Synthetic unscoped branch') RETURNING id INTO v_c;
 INSERT INTO auth.users(id,aud,role,email,raw_user_meta_data) VALUES
  (v_om,'authenticated','authenticated','om-'||v_key||'@example.invalid','{"full_name":"Synthetic OM"}'),
  (v_am,'authenticated','authenticated','am-'||v_key||'@example.invalid','{"full_name":"Synthetic AM"}'),
  (v_user,'authenticated','authenticated','staff-'||v_key||'@example.invalid','{"full_name":"Synthetic Staff"}');
 INSERT INTO public.profiles(id,organization_id,full_name,role,status,branch_id,region_id) VALUES
  (v_om,v_org,'Synthetic OM','OPERATION_MANAGER','ACTIVE',NULL,NULL),
  (v_am,v_org,'Synthetic AM','AREA_MANAGER','ACTIVE',NULL,NULL),
  (v_user,v_org,'Synthetic Staff','STAFF','ACTIVE',v_a,v_region)
 ON CONFLICT(id) DO UPDATE SET organization_id=EXCLUDED.organization_id, role=EXCLUDED.role,
  status=EXCLUDED.status,branch_id=EXCLUDED.branch_id,region_id=EXCLUDED.region_id;
 INSERT INTO public.profile_branch_access(profile_id,branch_id) VALUES(v_am,v_a),(v_am,v_b);
 INSERT INTO public.staff(organization_id,staff_code,full_name,branch_id,region_id,profile_id,status)
 VALUES(v_org,'TEST-1','Synthetic Staff',v_a,v_region,v_user,'ACTIVE') RETURNING id INTO v_staff;
 INSERT INTO public.staff(organization_id,staff_code,full_name,branch_id,region_id,status)
 VALUES(v_org,'TEST-2','Synthetic Unlinked Staff',v_a,v_region,'ACTIVE') RETURNING id INTO v_unlinked;

 -- Reproduce the old two-write outcome and then force the same protected-field
 -- rejection inside the new transaction. The protected trigger reads the claim.
 PERFORM set_config('request.jwt.claim.role','authenticated',true);
 UPDATE public.staff SET branch_id=v_b,region_id=v_new_region WHERE id=v_staff;
 BEGIN
  UPDATE public.profiles SET branch_id=v_b,region_id=v_new_region WHERE id=v_user;
  RAISE EXCEPTION USING ERRCODE='XX000',MESSAGE='Legacy profile update should have been rejected';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM NOT LIKE 'Authorization profile fields%' THEN RAISE; END IF;
 END;
 IF NOT EXISTS (SELECT 1 FROM public.staff WHERE id=v_staff AND branch_id=v_b)
  OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=v_user AND branch_id=v_a) THEN
  RAISE EXCEPTION 'Legacy partial write did not reproduce';
 END IF;
 UPDATE public.staff SET branch_id=v_a,region_id=v_region WHERE id=v_staff;
 BEGIN
  PERFORM public.update_staff_branch_placement(v_om,v_staff,v_a,v_user,v_b,'{}');
  RAISE EXCEPTION USING ERRCODE='XX000',MESSAGE='Forced profile update should have failed';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM NOT LIKE 'Authorization profile fields%' THEN RAISE; END IF;
 END;
 IF NOT EXISTS (SELECT 1 FROM public.staff WHERE id=v_staff AND branch_id=v_a)
  OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=v_user AND branch_id=v_a)
  OR EXISTS (SELECT 1 FROM public.audit_logs WHERE entity_id=v_staff AND action='STAFF_BRANCH_PLACEMENT_CHANGED') THEN
  RAISE EXCEPTION 'Failed atomic placement changed a branch or created an audit event';
 END IF;
 PERFORM set_config('request.jwt.claim.role','service_role',true);

 BEGIN
  PERFORM public.update_staff_branch_placement(v_am,v_staff,v_a,v_user,v_c,'{}');
  RAISE EXCEPTION 'AM transferred to a branch outside their scope';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  PERFORM public.update_staff_branch_placement(v_user,v_staff,v_a,v_user,v_b,'{}');
  RAISE EXCEPTION 'Staff authorized to transfer themselves';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  PERFORM public.update_staff_branch_placement(v_om,v_staff,v_c,v_user,v_b,'{}');
  RAISE EXCEPTION 'Stale source accepted';
 EXCEPTION WHEN serialization_failure THEN NULL;
 END;
 BEGIN
  PERFORM public.update_staff_branch_placement(v_om,v_staff,v_a,v_user,v_b,'{"profile_id":null}');
  RAISE EXCEPTION 'Unexpected field accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;
 END;

 INSERT INTO public.pos_shifts(organization_id,branch_id,shift_number,opened_by,staff_id,status)
 VALUES(v_org,v_a,'TEST-'||v_key,v_user,v_staff,'OPEN') RETURNING id INTO v_open;
 BEGIN
  PERFORM public.update_staff_branch_placement(v_om,v_staff,v_a,v_user,v_b,'{}');
  RAISE EXCEPTION 'Transferred staff with an open cashier shift';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM NOT LIKE '%serahan kaunter%' THEN RAISE; END IF;
 END;
 UPDATE public.pos_shifts SET status='CLOSED' WHERE id=v_open;
 INSERT INTO public.pos_shifts(organization_id,branch_id,shift_number,opened_by,status)
 VALUES(v_org,v_a,'TEST-OM-'||v_key,v_om,'OPEN') RETURNING id INTO v_other_shift;
 INSERT INTO public.pos_online_payments(organization_id,branch_id,shift_id,amount_rm,status,provider,sale_payload,created_by,expires_at)
 VALUES(v_org,v_a,v_other_shift,2.50,'PENDING','placement_test','{}',v_user,now()+interval '5 minutes') RETURNING id INTO v_pay;
 BEGIN
  PERFORM public.update_staff_branch_placement(v_om,v_staff,v_a,v_user,v_b,'{}');
  RAISE EXCEPTION 'Transferred staff with an active unreleased payment';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM NOT LIKE '%serahan kaunter%' THEN RAISE; END IF;
 END;
 UPDATE public.pos_online_payments SET fiuu_vt_cashier_released_at=now() WHERE id=v_pay;
 v_response := public.update_staff_branch_placement(v_om,v_staff,v_a,v_user,v_b,'{}');
 IF v_response#>>'{placement,pos_state}' IS DISTINCT FROM 'PROFILE_ALIGNED'
  OR NOT EXISTS (SELECT 1 FROM public.staff WHERE id=v_staff AND branch_id=v_b AND region_id=v_new_region)
  OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=v_user AND branch_id=v_b AND region_id=v_new_region AND role='STAFF')
  OR NOT EXISTS (SELECT 1 FROM public.pos_shifts WHERE id=v_open AND branch_id=v_a AND status='CLOSED')
  OR NOT EXISTS (SELECT 1 FROM public.pos_online_payments WHERE id=v_pay AND branch_id=v_a AND status='PENDING') THEN
  RAISE EXCEPTION 'Successful transfer did not preserve expected POS and history state';
 END IF;
 PERFORM set_config('request.jwt.claim.sub',v_user::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',v_user)::text,true);
 IF public.has_branch_access(v_b) IS DISTINCT FROM true OR public.has_branch_access(v_a) IS DISTINCT FROM false THEN
  RAISE EXCEPTION 'Current profile branch access did not move to destination only';
 END IF;
 PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
 PERFORM set_config('request.jwt.claim.sub','',true);

 -- Optional when the already-existing POS roster gate is available in this
 -- rehearsal. Access to the destination is not permission to open a shift.
 IF to_regprocedure('public.start_verified_pos_staff_shift(uuid,uuid,integer,uuid,uuid,numeric)') IS NOT NULL
  AND to_regclass('private_rkj.pos_staff_open_schedule_gates') IS NOT NULL THEN
  INSERT INTO public.pos_devices(organization_id,branch_id,device_code,device_name,status,
   enrolled_at,asset_verified_at,asset_verified_by,secret_hash,enrollment_generation)
  VALUES(v_org,v_b,'TEST-'||v_key,'Synthetic POS tablet','ACTIVE',now(),now(),v_om,'synthetic-hash',1)
  RETURNING id INTO v_device;
  INSERT INTO private_rkj.pos_staff_open_schedule_gates(branch_id) VALUES(v_b);
  BEGIN
   PERFORM public.start_verified_pos_staff_shift(v_user,v_device,1,v_b,NULL,0::numeric);
   RAISE EXCEPTION 'Transfer bypassed the published roster gate';
  EXCEPTION WHEN insufficient_privilege THEN
   IF SQLERRM NOT LIKE '%Hubungi AM cawangan%' THEN RAISE; END IF;
  END;
  IF EXISTS (SELECT 1 FROM public.pos_shifts WHERE organization_id=v_org AND branch_id=v_b) THEN
   RAISE EXCEPTION 'The unscheduled cashier should not have created a destination shift';
  END IF;
 END IF;
 v_response := public.update_staff_branch_placement(v_om,v_staff,v_b,v_user,v_b,'{}');
 IF v_response#>>'{placement,changed}' IS DISTINCT FROM 'false' OR 1<>(
  SELECT count(*) FROM public.audit_logs
  WHERE entity_id=v_staff AND action='STAFF_BRANCH_PLACEMENT_CHANGED' AND user_id=v_om
   AND old_values->>'branch_id'=v_a::text AND new_values->>'branch_id'=v_b::text
   AND (new_values->>'effective_at_myt') IS NOT NULL
 ) THEN
  RAISE EXCEPTION 'Retry produced a duplicate or incomplete audit event';
 END IF;
 BEGIN
  PERFORM public.update_staff_branch_placement(v_am,v_staff,v_b,v_user,v_c,'{}');
  RAISE EXCEPTION 'AM transfer could escape scope after a move';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 v_response := public.update_staff_branch_placement(v_am,v_unlinked,v_a,NULL,v_b,'{}');
 IF v_response#>>'{placement,pos_state}' IS DISTINCT FROM 'PROFILE_UNLINKED' THEN
  RAISE EXCEPTION 'Unlinked staff incorrectly reported as POS-aligned';
 END IF;
END;
$test$;
