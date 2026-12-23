SET LOCAL lock_timeout = '3s';

CREATE TABLE public.approval_review_events (
 id uuid PRIMARY KEY,
 request_id uuid NOT NULL REFERENCES public.approval_requests(id) ON DELETE CASCADE,
 actor_id uuid NOT NULL REFERENCES public.profiles(id),
 recipient_id uuid REFERENCES public.profiles(id),
 actor_name text NOT NULL,
 recipient_name text,
 action text NOT NULL CHECK (action IN ('REVIEW','REQUEST_INFO','REPLY','ESCALATE')),
 note text NOT NULL CHECK (length(note) BETWEEN 1 AND 1000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX approval_review_events_request_idx
 ON public.approval_review_events(request_id,created_at DESC,id DESC);
ALTER TABLE public.approval_review_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.approval_review_events FROM anon, authenticated;
GRANT SELECT ON TABLE public.approval_review_events TO authenticated;
CREATE POLICY approval_review_events_read ON public.approval_review_events
 FOR SELECT TO authenticated USING (
  EXISTS (
   SELECT 1 FROM public.approval_requests r WHERE r.id=request_id
    AND r.organization_id=public.organization_id()
  )
 );

CREATE FUNCTION public.follow_up_approval_request(
 p_request_id uuid, p_event_id uuid, p_action text, p_note text, p_recipient_id uuid DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $$
DECLARE
 v_actor public.profiles;
 v_request public.approval_requests;
 v_latest public.approval_review_events;
 v_recipient uuid;
BEGIN
 IF p_event_id IS NULL OR p_action IS NULL OR p_action NOT IN ('REVIEW','REQUEST_INFO','REPLY','ESCALATE')
  OR length(coalesce(btrim(p_note),'')) NOT BETWEEN 1 AND 1000
  OR (p_action='ESCALATE') IS DISTINCT FROM (p_recipient_id IS NOT NULL) THEN
  RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Tindakan susulan tidak sah';
 END IF;
 SELECT * INTO v_actor FROM public.profiles WHERE id=auth.uid() AND status='ACTIVE';
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Akses tidak dibenarkan'; END IF;
 SELECT * INTO v_request FROM public.approval_requests WHERE id=p_request_id
  AND organization_id=v_actor.organization_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Akses tidak dibenarkan'; END IF;
 SELECT * INTO v_latest FROM public.approval_review_events
  WHERE request_id=p_request_id ORDER BY created_at DESC,id DESC LIMIT 1;
 IF p_action='REPLY' THEN
  IF v_actor.id<>v_request.requested_by OR (v_latest.action IS DISTINCT FROM 'REQUEST_INFO'
   AND NOT EXISTS (SELECT 1 FROM public.approval_review_events WHERE id=p_event_id AND request_id=p_request_id
    AND actor_id=v_actor.id AND action=p_action AND note=btrim(p_note))) THEN
   RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Tiada permintaan maklumat untuk anda';
  END IF;
  v_recipient:=v_latest.actor_id;
 ELSE
  IF NOT (
   v_actor.role IN ('ADMIN','SUPER_ADMIN')
   OR (v_actor.role='AREA_MANAGER' AND public.has_branch_access(v_request.branch_id)
    AND (v_request.entity_type IN ('SHIFT','POS_SHIFT_STAFF') OR
      (v_request.entity_type='STOCK_TRANSFER' AND EXISTS (SELECT 1 FROM public.stock_counts c
       WHERE c.id=v_request.entity_id AND c.organization_id=v_request.organization_id))))
   OR (v_actor.role='OPERATION_MANAGER' AND v_request.entity_type IN ('SHIFT','POS_SHIFT_STAFF','STOCK_TRANSFER','STOCK_ADJUSTMENT','STOCK_WRITE_OFF')
    AND EXISTS (SELECT 1 FROM private_rkj.om_branch_assignments() a
     WHERE a.organization_id=v_request.organization_id AND a.branch_id=v_request.branch_id))
  ) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Kelulusan di luar skop'; END IF;
  IF p_action='ESCALATE' THEN
   SELECT id INTO v_recipient FROM public.profiles WHERE id=p_recipient_id AND id<>v_actor.id
    AND status='ACTIVE' AND role IN ('ADMIN','SUPER_ADMIN') AND organization_id=v_actor.organization_id;
   IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Penerima eskalasi tidak sah'; END IF;
  ELSIF p_action='REQUEST_INFO' THEN
   v_recipient:=v_request.requested_by;
  END IF;
 END IF;
 IF EXISTS (SELECT 1 FROM public.approval_review_events
  WHERE id=p_event_id AND request_id=p_request_id AND actor_id=v_actor.id AND action=p_action AND note=btrim(p_note)
  AND (p_action<>'ESCALATE' OR recipient_id=p_recipient_id)) THEN RETURN p_event_id; END IF;
 IF v_request.status<>'PENDING' THEN RAISE EXCEPTION USING ERRCODE='PT409', MESSAGE='Keputusan sudah direkodkan'; END IF;
 IF p_action<>'REPLY' AND v_request.assigned_to IS NOT NULL AND v_request.assigned_to<>v_actor.id THEN
  RAISE EXCEPTION USING ERRCODE='PT409', MESSAGE='Permohonan sedang di bawah tindakan pengguna lain';
 END IF;
 IF p_action<>'REPLY' AND v_latest.action='REQUEST_INFO' THEN
  RAISE EXCEPTION USING ERRCODE='PT409', MESSAGE='Permohonan masih menunggu maklumat pemohon';
 END IF;
 IF v_recipient IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.profiles
  WHERE id=v_recipient AND status='ACTIVE' AND organization_id=v_request.organization_id) THEN
  RAISE EXCEPTION USING ERRCODE='PT409', MESSAGE='Penerima tindakan tidak aktif';
 END IF;

 INSERT INTO public.approval_review_events(id,request_id,actor_id,recipient_id,actor_name,recipient_name,action,note)
  VALUES (p_event_id,p_request_id,v_actor.id,v_recipient,v_actor.full_name,
    (SELECT full_name FROM public.profiles WHERE id=v_recipient),p_action,btrim(p_note));
 UPDATE public.approval_requests SET
  assigned_to=CASE WHEN p_action='ESCALATE' THEN v_recipient
    WHEN p_action='REPLY' THEN v_request.assigned_to ELSE v_actor.id END,
  updated_at=clock_timestamp() WHERE id=p_request_id;
 INSERT INTO public.audit_logs(organization_id,user_id,action,entity_type,entity_id,old_values,new_values)
  VALUES (v_request.organization_id,v_actor.id,'APPROVAL_'||p_action,'approval_requests',p_request_id,
   jsonb_build_object('status',v_request.status,'assignee',v_request.assigned_to,'last_event',v_latest.action),
   jsonb_build_object('status',v_request.status,'event_id',p_event_id,'action',p_action,'recipient',v_recipient));
 IF v_recipient IS NOT NULL AND v_recipient<>v_actor.id THEN
  INSERT INTO public.notifications(organization_id,recipient_id,type,title,message,link,entity_type,entity_id)
   VALUES (v_request.organization_id,v_recipient,'PENDING_APPROVAL',
    CASE p_action WHEN 'REQUEST_INFO' THEN 'Maklumat permohonan diperlukan'
     WHEN 'REPLY' THEN 'Maklumat tambahan diterima' ELSE 'Permohonan dieskalasikan kepada anda' END,
    v_request.title, '/approvals?request='||p_request_id::text, 'approval_requests',p_request_id);
 END IF;
 RETURN p_event_id;
END;
$$;
REVOKE ALL ON FUNCTION public.follow_up_approval_request(uuid,uuid,text,text,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.follow_up_approval_request(uuid,uuid,text,text,uuid) TO authenticated;

CREATE FUNCTION public.approval_escalation_recipients()
RETURNS TABLE(id uuid,full_name text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $$
 SELECT t.id,t.full_name
 FROM public.profiles u JOIN public.profiles t ON t.organization_id=u.organization_id
 WHERE u.id=auth.uid() AND u.status='ACTIVE' AND u.role IN ('AREA_MANAGER','OPERATION_MANAGER','ADMIN','SUPER_ADMIN')
  AND t.id<>u.id AND t.status='ACTIVE' AND t.role IN ('ADMIN','SUPER_ADMIN')
 ORDER BY t.full_name,t.id;
$$;
REVOKE ALL ON FUNCTION public.approval_escalation_recipients() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approval_escalation_recipients() TO authenticated;

CREATE FUNCTION public.guard_approval_review_decision()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $$
DECLARE v_latest public.approval_review_events;
BEGIN
 SELECT * INTO v_latest FROM public.approval_review_events
  WHERE request_id=OLD.id ORDER BY created_at DESC,id DESC LIMIT 1;
 IF v_latest.id IS NULL THEN RETURN NEW; END IF;
 IF v_latest.action='REQUEST_INFO' THEN
  RAISE EXCEPTION USING ERRCODE='PT409', MESSAGE='Permohonan masih menunggu maklumat pemohon';
 END IF;
 IF OLD.assigned_to IS NOT NULL AND OLD.assigned_to IS DISTINCT FROM auth.uid() THEN
  RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Kelulusan di bawah tanggungjawab pengguna lain';
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_approval_review_decision() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER approval_review_decision_guard BEFORE UPDATE OF status ON public.approval_requests
 FOR EACH ROW WHEN (OLD.status='PENDING' AND NEW.status IN ('APPROVED','REJECTED'))
 EXECUTE FUNCTION public.guard_approval_review_decision();

CREATE FUNCTION public.start_current_pos_staff_leave(
 p_branch_id uuid, p_shift_id uuid, p_reason text, p_notes text, p_acknowledge_no_cover boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $$
DECLARE v_org uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('rkj:pos-presence:'||auth.uid()::text,0));
 SELECT s.organization_id INTO v_org FROM public.pos_shifts s
  JOIN public.profiles u ON u.id=auth.uid() AND u.organization_id=s.organization_id AND u.status='ACTIVE'
  WHERE s.id=p_shift_id AND s.branch_id=p_branch_id AND s.status='OPEN'
   AND NOT EXISTS (SELECT 1 FROM public.pos_trial_shift_markers m WHERE m.shift_id=s.id)
  FOR UPDATE OF s;
 IF v_org IS NULL OR NOT public.has_branch_access(p_branch_id) OR NOT EXISTS (
  SELECT 1 FROM public.pos_shift_staff_members m WHERE (m.shift_id,m.branch_id,m.organization_id)=(p_shift_id,p_branch_id,v_org)
   AND m.profile_id=auth.uid() AND m.status='ACTIVE'
 ) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Rekod staf atau syif POS tidak sah'; END IF;
 IF NOT coalesce(p_acknowledge_no_cover,false) AND NOT EXISTS (
  SELECT 1 FROM public.pos_shift_staff_members m WHERE (m.shift_id,m.branch_id,m.organization_id)=(p_shift_id,p_branch_id,v_org)
   AND m.profile_id<>auth.uid() AND m.status='ACTIVE'
   AND NOT EXISTS (SELECT 1 FROM public.pos_staff_presence_logs a WHERE a.staff_profile_id=m.profile_id
    AND (a.shift_id,a.branch_id,a.organization_id)=(m.shift_id,m.branch_id,m.organization_id) AND a.status='OUT')
 ) THEN RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='Tiada penjaga ganti dapat disahkan. Pastikan kaunter selamat dan maklumkan penyelia sebelum keluar.'; END IF;
 RETURN public.pos_staff_leave_start(p_branch_id,p_shift_id,p_reason,p_notes);
END;
$$;
REVOKE ALL ON FUNCTION public.start_current_pos_staff_leave(uuid,uuid,text,text,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_current_pos_staff_leave(uuid,uuid,text,text,boolean) TO authenticated;

CREATE FUNCTION public.return_current_pos_staff_leave(p_presence_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $$
DECLARE v_log public.pos_staff_presence_logs;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('rkj:pos-presence:'||auth.uid()::text,0));
 SELECT a.* INTO v_log FROM public.pos_staff_presence_logs a
  JOIN public.profiles u ON u.id=a.staff_profile_id AND u.organization_id=a.organization_id AND u.status='ACTIVE'
  WHERE a.id=p_presence_id AND a.staff_profile_id=auth.uid() FOR UPDATE OF a;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Rekod keluar kiosk tidak dijumpai'; END IF;
 IF v_log.status='RETURNED' THEN
  RETURN jsonb_build_object('presence_id',p_presence_id,'status','RETURNED','duration_minutes',v_log.duration_minutes,
    'excess_minutes',v_log.excess_minutes,'payroll_deductible',v_log.payroll_deductible);
 END IF;
 RETURN public.pos_staff_leave_return(p_presence_id);
END;
$$;
REVOKE ALL ON FUNCTION public.return_current_pos_staff_leave(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.return_current_pos_staff_leave(uuid) TO authenticated;
