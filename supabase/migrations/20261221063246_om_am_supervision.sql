-- Delegate only the existing AM branch grants. Keep Distributor navigation
-- and every existing profile, role, branch grant and approval policy intact.
CREATE FUNCTION private_rkj.om_branch_assignments()
RETURNS TABLE (organization_id uuid, am_id uuid, branch_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
 SELECT om.organization_id, am.id, b.id
 FROM public.profiles om
 JOIN private_rkj.om_kiosk_am_scope g ON g.organization_id = om.organization_id AND g.om_id = om.id
 JOIN public.profiles am ON am.id = g.am_id AND am.organization_id = om.organization_id
   AND am.role = 'AREA_MANAGER' AND am.status = 'ACTIVE'
 JOIN public.profile_branch_access access ON access.profile_id = am.id
 JOIN public.branches b ON b.id = access.branch_id AND b.organization_id = om.organization_id
   AND b.status = 'ACTIVE'
 WHERE om.id = auth.uid() AND om.role = 'OPERATION_MANAGER' AND om.status = 'ACTIVE';
$$;
REVOKE ALL ON FUNCTION private_rkj.om_branch_assignments() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.read_om_am_roster()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'managerId', p.id, 'managerName', p.full_name, 'branchId', b.id,
   'branchCode', b.branch_code, 'branchName', b.branch_name, 'regionId', r.id, 'regionName', r.name
 ) ORDER BY r.name, p.full_name, b.branch_code), '[]')
 FROM private_rkj.om_branch_assignments() a
 JOIN public.profiles p ON p.id = a.am_id
 JOIN public.branches b ON b.id = a.branch_id
 JOIN public.regions r ON r.id = b.region_id AND r.organization_id = a.organization_id;
$$;
REVOKE ALL ON FUNCTION public.read_om_am_roster() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.read_om_am_roster() TO authenticated;

CREATE FUNCTION public.read_om_am_branch_detail(p_branch uuid, p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
 v_org uuid;
BEGIN
 SELECT a.organization_id INTO v_org FROM private_rkj.om_branch_assignments() a WHERE a.branch_id = p_branch LIMIT 1;
 IF v_org IS NULL THEN RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Cawangan di luar skop'; END IF;
 IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to)
  OR p_from < DATE '1900-01-01' OR p_to > (statement_timestamp() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
  OR p_from > p_to OR p_to - p_from > 30
 THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Tempoh tidak sah'; END IF;
 RETURN jsonb_build_object(
  'sales', (SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.summary_date DESC),'[]')
   FROM public.read_myt_pos_rollups(v_org, ARRAY[p_branch], p_from, p_to) r),
  'qr', (SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC),'[]') FROM (
   SELECT p.id,p.amount_rm,p.provider,p.status,p.fiuu_vt_reconciliation_state AS review_status,p.created_at
   FROM public.pos_online_payments p
   WHERE p.organization_id = v_org AND p.branch_id = p_branch
    AND p.created_at >= (p_from::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur')
    AND p.created_at < ((p_to + 1)::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur')
    AND (p.status IN ('PENDING','REPORTED','QUARANTINED') OR p.fiuu_vt_review_required)
    AND NOT EXISTS (SELECT 1 FROM public.pos_trial_payment_markers m WHERE m.payment_id = p.id)
    AND NOT EXISTS (SELECT 1 FROM public.pos_trial_shift_markers m WHERE m.shift_id = p.shift_id)
   ORDER BY p.created_at DESC,p.id LIMIT 50
  ) q)
 );
END;
$$;
REVOKE ALL ON FUNCTION public.read_om_am_branch_detail(uuid,date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.read_om_am_branch_detail(uuid,date,date) TO authenticated;

ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'OPERATIONS_TASK';

CREATE FUNCTION public.manage_om_am_task(
 p_action text, p_id uuid, p_branch uuid DEFAULT NULL, p_am uuid DEFAULT NULL,
 p_title text DEFAULT NULL, p_note text DEFAULT NULL, p_due date DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
 v_task public.bookings%ROWTYPE;
 v_org uuid;
 v_actor uuid := auth.uid();
 v_link text := '/bookings/' || p_id::text;
 v_today date := (statement_timestamp() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
BEGIN
 IF p_id IS NULL OR p_action IS NULL OR p_action NOT IN ('ASSIGN', 'REMIND') THEN
  RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Tindakan tugasan tidak sah';
 END IF;
 IF p_action = 'ASSIGN' THEN
  IF length(coalesce(btrim(p_title), '')) NOT BETWEEN 1 AND 180
   OR length(coalesce(btrim(p_note), '')) > 2000 OR p_due IS NULL
   OR p_due < v_today OR p_due > v_today + 365 THEN
   RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Butiran tugasan tidak sah';
  END IF;
  SELECT a.organization_id INTO v_org FROM private_rkj.om_branch_assignments() a
  WHERE a.branch_id = p_branch AND a.am_id = p_am;
  IF v_org IS NULL THEN RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'AM atau cawangan di luar skop'; END IF;
  INSERT INTO public.bookings(id, organization_id, branch_id, created_by, assigned_to, booking_number,
   booking_type, status, priority, title, description, scheduled_date, source)
  VALUES(p_id, v_org, p_branch, v_actor, p_am, 'AM-' || upper(replace(p_id::text, '-', '')),
   'GENERAL', 'PENDING', 'NORMAL', btrim(p_title), nullif(btrim(p_note), ''), p_due, 'OM_AM_SUPERVISION')
  ON CONFLICT (id) DO NOTHING RETURNING * INTO v_task;
  IF NOT FOUND THEN
   IF EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = p_id AND b.organization_id = v_org
    AND b.created_by = v_actor AND b.source = 'OM_AM_SUPERVISION' AND b.assigned_to = p_am
    AND b.branch_id = p_branch AND b.scheduled_date = p_due AND b.title = btrim(p_title)
    AND b.description IS NOT DISTINCT FROM nullif(btrim(p_note), '')) THEN RETURN p_id; END IF;
   RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'Tugasan ini telah berubah';
  END IF;
 ELSE
  SELECT b.* INTO v_task FROM public.bookings b JOIN private_rkj.om_branch_assignments() a
   ON (a.organization_id,a.branch_id,a.am_id) = (b.organization_id,b.branch_id,b.assigned_to)
  WHERE b.id = p_id AND b.created_by = v_actor AND b.status IN ('PENDING','CONFIRMED')
  FOR UPDATE OF b;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Tugasan aktif di luar skop'; END IF;
  IF EXISTS (SELECT 1 FROM public.notifications n WHERE n.organization_id = v_task.organization_id
   AND n.recipient_id = v_task.assigned_to AND n.link = v_link AND n.type = 'OPERATIONS_TASK'
   AND n.title = 'Kemas kini tugasan AM' AND n.created_at > now() - interval '15 minutes')
  THEN RETURN p_id; END IF;
 END IF;
 INSERT INTO public.notifications(organization_id, recipient_id, type, title, message, link, entity_type, entity_id)
 VALUES(v_task.organization_id, v_task.assigned_to, 'OPERATIONS_TASK',
  CASE p_action WHEN 'ASSIGN' THEN 'Tugasan AM baharu' ELSE 'Kemas kini tugasan AM' END, v_task.title, v_link, 'bookings',p_id);
 INSERT INTO public.audit_logs(organization_id,user_id,action,entity_type,entity_id,new_values)
 VALUES(v_task.organization_id,v_actor,
  CASE p_action WHEN 'ASSIGN' THEN 'OM_AM_TASK_ASSIGNED' ELSE 'OM_AM_TASK_UPDATE_REQUESTED' END,'bookings',p_id,
  jsonb_build_object('branch_id',v_task.branch_id,'assigned_to',v_task.assigned_to));
 RETURN p_id;
END;
$$;
REVOKE ALL ON FUNCTION public.manage_om_am_task(text,uuid,uuid,uuid,text,text,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.manage_om_am_task(text,uuid,uuid,uuid,text,text,date) TO authenticated;

CREATE FUNCTION public.read_am_task_notifications()
RETURNS TABLE(id uuid, booking_id uuid, title text, message text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS $$
 SELECT DISTINCT ON (b.id) n.id,b.id,n.title,n.message,n.created_at
 FROM public.notifications n
 JOIN public.bookings b ON b.id = n.entity_id AND b.organization_id = n.organization_id
 WHERE public.user_role() = 'AREA_MANAGER' AND n.recipient_id = auth.uid()
  AND b.assigned_to = auth.uid() AND n.type::text = 'OPERATIONS_TASK' AND n.entity_type = 'bookings'
  AND b.status IN ('PENDING','CONFIRMED') AND public.has_branch_access(b.branch_id)
 ORDER BY b.id,n.created_at DESC,n.id DESC;
$$;
REVOKE ALL ON FUNCTION public.read_am_task_notifications() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.read_am_task_notifications() TO authenticated;

CREATE FUNCTION public.resolve_om_am_approval(p_id uuid, p_action text, p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('APPROVE','REJECT')
  OR (p_action = 'REJECT' AND length(coalesce(btrim(p_reason),'')) NOT BETWEEN 1 AND 500) THEN
  RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Keputusan kelulusan tidak sah';
 END IF;
 IF NOT EXISTS (
  SELECT 1 FROM public.approval_requests r WHERE r.id = p_id AND r.status = 'PENDING'
   AND r.entity_type IN ('SHIFT','POS_SHIFT_STAFF','STOCK_TRANSFER','STOCK_ADJUSTMENT','STOCK_WRITE_OFF')
   AND EXISTS (SELECT 1 FROM private_rkj.om_branch_assignments() a
    WHERE a.organization_id = r.organization_id AND a.branch_id = r.branch_id)
 ) THEN RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Kelulusan operasi di luar skop'; END IF;
 RETURN public.resolve_approval_request(p_id, p_action, p_reason);
END;
$$;
REVOKE ALL ON FUNCTION public.resolve_om_am_approval(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_om_am_approval(uuid,text,text) TO authenticated;
