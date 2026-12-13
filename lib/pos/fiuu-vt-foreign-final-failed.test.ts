import{readFileSync}from'node:fs';
import{resolve}from'node:path';
import{PGlite}from'@electric-sql/pglite';
import{afterAll,afterEach,beforeAll,beforeEach,describe,expect,it}from'vitest';
const read=(name:string)=>readFileSync(resolve(process.cwd(),'supabase/migrations',name),'utf8').replaceAll('\r\n','\n');
function routine(file:string,name:string){const text=read(file),s=text.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`),e=text.indexOf('\n$$;',s);if(s<0||e<0)throw Error('Missing routine');return text.slice(s,e+4);}
const migration=read('20261214024500_resolve_related_foreign_final_failed_review.sql');
const org='00000000-0000-4000-8000-000000000001',branch='00000000-0000-4000-8000-000000000002',shift='00000000-0000-4000-8000-000000000003';
const actor='00000000-0000-4000-8000-000000000004',cashier='00000000-0000-4000-8000-000000000005',payment='00000000-0000-4000-8000-000000000006';
const source='00000000-0000-4000-8000-000000000007',attempt='00000000-0000-4000-8000-000000000008';
const order=`RKJ_${payment.replaceAll('-','').toUpperCase()}`,sourceOrder=`RKJ_${source.replaceAll('-','').toUpperCase()}`,reference='1234567890',sourceRef='1234567891';
let db:PGlite;
const schema=`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
CREATE TYPE public.pos_shift_status AS ENUM('OPEN','CLOSED');
CREATE TABLE public.profiles(id uuid PRIMARY KEY,organization_id uuid,status text,role text);
CREATE TABLE public.branches(id uuid PRIMARY KEY,organization_id uuid,branch_code text);
CREATE TABLE public.pos_shifts(id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,status public.pos_shift_status,total_sales numeric DEFAULT 0);
CREATE TABLE public.pos_online_payments(id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,shift_id uuid,created_by uuid,provider text,
 provider_order_id text,status text,amount_rm numeric,transaction_id uuid,paid_at timestamptz,provider_transaction_id text,gateway_ref text,
 provider_sale_reported_at timestamptz,provider_confirmed_at timestamptz,provider_confirmed_by uuid,provider_result jsonb,
 fiuu_vt_review_required boolean,fiuu_vt_reconciliation_state text CONSTRAINT pos_online_payments_fiuu_vt_reconciliation_state_check CHECK(
 fiuu_vt_reconciliation_state IS NULL OR fiuu_vt_reconciliation_state IN ('LATE_SUCCESS_REVIEW','REVERSAL_REVIEW','FOREIGN_CALLBACK_REVIEW','PROVIDER_ERROR_REVIEW','PROVIDER_ERROR_RESOLVED_NOT_CHARGED','PROVIDER_ERROR_RESOLVED_CHARGED')),
 fiuu_vt_review_evidence jsonb,fiuu_vt_review_resolution text,fiuu_vt_review_resolved_at timestamptz,fiuu_vt_review_resolved_by uuid,
 fiuu_vt_review_resolution_note text,failed_at timestamptz,created_at timestamptz,expires_at timestamptz,updated_at timestamptz,sale_payload jsonb);
CREATE TABLE public.pos_fiuu_vt_attempts(id uuid PRIMARY KEY,payment_id uuid,state text,op_type text,result_json jsonb,provider_order_id text,
 expires_at timestamptz,launch_lease_expires_at timestamptz,processing_lease_token uuid,processing_lease_expires_at timestamptz);
CREATE TABLE public.audit_logs(organization_id uuid,user_id uuid,action text,entity_type text,entity_id uuid,old_values jsonb,new_values jsonb);
CREATE TABLE public.pos_transactions(id uuid PRIMARY KEY,sentinel jsonb);
CREATE TABLE public.stock_movements(id uuid PRIMARY KEY,sentinel jsonb);
CREATE TABLE public.pos_receipts(id uuid PRIMARY KEY,sentinel jsonb);
CREATE TABLE public.pos_trial_payment_markers(payment_id uuid PRIMARY KEY,sentinel jsonb);
CREATE FUNCTION public.resolve_pos_fiuu_vt_provider_error(uuid,uuid,text,text,text) RETURNS jsonb LANGUAGE sql AS $$SELECT '{"legacy":true}'::jsonb$$;
CREATE FUNCTION public.post_pos_fiuu_vt_closed_shift_review(uuid,uuid,text,text) RETURNS jsonb LANGUAGE sql AS $$SELECT '{"legacyCharged":true}'::jsonb$$;`;
const callback={opType:'SALE',status:'00',orderId:sourceOrder,transactionId:sourceRef,amountRm:7,currency:'MYR',channel:'RPP_DuitNowQR-Offline'};
const related={eventType:'RELATED_ACTIVE_PAYMENT_AT_REVIEW',sourcePaymentId:source,sourceEvidence:{reason:'NATIVE_CALLBACK_HOST_MISMATCH',callback}};
const portal={eventType:'HQ_PORTAL_FINAL_FAILED_EVIDENCE',source:'AUTHENTICATED_FIUU_PORTAL_EXPORT',providerProofClass:'EXACT_FINAL_FAILED',
 providerStatus:'Failed',currency:'MYR',providerChannel:'DuitNow QR Offline',originalOrderId:order,portalMerchantId:'masterkayajunus20',providerReference:reference,
 grossAmountMyr:10,providerCreatedAtMyt:'2020-12-01 08:00:05',providerPaidAtMyt:null,providerSettlementAtMyt:null,providerRelatedReference:null,
 nativeCallbackVerified:false,salePosted:false,financialResolutionPerformed:false,sourceZipSha256:'a'.repeat(64),annotationManifestSha256:'b'.repeat(64),
 reviewerId:actor,evidenceKey:`OMEGA_FINAL_FAILED_EVIDENCE:${payment}:${reference}:${'a'.repeat(64)}`};
const post=async(providerRef:string|null=null)=> (await db.query<{result:Record<string,unknown>}>(
 'SELECT public.resolve_pos_fiuu_vt_review_for_shift($1,$2,$3,$4,$5) AS result',[payment,actor,'CONFIRMED_NOT_CHARGED',providerRef,'Exact audited final Failed original order; preserve different foreign callback.'])).rows[0].result;
async function reseal(){await db.exec(`UPDATE audit_logs SET
 old_values=jsonb_set(old_values,'{nonEvidenceFingerprint}',to_jsonb((SELECT md5((to_jsonb(p)-'fiuu_vt_review_evidence'-'updated_at')::text) FROM pos_online_payments p WHERE p.id='${payment}'))),
 new_values=jsonb_set(new_values,'{nonEvidenceFingerprint}',to_jsonb((SELECT md5((to_jsonb(p)-'fiuu_vt_review_evidence'-'updated_at')::text) FROM pos_online_payments p WHERE p.id='${payment}')))`);}
async function reject(){await db.exec('SAVEPOINT rpc_attempt');await expect(post()).rejects.toThrow();await db.exec('ROLLBACK TO SAVEPOINT rpc_attempt;RELEASE SAVEPOINT rpc_attempt');
 expect((await db.query<{status:string}>('SELECT status FROM pos_online_payments WHERE id=$1',[payment])).rows[0].status).toBe('QUARANTINED');
 expect((await db.query<{n:number}>("SELECT count(*)::int AS n FROM audit_logs WHERE action='FIUU_VT_FOREIGN_REVIEW_RESOLVED_NOT_CHARGED'")).rows[0].n).toBe(0);}
beforeAll(async()=>{
 db=new PGlite();await db.exec(schema);
 await db.exec(routine('20261121210000_harden_fiuu_vt_provider_error_quarantine.sql','append_pos_fiuu_vt_review_event'));
 await db.exec(routine('20261125121000_post_late_fiuu_vt_to_original_shift.sql','resolve_pos_fiuu_vt_review_for_shift'));
 await db.exec(`REVOKE ALL ON FUNCTION public.resolve_pos_fiuu_vt_review_for_shift(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;GRANT EXECUTE ON FUNCTION public.resolve_pos_fiuu_vt_review_for_shift(uuid,uuid,text,text,text) TO service_role;`);
 await db.exec(migration);
 await db.exec(`SET timezone='UTC';INSERT INTO profiles VALUES('${actor}','${org}','ACTIVE','FINANCE'),('${cashier}','${org}','ACTIVE','STAFF');
 INSERT INTO branches VALUES('${branch}','${org}','BR020');INSERT INTO pos_shifts(id,organization_id,branch_id,status) VALUES('${shift}','${org}','${branch}','CLOSED');`);
 await db.query(`INSERT INTO pos_online_payments(id,organization_id,branch_id,shift_id,created_by,provider,provider_order_id,status,amount_rm,
 fiuu_vt_review_required,fiuu_vt_reconciliation_state,fiuu_vt_review_evidence,created_at,expires_at,updated_at,provider_result,sale_payload)
 VALUES($1,$2,$3,$4,$5,'fiuu_vt',$6,'QUARANTINED',10,true,'FOREIGN_CALLBACK_REVIEW',$7,'2020-12-01T00:00:00Z','2020-12-01T00:15:00Z','2020-12-01T00:01:00Z',
 '{"kind":"ERROR","opType":"VOID","errorCode":"5000"}','{"items":[{"product_id":"unchanged","quantity":1}]}')`,[payment,org,branch,shift,cashier,order,JSON.stringify({events:[related,portal]})]);
 await db.query(`INSERT INTO pos_online_payments(id,organization_id,branch_id,shift_id,created_by,provider,provider_order_id,status,amount_rm,fiuu_vt_review_required,fiuu_vt_reconciliation_state)
 VALUES($1,$2,$3,$4,$5,'fiuu_vt',$6,'QUARANTINED',7,true,'FOREIGN_CALLBACK_REVIEW')`,[source,org,branch,shift,cashier,sourceOrder]);
 await db.query(`INSERT INTO pos_fiuu_vt_attempts(id,payment_id,state,op_type,result_json,provider_order_id,expires_at)
 VALUES($1,$2,'CONSUMED','SALE','{"kind":"ERROR","opType":"SALE","errorCode":"310"}',$3,'2020-12-01T00:15:00Z')`,[attempt,payment,order]);
 await db.query(`INSERT INTO audit_logs VALUES($1,$2,'FIUU_VT_FINAL_FAILED_EVIDENCE_RECORDED','pos_online_payments',$3,$4,$5)`,[org,actor,payment,
 JSON.stringify({reviewEvidence:{events:[related]},nonEvidenceFingerprint:'replace'}),JSON.stringify({reviewEvidence:{events:[related,portal]},portalEvidence:portal,
 evidenceKey:portal.evidenceKey,annotationManifestSha256:portal.annotationManifestSha256,financialFieldsUnchanged:true,nonEvidenceFingerprint:'replace'})]);
 await reseal();await db.exec(`INSERT INTO pos_transactions VALUES('${payment}','{"keep":true}');INSERT INTO stock_movements VALUES('${payment}','{"keep":true}');
 INSERT INTO pos_receipts VALUES('${payment}','{"keep":true}');INSERT INTO pos_trial_payment_markers VALUES('${payment}','{"keep":true}');BEGIN;`);
},20000);
beforeEach(async()=>{await db.exec("SAVEPOINT case_state;SET LOCAL timezone='Asia/Kuala_Lumpur'");});
afterEach(async()=>{await db.exec('ROLLBACK TO SAVEPOINT case_state;RELEASE SAVEPOINT case_state');});
afterAll(async()=>{await db.exec('ROLLBACK');await db.close();});
describe('official negative adjudication of related foreign final Failed original order',()=>{
 it('resolves only the Failed original, keeps Foreign history and all other ledger/sibling/marker rows',async()=>{
  const unchanged=await db.query(`SELECT jsonb_build_object('source',(SELECT to_jsonb(p) FROM pos_online_payments p WHERE id='${source}'),
  'shift',(SELECT to_jsonb(s) FROM pos_shifts s),'stock',(SELECT jsonb_agg(to_jsonb(s)) FROM stock_movements s),
  'receipts',(SELECT jsonb_agg(to_jsonb(s)) FROM pos_receipts s),'transactions',(SELECT jsonb_agg(to_jsonb(s)) FROM pos_transactions s),
  'markers',(SELECT jsonb_agg(to_jsonb(s)) FROM pos_trial_payment_markers s)) AS data`);
  expect(await post()).toMatchObject({status:'CANCELLED',resolution:'CONFIRMED_NOT_CHARGED',transaction_id:null,reused:false});
  const current=(await db.query<{row:Record<string,unknown>}>('SELECT to_jsonb(p) AS row FROM pos_online_payments p WHERE id=$1',[payment])).rows[0].row;
  expect(current.fiuu_vt_reconciliation_state).toBe('FOREIGN_CALLBACK_RESOLVED_NOT_CHARGED');expect(current.provider_transaction_id).toBeNull();expect(current.transaction_id).toBeNull();expect(current.paid_at).toBeNull();
  const events=(current.fiuu_vt_review_evidence as{events:unknown[]}).events;expect(events.slice(0,2)).toEqual([related,portal]);expect(events).toHaveLength(3);
  expect(events[2]).toMatchObject({originalReviewState:'FOREIGN_CALLBACK_REVIEW',nativeCallbackVerified:false,salePosted:false,foreignCallbackProvenancePreserved:true});
  expect((await db.query<{new_values:Record<string,unknown>}>("SELECT new_values FROM audit_logs WHERE action='FIUU_VT_FOREIGN_REVIEW_RESOLVED_NOT_CHARGED'")).rows[0].new_values).toMatchObject({outcome:'CONFIRMED_NOT_CHARGED',providerFailedReference:reference,transactionId:null});
  expect((await db.query(unchanged.fields?`SELECT jsonb_build_object('source',(SELECT to_jsonb(p) FROM pos_online_payments p WHERE id='${source}'),
  'shift',(SELECT to_jsonb(s) FROM pos_shifts s),'stock',(SELECT jsonb_agg(to_jsonb(s)) FROM stock_movements s),
  'receipts',(SELECT jsonb_agg(to_jsonb(s)) FROM pos_receipts s),'transactions',(SELECT jsonb_agg(to_jsonb(s)) FROM pos_transactions s),
  'markers',(SELECT jsonb_agg(to_jsonb(s)) FROM pos_trial_payment_markers s)) AS data`:'SELECT NULL')).rows).toEqual(unchanged.rows);
  expect(await post()).toMatchObject({reused:true});expect((await db.query<{n:number}>("SELECT count(*)::int AS n FROM audit_logs WHERE action='FIUU_VT_FOREIGN_REVIEW_RESOLVED_NOT_CHARGED'")).rows[0].n).toBe(1);
 });
 it('allows the different related payment to have resolved PAID with its own correct reference',async()=>{
  await db.exec(`UPDATE pos_online_payments SET status='PAID',provider_transaction_id='${sourceRef}',gateway_ref='${sourceRef}',transaction_id=gen_random_uuid(),paid_at=now(),fiuu_vt_review_required=false WHERE id='${source}'`);
  expect(await post()).toMatchObject({status:'CANCELLED',reused:false});
 });
 for(const [name,sql]of [
  ['missing durable proof audit','DELETE FROM audit_logs'],
  ['changed current basket after annotation',`UPDATE pos_online_payments SET sale_payload='{"items":[{"product_id":"different","quantity":1}]}' WHERE id='${payment}'`],
  ['own provider reference',`UPDATE pos_online_payments SET provider_transaction_id='${reference}' WHERE id='${payment}'`],
  ['own gateway reference',`UPDATE pos_online_payments SET gateway_ref='${reference}' WHERE id='${payment}'`],
  ['own SALE reported',`UPDATE pos_online_payments SET provider_sale_reported_at=now() WHERE id='${payment}'`],
  ['own stored recursive00',`UPDATE pos_online_payments SET provider_result='{"nested":{"status":"00"}}' WHERE id='${payment}'`],
  ['own consumed SALE00',`UPDATE pos_fiuu_vt_attempts SET result_json='{"status":"00"}'`],
  ['own consumed VOID00',`UPDATE pos_fiuu_vt_attempts SET op_type='VOID',result_json='{"nested":{"status":"00"}}'`],
  ['received own callback',"UPDATE pos_fiuu_vt_attempts SET state='RECEIVED'"],
  ['active launch lease',"UPDATE pos_fiuu_vt_attempts SET state='PREPARED',launch_lease_expires_at=now()+interval '1 minute'"],
  ['active processing lease',"UPDATE pos_fiuu_vt_attempts SET processing_lease_token=gen_random_uuid(),processing_lease_expires_at=now()+interval '1 minute'"],
  ['paid local link',`UPDATE pos_online_payments SET paid_at=now(),transaction_id=gen_random_uuid() WHERE id='${payment}'`],
  ['inactive reviewer',`UPDATE profiles SET status='INACTIVE' WHERE id='${actor}'`],
  ['wrong reviewer organization',`UPDATE profiles SET organization_id=gen_random_uuid() WHERE id='${actor}'`],
  ['wrong original shift scope',`UPDATE pos_shifts SET branch_id=gen_random_uuid()`],
  ['wrong related amount',`UPDATE pos_online_payments SET amount_rm=8 WHERE id='${source}'`],
  ['wrong related order',`UPDATE pos_online_payments SET provider_order_id='DIFFERENT' WHERE id='${source}'`],
  ['related PAID different reference',`UPDATE pos_online_payments SET status='PAID',provider_transaction_id='9999999999',gateway_ref='9999999999',transaction_id=gen_random_uuid(),paid_at=now(),fiuu_vt_review_required=false WHERE id='${source}'`],
  ['failed proof reference owned by different payment',`UPDATE pos_online_payments SET gateway_ref='${reference}' WHERE id='${source}'`],
  ['source callback is own success',`UPDATE pos_online_payments SET fiuu_vt_review_evidence=jsonb_set(fiuu_vt_review_evidence,'{events,0,sourceEvidence,callback,orderId}',to_jsonb('${order}'::text)) WHERE id='${payment}'`],
  ['review evidence top keys would drop',`UPDATE pos_online_payments SET fiuu_vt_review_evidence=fiuu_vt_review_evidence||'{"retain":true}' WHERE id='${payment}'`],
  ['50 existing events would evict history',`UPDATE pos_online_payments SET fiuu_vt_review_evidence=jsonb_build_object('events',(SELECT jsonb_agg(n) FROM generate_series(1,50)n)) WHERE id='${payment}'`],
 ]as const)it('rejects '+name,async()=>{await db.exec(sql);await reject();});
 for(const [name,key,value]of [
  ['nonfinal status','providerStatus','"Pending"'],['paid timestamp','providerPaidAtMyt','"2020-12-01 08:00:10"'],
  ['settlement timestamp','providerSettlementAtMyt','"2020-12-02 08:00:00"'],['wrong gross','grossAmountMyr','11'],
  ['wrong MID','portalMerchantId','"masterkayajunus19"'],['wrong currency','currency','"USD"'],
  ['generic11 classification','providerProofClass','"STATUS_11"'],['reversal link','providerRelatedReference','"1234567888"'],
  ['native verified claim','nativeCallbackVerified','true'],['invalid source hash','sourceZipSha256','"invalid"'],
 ]as const)it('rejects audited '+name,async()=>{
  await db.query(`UPDATE pos_online_payments SET fiuu_vt_review_evidence=jsonb_set(fiuu_vt_review_evidence,ARRAY['events','1',$1],$2::jsonb) WHERE id=$3`,[key,value,payment]);
  await db.exec(`UPDATE audit_logs SET new_values=jsonb_set(jsonb_set(new_values,'{portalEvidence}',(SELECT fiuu_vt_review_evidence#>'{events,1}' FROM pos_online_payments WHERE id='${payment}')),
  '{reviewEvidence}',(SELECT fiuu_vt_review_evidence FROM pos_online_payments WHERE id='${payment}'))`);await reject();
 });
 it('does not attach the Failed reference as a paid provider reference',async()=>{await db.exec('SAVEPOINT rpc_attempt');await expect(post(reference)).rejects.toThrow(/no paid provider reference/);await db.exec('ROLLBACK TO SAVEPOINT rpc_attempt;RELEASE SAVEPOINT rpc_attempt');});
 it('preserves public wrapper ACL and denies standalone private mutation',async()=>{
  expect((await db.query<{yes:boolean}>("SELECT has_function_privilege('service_role','public.resolve_pos_fiuu_vt_review_for_shift(uuid,uuid,text,text,text)','EXECUTE') AS yes")).rows[0].yes).toBe(true);
  for(const role of ['service_role','authenticated','anon'])expect((await db.query<{yes:boolean}>("SELECT has_function_privilege($1,'public.resolve_pos_fiuu_vt_related_foreign_failed_internal(uuid,uuid,text,text)','EXECUTE') AS yes",[role])).rows[0].yes).toBe(false);
 });
 it('leaves existing ProviderError and charged closed-shift dispatch unchanged',async()=>{
  await db.exec(`UPDATE pos_online_payments SET fiuu_vt_reconciliation_state='PROVIDER_ERROR_REVIEW' WHERE id='${payment}'`);
  expect(await post()).toEqual({legacy:true});
  expect((await db.query<{result:unknown}>('SELECT public.resolve_pos_fiuu_vt_review_for_shift($1,$2,$3,$4,$5) AS result',[payment,actor,'CONFIRMED_CHARGED',reference,'Existing charged route unchanged.'])).rows[0].result).toEqual({legacyCharged:true});
 });
 for(const drift of ['wrapper','constraint'])it('atomically aborts on unexpected '+drift+' metadata',async()=>{
  const isolated=new PGlite();
  try{
   await isolated.exec(schema);
   await isolated.exec(routine('20261125121000_post_late_fiuu_vt_to_original_shift.sql','resolve_pos_fiuu_vt_review_for_shift'));
   if(drift==='wrapper')await isolated.exec("ALTER FUNCTION public.resolve_pos_fiuu_vt_review_for_shift(uuid,uuid,text,text,text) SET statement_timeout='17s'");
   else await isolated.exec('ALTER TABLE pos_online_payments DROP CONSTRAINT pos_online_payments_fiuu_vt_reconciliation_state_check;ALTER TABLE pos_online_payments ADD CONSTRAINT pos_online_payments_fiuu_vt_reconciliation_state_check CHECK(fiuu_vt_reconciliation_state IS NULL)');
   const original=(await isolated.query<{body:string}>("SELECT pg_get_functiondef('public.resolve_pos_fiuu_vt_review_for_shift(uuid,uuid,text,text,text)'::regprocedure) AS body")).rows[0].body;
   await expect(isolated.exec(migration)).rejects.toThrow(/Unexpected/);await isolated.exec('ROLLBACK');
   expect((await isolated.query<{absent:boolean}>("SELECT to_regprocedure('public.resolve_pos_fiuu_vt_related_foreign_failed_internal(uuid,uuid,text,text)') IS NULL AS absent")).rows[0].absent).toBe(true);
   expect((await isolated.query<{body:string}>("SELECT pg_get_functiondef('public.resolve_pos_fiuu_vt_review_for_shift(uuid,uuid,text,text,text)'::regprocedure) AS body")).rows[0].body).toBe(original);
  }finally{await isolated.close();}
 });
});
