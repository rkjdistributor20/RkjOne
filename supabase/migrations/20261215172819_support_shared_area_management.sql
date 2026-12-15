SET LOCAL lock_timeout = '3s';

ALTER TABLE public.weekly_roster_reminder_log
 ADD CONSTRAINT weekly_roster_reminder_recipient_key
 UNIQUE (branch_id, week_start_date, reminder_date, manager_profile_id),
 DROP CONSTRAINT weekly_roster_reminder_log_branch_id_week_start_date_remind_key;

CREATE FUNCTION public.send_roster_reminder(
 p_branch_id uuid, p_week_start date, p_reminder_date date, p_title text, p_message text
) RETURNS boolean
 LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public
AS $$
DECLARE
 v_profile_id uuid := auth.uid();
 v_org_id uuid := public.organization_id();
BEGIN
 IF public.user_role() IS DISTINCT FROM 'AREA_MANAGER' OR NOT public.has_branch_access(p_branch_id) THEN
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Cawangan di luar skop peringatan AM';
 END IF;

 INSERT INTO public.weekly_roster_reminder_log
  (organization_id, branch_id, week_start_date, manager_profile_id, reminder_date)
 VALUES (v_org_id, p_branch_id, p_week_start, v_profile_id, p_reminder_date)
 ON CONFLICT ON CONSTRAINT weekly_roster_reminder_recipient_key DO NOTHING;
 IF NOT FOUND THEN RETURN false; END IF;

 INSERT INTO public.notifications (organization_id, recipient_id, type, title, message, link)
 VALUES (v_org_id, v_profile_id, 'ROSTER_DUE', p_title, p_message,
  format('/shifts?tab=roster&branch=%s&week=%s', p_branch_id, to_char(p_week_start, 'YYYY-MM-DD')));
 RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.send_roster_reminder(uuid, date, date, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_roster_reminder(uuid, date, date, text, text) TO authenticated;

CREATE FUNCTION private_rkj.prepare_maintenance_report()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
 v_next bigint;
BEGIN
 -- Number allocation needs the full tenant queue, even for branch-scoped submitters.
 IF NEW.report_number IS NULL THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('maintenance:' || NEW.organization_id::text, 0));
  SELECT coalesce(max(substring(report_number FROM '^MR-([0-9]+)$')::bigint), 0) + 1
   INTO v_next FROM public.maintenance_reports WHERE organization_id = NEW.organization_id;
  NEW.report_number := 'MR-' || lpad(v_next::text, greatest(5, length(v_next::text)), '0');
 END IF;

 IF NEW.assigned_to IS NULL OR public.user_role() IN ('AREA_MANAGER', 'STAFF') THEN
  SELECT CASE WHEN count(*) = 1 THEN min(id::text)::uuid END INTO NEW.assigned_to
  FROM public.profiles
  WHERE organization_id = NEW.organization_id AND status = 'ACTIVE' AND role = 'MAINTENANCE_MANAGER';
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private_rkj.prepare_maintenance_report() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER prepare_maintenance_report
 BEFORE INSERT ON public.maintenance_reports FOR EACH ROW
 EXECUTE FUNCTION private_rkj.prepare_maintenance_report();

CREATE POLICY maintenance_reports_am_submit_in_scope ON public.maintenance_reports
 AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (
  (SELECT public.user_role()) IS DISTINCT FROM 'AREA_MANAGER'
  OR (reported_by = (SELECT auth.uid()) AND public.has_branch_access(branch_id))
 );

ALTER TABLE public.maintenance_reports DROP CONSTRAINT maintenance_reports_substitute_status_check;
ALTER TABLE public.maintenance_reports ADD CONSTRAINT maintenance_reports_substitute_status_check
 CHECK (substitute_status IN ('NOT_REQUIRED', 'REQUESTED', 'HANIF_ASSIGNED', 'RELIEF_ASSIGNED', 'COVERED', 'CANCELLED'))
 NOT VALID;

CREATE OR REPLACE FUNCTION public.resolve_approval_request(
 p_request_id uuid, p_action text, p_reason text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_req public.approval_requests;
BEGIN
 SELECT * INTO v_req FROM public.approval_requests WHERE id = p_request_id
  AND organization_id = public.organization_id() AND status = 'PENDING';
 IF NOT FOUND THEN RAISE EXCEPTION 'Approval request not found'; END IF;
 IF public.user_role() = 'AREA_MANAGER' AND (v_req.branch_id IS NULL OR NOT public.has_branch_access(v_req.branch_id)) THEN
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Rekod kelulusan di luar cawangan AM';
 END IF;
 IF v_req.entity_type = 'POS_SHIFT_STAFF' THEN
  PERFORM 1 FROM public.approval_requests WHERE id = p_request_id AND status = 'PENDING' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'Keputusan syif sudah direkodkan'; END IF;
 END IF;
 IF v_req.entity_type = 'STOCK_TRANSFER' AND EXISTS (
  SELECT 1 FROM public.stock_counts WHERE id = v_req.entity_id
 ) THEN
  RETURN public.review_stock_count(v_req.entity_id, upper(p_action), p_reason);
 END IF;
 IF v_req.entity_type = 'STOCK_ADJUSTMENT' AND public.user_role() = 'AREA_MANAGER' THEN
  PERFORM public.require_am_stock_kiosk((
   SELECT location_id FROM public.stock_adjustments WHERE id = v_req.entity_id
    AND organization_id = v_req.organization_id
  ));
 END IF;
 -- Other requests can now have two AM decision makers. The legacy resolver
 -- rechecks PENDING after this lock. Keep the POS and stock count lock paths.
 IF v_req.entity_type <> 'POS_SHIFT_STAFF' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('approval:' || p_request_id::text, 0));
 END IF;
 RETURN public.resolve_approval_request_before_am_stock(p_request_id, p_action, p_reason);
END;
$$;
