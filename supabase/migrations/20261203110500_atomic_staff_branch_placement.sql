-- A branch transfer must change the HR assignment and the linked POS identity
-- in one transaction. The server calls this with its cookie-free service client.
CREATE OR REPLACE FUNCTION public.update_staff_branch_placement(
 p_actor_id uuid,
 p_staff_id uuid,
 p_expected_branch_id uuid,
 p_expected_profile_id uuid,
 p_destination_branch_id uuid,
 p_changes jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
 v_actor public.profiles%ROWTYPE;
 v_profile public.profiles%ROWTYPE;
 v_staff public.staff%ROWTYPE;
 v_next public.staff%ROWTYPE;
 v_pos_state text;
 v_transfer boolean;
 v_effective_at timestamptz;
BEGIN
 IF jsonb_typeof(p_changes) IS DISTINCT FROM 'object' OR EXISTS (
  SELECT 1 FROM jsonb_object_keys(p_changes) AS k(key)
  WHERE k.key NOT IN ('full_name','status','remarks','on_hold','bank_name',
   'account_number','account_holder','legal_entity_id','worker_type',
   'weekly_amount','monthly_amount','shift_hours','shifts_per_week')
 ) THEN
  RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Butiran pindahan staf tidak sah.';
 END IF;

 SELECT * INTO v_actor FROM public.profiles
 WHERE id=p_actor_id AND status='ACTIVE'
   AND role IN ('SUPER_ADMIN','ADMIN','HR','OPERATION_MANAGER','AREA_MANAGER') FOR SHARE;
 IF NOT FOUND THEN
  RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Anda tidak dibenarkan memindahkan staf.';
 END IF;

 -- Use the same profile-before-staff lock order as verified POS shift start.
 IF p_expected_profile_id IS NOT NULL THEN
  SELECT * INTO v_profile FROM public.profiles
  WHERE id=p_expected_profile_id AND organization_id=v_actor.organization_id FOR UPDATE;
  IF NOT FOUND THEN
   RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Profil log masuk staf perlu disahkan oleh HQ.';
  END IF;
 END IF;

 SELECT * INTO v_staff FROM public.staff
 WHERE id=p_staff_id AND organization_id=v_actor.organization_id FOR UPDATE;
 IF NOT FOUND THEN
  RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Rekod staf di luar skop anda.';
 END IF;
 IF v_staff.branch_id IS DISTINCT FROM p_expected_branch_id
   OR v_staff.profile_id IS DISTINCT FROM p_expected_profile_id THEN
  RAISE EXCEPTION USING ERRCODE='40001', MESSAGE='Penempatan staf telah berubah. Muat semula rekod dahulu.';
 END IF;
 v_transfer := v_staff.branch_id IS DISTINCT FROM p_destination_branch_id;

 IF v_staff.branch_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM public.branches WHERE id=v_staff.branch_id AND organization_id=v_actor.organization_id
 ) THEN
  RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Cawangan asal di luar organisasi anda.';
 END IF;

 IF v_actor.role='AREA_MANAGER' THEN
  IF v_staff.branch_id IS NULL OR p_destination_branch_id IS NULL THEN
   RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Cawangan asal dan destinasi mesti dalam skop AM.';
  END IF;
  PERFORM 1 FROM public.profile_branch_access
  WHERE profile_id=v_actor.id AND branch_id=v_staff.branch_id FOR SHARE;
  IF NOT FOUND THEN
   RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Cawangan asal di luar skop AM.';
  END IF;
  PERFORM 1 FROM public.profile_branch_access
  WHERE profile_id=v_actor.id AND branch_id=p_destination_branch_id FOR SHARE;
  IF NOT FOUND THEN
   RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Cawangan destinasi di luar skop AM.';
  END IF;
 END IF;

 v_next := jsonb_populate_record(v_staff,p_changes);
 v_next.branch_id := p_destination_branch_id;
 v_next.region_id := NULL;
 IF p_destination_branch_id IS NOT NULL THEN
  SELECT region_id INTO v_next.region_id FROM public.branches
  WHERE id=p_destination_branch_id AND organization_id=v_actor.organization_id
    AND (status='ACTIVE' OR NOT v_transfer) FOR SHARE;
  IF NOT FOUND THEN
   RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Cawangan destinasi tidak aktif atau di luar organisasi anda.';
  END IF;
 END IF;
 IF p_changes ? 'legal_entity_id' AND v_next.legal_entity_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM public.legal_entities WHERE id=v_next.legal_entity_id AND organization_id=v_actor.organization_id
 ) THEN
  RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Syarikat majikan di luar organisasi anda.';
 END IF;

 IF v_staff.profile_id IS NOT NULL THEN
  IF (v_transfer OR v_profile.role='STAFF') AND (
   v_profile.branch_id IS DISTINCT FROM v_staff.branch_id OR EXISTS (
    SELECT 1 FROM public.staff other
    WHERE other.organization_id=v_actor.organization_id AND other.id<>v_staff.id
      AND other.profile_id=v_staff.profile_id AND other.status='ACTIVE'
   )
  ) THEN
   RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Penempatan HR dan profil log masuk perlu disahkan oleh HQ sebelum disimpan.';
  END IF;
  IF (v_transfer OR v_actor.role='AREA_MANAGER') AND v_profile.role IS DISTINCT FROM 'STAFF' THEN
   RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Profil bukan STAFF mesti diurus melalui laluan penempatan HQ.';
  END IF;
 END IF;

 IF v_transfer AND (
  EXISTS (
   SELECT 1 FROM public.pos_shifts sh
   WHERE sh.organization_id=v_actor.organization_id AND sh.status='OPEN'
     AND sh.branch_id IS DISTINCT FROM p_destination_branch_id
     AND (
      EXISTS (SELECT 1 FROM public.pos_shift_staff_members m
        WHERE m.organization_id=sh.organization_id AND m.branch_id=sh.branch_id AND m.shift_id=sh.id
          AND m.status='ACTIVE' AND (m.staff_id=v_staff.id OR m.profile_id=v_staff.profile_id))
      OR ((sh.staff_id=v_staff.id OR sh.opened_by=v_staff.profile_id) AND NOT EXISTS (
        SELECT 1 FROM public.pos_shift_staff_members m
        WHERE m.organization_id=sh.organization_id AND m.branch_id=sh.branch_id AND m.shift_id=sh.id
          AND (m.staff_id=v_staff.id OR m.profile_id=v_staff.profile_id)))
     )
  ) OR EXISTS (
   SELECT 1 FROM public.pos_online_payments p
   WHERE p.organization_id=v_actor.organization_id AND p.created_by=v_staff.profile_id
     AND p.branch_id IS DISTINCT FROM p_destination_branch_id AND p.status='PENDING'
     AND p.fiuu_vt_cashier_released_at IS NULL AND (p.expires_at IS NULL OR p.expires_at>statement_timestamp())
  )
 ) THEN
  RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Staf masih bertugas atau mengendalikan bayaran. Selesaikan serahan kaunter dahulu.';
 END IF;

 IF v_next IS DISTINCT FROM v_staff THEN
  UPDATE public.staff SET
   branch_id=v_next.branch_id, region_id=v_next.region_id, full_name=v_next.full_name,
   status=v_next.status, remarks=v_next.remarks, on_hold=v_next.on_hold, bank_name=v_next.bank_name,
   account_number=v_next.account_number, account_holder=v_next.account_holder,
   legal_entity_id=v_next.legal_entity_id, worker_type=v_next.worker_type,
   weekly_amount=v_next.weekly_amount, monthly_amount=v_next.monthly_amount,
   shift_hours=v_next.shift_hours, shifts_per_week=v_next.shifts_per_week
  WHERE id=v_staff.id AND organization_id=v_actor.organization_id
  RETURNING * INTO v_next;
  IF NOT FOUND OR v_next.branch_id IS DISTINCT FROM p_destination_branch_id THEN
   RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Penempatan rekod HR tidak dapat dikemas kini.';
  END IF;
 END IF;

 IF v_staff.profile_id IS NOT NULL AND (
  (v_profile.role='STAFF' AND (v_transfer OR v_profile.region_id IS DISTINCT FROM v_next.region_id))
  OR (p_changes ? 'full_name' AND v_next.full_name IS DISTINCT FROM v_staff.full_name)
  OR (p_changes ? 'legal_entity_id' AND v_next.legal_entity_id IS DISTINCT FROM v_staff.legal_entity_id)
 ) THEN
  UPDATE public.profiles SET
   branch_id=CASE WHEN v_profile.role='STAFF' THEN v_next.branch_id ELSE branch_id END,
   region_id=CASE WHEN v_profile.role='STAFF' THEN v_next.region_id ELSE region_id END,
   full_name=CASE WHEN v_next.full_name IS DISTINCT FROM v_staff.full_name THEN v_next.full_name ELSE full_name END,
   legal_entity_id=CASE WHEN v_next.legal_entity_id IS DISTINCT FROM v_staff.legal_entity_id THEN v_next.legal_entity_id ELSE legal_entity_id END
  WHERE id=v_staff.profile_id AND organization_id=v_actor.organization_id
  RETURNING * INTO v_profile;
  IF NOT FOUND OR (v_profile.role='STAFF' AND v_profile.branch_id IS DISTINCT FROM p_destination_branch_id) THEN
   RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Penempatan profil POS tidak dapat dikemas kini; pindahan tidak disimpan.';
  END IF;
 END IF;

 v_pos_state := CASE
  WHEN v_staff.profile_id IS NULL THEN 'PROFILE_UNLINKED'
  WHEN v_next.branch_id IS NULL OR v_next.status IS DISTINCT FROM 'ACTIVE' OR v_next.on_hold IS TRUE
   OR v_profile.role IS DISTINCT FROM 'STAFF' OR v_profile.status IS DISTINCT FROM 'ACTIVE' THEN 'POS_NOT_ACTIVE'
  ELSE 'PROFILE_ALIGNED'
 END;
 IF v_transfer THEN
  v_effective_at := clock_timestamp();
  INSERT INTO public.audit_logs (organization_id,user_id,action,entity_type,entity_id,old_values,new_values)
  VALUES (v_actor.organization_id,v_actor.id,'STAFF_BRANCH_PLACEMENT_CHANGED','staff',v_staff.id,
   jsonb_build_object('branch_id',v_staff.branch_id,'region_id',v_staff.region_id),
   jsonb_build_object('branch_id',v_next.branch_id,'region_id',v_next.region_id,'staff_code',v_staff.staff_code,
    'profile_id',v_staff.profile_id,'pos_state',v_pos_state,'effective_at',v_effective_at,
    'effective_at_myt',v_effective_at AT TIME ZONE 'Asia/Kuala_Lumpur'));
 END IF;

 RETURN jsonb_build_object('staff',jsonb_build_object(
  'id',v_next.id,'staff_code',v_next.staff_code,'full_name',v_next.full_name,'status',v_next.status,
  'branch_id',v_next.branch_id,'worker_type',v_next.worker_type,'weekly_amount',v_next.weekly_amount,
  'monthly_amount',v_next.monthly_amount,'shift_hours',v_next.shift_hours,'shifts_per_week',v_next.shifts_per_week,
  'profile_id',v_next.profile_id),'placement',jsonb_build_object(
   'changed',v_transfer,'pos_state',v_pos_state,'effective_at',v_effective_at));
END;
$$;

REVOKE ALL ON FUNCTION public.update_staff_branch_placement(uuid,uuid,uuid,uuid,uuid,jsonb)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_staff_branch_placement(uuid,uuid,uuid,uuid,uuid,jsonb)
TO service_role;
