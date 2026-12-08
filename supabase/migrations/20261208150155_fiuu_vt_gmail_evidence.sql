-- Gmail evidence is stored independently of Fiuu callbacks and bank settlement.
SET lock_timeout = '5s';
CREATE SCHEMA fiuu_gmail;
REVOKE ALL ON SCHEMA fiuu_gmail FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA fiuu_gmail TO service_role;

CREATE TABLE fiuu_gmail.controls (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id),
  automation_enabled boolean NOT NULL DEFAULT false,
  posting_enabled boolean NOT NULL DEFAULT false,
  emergency_stopped boolean NOT NULL DEFAULT false,
  authorized_by uuid REFERENCES public.profiles(id),
  scan_requested boolean NOT NULL DEFAULT false,
  retry_after timestamptz,
  failure_count integer NOT NULL DEFAULT 0,
  range_start timestamptz,
  range_end timestamptz,
  page_token text,
  scanned_through timestamptz,
  last_success_at timestamptz,
  scheduler_heartbeat timestamptz,
  scheduler_request_id bigint,
  scheduler_error text,
  run_id uuid,
  lease_until timestamptz,
  CHECK (NOT posting_enabled OR (automation_enabled AND authorized_by IS NOT NULL)),
  CHECK (NOT emergency_stopped OR NOT automation_enabled)
);

CREATE TABLE fiuu_gmail.receipts (
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  message_id text NOT NULL CHECK (message_id ~ '^[a-f0-9]{10,32}$'),
  payment_id uuid NOT NULL REFERENCES public.pos_online_payments(id),
  order_id text NOT NULL CHECK (order_id ~ '^RKJ_[0-9A-F]{32}$'),
  reference text NOT NULL CHECK (reference ~ '^[0-9]{6,30}$'),
  merchant text NOT NULL CHECK (length(merchant) BETWEEN 1 AND 180),
  amount_rm numeric(12,2) NOT NULL CHECK (amount_rm > 0),
  paid_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  match_status text NOT NULL CHECK (match_status IN ('MATCHED','MERCHANT','AMOUNT','REFERENCE','TIME','STATE','DUPLICATE')),
  posted_at timestamptz,
  transaction_id uuid REFERENCES public.pos_transactions(id),
  posting_error text,
  posting_attempts integer NOT NULL DEFAULT 0,
  posting_retry_after timestamptz,
  PRIMARY KEY (organization_id, message_id)
);
CREATE INDEX fiuu_gmail_receipts_payment ON fiuu_gmail.receipts (organization_id, payment_id);
CREATE INDEX fiuu_gmail_receipts_reference ON fiuu_gmail.receipts (organization_id, reference);
CREATE UNIQUE INDEX fiuu_gmail_receipts_posted_payment ON fiuu_gmail.receipts (payment_id) WHERE posted_at IS NOT NULL;
CREATE UNIQUE INDEX fiuu_gmail_receipts_posted_reference ON fiuu_gmail.receipts (reference) WHERE posted_at IS NOT NULL;

CREATE TABLE fiuu_gmail.runs (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING','SUCCEEDED','FAILED','INTERRUPTED')),
  pages integer NOT NULL DEFAULT 0,
  messages integer NOT NULL DEFAULT 0,
  error_code text
);
CREATE INDEX fiuu_gmail_runs_history ON fiuu_gmail.runs (organization_id, started_at DESC);

ALTER TABLE fiuu_gmail.controls ENABLE ROW LEVEL SECURITY;
ALTER TABLE fiuu_gmail.receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE fiuu_gmail.runs ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA fiuu_gmail TO service_role;

CREATE FUNCTION fiuu_gmail.match_payment(p_payment public.pos_online_payments, p_merchant text,
  p_reference text, p_amount numeric, p_paid_at timestamptz)
RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE
    WHEN p_payment.status <> 'QUARANTINED' OR NOT p_payment.fiuu_vt_review_required
      OR COALESCE(p_payment.fiuu_vt_reconciliation_state,'') NOT IN ('PROVIDER_ERROR_REVIEW','LATE_SUCCESS_REVIEW')
      OR p_payment.transaction_id IS NOT NULL OR p_payment.paid_at IS NOT NULL THEN 'STATE'
    WHEN NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = p_payment.branch_id
      AND b.organization_id = p_payment.organization_id
      AND lower(regexp_replace(btrim(b.branch_name), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(p_merchant), '\s+', ' ', 'g')))
      THEN 'MERCHANT'
    WHEN p_payment.amount_rm IS DISTINCT FROM p_amount THEN 'AMOUNT'
    WHEN (p_payment.provider_transaction_id IS NOT NULL AND p_payment.provider_transaction_id <> p_reference)
      OR (p_payment.gateway_ref IS NOT NULL AND p_payment.gateway_ref <> p_reference
        AND p_payment.gateway_ref IS DISTINCT FROM p_payment.provider_order_id) THEN 'REFERENCE'
    WHEN p_payment.expires_at IS NULL OR p_paid_at < p_payment.created_at - interval '1 minute'
      OR p_paid_at > p_payment.expires_at OR p_paid_at > now() THEN 'TIME'
    WHEN EXISTS (SELECT 1 FROM public.pos_online_payments other WHERE other.id <> p_payment.id
      AND (other.provider_transaction_id = p_reference OR other.gateway_ref = p_reference)) THEN 'DUPLICATE'
    ELSE 'MATCHED' END;
$$;
REVOKE ALL ON FUNCTION fiuu_gmail.match_payment(public.pos_online_payments, text, text, numeric, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fiuu_gmail.match_payment(public.pos_online_payments, text, text, numeric, timestamptz) TO service_role;

CREATE FUNCTION public.fiuu_gmail_control(p_organization_id uuid, p_actor_id uuid, p_action text)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  v_role text;
BEGIN
  SELECT role::text INTO v_role FROM public.profiles WHERE id = p_actor_id
    AND organization_id = p_organization_id AND status = 'ACTIVE';
  IF v_role IS NULL OR v_role NOT IN ('SUPER_ADMIN','FINANCE')
    OR (p_action IN ('scan_only','enable_posting','disable','reset_stop') AND v_role <> 'SUPER_ADMIN') THEN
    RAISE EXCEPTION 'Finance reconciliation permission denied' USING ERRCODE = '42501';
  END IF;
  IF p_action NOT IN ('scan','scan_only','enable_posting','disable','stop','reset_stop') OR p_action IS NULL THEN
    RAISE EXCEPTION 'Invalid reconciliation action';
  END IF;
  INSERT INTO fiuu_gmail.controls (organization_id) VALUES (p_organization_id) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM fiuu_gmail.controls WHERE organization_id = p_organization_id FOR UPDATE;
  IF p_action IN ('scan','scan_only','enable_posting') AND EXISTS (
    SELECT 1 FROM fiuu_gmail.controls WHERE organization_id = p_organization_id AND emergency_stopped
  ) THEN RAISE EXCEPTION 'Emergency stop is active'; END IF;
  UPDATE fiuu_gmail.controls
  SET scan_requested = CASE WHEN p_action = 'scan' THEN true WHEN p_action IN ('disable','stop','reset_stop') THEN false ELSE scan_requested END,
      automation_enabled = CASE WHEN p_action IN ('scan_only','enable_posting') THEN true WHEN p_action <> 'scan' THEN false ELSE automation_enabled END,
      posting_enabled = CASE WHEN p_action = 'enable_posting' THEN true WHEN p_action <> 'scan' THEN false ELSE posting_enabled END,
      emergency_stopped = CASE WHEN p_action = 'stop' THEN true WHEN p_action = 'reset_stop' THEN false ELSE emergency_stopped END,
      authorized_by = CASE WHEN p_action = 'enable_posting' THEN p_actor_id WHEN p_action <> 'scan' THEN NULL ELSE authorized_by END,
      retry_after = CASE WHEN p_action IN ('scan','scan_only','enable_posting') THEN NULL ELSE retry_after END,
      -- An explicit full scan replaces the pagination checkpoint. Any in-flight
      -- request loses its lease and can no longer save evidence or its cursor.
      run_id = CASE WHEN p_action IN ('stop','disable','scan') THEN NULL ELSE run_id END,
      lease_until = CASE WHEN p_action IN ('stop','disable','scan') THEN NULL ELSE lease_until END,
      range_start = CASE WHEN p_action = 'scan' THEN NULL ELSE range_start END,
      range_end = CASE WHEN p_action = 'scan' THEN NULL ELSE range_end END,
      page_token = CASE WHEN p_action = 'scan' THEN NULL ELSE page_token END,
      scanned_through = CASE WHEN p_action = 'scan' THEN NULL ELSE scanned_through END
  WHERE organization_id = p_organization_id;
  IF p_action IN ('stop','disable','scan') THEN
    UPDATE fiuu_gmail.runs SET status = 'INTERRUPTED', finished_at = clock_timestamp(), error_code = 'OPERATOR_CONTROL'
    WHERE organization_id = p_organization_id AND status = 'RUNNING';
  END IF;
  INSERT INTO public.audit_logs (organization_id, user_id, action, entity_type, entity_id, new_values)
  VALUES (p_organization_id, p_actor_id, 'FIUU_GMAIL_CONTROL', 'fiuu_gmail', p_organization_id, jsonb_build_object('action', p_action));
END;
$$;

CREATE FUNCTION public.fiuu_gmail_claim(p_organization_id uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  v_settings fiuu_gmail.controls%ROWTYPE;
  v_id uuid := gen_random_uuid();
  v_now timestamptz := date_trunc('second', clock_timestamp());
  v_start timestamptz;
  v_end timestamptz;
BEGIN
  SELECT * INTO v_settings FROM fiuu_gmail.controls WHERE organization_id = p_organization_id FOR UPDATE SKIP LOCKED;
  IF NOT FOUND OR v_settings.emergency_stopped OR NOT (v_settings.automation_enabled OR v_settings.scan_requested)
    OR v_settings.retry_after > v_now OR v_settings.lease_until > v_now THEN RETURN NULL; END IF;

  IF v_settings.run_id IS NOT NULL THEN
    UPDATE fiuu_gmail.runs SET status = 'INTERRUPTED', finished_at = v_now, error_code = 'LEASE_EXPIRED'
    WHERE id = v_settings.run_id AND status = 'RUNNING';
  END IF;
  v_start := COALESCE(v_settings.range_start, v_settings.scanned_through - interval '15 minutes');
  IF v_start IS NULL THEN
    SELECT date_trunc('second', min(created_at)) - interval '1 day' INTO v_start FROM public.pos_online_payments
    WHERE organization_id = p_organization_id AND provider = 'fiuu_vt'
      AND status = 'QUARANTINED' AND fiuu_vt_review_required;
  END IF;
  v_start := LEAST(COALESCE(v_start, v_now - interval '1 hour'), v_now - interval '1 minute');
  v_end := COALESCE(v_settings.range_end, LEAST(v_start + interval '1 day', v_now));
  INSERT INTO fiuu_gmail.runs (id, organization_id) VALUES (v_id, p_organization_id);
  UPDATE fiuu_gmail.controls SET run_id = v_id, lease_until = v_now + interval '55 seconds',
    range_start = v_start, range_end = v_end WHERE organization_id = p_organization_id;
  RETURN jsonb_build_object('id', v_id, 'after', extract(epoch from v_start)::bigint,
    'before', extract(epoch from v_end)::bigint, 'pageToken', v_settings.page_token);
END;
$$;

CREATE FUNCTION public.fiuu_gmail_finish(p_organization_id uuid, p_run_id uuid,
  p_messages integer, p_next_page text, p_error text)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  v_settings fiuu_gmail.controls%ROWTYPE;
  v_now timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO v_settings FROM fiuu_gmail.controls WHERE organization_id = p_organization_id
    AND run_id = p_run_id AND lease_until > v_now FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_messages IS NULL OR p_messages NOT BETWEEN 0 AND 50 OR length(p_next_page) > 1000
    OR (p_error IS NOT NULL AND p_error !~ '^[A-Z0-9_]{1,80}$') THEN RAISE EXCEPTION 'Invalid scan result'; END IF;
  UPDATE fiuu_gmail.runs SET finished_at = v_now, pages = CASE WHEN p_error IS NULL THEN 1 ELSE 0 END,
    messages = p_messages, error_code = p_error,
    status = CASE WHEN v_settings.emergency_stopped THEN 'INTERRUPTED' WHEN p_error IS NULL THEN 'SUCCEEDED' ELSE 'FAILED' END
    WHERE id = p_run_id;
  IF v_settings.emergency_stopped THEN
    UPDATE fiuu_gmail.controls SET run_id = NULL, lease_until = NULL WHERE organization_id = p_organization_id;
  ELSIF p_error IS NOT NULL THEN
    UPDATE fiuu_gmail.controls SET run_id = NULL, lease_until = NULL,
      -- Gmail page tokens may expire. Replaying the window is idempotent.
      page_token = CASE WHEN p_error = 'GMAIL_API_HTTP_400' THEN NULL ELSE page_token END,
      failure_count = LEAST(failure_count + 1, 10),
      retry_after = v_now + make_interval(secs => LEAST(900, 60 * (1 << LEAST(failure_count, 4))))
    WHERE organization_id = p_organization_id;
  ELSE
    UPDATE fiuu_gmail.controls SET run_id = NULL, lease_until = NULL, failure_count = 0, retry_after = NULL,
      last_success_at = v_now, page_token = p_next_page,
      scan_requested = scan_requested AND (p_next_page IS NOT NULL OR range_end < v_now - interval '2 minutes'),
      scanned_through = CASE WHEN p_next_page IS NULL THEN range_end ELSE scanned_through END,
      range_start = CASE WHEN p_next_page IS NULL THEN NULL ELSE range_start END,
      range_end = CASE WHEN p_next_page IS NULL THEN NULL ELSE range_end END
    WHERE organization_id = p_organization_id;
  END IF;
  RETURN true;
END;
$$;

CREATE FUNCTION public.fiuu_gmail_record(p_organization_id uuid, p_run_id uuid, p_evidence jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  v_payment public.pos_online_payments%ROWTYPE;
  v_message text := p_evidence->>'gmailMessageId';
  v_order text := p_evidence->>'orderId';
  v_reference text := p_evidence->>'transactionId';
  v_merchant text := p_evidence->>'merchant';
  v_amount numeric;
  v_paid_at timestamptz;
  v_received_at timestamptz;
BEGIN
  PERFORM 1 FROM fiuu_gmail.controls WHERE organization_id = p_organization_id AND run_id = p_run_id
    AND lease_until > clock_timestamp() AND NOT emergency_stopped AND (automation_enabled OR scan_requested) FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_message IS NULL OR v_message !~ '^[a-f0-9]{10,32}$'
    OR v_order IS NULL OR v_order !~ '^RKJ_[0-9A-F]{32}$'
    OR v_reference IS NULL OR v_reference !~ '^[0-9]{6,30}$'
    OR v_merchant IS NULL OR length(v_merchant) NOT BETWEEN 1 AND 180
    OR COALESCE(p_evidence->>'amount','') !~ '^[0-9]{1,10}\.[0-9]{2}$'
    OR p_evidence->>'method' IS DISTINCT FROM 'DuitNow QR Offline'
    OR p_evidence->>'status' IS DISTINCT FROM 'SUCCESS'
    OR p_evidence->>'currency' IS DISTINCT FROM 'MYR'
    OR p_evidence->'authentication' IS DISTINCT FROM '{"receiver":"mx.google.com","dkim":"pass","spf":"pass","dmarc":"pass"}'::jsonb
  THEN RAISE EXCEPTION 'Invalid Gmail evidence'; END IF;
  v_amount := (p_evidence->>'amount')::numeric;
  v_paid_at := (p_evidence->>'paidAt')::timestamptz;
  v_received_at := (p_evidence->>'receivedAt')::timestamptz;
  IF v_amount <= 0 OR v_paid_at IS NULL OR v_received_at IS NULL OR NOT isfinite(v_paid_at) OR NOT isfinite(v_received_at)
    OR v_paid_at > v_received_at + interval '1 minute' OR v_received_at > clock_timestamp() + interval '1 minute'
    THEN RAISE EXCEPTION 'Invalid Gmail evidence time or amount'; END IF;
  -- Serialize against POS/Finance decisions before attaching success evidence.
  PERFORM s.id FROM public.pos_shifts s JOIN public.pos_online_payments p ON p.shift_id = s.id
    WHERE p.organization_id = p_organization_id AND p.provider = 'fiuu_vt' AND p.provider_order_id = v_order
      AND p.status = 'QUARANTINED' AND p.fiuu_vt_review_required FOR UPDATE OF s;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO v_payment FROM public.pos_online_payments WHERE organization_id = p_organization_id
    AND provider = 'fiuu_vt' AND provider_order_id = v_order FOR UPDATE;
  IF NOT FOUND OR v_payment.status <> 'QUARANTINED' OR NOT v_payment.fiuu_vt_review_required THEN RETURN false; END IF;
  INSERT INTO fiuu_gmail.receipts (organization_id, message_id, payment_id, order_id, reference, merchant,
    amount_rm, paid_at, received_at, match_status)
  VALUES (p_organization_id, v_message, v_payment.id, v_order, v_reference, v_merchant, v_amount, v_paid_at, v_received_at,
    fiuu_gmail.match_payment(v_payment, v_merchant, v_reference, v_amount, v_paid_at))
  ON CONFLICT (organization_id, message_id) DO NOTHING;
  UPDATE fiuu_gmail.receipts r SET match_status = 'DUPLICATE'
  WHERE r.organization_id = p_organization_id AND r.posted_at IS NULL
    AND (r.payment_id = v_payment.id OR r.reference = v_reference)
    AND EXISTS (SELECT 1 FROM fiuu_gmail.receipts other WHERE other.organization_id = r.organization_id
      AND other.message_id <> r.message_id AND (other.payment_id = r.payment_id OR other.reference = r.reference));
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.fiuu_gmail_control(uuid,uuid,text), public.fiuu_gmail_claim(uuid),
  public.fiuu_gmail_finish(uuid,uuid,integer,text,text), public.fiuu_gmail_record(uuid,uuid,jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fiuu_gmail_control(uuid,uuid,text), public.fiuu_gmail_claim(uuid),
  public.fiuu_gmail_finish(uuid,uuid,integer,text,text), public.fiuu_gmail_record(uuid,uuid,jsonb)
  TO service_role;

CREATE FUNCTION public.fiuu_gmail_post(p_organization_id uuid, p_message_id text, p_actor_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  v_control fiuu_gmail.controls%ROWTYPE;
  v_evidence fiuu_gmail.receipts%ROWTYPE;
  v_shift public.pos_shifts%ROWTYPE;
  v_payment public.pos_online_payments%ROWTYPE;
  v_actor uuid;
  v_now timestamptz := clock_timestamp();
  v_error text;
  v_result jsonb;
  v_sale uuid;
BEGIN
  SELECT * INTO v_control FROM fiuu_gmail.controls WHERE organization_id = p_organization_id FOR UPDATE;
  IF NOT FOUND OR v_control.emergency_stopped THEN RETURN jsonb_build_object('status','STOPPED'); END IF;
  IF p_actor_id IS NULL AND NOT v_control.posting_enabled THEN RETURN jsonb_build_object('status','DISABLED'); END IF;
  v_actor := COALESCE(p_actor_id, v_control.authorized_by);
  PERFORM 1 FROM public.profiles WHERE id = v_actor AND organization_id = p_organization_id AND status = 'ACTIVE'
    AND role::text IN ('SUPER_ADMIN','FINANCE') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Finance posting permission denied' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_evidence FROM fiuu_gmail.receipts WHERE organization_id = p_organization_id AND message_id = p_message_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','NO_EVIDENCE'); END IF;
  IF v_evidence.posted_at IS NOT NULL THEN
    RETURN jsonb_build_object('status','PAID','transaction_id',v_evidence.transaction_id,'reused',true);
  END IF;
  IF v_evidence.match_status <> 'MATCHED' THEN RETURN jsonb_build_object('status','CONFLICT'); END IF;
  IF v_control.scanned_through IS NULL OR v_control.scanned_through < GREATEST(v_evidence.received_at, v_now - interval '5 minutes') THEN
    RETURN jsonb_build_object('status','SCAN_INCOMPLETE');
  END IF;
  IF p_actor_id IS NULL AND (v_evidence.posting_attempts >= 4 OR v_evidence.posting_retry_after > v_now) THEN
    RETURN jsonb_build_object('status','REVIEW');
  END IF;

  BEGIN
    SELECT s.* INTO STRICT v_shift FROM public.pos_shifts s JOIN public.pos_online_payments p ON p.shift_id = s.id
    WHERE p.id = v_evidence.payment_id AND s.organization_id = p_organization_id FOR UPDATE OF s;
    SELECT * INTO STRICT v_payment FROM public.pos_online_payments WHERE id = v_evidence.payment_id
      AND shift_id = v_shift.id AND branch_id = v_shift.branch_id AND organization_id = p_organization_id AND provider = 'fiuu_vt' FOR UPDATE;
    PERFORM 1 FROM public.pos_fiuu_vt_attempts a WHERE a.payment_id = v_payment.id ORDER BY a.id FOR UPDATE;
    v_error := fiuu_gmail.match_payment(v_payment, v_evidence.merchant, v_evidence.reference, v_evidence.amount_rm, v_evidence.paid_at);
    IF v_error = 'MATCHED' THEN v_error := NULL; END IF;
    IF v_error IS NULL AND (
      v_payment.provider_order_id IS DISTINCT FROM v_evidence.order_id
      OR v_payment.fiuu_vt_reconciliation_state IS NULL
      OR v_payment.sale_payload->>'payment_method' IS DISTINCT FROM 'QR'
      OR v_payment.sale_payload->'cash_amount' IS DISTINCT FROM '0'::jsonb
      OR v_payment.sale_payload->'qr_amount' IS DISTINCT FROM to_jsonb(v_evidence.amount_rm)
      OR jsonb_typeof(v_payment.sale_payload->'pricing_snapshot') IS DISTINCT FROM 'array'
      OR NULLIF(v_payment.sale_payload->>'cart_session_id','') IS NULL
      OR v_shift.status NOT IN ('OPEN','CLOSED')
      OR (v_shift.status = 'CLOSED' AND NOT EXISTS (
        SELECT 1 FROM public.pos_fiuu_vt_shift_closures c WHERE c.shift_id = v_shift.id
          AND c.organization_id = p_organization_id AND c.branch_id = v_payment.branch_id
          AND v_payment.id = ANY(c.review_payment_ids)
      ))
    ) THEN v_error := 'ORIGINAL_SALE_REVIEW'; END IF;
    IF v_error IS NULL AND EXISTS (
      SELECT 1 FROM public.pos_fiuu_vt_attempts a WHERE a.payment_id = v_payment.id AND (
        a.state = 'RECEIVED' OR (a.state IN ('PREPARED','LAUNCHED') AND COALESCE(a.launch_lease_expires_at,a.expires_at) > v_now)
        OR (a.processing_lease_token IS NOT NULL AND a.processing_lease_expires_at > v_now)
      )
    ) THEN v_error := 'CALLBACK_ACTIVE'; END IF;
    IF v_error IS NULL AND EXISTS (
      SELECT 1 FROM public.pos_fiuu_vt_attempts a WHERE a.payment_id = v_payment.id AND a.state IN ('CONSUMED','QUARANTINED')
        AND ((a.op_type IN ('VOID','STATUS') AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(jsonb_build_array(a.result_json,a.result_json->'first',a.result_json->'replay')) j
          WHERE j->>'status' IN ('11','44','55') OR (a.op_type = 'VOID' AND j->>'status' = '00')
        )) OR (a.op_type IN ('SALE','STATUS') AND a.result_json->>'status' = '00'
          AND a.result_json->>'transactionId' IS DISTINCT FROM v_evidence.reference))
    ) THEN v_error := 'PROVIDER_CONFLICT'; END IF;
    IF v_error IS NULL AND (EXISTS (
      SELECT 1 FROM fiuu_gmail.receipts other WHERE other.organization_id = p_organization_id
        AND other.message_id <> v_evidence.message_id AND (other.payment_id = v_payment.id OR other.reference = v_evidence.reference)
    ) OR EXISTS (
      SELECT 1 FROM public.pos_transactions t WHERE t.organization_id = p_organization_id AND t.branch_id = v_payment.branch_id
        AND t.status = 'COMPLETED' AND t.qr_amount = v_evidence.amount_rm
        AND t.created_at BETWEEN v_evidence.paid_at - interval '90 seconds' AND v_evidence.paid_at + interval '90 seconds'
    )) THEN v_error := 'DUPLICATE_REVIEW'; END IF;

    IF v_error IS NULL THEN
      -- The existing resolver owns stock, sales, QR, receipts, audit and original-shift adjustments.
      -- Its ledger timestamps remain actual posting times. Gmail's payment time stays in the evidence.
      v_result := public.resolve_pos_fiuu_vt_review_for_shift(v_payment.id, v_actor, 'CONFIRMED_CHARGED',
        v_evidence.reference, CASE WHEN p_actor_id IS NULL THEN 'Gmail Fiuu verified; automation authorized by Finance HQ.'
          ELSE 'Gmail Fiuu verified and matched by Finance HQ.' END);
      SELECT p.transaction_id INTO STRICT v_sale FROM public.pos_online_payments p
        JOIN public.pos_transactions t ON t.id = p.transaction_id
        JOIN public.pos_receipts r ON r.transaction_id = t.id
        JOIN public.pos_payments pay ON pay.transaction_id = t.id AND pay.payment_method = 'QR' AND pay.amount = v_evidence.amount_rm
        WHERE p.id = v_payment.id AND p.status = 'PAID' AND NOT p.fiuu_vt_review_required
          AND p.provider_transaction_id = v_evidence.reference AND t.status = 'COMPLETED'
          AND t.shift_id = v_shift.id AND t.organization_id = p_organization_id AND t.branch_id = v_payment.branch_id
          AND t.total = v_evidence.amount_rm AND t.qr_amount = v_evidence.amount_rm AND t.cash_amount = 0;
      IF (v_result->>'reused')::boolean IS DISTINCT FROM false THEN RAISE EXCEPTION 'Unexpected existing posting'; END IF;
      UPDATE fiuu_gmail.receipts SET posted_at = clock_timestamp(), transaction_id = v_sale, posting_error = NULL,
        posting_retry_after = NULL WHERE organization_id = p_organization_id AND message_id = p_message_id;
      UPDATE public.pos_online_payments SET fiuu_vt_review_evidence = public.append_pos_fiuu_vt_review_event(
        fiuu_vt_review_evidence, jsonb_build_object('eventType','FIUU_GMAIL_RECONCILED','source','GMAIL_FIUU',
        'gmailMessageId',v_evidence.message_id,'providerPaidAt',v_evidence.paid_at,'postedAt',clock_timestamp(),
        'settlementStatus','UNVERIFIED','automated',p_actor_id IS NULL)) WHERE id = v_payment.id;
      INSERT INTO public.audit_logs (organization_id, user_id, action, entity_type, entity_id, new_values)
      VALUES (p_organization_id,v_actor,'FIUU_GMAIL_RECONCILED','pos_online_payments',v_payment.id,
        jsonb_build_object('gmailMessageId',v_evidence.message_id,'transactionId',v_sale,'automated',p_actor_id IS NULL));
      RETURN jsonb_build_object('status','PAID','transaction_id',v_sale,'reused',false);
    END IF;
  EXCEPTION
    WHEN unique_violation THEN v_error := 'DUPLICATE_REVIEW';
    WHEN deadlock_detected OR serialization_failure OR lock_not_available THEN v_error := 'RETRYABLE_DATABASE';
    WHEN OTHERS THEN v_error := 'LEDGER_REVIEW';
  END;

  UPDATE fiuu_gmail.receipts SET posting_error = v_error,
    posting_attempts = CASE WHEN v_error IN ('CALLBACK_ACTIVE','RETRYABLE_DATABASE') THEN LEAST(posting_attempts + 1, 4) ELSE 4 END,
    posting_retry_after = CASE WHEN v_error IN ('CALLBACK_ACTIVE','RETRYABLE_DATABASE')
      THEN v_now + make_interval(secs => 60 * (1 << LEAST(posting_attempts, 3))) END
  WHERE organization_id = p_organization_id AND message_id = p_message_id;
  RETURN jsonb_build_object('status','REVIEW','reason',v_error);
END;
$$;

CREATE FUNCTION public.fiuu_gmail_post_queue(p_organization_id uuid)
RETURNS SETOF text LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT r.message_id FROM fiuu_gmail.receipts r JOIN fiuu_gmail.controls c USING (organization_id)
  WHERE r.organization_id = p_organization_id AND c.posting_enabled AND NOT c.emergency_stopped
    AND c.scanned_through >= GREATEST(r.received_at, now() - interval '5 minutes')
    AND r.match_status = 'MATCHED' AND r.posted_at IS NULL AND r.posting_attempts < 4
    AND COALESCE(r.posting_retry_after,'-infinity') <= now()
  ORDER BY r.received_at LIMIT 5;
$$;

REVOKE ALL ON FUNCTION public.fiuu_gmail_post(uuid,text,uuid), public.fiuu_gmail_post_queue(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fiuu_gmail_post(uuid,text,uuid), public.fiuu_gmail_post_queue(uuid) TO service_role;

CREATE FUNCTION public.fiuu_gmail_dashboard(p_organization_id uuid, p_actor_id uuid, p_branch text DEFAULT NULL,
  p_from date DEFAULT NULL, p_through date DEFAULT NULL, p_shift text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE
  v_settings fiuu_gmail.controls%ROWTYPE;
  v_data jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_actor_id AND organization_id = p_organization_id
    AND status = 'ACTIVE' AND role::text IN ('SUPER_ADMIN','FINANCE')) THEN
    RAISE EXCEPTION 'Finance reconciliation permission denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_settings FROM fiuu_gmail.controls WHERE organization_id = p_organization_id;
  WITH queue AS MATERIALIZED (
    SELECT p.id, p.amount_rm, p.status = 'QUARANTINED' AS quarantined,
      p.provider_order_id AS order_id, p.created_at, b.branch_code, b.branch_name, s.shift_number,
      s.status::text AS shift_status, (p.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS business_date
    FROM public.pos_online_payments p
    JOIN public.branches b ON b.id = p.branch_id AND b.organization_id = p.organization_id
    JOIN public.pos_shifts s ON s.id = p.shift_id AND s.organization_id = p.organization_id AND s.branch_id = p.branch_id
    WHERE p.provider = 'fiuu_vt' AND p.organization_id = p_organization_id AND (
      (p.status = 'QUARANTINED' AND p.fiuu_vt_review_required) OR EXISTS (
        SELECT 1 FROM fiuu_gmail.receipts r WHERE r.organization_id = p_organization_id AND r.payment_id = p.id AND r.posted_at IS NOT NULL
      )
    ) AND (p_branch IS NULL OR b.branch_code = p_branch)
    AND (p_from IS NULL OR p.created_at >= p_from::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur')
    AND (p_through IS NULL OR p.created_at < (p_through + 1)::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur')
    AND (p_shift IS NULL OR s.status::text = p_shift)
  ), evidence_summary AS (
    SELECT q.*, EXISTS (SELECT 1 FROM fiuu_gmail.receipts r WHERE r.organization_id = p_organization_id
      AND r.payment_id = q.id AND r.match_status = 'MATCHED') AS matched,
      EXISTS (SELECT 1 FROM fiuu_gmail.receipts r WHERE r.organization_id = p_organization_id
      AND r.payment_id = q.id AND r.posted_at IS NOT NULL) AS recovered
    FROM queue q
  ), breakdown AS (
    SELECT branch_code, branch_name, business_date, shift_number, shift_status,
      count(*) FILTER (WHERE quarantined) AS quarantined, count(*) FILTER (WHERE matched) AS matched,
      count(*) FILTER (WHERE recovered) AS recovered,
      COALESCE(sum(amount_rm) FILTER (WHERE quarantined),0) AS outstanding_rm,
      COALESCE(sum(amount_rm) FILTER (WHERE recovered),0) AS recovered_rm
    FROM evidence_summary GROUP BY branch_code, branch_name, business_date, shift_number, shift_status
    ORDER BY business_date DESC, branch_code, shift_number LIMIT 500
  ), evidence AS (
    SELECT r.message_id, r.order_id, r.reference, r.merchant, r.amount_rm, r.paid_at, r.received_at,
      r.match_status, r.posting_error, r.posted_at, q.branch_code, q.branch_name, q.shift_number,
      q.shift_status, 'MYR' AS currency, 'DuitNow QR Offline' AS payment_method,
      'UNVERIFIED' AS settlement_status, 'PASS' AS email_authentication
    FROM fiuu_gmail.receipts r JOIN queue q ON q.id = r.payment_id
    WHERE r.organization_id = p_organization_id
    ORDER BY r.received_at DESC, r.message_id LIMIT 150
  ), history AS (
    SELECT id, started_at, finished_at, status, messages, error_code FROM fiuu_gmail.runs
    WHERE organization_id = p_organization_id ORDER BY started_at DESC LIMIT 12
  )
  SELECT jsonb_build_object(
    'quarantined',count(*) FILTER (WHERE quarantined),
    'matched',count(*) FILTER (WHERE matched),'recovered',count(*) FILTER (WHERE recovered),
    'unmatched',count(*) FILTER (WHERE quarantined AND NOT matched),
    'recovered_rm',COALESCE(sum(amount_rm) FILTER (WHERE recovered),0),
    'outstanding_rm',COALESCE(sum(amount_rm) FILTER (WHERE quarantined),0),
    'branches',COALESCE((SELECT jsonb_agg(jsonb_build_object('code',branch_code,'name',branch_name) ORDER BY branch_code)
      FROM public.branches WHERE organization_id = p_organization_id),'[]'::jsonb),
    'breakdown',COALESCE((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.business_date DESC,b.branch_code,b.shift_number) FROM breakdown b),'[]'::jsonb),
    'evidence',COALESCE((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.received_at DESC,e.message_id) FROM evidence e),'[]'::jsonb),
    'history',COALESCE((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.started_at DESC) FROM history h),'[]'::jsonb),
    'automation',jsonb_build_object('enabled',COALESCE(v_settings.automation_enabled,false),
      'posting_enabled',COALESCE(v_settings.posting_enabled,false),'stopped',COALESCE(v_settings.emergency_stopped,false),
      'last_success_at',v_settings.last_success_at,'scanned_through',v_settings.scanned_through,
      'retry_after',v_settings.retry_after,'scheduler_error',v_settings.scheduler_error,
      'next_scan',CASE WHEN v_settings.scheduler_heartbeat > now() - interval '2 minutes'
        AND (v_settings.automation_enabled OR v_settings.scan_requested) AND NOT v_settings.emergency_stopped
        THEN GREATEST(date_trunc('minute',now()) + interval '1 minute',v_settings.retry_after) END,
      'health',CASE WHEN v_settings.emergency_stopped THEN 'STOPPED'
        WHEN NOT COALESCE(v_settings.automation_enabled OR v_settings.scan_requested,false) THEN 'DISABLED'
        WHEN v_settings.failure_count > 0 OR v_settings.scheduler_error IS NOT NULL THEN 'ERROR'
        WHEN v_settings.scheduler_heartbeat IS NULL OR v_settings.scheduler_heartbeat <= now() - interval '2 minutes' THEN 'SCHEDULER_OFFLINE'
        WHEN v_settings.scanned_through IS NULL OR v_settings.scanned_through < now() - interval '5 minutes' THEN 'SCANNING_HISTORY'
        ELSE 'HEALTHY' END)) INTO v_data
  FROM evidence_summary;
  RETURN v_data;
END;
$$;
REVOKE ALL ON FUNCTION public.fiuu_gmail_dashboard(uuid,uuid,text,date,date,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fiuu_gmail_dashboard(uuid,uuid,text,date,date,text) TO service_role;

CREATE FUNCTION fiuu_gmail.guard_not_charged()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM fiuu_gmail.receipts r WHERE r.organization_id = OLD.organization_id
    AND r.payment_id = OLD.id AND r.match_status IN ('MATCHED','DUPLICATE')) THEN
    RAISE EXCEPTION 'Gmail success evidence requires reconciliation before confirming no charge';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION fiuu_gmail.guard_not_charged() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION fiuu_gmail.guard_not_charged() TO service_role;
CREATE TRIGGER fiuu_gmail_guard_not_charged BEFORE UPDATE OF fiuu_vt_review_resolution ON public.pos_online_payments
FOR EACH ROW WHEN (OLD.provider = 'fiuu_vt' AND NEW.fiuu_vt_review_resolution = 'CONFIRMED_NOT_CHARGED'
  AND OLD.fiuu_vt_review_resolution IS DISTINCT FROM NEW.fiuu_vt_review_resolution)
EXECUTE FUNCTION fiuu_gmail.guard_not_charged();
