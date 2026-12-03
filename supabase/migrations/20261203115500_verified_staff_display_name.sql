-- A correction belongs to the same person and never reassigns an account.
-- Existing placement guards remain unchanged; combined HR detail fields reuse
-- them in the same transaction, and name correction cannot move access.
CREATE FUNCTION public.update_staff_verified_display_name(
 p_actor_id uuid,
 p_staff_id uuid,
 p_expected_branch_id uuid,
 p_expected_profile_id uuid,
 p_expected_name text,
 p_name text,
 p_same_person_confirmed boolean,
 p_other_changes jsonb
) RETURNS jsonb
-- The service role cannot read auth.users directly. This narrow routine can
-- verify the existing login, without exporting Auth data or editing it.
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog,public
AS $$
DECLARE
 v_actor public.profiles%ROWTYPE;
 v_profile public.profiles%ROWTYPE;
 v_staff public.staff%ROWTYPE;
 v_after public.staff%ROWTYPE;
 v_old_display text;
 v_name text := btrim(p_name);
 v_changed boolean;
BEGIN
 IF p_same_person_confirmed IS DISTINCT FROM true THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Sahkan orang yang sama. Untuk staf pengganti, daftar rekod dan akaun individu baharu melalui HQ.';
 END IF;
 IF v_name IS NULL OR char_length(v_name) NOT BETWEEN 2 AND 160 OR v_name ~ '[[:cntrl:]]'
   OR jsonb_typeof(p_other_changes) IS DISTINCT FROM 'object' OR p_other_changes ? 'full_name' THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Butiran pembetulan nama tidak sah.';
 END IF;

 SELECT * INTO v_actor FROM public.profiles
 WHERE id=p_actor_id AND status='ACTIVE'
 AND role IN ('SUPER_ADMIN','ADMIN','HR','OPERATION_MANAGER','AREA_MANAGER') FOR SHARE;
 IF NOT FOUND THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Anda tidak dibenarkan membetulkan nama staf.';
 END IF;
 -- Same lock order as staff placement and POS self-start.
 IF p_expected_profile_id IS NOT NULL THEN
  SELECT * INTO v_profile FROM public.profiles
  WHERE id=p_expected_profile_id AND organization_id=v_actor.organization_id FOR UPDATE;
  IF NOT FOUND THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Pautan akaun staf perlu disahkan oleh HQ.';
  END IF;
 END IF;

 SELECT * INTO v_staff FROM public.staff
 WHERE id=p_staff_id AND organization_id=v_actor.organization_id FOR UPDATE;
 IF NOT FOUND THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Rekod staf di luar skop anda.';
 END IF;
 IF v_staff.branch_id IS DISTINCT FROM p_expected_branch_id
  OR v_staff.profile_id IS DISTINCT FROM p_expected_profile_id
  OR v_staff.full_name IS DISTINCT FROM p_expected_name THEN
  RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Rekod staf telah berubah. Muat semula sebelum membetulkan nama.';
 END IF;
 IF v_staff.branch_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM public.branches WHERE id=v_staff.branch_id AND organization_id=v_actor.organization_id
 ) THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Cawangan staf di luar organisasi anda.';
 END IF;
 IF v_actor.role='AREA_MANAGER' THEN
  PERFORM 1 FROM public.profile_branch_access WHERE profile_id=v_actor.id AND branch_id=v_staff.branch_id FOR SHARE;
  IF NOT FOUND OR (v_profile.id IS NOT NULL AND v_profile.role IS DISTINCT FROM 'STAFF') THEN
   RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Staf di luar skop pengurusan AM.';
  END IF;
 END IF;

 IF v_profile.id IS NOT NULL THEN
  v_old_display := v_profile.full_name;
  IF v_profile.branch_id IS DISTINCT FROM v_staff.branch_id OR EXISTS(
   SELECT 1 FROM public.staff x WHERE x.organization_id=v_actor.organization_id
   AND x.profile_id=v_profile.id AND x.id<>v_staff.id AND x.status='ACTIVE'
  ) OR NOT EXISTS(
   SELECT 1 FROM auth.users u WHERE u.id=v_profile.id AND u.deleted_at IS NULL
   AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp())
   AND nullif(btrim(u.email),'') IS NOT NULL AND lower(btrim(u.email))=lower(btrim(v_profile.email))
  ) THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Identiti atau penempatan akaun POS tidak sepadan. Rujuk HQ; tiada rekod diubah.';
  END IF;
  IF regexp_replace(lower(v_old_display),'[^[:alnum:]]','','g') IS DISTINCT FROM
     regexp_replace(lower(v_staff.full_name),'[^[:alnum:]]','','g')
     AND v_actor.role NOT IN('SUPER_ADMIN','ADMIN','HR') THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Nama HR dan profil POS sudah berbeza. HQ mesti mengesahkan pemilik akaun dahulu.';
  END IF;
 END IF;

 -- Do not pass full_name through the generic placement editor. Applying any
 -- other fields is optional; if they would alter placement/access, roll back.
 IF p_other_changes <> '{}'::jsonb THEN
  PERFORM public.update_staff_branch_placement(v_actor.id,v_staff.id,v_staff.branch_id,v_staff.profile_id,v_staff.branch_id,p_other_changes);
  SELECT * INTO STRICT v_after FROM public.staff WHERE id=v_staff.id AND organization_id=v_actor.organization_id;
  IF (v_after.branch_id,v_after.region_id,v_after.profile_id,v_after.legal_entity_id,v_after.status,v_after.on_hold)
      IS DISTINCT FROM (v_staff.branch_id,v_staff.region_id,v_staff.profile_id,v_staff.legal_entity_id,v_staff.status,v_staff.on_hold)
   OR (v_profile.id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=v_profile.id
     AND (p.branch_id,p.region_id,p.legal_entity_id,p.role,p.status) IS NOT DISTINCT FROM
         (v_profile.branch_id,v_profile.region_id,v_profile.legal_entity_id,v_profile.role,v_profile.status))) THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Simpan perubahan akses atau penempatan secara berasingan daripada pembetulan nama.';
  END IF;
 ELSE
  v_after := v_staff;
 END IF;

 v_changed := v_staff.full_name IS DISTINCT FROM v_name
   OR (v_profile.id IS NOT NULL AND v_old_display IS DISTINCT FROM v_name);
 IF v_staff.full_name IS DISTINCT FROM v_name THEN
  UPDATE public.staff SET full_name=v_name WHERE id=v_staff.id AND organization_id=v_actor.organization_id
   RETURNING * INTO v_after;
  IF NOT FOUND OR v_after.full_name IS DISTINCT FROM v_name THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Nama staf tidak dapat disimpan; perubahan dibatalkan.';
  END IF;
 END IF;
 IF v_profile.id IS NOT NULL AND v_old_display IS DISTINCT FROM v_name THEN
  UPDATE public.profiles SET full_name=v_name WHERE id=v_profile.id AND organization_id=v_actor.organization_id
   RETURNING full_name INTO v_old_display;
  IF NOT FOUND OR v_old_display IS DISTINCT FROM v_name THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Nama profil POS tidak dapat disimpan; perubahan dibatalkan.';
  END IF;
 END IF;
 IF v_changed THEN
  INSERT INTO public.audit_logs(organization_id,user_id,action,entity_type,entity_id,old_values,new_values)
  VALUES(v_actor.organization_id,v_actor.id,'STAFF_VERIFIED_DISPLAY_NAME_UPDATED','staff',v_staff.id,
   jsonb_build_object('staff_name',v_staff.full_name,'profile_name',v_profile.full_name),
   jsonb_build_object('staff_name',v_name,'profile_name',CASE WHEN v_profile.id IS NOT NULL THEN v_name ELSE NULL END,
    'staff_code',v_staff.staff_code,'profile_id',v_profile.id,'branch_id',v_staff.branch_id,'same_person_confirmed',true));
 END IF;
 RETURN jsonb_build_object(
  'staff',jsonb_build_object('id',v_after.id,'staff_code',v_after.staff_code,'full_name',v_after.full_name,
   'status',v_after.status,'branch_id',v_after.branch_id,'worker_type',v_after.worker_type,'weekly_amount',v_after.weekly_amount,
   'monthly_amount',v_after.monthly_amount,'shift_hours',v_after.shift_hours,'shifts_per_week',v_after.shifts_per_week,'profile_id',v_after.profile_id),
  'name_correction',jsonb_build_object('changed',v_changed,'linked_profile_synced',v_profile.id IS NOT NULL));
END;
$$;

REVOKE ALL ON FUNCTION public.update_staff_verified_display_name(uuid,uuid,uuid,uuid,text,text,boolean,jsonb)
FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.update_staff_verified_display_name(uuid,uuid,uuid,uuid,text,text,boolean,jsonb)
TO service_role;
