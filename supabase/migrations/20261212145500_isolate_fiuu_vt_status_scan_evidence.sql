-- This store is deliberately separate from the native VT attempt/result queue.
-- No status, payment, transaction, quarantine, POS or Gmail writes.
CREATE SCHEMA fiuu_vt_status_scan;
REVOKE ALL ON SCHEMA fiuu_vt_status_scan FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA fiuu_vt_status_scan TO service_role;

CREATE TABLE fiuu_vt_status_scan.evidence (
  attempt_id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  payment_id uuid NOT NULL,
  provider_order_id text NOT NULL,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  provider_status text NOT NULL CHECK (provider_status IN ('00', '5000')),
  provider_transaction_id text,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CHECK (provider_status <> '00' OR provider_transaction_id IS NOT NULL)
);
ALTER TABLE fiuu_vt_status_scan.evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON fiuu_vt_status_scan.evidence FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON fiuu_vt_status_scan.evidence TO service_role;

CREATE FUNCTION public.record_fiuu_vt_status_scan_evidence(
  p_organization uuid, p_branch uuid, p_payment uuid, p_attempt uuid,
  p_order text, p_amount_cents integer, p_status text, p_transaction text
)
RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $function$
BEGIN
  IF p_organization IS NULL OR p_branch IS NULL OR p_payment IS NULL OR p_attempt IS NULL
     OR p_order IS NULL OR p_order !~ '^RKJ_[A-Z0-9]{1,60}$'
     OR p_amount_cents IS NULL OR p_amount_cents <= 0
     OR p_status IS NULL OR p_status NOT IN ('00','5000')
     OR (p_status = '00' AND p_transaction IS NULL)
     OR (p_transaction IS NOT NULL AND p_transaction !~ '^[a-zA-Z0-9_-]{1,96}$') THEN
    RETURN 'OUT_OF_SCOPE';
  END IF;

  -- Lock only the exact payment and then its attempt, in native lock order.
  PERFORM 1 FROM public.pos_online_payments p
  WHERE p.id=p_payment AND p.organization_id=p_organization AND p.branch_id=p_branch
    AND p.provider='fiuu_vt' AND p.status='QUARANTINED' AND p.fiuu_vt_review_required
    AND p.transaction_id IS NULL AND p.paid_at IS NULL
    AND p.provider_order_id=p_order AND round(p.amount_rm * 100)=p_amount_cents
  FOR SHARE;
  IF NOT FOUND THEN RETURN 'OUT_OF_SCOPE'; END IF;

  PERFORM 1 FROM public.pos_fiuu_vt_attempts a
  WHERE a.id=p_attempt AND a.payment_id=p_payment AND a.provider_order_id=p_order
    AND a.op_type='STATUS' AND a.state='PREPARED' AND a.reconciliation_purpose='NATIVE_RELEASE'
    AND a.result_fingerprint IS NULL AND a.superseded_at IS NULL AND a.expires_at > clock_timestamp()
  FOR SHARE;
  IF NOT FOUND THEN RETURN 'OUT_OF_SCOPE'; END IF;

  INSERT INTO fiuu_vt_status_scan.evidence (
   attempt_id, organization_id, branch_id, payment_id, provider_order_id, amount_cents, provider_status, provider_transaction_id
  ) VALUES (p_attempt,p_organization,p_branch,p_payment,p_order,p_amount_cents,p_status,p_transaction)
  ON CONFLICT (attempt_id) DO NOTHING;
  IF FOUND THEN RETURN 'STORED'; END IF;

  IF EXISTS (SELECT 1 FROM fiuu_vt_status_scan.evidence e WHERE e.attempt_id=p_attempt
    AND e.organization_id=p_organization AND e.branch_id=p_branch AND e.payment_id=p_payment
    AND e.provider_order_id=p_order AND e.amount_cents=p_amount_cents AND e.provider_status=p_status
    AND e.provider_transaction_id IS NOT DISTINCT FROM p_transaction)
  THEN RETURN 'DUPLICATE'; END IF;
  RETURN 'CONFLICT';
END;
$function$;

REVOKE ALL ON FUNCTION public.record_fiuu_vt_status_scan_evidence(uuid,uuid,uuid,uuid,text,integer,text,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_fiuu_vt_status_scan_evidence(uuid,uuid,uuid,uuid,text,integer,text,text)
  TO service_role;
