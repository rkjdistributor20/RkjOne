-- Rollback-only, isolated staging harness. Insert the existing helpers and
-- the new migration at the marker after rewriting public qualifiers to the
-- fixture schema. The sale/stock boundary is a double; no provider is called.
BEGIN;
SET LOCAL statement_timeout = '20s';
SET LOCAL lock_timeout = '2s';
CREATE SCHEMA rkj_capture_qa;
SET LOCAL search_path = rkj_capture_qa, public;
CREATE TABLE rkj_capture_qa.profiles(id uuid, organization_id uuid, status text, role text);
ALTER TABLE rkj_capture_qa.profiles ENABLE ROW LEVEL SECURITY;
CREATE TABLE rkj_capture_qa.pos_shifts(id uuid PRIMARY KEY, organization_id uuid, branch_id uuid, status public.pos_shift_status);
ALTER TABLE rkj_capture_qa.pos_shifts ENABLE ROW LEVEL SECURITY;
CREATE TABLE rkj_capture_qa.pos_online_payments(
 id uuid PRIMARY KEY, organization_id uuid, branch_id uuid, shift_id uuid, created_by uuid,
 status text, provider text, provider_order_id text, provider_transaction_id text, provider_result jsonb,
 amount_rm numeric, created_at timestamptz, expires_at timestamptz, updated_at timestamptz, sale_payload jsonb,
 transaction_id uuid, gateway_ref text, paid_at timestamptz, failed_at timestamptz,
 provider_confirmed_at timestamptz, provider_confirmed_by uuid, provider_sale_reported_at timestamptz,
 fiuu_vt_review_required boolean DEFAULT false, fiuu_vt_cashier_released_at timestamptz,
 fiuu_vt_provider_error_count int, fiuu_vt_review_evidence jsonb, fiuu_vt_reconciliation_state text,
 fiuu_vt_review_resolved_at timestamptz, fiuu_vt_review_resolved_by uuid, fiuu_vt_review_resolution text,
 fiuu_vt_review_resolution_note text, fiuu_vt_recovery_next_at timestamptz, fiuu_vt_recovery_last_error text);
ALTER TABLE rkj_capture_qa.pos_online_payments ENABLE ROW LEVEL SECURITY;
CREATE TABLE rkj_capture_qa.pos_fiuu_vt_attempts(
 id uuid PRIMARY KEY, payment_id uuid, provider_order_id text, op_type text, state text, result_json jsonb,
 result_fingerprint text, created_at timestamptz, launched_at timestamptz, expires_at timestamptz,
 launch_lease_expires_at timestamptz, processing_lease_token uuid, processing_lease_expires_at timestamptz);
ALTER TABLE rkj_capture_qa.pos_fiuu_vt_attempts ENABLE ROW LEVEL SECURITY;
CREATE TABLE rkj_capture_qa.pos_transactions(
 id uuid PRIMARY KEY, organization_id uuid, branch_id uuid, shift_id uuid, status text, payment_method text,
 total numeric, qr_amount numeric, cash_amount numeric, created_at timestamptz);
ALTER TABLE rkj_capture_qa.pos_transactions ENABLE ROW LEVEL SECURITY;
CREATE TABLE rkj_capture_qa.pos_receipts(transaction_id uuid, receipt_number text);
ALTER TABLE rkj_capture_qa.pos_receipts ENABLE ROW LEVEL SECURITY;
CREATE TABLE rkj_capture_qa.audit_logs(
 organization_id uuid, user_id uuid, action text, entity_type text, entity_id uuid, old_values jsonb, new_values jsonb);
ALTER TABLE rkj_capture_qa.audit_logs ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION rkj_capture_qa.process_pos_sale_internal(
 actor uuid, sid uuid, bid uuid, items jsonb, method public.payment_method,
 cash numeric, qr numeric, discount numeric, offline text, email text, phone text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE tx uuid:=gen_random_uuid();
BEGIN
 INSERT INTO rkj_capture_qa.pos_transactions
 SELECT tx, s.organization_id, bid, sid, 'COMPLETED', method::text,
   CASE WHEN items->0->>'fixture' = 'wrong-total' THEN qr + 1 ELSE qr END,
   qr, cash, now()
 FROM rkj_capture_qa.pos_shifts s WHERE id=sid;
 INSERT INTO rkj_capture_qa.pos_receipts VALUES(tx,'FIXTURE-RECEIPT');
 RETURN jsonb_build_object('transaction_id',tx);
END
$$;

-- @INSTALL_ISOLATED_HELPERS@

DO $fixture$
DECLARE
 o uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); s uuid:=gen_random_uuid();
 reviewer uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); p uuid:=gen_random_uuid();
 ord text:='RKJ_' || upper(replace(p::text,'-',''));
 paid timestamptz:=now()-interval '50 minutes'; txn text:='4241000001';
 notes text:='Test fixture: matched provider portal capture on original branch.';
 evidence jsonb:=jsonb_build_object('opType','SALE','status','00','orderId',ord,
  'transactionId',txn,'currency','MYR','channel','RPP_DuitNowQR-Offline','amountRm',10);
 fail boolean; res jsonb;
BEGIN
 INSERT INTO rkj_capture_qa.profiles VALUES(reviewer,o,'ACTIVE','FINANCE'),(actor,o,'ACTIVE','STAFF');
 INSERT INTO rkj_capture_qa.pos_shifts VALUES(s,o,b,'OPEN');
 INSERT INTO rkj_capture_qa.pos_online_payments(
  id,organization_id,branch_id,shift_id,created_by,status,provider,provider_order_id,provider_transaction_id,
  provider_result,amount_rm,created_at,expires_at,updated_at,sale_payload,provider_sale_reported_at,fiuu_vt_provider_error_count
 ) VALUES(p,o,b,s,actor,'PENDING','fiuu_vt',ord,txn,'{"opType":"STATUS","errorCode":"-100"}',
  10,paid-interval '15 seconds',paid+interval '15 minutes',paid,
  '{"payment_method":"QR","cash_amount":0,"qr_amount":10,"pricing_snapshot":[{}],"items":[{"fixture":"wrong-total"}]}',
  paid,3);
 INSERT INTO rkj_capture_qa.pos_fiuu_vt_attempts(id,payment_id,provider_order_id,op_type,state,result_json,result_fingerprint,created_at,launched_at)
 VALUES(gen_random_uuid(),p,ord,'SALE','CONSUMED',evidence,repeat('f',64),paid-interval '10 seconds',paid-interval '8 seconds');

 fail:=false;
 BEGIN PERFORM rkj_capture_qa.resolve_pos_fiuu_vt_portal_capture(p,actor,ord,txn,10,paid,notes);
 EXCEPTION WHEN OTHERS THEN fail:=SQLERRM LIKE '%authorized Finance%'; END;
 IF NOT fail THEN RAISE EXCEPTION 'Staff authorization gate failed'; END IF;

 fail:=false;
 BEGIN PERFORM rkj_capture_qa.resolve_pos_fiuu_vt_portal_capture(p,reviewer,ord,txn,10.50,paid,notes);
 EXCEPTION WHEN OTHERS THEN fail:=SQLERRM LIKE '%does not match original%'; END;
 IF NOT fail THEN RAISE EXCEPTION 'Amount-match gate failed'; END IF;

 INSERT INTO rkj_capture_qa.pos_fiuu_vt_attempts(id,payment_id,provider_order_id,op_type,state,result_json,expires_at,processing_lease_expires_at)
 VALUES(gen_random_uuid(),p,ord,'STATUS','RECEIVED',jsonb_build_object('status','00'),now()+interval '1 minute',now()+interval '1 minute');
 fail:=false;
 BEGIN PERFORM rkj_capture_qa.resolve_pos_fiuu_vt_portal_capture(p,reviewer,ord,txn,10,paid,notes);
 EXCEPTION WHEN OTHERS THEN fail:=SQLERRM LIKE '%Callback active%'; END;
 IF NOT fail THEN RAISE EXCEPTION 'Active callback gate failed'; END IF;
 UPDATE rkj_capture_qa.pos_fiuu_vt_attempts SET state='CONSUMED',result_json='{"kind":"ERROR","errorCode":"-100"}',
  processing_lease_expires_at=NULL WHERE op_type='STATUS';

 fail:=false;
 BEGIN PERFORM rkj_capture_qa.resolve_pos_fiuu_vt_portal_capture(p,reviewer,ord,txn,10,paid,notes);
 EXCEPTION WHEN no_data_found THEN fail:=true; END;
 IF NOT fail OR EXISTS(SELECT 1 FROM rkj_capture_qa.pos_transactions)
  OR EXISTS(SELECT 1 FROM rkj_capture_qa.pos_receipts)
  OR (SELECT status FROM rkj_capture_qa.pos_online_payments WHERE id=p) <> 'PENDING'
 THEN RAISE EXCEPTION 'Unexpected receipt amount must roll back every change'; END IF;

 UPDATE rkj_capture_qa.pos_online_payments SET sale_payload=jsonb_set(sale_payload,'{items}','[{}]') WHERE id=p;
 res:=rkj_capture_qa.resolve_pos_fiuu_vt_portal_capture(p,reviewer,ord,txn,10,paid,notes);
 IF res->>'status' IS DISTINCT FROM 'PAID' OR res->>'receipt_number' IS DISTINCT FROM 'FIXTURE-RECEIPT'
  OR NOT EXISTS(SELECT 1 FROM rkj_capture_qa.audit_logs WHERE entity_id=p AND user_id=reviewer
   AND action='FIUU_VT_PROVIDER_ERROR_RESOLVED')
 THEN RAISE EXCEPTION 'Official Finance resolution or receipt mismatch: %',res; END IF;
 res:=rkj_capture_qa.resolve_pos_fiuu_vt_portal_capture(p,reviewer,ord,txn,10,paid,notes);
 IF res->>'reused' IS DISTINCT FROM 'true' OR (SELECT count(*) FROM rkj_capture_qa.pos_receipts) <> 1
 OR (SELECT count(*) FROM rkj_capture_qa.pos_transactions) <> 1
 THEN RAISE EXCEPTION 'Idempotent replay created a duplicate sale'; END IF;
END
$fixture$;
ROLLBACK;
SELECT 'staging_portal_capture_passed' AS test, to_regnamespace('rkj_capture_qa') IS NULL AS fixture_rolled_back;
