-- Staging only. Run inside a transaction and roll back all synthetic fixtures.
CREATE FUNCTION public.fixture_reject_display_name_20261203()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
 IF OLD.id::text=current_setting('rkj.fixture.reject_display_name',true)
    AND NEW.full_name IS DISTINCT FROM OLD.full_name THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='synthetic profile write rejected';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER fixture_reject_display_name_20261203 BEFORE UPDATE OF full_name ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.fixture_reject_display_name_20261203();

DO $name_test$
DECLARE
 o uuid;
 r uuid;
 b uuid;
 actor uuid := gen_random_uuid();
 am uuid := gen_random_uuid();
 owner_id uuid := gen_random_uuid();
 staff_id_test uuid;
 sh uuid;
 member_test uuid;
 k text := replace(gen_random_uuid()::text,'-','');
 outcome jsonb;
 candidate text := 'Synthetic Current Name';
 old_name text := 'Synthetic Original Name';
BEGIN
 IF has_function_privilege('authenticated','public.update_staff_verified_display_name(uuid,uuid,uuid,uuid,text,text,boolean,jsonb)','EXECUTE')
  OR has_function_privilege('anon','public.update_staff_verified_display_name(uuid,uuid,uuid,uuid,text,text,boolean,jsonb)','EXECUTE')
  OR NOT has_function_privilege('service_role','public.update_staff_verified_display_name(uuid,uuid,uuid,uuid,text,text,boolean,jsonb)','EXECUTE') THEN
  RAISE EXCEPTION 'Unexpected name correction execution grants';
 END IF;
 PERFORM set_config('request.jwt.claim.role','service_role',true);
 PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
 INSERT INTO public.organizations(code,name) VALUES('NAME-TEST-'||k,'Synthetic name correction') RETURNING id INTO o;
 INSERT INTO public.regions(organization_id,code,name) VALUES(o,'UTARA','Synthetic region') RETURNING id INTO r;
 INSERT INTO public.branches(organization_id,region_id,branch_code,branch_name)
 VALUES(o,r,'TN-'||k,'Synthetic POS branch') RETURNING id INTO b;
 INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_user_meta_data) VALUES
 (actor,'authenticated','authenticated','hq-'||k||'@example.invalid',now(),'{"full_name":"Synthetic HQ"}'),
 (am,'authenticated','authenticated','am-'||k||'@example.invalid',now(),'{"full_name":"Synthetic AM"}'),
 (owner_id,'authenticated','authenticated','staff-'||k||'@example.invalid',now(),jsonb_build_object('full_name',old_name));
 INSERT INTO public.profiles(id,organization_id,full_name,email,role,status,branch_id,region_id) VALUES
 (actor,o,'Synthetic HQ','hq-'||k||'@example.invalid','SUPER_ADMIN','ACTIVE',NULL,NULL),
 (am,o,'Synthetic AM','am-'||k||'@example.invalid','AREA_MANAGER','ACTIVE',NULL,NULL),
 (owner_id,o,old_name,'staff-'||k||'@example.invalid','STAFF','ACTIVE',b,r)
 ON CONFLICT(id) DO UPDATE SET organization_id=EXCLUDED.organization_id, full_name=EXCLUDED.full_name,email=EXCLUDED.email,
  role=EXCLUDED.role,status=EXCLUDED.status,branch_id=EXCLUDED.branch_id,region_id=EXCLUDED.region_id;
 INSERT INTO public.staff(organization_id,staff_code,full_name,branch_id,region_id,profile_id,status)
 VALUES(o,'SYNTHETIC-1',old_name,b,r,owner_id,'ACTIVE') RETURNING id INTO staff_id_test;
 INSERT INTO public.pos_shifts(organization_id,branch_id,shift_number,opened_by,staff_id,status)
 VALUES(o,b,'TEST-NAME-'||k,actor,staff_id_test,'CLOSED') RETURNING id INTO sh;
 INSERT INTO public.pos_shift_staff_members(organization_id,branch_id,shift_id,profile_id,staff_id,full_name,status)
 VALUES(o,b,sh,owner_id,staff_id_test,old_name,'ENDED') RETURNING id INTO member_test;

 -- Model the old API's split writes: a name-only profile failure leaves HR
 -- updated and the exact same account's displayed name stale.
 PERFORM set_config('rkj.fixture.reject_display_name',owner_id::text,true);
 UPDATE public.staff SET full_name=candidate WHERE id=staff_id_test;
 BEGIN
  UPDATE public.profiles SET full_name=candidate WHERE id=owner_id;
  RAISE EXCEPTION 'Legacy profile failure did not reproduce';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM IS DISTINCT FROM 'synthetic profile write rejected' THEN RAISE; END IF;
 END;
 IF NOT EXISTS(SELECT 1 FROM public.staff WHERE id=staff_id_test AND full_name=candidate)
    OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=owner_id AND full_name=old_name) THEN
  RAISE EXCEPTION 'Missing legacy staff/profile discrepancy';
 END IF;
 UPDATE public.staff SET full_name=old_name WHERE id=staff_id_test;

 BEGIN
  PERFORM public.update_staff_verified_display_name(actor,staff_id_test,b,owner_id,old_name,candidate,true,'{}');
  RAISE EXCEPTION 'Expected profile write rejection in the new transaction';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM IS DISTINCT FROM 'synthetic profile write rejected' THEN RAISE; END IF;
 END;
 IF NOT EXISTS(SELECT 1 FROM public.staff WHERE id=staff_id_test AND full_name=old_name)
    OR EXISTS(SELECT 1 FROM public.audit_logs WHERE entity_id=staff_id_test AND action='STAFF_VERIFIED_DISPLAY_NAME_UPDATED') THEN
  RAISE EXCEPTION 'Profile failure left staff or audit changes behind';
 END IF;
 PERFORM set_config('rkj.fixture.reject_display_name','',true);

 BEGIN
  PERFORM public.update_staff_verified_display_name(actor,staff_id_test,b,owner_id,old_name,'Synthetic Replacement',false,'{}');
  RAISE EXCEPTION 'Replacement was accepted as a name correction';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM NOT LIKE '%staf pengganti%' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM public.update_staff_verified_display_name(am,staff_id_test,b,owner_id,old_name,candidate,true,'{}');
  RAISE EXCEPTION 'Out-of-scope AM was allowed to rename a staff';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 INSERT INTO public.profile_branch_access(profile_id,branch_id) VALUES(am,b);

 outcome := public.update_staff_verified_display_name(am,staff_id_test,b,owner_id,old_name,candidate,true,'{"remarks":"synthetic updated remarks"}');
 IF outcome#>>'{name_correction,linked_profile_synced}' IS DISTINCT FROM 'true'
  OR NOT EXISTS(SELECT 1 FROM public.staff WHERE id=staff_id_test AND full_name=candidate AND profile_id=owner_id AND branch_id=b)
  OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=owner_id AND full_name=candidate AND branch_id=b AND role='STAFF')
  OR NOT EXISTS(SELECT 1 FROM public.pos_shift_staff_members WHERE id=member_test AND full_name=old_name AND profile_id=owner_id AND staff_id=staff_id_test)
  OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=owner_id AND raw_user_meta_data->>'full_name'=old_name
    AND email='staff-'||k||'@example.invalid') THEN
  RAISE EXCEPTION 'Did not preserve identity/access/history while synchronizing the current name';
 END IF;
 outcome := public.update_staff_verified_display_name(am,staff_id_test,b,owner_id,candidate,candidate,true,'{}');
 IF outcome#>>'{name_correction,changed}' IS DISTINCT FROM 'false' OR 1<>(
  SELECT count(*) FROM public.audit_logs
  WHERE entity_id=staff_id_test AND action='STAFF_VERIFIED_DISPLAY_NAME_UPDATED' AND user_id=am
   AND old_values->>'profile_name'=old_name AND new_values->>'profile_name'=candidate
 ) THEN RAISE EXCEPTION 'Unexpected audit or duplicate save'; END IF;

 UPDATE public.profiles SET full_name='Synthetic Historical Alias' WHERE id=owner_id;
 BEGIN
  PERFORM public.update_staff_verified_display_name(am,staff_id_test,b,owner_id,candidate,candidate,true,'{}');
  RAISE EXCEPTION 'AM resolved an existing identity conflict without HQ';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM NOT LIKE '%HQ mesti mengesahkan%' THEN RAISE; END IF;
 END;
 outcome := public.update_staff_verified_display_name(actor,staff_id_test,b,owner_id,candidate,candidate,true,'{}');
 IF outcome#>>'{name_correction,changed}' IS DISTINCT FROM 'true' THEN
  RAISE EXCEPTION 'Verified HQ same-person reconciliation failed';
 END IF;
 PERFORM set_config('rkj.fixture.actor',actor::text,true);
 PERFORM set_config('rkj.fixture.staff',staff_id_test::text,true);
 PERFORM set_config('rkj.fixture.owner',owner_id::text,true);
 PERFORM set_config('rkj.fixture.branch',b::text,true);
END;
$name_test$;

SET LOCAL ROLE service_role;
SELECT public.update_staff_verified_display_name(
 current_setting('rkj.fixture.actor')::uuid,current_setting('rkj.fixture.staff')::uuid,
 current_setting('rkj.fixture.branch')::uuid,current_setting('rkj.fixture.owner')::uuid,
 'Synthetic Current Name','Synthetic Current Name',true,'{}'
)#>>'{name_correction,linked_profile_synced}' AS service_role_profile_check;
RESET ROLE;
