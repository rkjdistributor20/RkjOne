SET LOCAL lock_timeout = '3s';

CREATE TABLE public.operations_cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 branch_id uuid NOT NULL REFERENCES public.branches(id),
 source_kind text NOT NULL CHECK (source_kind IN ('QR','CASH','STOCK')),
 source_id uuid NOT NULL,
 opened_by uuid NOT NULL REFERENCES public.profiles(id),
 owner_id uuid NOT NULL REFERENCES public.profiles(id),
 requested_from uuid REFERENCES public.profiles(id),
 due_at timestamptz,
 status text NOT NULL DEFAULT 'DETECTED' CHECK (status IN ('DETECTED','INVESTIGATING','WAITING_EVIDENCE','NO_LOSS','CONFIRMED_LOSS')),
 revision integer NOT NULL DEFAULT 0,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (organization_id,source_kind,source_id)
);
CREATE INDEX operations_cases_scope_idx ON public.operations_cases(organization_id,branch_id,updated_at DESC,id);
CREATE INDEX operations_cases_due_idx ON public.operations_cases(due_at,id) WHERE status IN ('DETECTED','INVESTIGATING','WAITING_EVIDENCE');

CREATE TABLE public.operations_case_events (
 id uuid PRIMARY KEY,
 case_id uuid NOT NULL REFERENCES public.operations_cases(id),
 actor_id uuid NOT NULL REFERENCES public.profiles(id),
 action text NOT NULL,
 note text NOT NULL CHECK (length(note) BETWEEN 1 AND 1000),
 before_status text,
 after_status text NOT NULL,
 recipient_id uuid REFERENCES public.profiles(id),
 evidence jsonb,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX operations_case_events_case_idx ON public.operations_case_events(case_id,created_at DESC,id);

CREATE TABLE public.operations_reminder_deliveries (
 record_kind text NOT NULL,
 record_id uuid NOT NULL,
 recipient_id uuid NOT NULL REFERENCES public.profiles(id),
 stage text NOT NULL,
 delivered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(record_kind,record_id,recipient_id,stage)
);

ALTER TABLE public.operations_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operations_case_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operations_reminder_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.operations_cases, public.operations_case_events, public.operations_reminder_deliveries FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private_rkj.operations_case_scope(p_actor uuid,p_org uuid,p_branch uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS (
  SELECT 1 FROM public.profiles u JOIN public.branches b ON b.organization_id=u.organization_id
  WHERE u.id=p_actor AND u.status='ACTIVE' AND u.organization_id=p_org AND b.id=p_branch
   AND (u.role IN ('ADMIN','SUPER_ADMIN')
    OR (b.status='ACTIVE' AND u.role='AREA_MANAGER' AND EXISTS(
      SELECT 1 FROM public.profile_branch_access g WHERE (g.profile_id,g.branch_id)=(u.id,b.id)))
    OR (b.status='ACTIVE' AND u.role='OPERATION_MANAGER' AND EXISTS(
      SELECT 1 FROM private_rkj.om_kiosk_am_scope s JOIN public.profiles am ON am.id=s.am_id
       AND am.organization_id=p_org AND am.role='AREA_MANAGER' AND am.status='ACTIVE'
      JOIN public.profile_branch_access g ON g.profile_id=am.id AND g.branch_id=b.id
      WHERE s.organization_id=p_org AND s.om_id=u.id)))
 );
$$;
REVOKE ALL ON FUNCTION private_rkj.operations_case_scope(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private_rkj.operations_case_evidence(p_org uuid,p_kind text,p_id uuid)
RETURNS TABLE(branch_id uuid, evidence jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_kind='CASH' THEN
  RETURN QUERY SELECT c.branch_id,jsonb_build_object(
   'expected',c.expected_cash,'actual',c.actual_cash,'difference',c.variance,'unit','RM',
   'reference',c.reconciliation_number,'updatedAt',c.created_at,'sourceStatus',c.status,
   'source','Rekonsiliasi tunai','decisionReady',c.status='APPROVED')
  FROM public.cash_reconciliations c WHERE c.id=p_id AND c.organization_id=p_org;
 ELSIF p_kind='STOCK' THEN
  RETURN QUERY SELECT l.branch_id,jsonb_build_object(
   'expected',i.system_quantity,'actual',i.counted_quantity,'difference',i.variance,'unit',i.unit,
   'reference',c.count_number,'item',s.name,'updatedAt',c.updated_at,'sourceStatus',c.status,
   'source','Kiraan inventori','decisionReady',c.status='APPROVED')
  FROM public.stock_count_items i JOIN public.stock_counts c ON c.id=i.count_id AND c.organization_id=p_org
  JOIN public.inventory_locations l ON (l.id,l.organization_id)=(c.location_id,c.organization_id)
  JOIN public.stock_items s ON (s.id,s.organization_id)=(i.stock_item_id,c.organization_id)
  WHERE i.id=p_id;
 ELSIF p_kind='QR' THEN
  RETURN QUERY
  WITH matched AS (
   SELECT p.*,t.transaction_number,t.created_at AS transaction_at,t.qr_amount AS tx_amount,t.id AS linked_id,t.status AS tx_status,
    greatest(p.provider_status_checked_at,p.provider_sale_reported_at) AS provider_time,
    CASE WHEN p.provider='fiuu_vt' AND p.provider_result->>'opType' IN ('SALE','STATUS')
     AND p.provider_result->>'status'='00' AND p.provider_result->>'currency'='MYR'
     AND p.provider_result->>'channel'='RPP_DuitNowQR-Offline'
     AND p.provider_result->>'orderId'=nullif(p.provider_order_id,'')
     AND p.provider_result->>'transactionId'=nullif(p.provider_transaction_id,'')
     AND greatest(p.provider_status_checked_at,p.provider_sale_reported_at) IS NOT NULL
     AND coalesce(p.provider_result->>'amountRm','') ~ '^[0-9]{1,12}([.][0-9]{1,2})?$'
    THEN (p.provider_result->>'amountRm')::numeric END AS provider_amount
   FROM public.pos_online_payments p
   LEFT JOIN public.pos_transactions t ON (t.id,t.organization_id,t.branch_id,t.shift_id)=(p.transaction_id,p.organization_id,p.branch_id,p.shift_id)
    AND t.payment_method IN ('QR','MIXED')
   WHERE p.id=p_id AND p.organization_id=p_org
    AND NOT EXISTS(SELECT 1 FROM public.pos_trial_payment_markers m WHERE m.payment_id=p.id)
    AND NOT EXISTS(SELECT 1 FROM public.pos_trial_shift_markers m WHERE m.shift_id=p.shift_id)
  )
  SELECT p.branch_id,jsonb_build_object(
   'expected',p.amount_rm,'actual',p.provider_amount,'difference',p.provider_amount-p.amount_rm,'unit','RM',
   'reference',nullif(p.provider_order_id,''),'providerReference',p.provider_transaction_id,
   'transactionId',p.linked_id,'transactionNumber',p.transaction_number,'transactionAt',p.transaction_at,
   'source','Rekod bayaran POS dan semakan penyedia','provider',p.provider,
   'providerAt',p.provider_time,'updatedAt',p.updated_at,
   'sourceStatus',CASE
    WHEN p.transaction_id IS NOT NULL AND (p.linked_id IS NULL OR p.tx_amount IS DISTINCT FROM p.amount_rm) THEN 'CONFLICT'
    WHEN p.fiuu_vt_review_required THEN 'HQ_REVIEW'
    WHEN p.fiuu_opa_reconcile_state='REVERSED' AND p.fiuu_opa_reversed_at IS NOT NULL AND p.fiuu_opa_reversal_reference_id IS NOT NULL THEN 'REVERSED'
    WHEN p.tx_status='REFUNDED' AND p.provider_amount IS NOT NULL THEN 'POS_REFUND_RECORDED'
    WHEN p.provider_amount IS NOT NULL AND p.provider_amount<>p.amount_rm THEN 'CONFLICT'
    WHEN p.provider_amount=p.amount_rm AND p.linked_id IS NOT NULL AND p.tx_status='COMPLETED' AND p.paid_at IS NOT NULL THEN 'VERIFIED'
    WHEN p.status IN ('PENDING','REPORTED') AND p.expires_at>statement_timestamp() THEN 'ACTIVE'
    ELSE 'UNMATCHED' END,
   'decisionReady',coalesce(p.provider_amount IS NOT NULL AND p.provider_amount<>p.amount_rm AND p.linked_id IS NOT NULL
    AND p.tx_amount=p.amount_rm AND p.tx_status='COMPLETED' AND NOT p.fiuu_vt_review_required,false))
  FROM matched p;
 END IF;
END;
$$;
REVOKE ALL ON FUNCTION private_rkj.operations_case_evidence(uuid,text,uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.read_operations_case_source(p_kind text,p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT e.evidence||jsonb_build_object('branchId',e.branch_id,'branchName',b.branch_name)
 FROM public.profiles u CROSS JOIN LATERAL private_rkj.operations_case_evidence(u.organization_id,p_kind,p_id) e
 JOIN public.branches b ON b.id=e.branch_id
 WHERE u.id=auth.uid() AND private_rkj.operations_case_scope(u.id,u.organization_id,e.branch_id);
$$;
REVOKE ALL ON FUNCTION public.read_operations_case_source(text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.read_operations_case_source(text,uuid) TO authenticated;

CREATE FUNCTION public.find_operations_case_sources(p_kind text,p_reference text,p_branch uuid DEFAULT NULL)
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH actor AS (SELECT id,organization_id FROM public.profiles WHERE id=auth.uid() AND status='ACTIVE'),
 candidates AS (
  SELECT p.id FROM actor u JOIN public.pos_online_payments p ON p.organization_id=u.organization_id
  WHERE p_kind='QR' AND nullif(p_reference,'') IS NOT NULL
   AND length(p_reference)<=120 AND (p_branch IS NULL OR p.branch_id=p_branch)
   AND (p.provider_order_id=p_reference OR p.id::text=p_reference OR EXISTS(
    SELECT 1 FROM public.pos_transactions t WHERE (t.id,t.organization_id,t.branch_id,t.shift_id)=(p.transaction_id,p.organization_id,p.branch_id,p.shift_id)
     AND t.transaction_number=p_reference))
  UNION ALL SELECT c.id FROM actor u JOIN public.cash_reconciliations c ON c.organization_id=u.organization_id
  WHERE p_kind='CASH' AND (c.reconciliation_number=p_reference OR c.id::text=p_reference)
   AND (p_branch IS NULL OR c.branch_id=p_branch)
  UNION ALL SELECT i.id FROM actor u JOIN public.stock_counts c ON c.organization_id=u.organization_id
  JOIN public.stock_count_items i ON i.count_id=c.id
  WHERE p_kind='STOCK' AND (c.count_number=p_reference OR c.id::text=p_reference OR i.id::text=p_reference)
 )
 SELECT e.evidence||jsonb_build_object('sourceId',c.id,'branchId',e.branch_id,'branchName',b.branch_name)
 FROM actor u CROSS JOIN candidates c CROSS JOIN LATERAL private_rkj.operations_case_evidence(u.organization_id,p_kind,c.id)e
 JOIN public.branches b ON b.id=e.branch_id
 WHERE (p_branch IS NULL OR e.branch_id=p_branch) AND private_rkj.operations_case_scope(u.id,u.organization_id,e.branch_id)
  AND (p_kind<>'STOCK' OR coalesce((e.evidence->>'difference')::numeric,0)<>0)
 ORDER BY e.evidence->>'updatedAt' DESC,c.id LIMIT 50;
$$;
REVOKE ALL ON FUNCTION public.find_operations_case_sources(text,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.find_operations_case_sources(text,text,uuid) TO authenticated;

CREATE FUNCTION public.open_operations_case(p_kind text,p_id uuid,p_due timestamptz,p_note text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_org uuid; v_branch uuid; v_evidence jsonb; v_case uuid;
BEGIN
 SELECT organization_id INTO v_org FROM public.profiles WHERE id=auth.uid() AND status='ACTIVE';
 SELECT e.branch_id,e.evidence INTO v_branch,v_evidence FROM private_rkj.operations_case_evidence(v_org,p_kind,p_id)e;
 IF NOT coalesce(private_rkj.operations_case_scope(auth.uid(),v_org,v_branch),false) THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Rekod sumber di luar skop atau tidak tersedia';
 END IF;
 IF length(coalesce(btrim(p_note),'')) NOT BETWEEN 1 AND 1000 OR (p_due IS NOT NULL AND NOT isfinite(p_due)) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Catatan atau tarikh akhir tidak sah';
 END IF;
 IF p_kind<>'QR' AND coalesce((v_evidence->>'difference')::numeric,0)=0 THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Rekod sumber tiada perbezaan';
 END IF;
 INSERT INTO public.operations_cases(organization_id,branch_id,source_kind,source_id,opened_by,owner_id,due_at)
 VALUES (v_org,v_branch,p_kind,p_id,auth.uid(),auth.uid(),p_due)
 ON CONFLICT(organization_id,source_kind,source_id) DO NOTHING RETURNING id INTO v_case;
 IF v_case IS NOT NULL THEN
  INSERT INTO public.operations_case_events(id,case_id,actor_id,action,note,after_status,evidence)
  VALUES(gen_random_uuid(),v_case,auth.uid(),'OPEN',btrim(p_note),'DETECTED',v_evidence);
 ELSE
  SELECT id INTO v_case FROM public.operations_cases
  WHERE (organization_id,source_kind,source_id)=(v_org,p_kind,p_id);
 END IF;
 RETURN v_case;
END;
$$;
REVOKE ALL ON FUNCTION public.open_operations_case(text,uuid,timestamptz,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.open_operations_case(text,uuid,timestamptz,text) TO authenticated;

CREATE FUNCTION public.read_operations_cases(p_case uuid DEFAULT NULL,p_branch uuid DEFAULT NULL,p_before timestamptz DEFAULT NULL)
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('id',c.id,'branchId',c.branch_id,'branchName',b.branch_name,'kind',c.source_kind,
  'sourceId',c.source_id,'owner',owner.full_name,'requestedFrom',recipient.full_name,
  'status',c.status,'revision',c.revision,'updatedAt',c.updated_at,'dueAt',c.due_at,
  'mine',c.owner_id=u.id,'openedByMe',c.opened_by=u.id,'openedBy',c.opened_by,'openedByName',opener.full_name,
  'replyMine',c.requested_from=u.id,'canClose',u.role IN ('ADMIN','SUPER_ADMIN'),'canConfirmLoss',u.role='SUPER_ADMIN',
  'evidence',e.evidence,
  'events',CASE WHEN p_case IS NOT NULL THEN (
   SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h."at" DESC,h.id DESC),'[]'::jsonb) FROM (
    SELECT ev.id,ev.action,ev.note,ev.before_status AS "beforeStatus",ev.after_status AS "afterStatus",
     ev.evidence,ev.created_at AS "at",a.full_name AS actor,r.full_name AS recipient
    FROM public.operations_case_events ev JOIN public.profiles a ON a.id=ev.actor_id
    LEFT JOIN public.profiles r ON r.id=ev.recipient_id
    WHERE ev.case_id=c.id ORDER BY ev.created_at DESC,ev.id DESC LIMIT 50
   )h
  ) ELSE '[]'::jsonb END)
 FROM public.profiles u JOIN public.operations_cases c ON c.organization_id=u.organization_id
 JOIN public.branches b ON b.id=c.branch_id JOIN public.profiles owner ON owner.id=c.owner_id
 JOIN public.profiles opener ON opener.id=c.opened_by LEFT JOIN public.profiles recipient ON recipient.id=c.requested_from
 LEFT JOIN LATERAL private_rkj.operations_case_evidence(c.organization_id,c.source_kind,c.source_id)e ON e.branch_id=c.branch_id
 WHERE u.id=auth.uid() AND (p_case IS NULL OR c.id=p_case) AND (p_branch IS NULL OR c.branch_id=p_branch)
  AND (p_before IS NULL OR c.updated_at<p_before)
  AND private_rkj.operations_case_scope(u.id,c.organization_id,c.branch_id)
 ORDER BY c.updated_at DESC,c.id DESC LIMIT 50;
$$;
REVOKE ALL ON FUNCTION public.read_operations_cases(uuid,uuid,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.read_operations_cases(uuid,uuid,timestamptz) TO authenticated;

CREATE FUNCTION public.act_on_operations_case(p_case uuid,p_event uuid,p_revision integer,p_action text,p_note text,p_recipient uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_case public.operations_cases; v_role text; v_next text; v_recipient uuid; v_evidence jsonb;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('REVIEW','REQUEST_INFO','REPLY','ESCALATE','NO_LOSS','CONFIRMED_LOSS')
  OR length(coalesce(btrim(p_note),'')) NOT BETWEEN 1 AND 1000 OR p_event IS NULL THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Tindakan atau sebab tidak sah';
 END IF;
 SELECT * INTO v_case FROM public.operations_cases WHERE id=p_case FOR UPDATE;
 IF NOT FOUND OR NOT private_rkj.operations_case_scope(auth.uid(),v_case.organization_id,v_case.branch_id) THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Kes tidak tersedia dalam skop ini';
 END IF;
 IF EXISTS(SELECT 1 FROM public.operations_case_events
  WHERE id=p_event AND case_id=p_case AND actor_id=auth.uid() AND action=p_action AND note=btrim(p_note)
   AND (p_action NOT IN ('ESCALATE','REQUEST_INFO') OR recipient_id=p_recipient)) THEN RETURN p_event; END IF;
 IF v_case.revision IS DISTINCT FROM p_revision OR v_case.status IN ('CONFIRMED_LOSS','NO_LOSS') THEN
  RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='Kes telah berubah. Muat semula keputusan terkini.';
 END IF;
 IF p_action='REPLY' THEN
  IF v_case.status<>'WAITING_EVIDENCE' OR v_case.requested_from IS DISTINCT FROM auth.uid() THEN
   RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Tiada permintaan bukti untuk pengguna ini';
  END IF;
  v_recipient:=v_case.owner_id;
 ELSE
  IF v_case.owner_id IS DISTINCT FROM auth.uid() THEN
   RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Kes di bawah pemilik tindakan lain';
  END IF;
  IF v_case.status='WAITING_EVIDENCE' AND p_action<>'ESCALATE' THEN
   RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='Kes sedang menunggu jawapan bukti';
  END IF;
 END IF;
 IF p_action IN ('ESCALATE','REQUEST_INFO') THEN
  IF p_recipient IS NULL OR p_recipient=auth.uid()
   OR NOT private_rkj.operations_case_scope(p_recipient,v_case.organization_id,v_case.branch_id)
   OR (p_action='ESCALATE' AND NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_recipient AND role IN ('ADMIN','SUPER_ADMIN'))) THEN
   RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Penerima tidak sah dalam skop kes';
  END IF;
  v_recipient:=p_recipient;
 END IF;
 SELECT e.evidence INTO v_evidence FROM private_rkj.operations_case_evidence(v_case.organization_id,v_case.source_kind,v_case.source_id)e
 WHERE e.branch_id=v_case.branch_id;
 IF p_action IN ('NO_LOSS','CONFIRMED_LOSS') THEN
  SELECT role::text INTO v_role FROM public.profiles WHERE id=auth.uid();
  IF v_role NOT IN ('ADMIN','SUPER_ADMIN') OR (p_action='CONFIRMED_LOSS' AND v_role<>'SUPER_ADMIN') THEN
   RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Keputusan ini memerlukan kuasa HQ yang sah';
  END IF;
  IF v_case.status<>'INVESTIGATING' OR v_evidence IS NULL
   OR (v_case.source_kind='QR' AND p_action='NO_LOSS' AND v_evidence->>'sourceStatus' NOT IN ('VERIFIED','REVERSED'))
   OR ((v_case.source_kind<>'QR' OR p_action='CONFIRMED_LOSS') AND NOT coalesce((v_evidence->>'decisionReady')::boolean,false))
   OR (p_action='CONFIRMED_LOSS' AND coalesce((v_evidence->>'difference')::numeric,0)>=0) THEN
   RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='Bukti sumber belum mencukupi untuk keputusan ini';
  END IF;
 END IF;
 v_next:=CASE WHEN p_action IN ('NO_LOSS','CONFIRMED_LOSS') THEN p_action
  WHEN p_action='REQUEST_INFO' THEN 'WAITING_EVIDENCE' ELSE 'INVESTIGATING' END;
 INSERT INTO public.operations_case_events(id,case_id,actor_id,action,note,before_status,after_status,recipient_id,evidence)
 VALUES(p_event,p_case,auth.uid(),p_action,btrim(p_note),v_case.status,v_next,v_recipient,v_evidence);
 UPDATE public.operations_cases SET status=v_next,revision=revision+1,updated_at=clock_timestamp(),
  owner_id=CASE WHEN p_action='ESCALATE' THEN v_recipient ELSE owner_id END,
  requested_from=CASE WHEN p_action='REQUEST_INFO' THEN v_recipient ELSE NULL END
 WHERE id=p_case;
 INSERT INTO public.audit_logs(organization_id,user_id,action,entity_type,entity_id,old_values,new_values)
 VALUES(v_case.organization_id,auth.uid(),'OPERATIONS_'||p_action,'operations_cases',p_case,
  jsonb_build_object('status',v_case.status,'owner',v_case.owner_id),
  jsonb_build_object('status',v_next,'event_id',p_event,'recipient',v_recipient));
 IF v_recipient IS NOT NULL AND v_recipient<>auth.uid() THEN
  INSERT INTO public.notifications(organization_id,recipient_id,type,title,message,link,entity_type,entity_id)
  VALUES(v_case.organization_id,v_recipient,'PENDING_APPROVAL','Tindakan kes perbezaan','Semak bukti dan tindakan seterusnya.',
   '/approvals?case='||p_case,'operations_cases',p_case);
 END IF;
 RETURN p_event;
END;
$$;
REVOKE ALL ON FUNCTION public.act_on_operations_case(uuid,uuid,integer,text,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.act_on_operations_case(uuid,uuid,integer,text,text,uuid) TO authenticated;

CREATE FUNCTION private_rkj.operations_overdue_candidates(p_at timestamptz,p_kind text DEFAULT NULL,p_id uuid DEFAULT NULL)
RETURNS TABLE(kind text,record_id uuid,org_id uuid,recipient_id uuid,due_at timestamptz,stage text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT 'case',c.id,c.organization_id,u.id,c.due_at,
  CASE WHEN c.status='WAITING_EVIDENCE' THEN 'EVIDENCE_OVERDUE' ELSE 'OVERDUE' END
 FROM public.operations_cases c JOIN public.profiles u ON u.id=coalesce(c.requested_from,c.owner_id)
 WHERE (p_kind IS NULL OR p_kind='case') AND (p_id IS NULL OR c.id=p_id)
  AND c.status IN ('DETECTED','INVESTIGATING','WAITING_EVIDENCE') AND c.due_at<=p_at
  AND private_rkj.operations_case_scope(u.id,c.organization_id,c.branch_id)
 UNION ALL
 SELECT 'approval',r.id,r.organization_id,u.id,deadline.at,'OVERDUE'
 FROM public.approval_requests r
 JOIN public.profiles u ON u.id=r.assigned_to AND u.organization_id=r.organization_id AND u.status='ACTIVE'
 CROSS JOIN LATERAL (
  SELECT r.created_at+CASE
   WHEN r.entity_type IN ('SHIFT','POS_SHIFT_STAFF') THEN interval '60 minutes'
   WHEN r.entity_type IN ('STOCK_TRANSFER','STOCK_ADJUSTMENT','STOCK_WRITE_OFF') THEN interval '90 minutes'
   WHEN r.entity_type IN ('BANK_IN','CASH_RECONCILIATION','VOID_SALE','REFUND') THEN interval '480 minutes'
   WHEN r.entity_type='PAYROLL' THEN interval '48 hours' END AS at
 ) deadline
 LEFT JOIN LATERAL (
  SELECT e.action FROM public.approval_review_events e WHERE e.request_id=r.id
  ORDER BY e.created_at DESC,e.id DESC LIMIT 1
 ) recent ON true
 WHERE (p_kind IS NULL OR p_kind='approval') AND (p_id IS NULL OR r.id=p_id)
  AND r.status='PENDING' AND deadline.at<=p_at AND recent.action IS DISTINCT FROM 'REQUEST_INFO'
  AND (u.role IN ('ADMIN','SUPER_ADMIN')
   OR (u.role='OPERATION_MANAGER' AND r.entity_type IN ('SHIFT','POS_SHIFT_STAFF','STOCK_TRANSFER','STOCK_ADJUSTMENT','STOCK_WRITE_OFF')
    AND private_rkj.operations_case_scope(u.id,r.organization_id,r.branch_id))
   OR (u.role='AREA_MANAGER' AND private_rkj.operations_case_scope(u.id,r.organization_id,r.branch_id)
    AND (r.entity_type IN ('SHIFT','POS_SHIFT_STAFF') OR (r.entity_type='STOCK_TRANSFER' AND EXISTS(
     SELECT 1 FROM public.stock_counts s WHERE (s.id,s.organization_id)=(r.entity_id,r.organization_id))))))
 UNION ALL
 SELECT 'approval',r.id,r.organization_id,u.id,deadline.at,'EVIDENCE_OVERDUE'
 FROM public.approval_requests r
 JOIN LATERAL (
  SELECT e.action,e.recipient_id,e.created_at FROM public.approval_review_events e WHERE e.request_id=r.id
  ORDER BY e.created_at DESC,e.id DESC LIMIT 1
 ) recent ON recent.action='REQUEST_INFO' AND recent.recipient_id=r.requested_by
 JOIN public.profiles u ON u.id=r.requested_by AND u.organization_id=r.organization_id AND u.status='ACTIVE'
 CROSS JOIN LATERAL (
  SELECT recent.created_at+CASE
   WHEN r.entity_type IN ('SHIFT','POS_SHIFT_STAFF') THEN interval '60 minutes'
   WHEN r.entity_type IN ('STOCK_TRANSFER','STOCK_ADJUSTMENT','STOCK_WRITE_OFF') THEN interval '90 minutes'
   WHEN r.entity_type IN ('BANK_IN','CASH_RECONCILIATION','VOID_SALE','REFUND') THEN interval '480 minutes'
   WHEN r.entity_type='PAYROLL' THEN interval '48 hours' END AS at
 ) deadline
 WHERE (p_kind IS NULL OR p_kind='approval') AND (p_id IS NULL OR r.id=p_id)
  AND r.status='PENDING' AND deadline.at<=p_at;
$$;
REVOKE ALL ON FUNCTION private_rkj.operations_overdue_candidates(timestamptz,text,uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.process_operations_overdue_reminders(p_dry_run boolean DEFAULT true,p_at timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_at timestamptz:=coalesce(p_at,statement_timestamp()); v_item record; v_latest record;
 v_found integer:=0; v_sent integer:=0; v_preview jsonb:='[]'::jsonb;
BEGIN
 IF NOT isfinite(v_at) OR (p_dry_run IS NOT TRUE AND p_at IS NOT NULL) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Masa simulasi hanya untuk semakan';
 END IF;
 FOR v_item IN
  SELECT c.* FROM private_rkj.operations_overdue_candidates(v_at)c WHERE NOT EXISTS(
   SELECT 1 FROM public.operations_reminder_deliveries d
   WHERE (d.record_kind,d.record_id,d.recipient_id,d.stage)=(c.kind,c.record_id,c.recipient_id,c.stage))
  ORDER BY c.due_at,c.kind,c.record_id LIMIT 100
 LOOP
  v_found:=v_found+1;
  IF p_dry_run IS DISTINCT FROM false THEN
   v_preview:=v_preview||jsonb_build_object('kind',v_item.kind,'recordId',v_item.record_id,
    'recipientId',v_item.recipient_id,'dueAt',v_item.due_at,'stage',v_item.stage);
   CONTINUE;
  END IF;
  IF v_item.kind='case' THEN
   PERFORM 1 FROM public.operations_cases WHERE id=v_item.record_id FOR UPDATE SKIP LOCKED;
  ELSE
   PERFORM 1 FROM public.approval_requests WHERE id=v_item.record_id FOR UPDATE SKIP LOCKED;
  END IF;
  IF NOT FOUND THEN CONTINUE; END IF;
  SELECT * INTO v_latest FROM private_rkj.operations_overdue_candidates(v_at,v_item.kind,v_item.record_id);
  IF NOT FOUND THEN CONTINUE; END IF;
  INSERT INTO public.operations_reminder_deliveries(record_kind,record_id,recipient_id,stage)
  VALUES(v_latest.kind,v_latest.record_id,v_latest.recipient_id,v_latest.stage) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN CONTINUE; END IF;
  INSERT INTO public.notifications(organization_id,recipient_id,type,title,message,link,entity_type,entity_id)
  VALUES(v_latest.org_id,v_latest.recipient_id,'PENDING_APPROVAL','Tindakan lewat',
   CASE WHEN v_latest.stage='EVIDENCE_OVERDUE' THEN 'Bukti yang diminta masih belum diterima.'
    ELSE 'Rekod ini telah melepasi tarikh tindakan.' END,
   CASE WHEN v_latest.kind='case' THEN '/approvals?case=' ELSE '/approvals?request=' END||v_latest.record_id,
   CASE WHEN v_latest.kind='case' THEN 'operations_cases' ELSE 'approval_requests' END,v_latest.record_id);
  v_sent:=v_sent+1;
 END LOOP;
 RETURN jsonb_build_object('dryRun',p_dry_run IS DISTINCT FROM false,'candidates',v_found,'sent',v_sent,'recipients',v_preview);
END;
$$;
REVOKE ALL ON FUNCTION public.process_operations_overdue_reminders(boolean,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.process_operations_overdue_reminders(boolean,timestamptz) TO service_role;
