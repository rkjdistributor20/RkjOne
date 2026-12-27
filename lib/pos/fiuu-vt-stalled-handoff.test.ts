import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const branch = '00000000-0000-4000-8000-000000000001';
const org = '00000000-0000-4000-8000-000000000002';
const shift = '00000000-0000-4000-8000-000000000003';
const device = '00000000-0000-4000-8000-000000000004';
const payment = '00000000-0000-4000-8000-000000000005';
const order = `RKJ_${payment.replaceAll('-', '').toUpperCase()}`;
let db: PGlite;

beforeAll(async () => {
 db = new PGlite();
 await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE TABLE branches(id uuid,organization_id uuid,branch_code text,status text);
 CREATE TABLE pos_shifts(id uuid,organization_id uuid,branch_id uuid,status text);
 CREATE TABLE pos_fiuu_vt_shift_close_rollout(branch_id uuid);
 CREATE TABLE pos_devices(id uuid,organization_id uuid,branch_id uuid,device_code text,enrollment_generation int,status text,
 asset_verified_at timestamptz,asset_verified_by uuid,enrolled_at timestamptz,secret_hash text);
 CREATE TABLE pos_online_payments(id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,shift_id uuid,provider text,status text,
 fiuu_vt_review_required boolean,fiuu_vt_cashier_released_at timestamptz,transaction_id uuid,paid_at timestamptz,expires_at timestamptz,
 provider_result jsonb,updated_at timestamptz,fiuu_vt_review_resolution text,fiuu_vt_reconciliation_state text,
 provider_sale_reported_at timestamptz,amount_rm numeric,provider_order_id text,sale_payload jsonb,provider_transaction_id text,
 gateway_ref text,fiuu_vt_review_evidence jsonb,fiuu_vt_recovery_next_at timestamptz);
 CREATE TABLE pos_fiuu_vt_attempts(id uuid DEFAULT gen_random_uuid(),payment_id uuid,provider_order_id text,op_type text,state text,
 received_at timestamptz,launched_at timestamptz,result_fingerprint text,result_json jsonb,callback_host text,
 processing_lease_token uuid,processing_lease_expires_at timestamptz,launch_lease_expires_at timestamptz,expires_at timestamptz);
 CREATE TABLE pos_trial_payment_markers(payment_id uuid);
 CREATE TABLE pos_trial_shift_markers(shift_id uuid);
 CREATE TABLE profiles(id uuid DEFAULT gen_random_uuid(),organization_id uuid,role text,status text);
 CREATE TABLE audit_logs(organization_id uuid,action text,entity_type text,entity_id uuid,old_values jsonb,new_values jsonb);
 CREATE TABLE notifications(organization_id uuid,recipient_id uuid,type text,title text,message text,link text,entity_type text,entity_id uuid);
 CREATE FUNCTION append_pos_fiuu_vt_review_event(jsonb,jsonb) RETURNS jsonb LANGUAGE SQL AS
 'SELECT jsonb_build_object(''events'',coalesce($1->''events'',''[]''::jsonb)||jsonb_build_array($2))';
 INSERT INTO branches VALUES ('${branch}','${org}','BR013','ACTIVE');
 INSERT INTO pos_shifts VALUES ('${shift}','${org}','${branch}','OPEN');
 INSERT INTO pos_fiuu_vt_shift_close_rollout VALUES ('${branch}');
 INSERT INTO profiles(organization_id,role,status) VALUES ('${org}','FINANCE','ACTIVE'),('${org}','STAFF','ACTIVE'),
  ('${org}','ADMIN','INACTIVE'),(gen_random_uuid(),'FINANCE','ACTIVE');
 INSERT INTO pos_devices VALUES ('${device}','${org}','${branch}','TABLET',1,'ACTIVE',now(),gen_random_uuid(),now(),'fixture');`);
 await db.exec(readFileSync('supabase/migrations/20261227161710_handoff_stalled_fiuu_vt_sale.sql', 'utf8'));
});

beforeEach(async () => {
 await db.exec(`TRUNCATE pos_online_payments,pos_fiuu_vt_attempts,pos_trial_payment_markers,notifications,audit_logs;
 INSERT INTO pos_online_payments(id,organization_id,branch_id,shift_id,provider,status,fiuu_vt_review_required,expires_at,
 provider_result,updated_at,provider_sale_reported_at,amount_rm,provider_order_id,sale_payload,provider_transaction_id)
 VALUES('${payment}','${org}','${branch}','${shift}','fiuu_vt','PENDING',false,now()-interval '30 minutes',
 '{"opType":"SALE","status":"00","transactionId":"1234567890"}',now(),now()-interval '40 minutes',7,'${order}',
 '{"payment_method":"QR","cash_amount":"0","fiuu_branch_code":"BR013","fiuu_device_id":"${device}","fiuu_device_code":"TABLET","fiuu_enrollment_generation":1}', '1234567890');
 INSERT INTO pos_fiuu_vt_attempts(payment_id,provider_order_id,op_type,state,received_at,result_fingerprint,result_json,callback_host)
 VALUES('${payment}','${order}','SALE','CONSUMED',now()-interval '40 minutes',repeat('a',64),
 '{"opType":"SALE","status":"00","orderId":"${order}","transactionId":"1234567890","currency":"MYR","channel":"RPP_DuitNowQR-Offline","callbackHost":"sale-result","amountRm":7}', 'sale-result');
 UPDATE pos_fiuu_vt_attempts SET result_json=result_json||jsonb_build_object('callbackAttemptId',id::text);
 INSERT INTO pos_fiuu_vt_attempts(payment_id,provider_order_id,op_type,state,expires_at,launched_at)
 VALUES('${payment}','${order}','STATUS','LAUNCHED',now()-interval '25 minutes',now()-interval '30 minutes');`);
});

afterAll(() => db.close());

async function handoff(branches = [branch]) {
 return (await db.query<{ moved: number }>('SELECT handoff_stalled_fiuu_vt_sale($1::uuid[]) moved', [branches])).rows[0].moved;
}

describe('stalled SALE operational handoff', () => {
 it('deduplicates staff notification and leaves attempts and the original ledger untouched', async () => {
  const before = await db.query('SELECT * FROM pos_fiuu_vt_attempts ORDER BY id');
  expect(await handoff()).toBe(1);
  expect(await handoff()).toBe(0);
  const { rows } = await db.query('SELECT status,paid_at,transaction_id,fiuu_vt_reconciliation_state,fiuu_vt_cashier_released_at FROM pos_online_payments');
  expect(rows).toEqual([{ status: 'QUARANTINED', paid_at: null, transaction_id: null,
   fiuu_vt_reconciliation_state: 'LATE_SUCCESS_REVIEW', fiuu_vt_cashier_released_at: null }]);
  expect((await db.query('SELECT link,entity_id FROM notifications')).rows).toEqual([{ link: `/finance?orderId=${order}`, entity_id: payment }]);
  expect((await db.query('SELECT * FROM audit_logs')).rows).toHaveLength(1);
  expect((await db.query('SELECT * FROM pos_fiuu_vt_attempts ORDER BY id')).rows).toEqual(before.rows);
 });

 it.each([
  "UPDATE pos_fiuu_vt_attempts SET state='RECEIVED' WHERE op_type='STATUS'",
  "UPDATE pos_fiuu_vt_attempts SET processing_lease_token=gen_random_uuid(),processing_lease_expires_at=now()+interval '1 min' WHERE op_type='SALE'",
  "UPDATE pos_fiuu_vt_attempts SET result_json='{\"status\":\"00\"}' WHERE op_type='STATUS'",
  "UPDATE pos_fiuu_vt_attempts SET result_json=jsonb_set(result_json,'{amountRm}','8') WHERE op_type='SALE'",
  "UPDATE pos_online_payments SET expires_at=now()-interval '5 min'",
  "UPDATE pos_online_payments SET sale_payload=jsonb_set(sale_payload,'{payment_method}','\"MIXED\"')",
  "UPDATE pos_online_payments SET sale_payload=jsonb_set(sale_payload,'{fiuu_enrollment_generation}','2')",
  `INSERT INTO pos_trial_payment_markers VALUES('${payment}')`,
 ])('defers processing, conflicting proof and out-of-contract orders (%s)', async (statement) => {
  await db.exec(statement);
  expect(await handoff()).toBe(0);
  expect((await db.query('SELECT status FROM pos_online_payments')).rows).toEqual([{ status: 'PENDING' }]);
  expect((await db.query('SELECT * FROM notifications')).rows).toHaveLength(0);
 });

 it('limits execution to service role and the supplied branch scope', async () => {
  expect(await handoff([org])).toBe(0);
  expect((await db.query("SELECT has_function_privilege('authenticated','handoff_stalled_fiuu_vt_sale(uuid[])','EXECUTE') AS allowed")).rows).toEqual([{ allowed: false }]);
 });
});
