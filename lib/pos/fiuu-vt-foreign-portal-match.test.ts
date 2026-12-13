import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(resolve(process.cwd(),'supabase/migrations',name),'utf8');
function routine(file: string, name: string) {
 const source=read(file); const start=source.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
 const end=source.indexOf('\n$$;',start);
 if(start<0||end<0) throw new Error(`Missing original routine ${name}`);
 return source.slice(start,end+4);
}
const migration=read('20261214023000_resolve_exact_foreign_fiuu_sale_portal_match.sql');
const closed=routine('20261125121000_post_late_fiuu_vt_to_original_shift.sql','post_pos_fiuu_vt_closed_shift_review');
const append=routine('20261121210000_harden_fiuu_vt_provider_error_quarantine.sql','append_pos_fiuu_vt_review_event');
const org='00000000-0000-4000-8000-000000000001', branch='00000000-0000-4000-8000-000000000002';
const shift='00000000-0000-4000-8000-000000000003', actor='00000000-0000-4000-8000-000000000004';
const cashier='00000000-0000-4000-8000-000000000005', payment='00000000-0000-4000-8000-000000000006';
const product='00000000-0000-4000-8000-000000000007', stock='00000000-0000-4000-8000-000000000008';
const secondProduct='00000000-0000-4000-8000-000000000011';
const location='00000000-0000-4000-8000-000000000009', attempt='00000000-0000-4000-8000-000000000010';
const order=`RKJ_${payment.replaceAll('-','').toUpperCase()}`, reference='1234567890';
const host=`a-${attempt.replaceAll('-','')}.fiuu-vt.rkj.one`;
const sourceHash='a'.repeat(64), manifestHash='b'.repeat(64);
let db: PGlite;

const schema=`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TYPE payment_method AS ENUM('CASH','QR','MIXED');
CREATE TABLE profiles(id uuid,organization_id uuid,status text,role text);
CREATE TABLE branches(id uuid,organization_id uuid,branch_code text);
CREATE TABLE pos_shifts(id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,status text,closed_at timestamptz,
 total_qr numeric DEFAULT 0,total_sales numeric DEFAULT 0,transaction_count integer DEFAULT 0,updated_at timestamptz);
CREATE TABLE pos_online_payments(id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,shift_id uuid,created_by uuid,
 provider text,status text,provider_order_id text,provider_transaction_id text,gateway_ref text,amount_rm numeric,
 fiuu_vt_review_required boolean,fiuu_vt_reconciliation_state text,fiuu_vt_review_evidence jsonb,
 transaction_id uuid,paid_at timestamptz,provider_result jsonb,created_at timestamptz,expires_at timestamptz,sale_payload jsonb,
 failed_at timestamptz,provider_confirmed_at timestamptz,provider_confirmed_by uuid,fiuu_vt_review_resolution text,
 fiuu_vt_review_resolved_at timestamptz,fiuu_vt_review_resolved_by uuid,fiuu_vt_review_resolution_note text,
 fiuu_vt_recovery_next_at timestamptz,fiuu_vt_recovery_last_error text,updated_at timestamptz);
CREATE TABLE pos_fiuu_vt_attempts(id uuid,payment_id uuid,provider_order_id text,op_type text,state text,callback_host text,
 result_json jsonb,result_fingerprint text,launched_at timestamptz,expires_at timestamptz,
 launch_lease_expires_at timestamptz,processing_lease_token uuid,processing_lease_expires_at timestamptz);
CREATE TABLE pos_fiuu_vt_shift_closures(shift_id uuid,organization_id uuid,branch_id uuid,review_payment_ids uuid[]);
CREATE TABLE inventory_locations(id uuid,organization_id uuid,branch_id uuid,location_type text);
CREATE TABLE inventory_balances(organization_id uuid,location_id uuid,stock_item_id uuid,unit text,quantity numeric);
CREATE TABLE products(id uuid,organization_id uuid,name text,sku text);
CREATE TABLE stock_items(id uuid,organization_id uuid);
CREATE TABLE product_bom(product_id uuid,stock_item_id uuid,quantity numeric,unit text,auto_deduct boolean);
CREATE TABLE pos_transactions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid,branch_id uuid,shift_id uuid,
 transaction_number text,status text,subtotal numeric,discount numeric,total numeric,payment_method payment_method,
 cash_amount numeric,qr_amount numeric,change_amount numeric,offline_id text,receipt_email text,receipt_phone text,
 created_by uuid,created_at timestamptz);
CREATE TABLE pos_transaction_items(id uuid DEFAULT gen_random_uuid(),transaction_id uuid,product_id uuid,product_name text,
 sku text,quantity integer,unit_price numeric,line_total numeric);
CREATE TABLE stock_movements(id uuid DEFAULT gen_random_uuid(),organization_id uuid,movement_type text,location_id uuid,
 stock_item_id uuid,quantity numeric,unit text,reference_type text,reference_id uuid,created_by uuid);
CREATE TABLE pos_stock_deductions(transaction_id uuid,transaction_item_id uuid,stock_item_id uuid,quantity numeric,unit text,location_id uuid,movement_id uuid);
CREATE TABLE pos_payments(transaction_id uuid,payment_method payment_method,amount numeric);
CREATE TABLE pos_receipts(id uuid DEFAULT gen_random_uuid(),transaction_id uuid,receipt_number text,receipt_data jsonb,created_at timestamptz DEFAULT now());
CREATE TABLE audit_logs(organization_id uuid,user_id uuid,action text,entity_type text,entity_id uuid,old_values jsonb,new_values jsonb);
CREATE FUNCTION generate_pos_number(text,uuid) RETURNS text LANGUAGE sql AS $$ SELECT $1||'-FIXTURE-'||gen_random_uuid()::text $$;
CREATE FUNCTION refresh_pos_daily_summary(uuid,uuid,date) RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE FUNCTION validate_pos_sale_stock(uuid,jsonb) RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE FUNCTION apply_fixture_stock() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 UPDATE inventory_balances SET quantity=quantity+NEW.quantity WHERE location_id=NEW.location_id AND stock_item_id=NEW.stock_item_id;
 RETURN NEW; END; $$;
CREATE TRIGGER fixture_stock AFTER INSERT ON stock_movements FOR EACH ROW EXECUTE FUNCTION apply_fixture_stock();
`;

async function fixture(code='BR017',operation='VOID',amount=12.5) {
 await db.exec("SET timezone='UTC'");
 await db.query('UPDATE branches SET branch_code=$1',[code]);
 const callback={opType:'SALE',status:'00',orderId:order,transactionId:reference,currency:'MYR',channel:'RPP_DuitNowQR-Offline',
  amountRm:amount,callbackAttemptId:attempt,callbackHost:host,payDate:'2020-12-01 08:00:10'};
 const foreign={eventType:'FOREIGN_CALLBACK_REVIEW',reason:'NATIVE_CALLBACK_HOST_MISMATCH',attemptId:attempt,callback};
 const portal={eventType:'HQ_PORTAL_RECONCILIATION_EVIDENCE',source:'AUTHENTICATED_FIUU_PORTAL_EXPORT',
  providerProofClass:'POSITIVE_CAPTURE_OR_SETTLEMENT',holdingReason:'FOREIGN_CALLBACK_REVIEW',originalOrderId:order,
  portalMerchantId:`masterkayajunus${code.slice(-2)}`,providerReference:reference,grossAmountMyr:amount,
  providerPaidAtMyt:'2020-12-01 08:00:30',sourceZipSha256:sourceHash,annotationManifestSha256:manifestHash,
  evidenceKey:`OMEGA_PORTAL_EVIDENCE:${payment}:${reference}:${sourceHash}`,reviewerId:actor,
  nativeCallbackVerified:false,salePosted:false,financialResolutionPerformed:false};
 const evidence={events:[foreign,portal]};
 const items=code==='BR021'?[{product_id:product,quantity:1},{product_id:secondProduct,quantity:1}]:[{product_id:product,quantity:1}];
 const pricing=code==='BR021'?[{product_id:product,quantity:1,unit_price:7,line_total:7},{product_id:secondProduct,quantity:1,unit_price:3.5,line_total:3.5}]
  :[{product_id:product,quantity:1,unit_price:amount,line_total:amount}];
 if(code==='BR021') await db.exec(`INSERT INTO products VALUES('${secondProduct}','${org}','Second fixture bun','FIXTURE-2');
  INSERT INTO product_bom VALUES('${secondProduct}','${stock}',1,'PCS',true);`);
 const payload={items,pricing_snapshot:pricing,
  payment_method:'QR',cash_amount:0,qr_amount:amount,total:amount,subtotal:amount,discount:0,cart_session_id:'foreign-fixture-cart'};
 await db.query(`INSERT INTO pos_online_payments(id,organization_id,branch_id,shift_id,created_by,provider,status,provider_order_id,
  amount_rm,fiuu_vt_review_required,fiuu_vt_reconciliation_state,fiuu_vt_review_evidence,created_at,expires_at,sale_payload)
  VALUES($1,$2,$3,$4,$5,'fiuu_vt','QUARANTINED',$6,$7,true,'FOREIGN_CALLBACK_REVIEW',$8,'2020-12-01T00:00:00Z','2020-12-01T00:15:00Z',$9)`,
 [payment,org,branch,shift,cashier,order,amount,JSON.stringify(evidence),JSON.stringify(payload)]);
 await db.query(`INSERT INTO pos_fiuu_vt_attempts(id,payment_id,provider_order_id,op_type,state,callback_host,result_json,result_fingerprint,launched_at,expires_at)
 VALUES($1,$2,$3,$4,'QUARANTINED',$5,$6,'fixture-fingerprint','2020-12-01T00:00:05Z','2020-12-01T00:05:00Z')`,
 [attempt,payment,order,operation,host,JSON.stringify(callback)]);
 await db.query(`INSERT INTO audit_logs VALUES($1,$2,'FIUU_VT_PORTAL_EVIDENCE_RECORDED','pos_online_payments',$3,$4,$5)`,
 [org,actor,payment,JSON.stringify({reviewEvidence:{events:[foreign]},nonEvidenceFingerprint:'same'}),
  JSON.stringify({reviewEvidence:evidence,portalEvidence:portal,evidenceKey:portal.evidenceKey,
   annotationManifestSha256:manifestHash,nonEvidenceFingerprint:'same',financialFieldsUnchanged:true})]);
 await db.exec(`UPDATE audit_logs SET old_values=jsonb_set(old_values,'{nonEvidenceFingerprint}',
   to_jsonb((SELECT md5((to_jsonb(p)-'fiuu_vt_review_evidence'-'updated_at')::text) FROM pos_online_payments p))),
   new_values=jsonb_set(new_values,'{nonEvidenceFingerprint}',
   to_jsonb((SELECT md5((to_jsonb(p)-'fiuu_vt_review_evidence'-'updated_at')::text) FROM pos_online_payments p)))`);
 await db.exec("SET timezone='Asia/Kuala_Lumpur'");
}

beforeEach(async()=>{
 db=new PGlite(); await db.exec(schema); await db.exec(append); await db.exec(closed);
 await db.exec(`REVOKE ALL ON FUNCTION public.post_pos_fiuu_vt_closed_shift_review(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
 INSERT INTO profiles VALUES('${actor}','${org}','ACTIVE','FINANCE'),('${cashier}','${org}','ACTIVE','STAFF');
 INSERT INTO branches VALUES('${branch}','${org}','BR017');
 INSERT INTO pos_shifts(id,organization_id,branch_id,status,closed_at) VALUES('${shift}','${org}','${branch}','CLOSED','2020-12-01T01:00:00Z');
 INSERT INTO pos_fiuu_vt_shift_closures VALUES('${shift}','${org}','${branch}',ARRAY['${payment}']::uuid[]);
 INSERT INTO inventory_locations VALUES('${location}','${org}','${branch}','BRANCH_KIOSK');
 INSERT INTO inventory_balances VALUES('${org}','${location}','${stock}','PCS',5);
 INSERT INTO products VALUES('${product}','${org}','Fixture bun','FIXTURE');
 INSERT INTO stock_items VALUES('${stock}','${org}');
 INSERT INTO product_bom VALUES('${product}','${stock}',1,'PCS',true);`);
 // This source is the unchanged deployed helper. Fail rather than normalize a
 // different body through an unexpected migration compatibility mismatch.
 await db.exec(migration);
});
afterEach(async()=>{await db.close();});
const approved=async()=> (await db.query<{ok:boolean}>('SELECT public.is_pos_fiuu_vt_foreign_portal_match($1,$2,$3) AS ok',[payment,actor,reference])).rows[0].ok;
const post=async()=> (await db.query<{result:Record<string,unknown>}>('SELECT public.post_pos_fiuu_vt_closed_shift_review($1,$2,$3,$4) AS result',
 [payment,actor,reference,'Audited exact provider proof; native callback remains untrusted.'])).rows[0].result;

describe('exact foreign SALE portal adjudication',()=>{
 it.each([['BR017','VOID',12.5],['BR020','STATUS',7],['BR021','VOID',10.5]] as const)(
  'posts %s original SALE under mismatched %s identity atomically',async(code,operation,amount)=>{
   await fixture(code,operation,amount);expect(await approved()).toBe(true);
   const result=await post();expect(result.status).toBe('PAID');
   expect((await db.query<{n:number}>('SELECT count(*)::int AS n FROM pos_transactions')).rows[0].n).toBe(1);
   expect((await db.query<{quantity:string}>('SELECT quantity FROM inventory_balances')).rows[0].quantity).toBe(code==='BR021'?'3':'4');
   expect((await db.query<{n:number}>("SELECT count(*)::int AS n FROM audit_logs WHERE action='FIUU_VT_FOREIGN_PORTAL_MATCH_POSTED'")).rows[0].n).toBe(1);
   const current=(await db.query<{fiuu_vt_review_evidence:{events:Record<string,unknown>[]}}>('SELECT fiuu_vt_review_evidence FROM pos_online_payments')).rows[0].fiuu_vt_review_evidence;
   expect(current.events).toHaveLength(3);expect(current.events[0].eventType).toBe('FOREIGN_CALLBACK_REVIEW');
   expect(current.events[2]).toMatchObject({eventType:'FIUU_VT_FOREIGN_PORTAL_MATCH_POSTED',nativeCallbackVerified:false,foreignCallbackProvenancePreserved:true});
   expect(await post()).toMatchObject({status:'PAID',reused:true});
   expect((await db.query<{n:number}>('SELECT count(*)::int AS n FROM pos_receipts')).rows[0].n).toBe(1);
  });

 it.each([
  ['unauthorized actor',"UPDATE profiles SET role='STAFF' WHERE role='FINANCE'"],
  ['wrong original order',"UPDATE pos_online_payments SET provider_order_id='RKJ_WRONG'"],
  ['different financial reference',"UPDATE pos_online_payments SET gateway_ref='9999999999'"],
  ['already linked sale',`UPDATE pos_online_payments SET transaction_id='${product}'`],
  ['wrong state',"UPDATE pos_online_payments SET fiuu_vt_reconciliation_state='REVERSAL_REVIEW'"],
  ['actual reversal',"UPDATE pos_fiuu_vt_attempts SET result_json=jsonb_set(result_json,'{opType}','\"VOID\"')"],
  ['received callback',"UPDATE pos_fiuu_vt_attempts SET state='RECEIVED'"],
  ['active processing lease',`UPDATE pos_fiuu_vt_attempts SET processing_lease_token='${product}',processing_lease_expires_at=now()+interval '1 minute'`],
  ['wrong host',"UPDATE pos_fiuu_vt_attempts SET callback_host='wrong'"],
  ['missing fingerprint',"UPDATE pos_fiuu_vt_attempts SET result_fingerprint=NULL"],
  ['unlaunched operation',"UPDATE pos_fiuu_vt_attempts SET launched_at=NULL"],
  ['unaudited evidence',"DELETE FROM audit_logs"],
  ['wrong audit action',"UPDATE audit_logs SET action='UNTRUSTED_LABEL'"],
  ['wrong audit entity',`UPDATE audit_logs SET entity_id='${product}'`],
  ['audit says financial change',"UPDATE audit_logs SET new_values=jsonb_set(new_values,'{financialFieldsUnchanged}','false')"],
  ['different audit before fingerprint',"UPDATE audit_logs SET old_values=jsonb_set(old_values,'{nonEvidenceFingerprint}','\"changed\"')"],
  ['another owner of exact portal reference',`INSERT INTO pos_online_payments(id,organization_id,provider_transaction_id) VALUES('${secondProduct}','${org}','${reference}')`],
  ['nearby completed same-amount sale',`INSERT INTO pos_transactions(organization_id,branch_id,shift_id,status,total,created_at) VALUES('${org}','${branch}','${shift}','COMPLETED',12.5,'2020-12-01T00:00:20Z')`],
  ['multiple foreign callback events',"UPDATE pos_online_payments SET fiuu_vt_review_evidence=jsonb_set(fiuu_vt_review_evidence,'{events}',(fiuu_vt_review_evidence->'events')||jsonb_build_array(fiuu_vt_review_evidence#>'{events,0}'))"],
  ['extra top-level evidence',"UPDATE pos_online_payments SET fiuu_vt_review_evidence=fiuu_vt_review_evidence||'{\"retain\":true}'::jsonb"],
 ] as const)('fails closed: %s',async(_label,sql)=>{await fixture();await db.exec(sql);expect(await approved()).toBe(false);});

 it.each([
  ['portalMerchantId','wrong-merchant'],['providerReference','9999999999'],['originalOrderId','RKJ_WRONG'],
  ['grossAmountMyr',99],['sourceZipSha256','bad-hash'],['providerPaidAtMyt','2020-11-30 08:00:00'],
  ['nativeCallbackVerified',true],['salePosted',true],['financialResolutionPerformed',true],
  ['providerProofClass','UNKNOWN'],['evidenceKey','different-key'],
 ] as const)('rejects even coherently audited wrong portal %s',async(key,value)=>{
  await fixture();
  await db.query("UPDATE pos_online_payments SET fiuu_vt_review_evidence=jsonb_set(fiuu_vt_review_evidence,ARRAY['events','1',$1],$2::jsonb)",[key,JSON.stringify(value)]);
  await db.exec(`UPDATE audit_logs SET new_values=new_values||jsonb_build_object(
   'portalEvidence',(SELECT fiuu_vt_review_evidence#>'{events,1}' FROM pos_online_payments),
   'reviewEvidence',(SELECT fiuu_vt_review_evidence FROM pos_online_payments))`);
  expect(await approved()).toBe(false);
 });

 it('does not bypass closed-shift stock validation or write any partial records',async()=>{
  await fixture();await db.exec('UPDATE inventory_balances SET quantity=0');expect(await approved()).toBe(true);
  await expect(post()).rejects.toThrow(/Stock requires reconciliation/);
  expect((await db.query<{n:number}>('SELECT count(*)::int AS n FROM pos_transactions')).rows[0].n).toBe(0);
  expect((await db.query<{status:string}>('SELECT status FROM pos_online_payments')).rows[0].status).toBe('QUARANTINED');
 });
 it('rejects same-gross basket and snapshot changes after audited portal proof',async()=>{
  await fixture();
  await db.exec(`UPDATE pos_online_payments SET sale_payload=jsonb_set(jsonb_set(sale_payload,
   '{items,0,quantity}','2'),'{pricing_snapshot}',
   '[{"product_id":"${product}","quantity":2,"unit_price":6.25,"line_total":12.5}]')`);
  expect(await approved()).toBe(false);
  await expect(post()).rejects.toThrow();
  expect((await db.query<{n:number}>('SELECT count(*)::int AS n FROM pos_transactions')).rows[0].n).toBe(0);
 });
 it('preserves private function privileges',async()=>{
  for(const name of ['is_pos_fiuu_vt_foreign_portal_match(uuid,uuid,text)','post_pos_fiuu_vt_closed_shift_review(uuid,uuid,text,text)']){
   expect((await db.query<{allowed:boolean}>("SELECT has_function_privilege('service_role',$1,'EXECUTE') AS allowed",[`public.${name}`])).rows[0].allowed).toBe(false);
  }
 });
 it('aborts the migration on closed-helper source drift',async()=>{
  const before=(await db.query<{source:string}>("SELECT pg_get_functiondef('public.post_pos_fiuu_vt_closed_shift_review(uuid,uuid,text,text)'::regprocedure) AS source")).rows[0].source;
  await db.exec('DROP FUNCTION public.is_pos_fiuu_vt_foreign_portal_match(uuid,uuid,text)');
  await expect(db.exec(migration)).rejects.toThrow(/definition drift/);
  await db.exec('ROLLBACK');
  expect((await db.query<{source:string}>("SELECT pg_get_functiondef('public.post_pos_fiuu_vt_closed_shift_review(uuid,uuid,text,text)'::regprocedure) AS source")).rows[0].source).toBe(before);
 });
});
