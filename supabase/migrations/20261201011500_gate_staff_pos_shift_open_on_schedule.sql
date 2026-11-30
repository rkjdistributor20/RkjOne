-- Install with no active gates; enable each active branch in audited batches.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE private_rkj.pos_staff_open_schedule_gates (
 branch_id uuid PRIMARY KEY REFERENCES public.branches(id) ON DELETE CASCADE,
 enabled_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE private_rkj.pos_staff_open_schedule_gates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private_rkj.pos_staff_open_schedule_gates FROM PUBLIC, anon, authenticated, service_role;

-- The published-planning view excludes stale attendance-linked projections
-- and includes standalone manager-approved work assignments. Keep calendar-
-- day flexibility: exact punctuality is still an observation, not an access
-- requirement. Yesterday is eligible only during its actual overnight span.
CREATE FUNCTION private_rkj.pos_has_opening_schedule(
 p_organization_id uuid, p_branch_id uuid, p_staff_id uuid, p_at timestamptz
) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
 SELECT EXISTS (
  SELECT 1
  FROM public.roster_planned_shifts s
  CROSS JOIN LATERAL (SELECT p_at AT TIME ZONE 'Asia/Kuala_Lumpur' AS myt) t
  WHERE s.organization_id = p_organization_id AND s.branch_id = p_branch_id
   AND s.staff_id = p_staff_id AND s.status = 'PUBLISHED'
   AND s.scheduled_start <> s.scheduled_end
   AND s.scheduled_start < time '24:00' AND s.scheduled_end < time '24:00'
   AND (
    EXISTS (
     SELECT 1 FROM public.weekly_roster_plans w
     WHERE w.id = s.plan_id AND w.published_by IS NOT NULL AND w.published_at <= p_at
    )
    OR (s.plan_id IS NULL AND EXISTS (
     SELECT 1 FROM public.staff_shifts sh
     JOIN public.audit_logs a ON a.entity_type = 'staff_shift' AND a.entity_id = sh.id
      AND a.organization_id = sh.organization_id AND a.action = 'ROSTER_LEGACY_APPROVED'
      AND a.user_id = sh.approved_by
     WHERE sh.id = s.id AND sh.status = 'APPROVED' AND sh.approved_at <= p_at
      AND left(coalesce(sh.notes, ''), 7) <> 'roster:'
      AND a.new_values @> jsonb_build_object(
       'organization_id', sh.organization_id, 'branch_id', sh.branch_id, 'staff_id', sh.staff_id,
       'shift_date', sh.shift_date, 'scheduled_start', sh.scheduled_start, 'scheduled_end', sh.scheduled_end,
       'approved_by', sh.approved_by)
      AND (a.new_values->>'approved_at')::timestamptz = sh.approved_at
    ))
   )
   AND (
    s.shift_date = t.myt::date
    OR (s.shift_date = t.myt::date - 1 AND s.scheduled_end < s.scheduled_start
      AND t.myt < (s.shift_date + 1) + s.scheduled_end)
   )
 );
$$;
REVOKE ALL ON FUNCTION private_rkj.pos_has_opening_schedule(uuid, uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated, service_role;

-- AM decisions already emit this evidence. Record authorized HQ/OM decisions
-- too; a standalone row marked APPROVED on its own is not trusted evidence.
CREATE FUNCTION private_rkj.audit_hq_pos_replacement_approval()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
 IF public.user_role() IN ('SUPER_ADMIN', 'ADMIN', 'OPERATION_MANAGER')
    AND auth.uid() = NEW.approved_by AND NEW.approved_at IS NOT NULL
    AND public.organization_id() = NEW.organization_id
    AND public.can_manage_roster_branch(NEW.branch_id)
    AND left(coalesce(NEW.notes, ''), 7) <> 'roster:' THEN
  INSERT INTO public.audit_logs (organization_id, user_id, action, entity_type, entity_id, old_values, new_values)
  VALUES (NEW.organization_id, auth.uid(), 'ROSTER_LEGACY_APPROVED', 'staff_shift', NEW.id,
    to_jsonb(OLD), to_jsonb(NEW));
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private_rkj.audit_hq_pos_replacement_approval() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER audit_hq_pos_replacement_approval
 AFTER UPDATE OF status, approved_at, approved_by ON public.staff_shifts
 FOR EACH ROW WHEN (NEW.status = 'APPROVED'
  AND (OLD.status, OLD.approved_by, OLD.approved_at) IS DISTINCT FROM (NEW.status, NEW.approved_by, NEW.approved_at))
 EXECUTE FUNCTION private_rkj.audit_hq_pos_replacement_approval();

-- The operator's switch is independent of the schedule. Missing coverage
-- prevents an individual cashier from opening a new shift, not activation.
CREATE FUNCTION private_rkj.configure_pos_staff_open_schedule(
 p_branch_id uuid, p_enabled boolean
) RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
 v_branch public.branches%ROWTYPE;
 v_changed integer;
BEGIN
 IF p_enabled IS NULL THEN
  RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Pilihan pengaktifan tidak sah.';
 END IF;
 SELECT * INTO STRICT v_branch FROM public.branches WHERE id = p_branch_id FOR SHARE;
 IF p_enabled THEN
  IF v_branch.status IS DISTINCT FROM 'ACTIVE' THEN
   RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Sekatan ini hanya boleh diaktifkan untuk cawangan aktif.';
  END IF;
  INSERT INTO private_rkj.pos_staff_open_schedule_gates (branch_id)
  VALUES (p_branch_id)
  ON CONFLICT (branch_id) DO NOTHING;
 ELSE
  DELETE FROM private_rkj.pos_staff_open_schedule_gates WHERE branch_id = p_branch_id;
 END IF;
 GET DIAGNOSTICS v_changed = ROW_COUNT;
 IF v_changed = 1 THEN
  INSERT INTO public.audit_logs (organization_id, user_id, action, entity_type, entity_id, old_values, new_values)
  VALUES (v_branch.organization_id, NULL, 'POS_STAFF_OPEN_SCHEDULE_GATE_CHANGED', 'branches',
   p_branch_id, jsonb_build_object('required', NOT p_enabled),
   jsonb_build_object('required', p_enabled));
 END IF;
 RETURN v_changed = 1;
END;
$$;
REVOKE ALL ON FUNCTION private_rkj.configure_pos_staff_open_schedule(uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;

-- Patch only the creation arm, after staff/tablet checks and under the
-- existing opening lock. A retry of an already opened shift, a join, and
-- the manager path retain their existing contract. Fail on a changed preimage.
DO $patch$
DECLARE
 v_before text := replace(pg_get_functiondef('public.start_verified_pos_staff_shift(uuid,uuid,integer,uuid,uuid,numeric)'::regprocedure), chr(13)||chr(10), chr(10));
 v_anchor constant text := $old$  IF NOT FOUND THEN
   PERFORM set_config('request.jwt.claim.sub',v_actor.id::text,true);
   v_opened:=public.open_pos_shift(p_branch_id,p_opening_cash,v_staff.id);$old$;
 v_replacement constant text := $new$  IF NOT FOUND THEN
   IF EXISTS (SELECT 1 FROM private_rkj.pos_staff_open_schedule_gates gate WHERE gate.branch_id = p_branch_id)
      AND NOT private_rkj.pos_has_opening_schedule(v_actor.organization_id,p_branch_id,v_staff.id,clock_timestamp()) THEN
    RAISE EXCEPTION USING ERRCODE='42501',
     MESSAGE='Syif baharu belum boleh dibuka kerana tiada jadual bertugas atau penugasan ganti yang sah untuk anda di cawangan ini. Hubungi AM cawangan untuk menerbitkan atau membetulkan jadual, kemudian cuba semula.';
   END IF;
   PERFORM set_config('request.jwt.claim.sub',v_actor.id::text,true);
   v_opened:=public.open_pos_shift(p_branch_id,p_opening_cash,v_staff.id);$new$;
BEGIN
 IF length(v_before)-length(replace(v_before,v_anchor,'')) <> length(v_anchor) THEN
  RAISE EXCEPTION 'Unexpected staff POS shift-creation preimage';
 END IF;
 EXECUTE replace(v_before,v_anchor,v_replacement);
END;
$patch$;
