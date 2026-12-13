// Actual new migration + existing closed-shift official resolver, numbering,
// aggregate stock guard, movement and batch triggers in disposable PostgreSQL.
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {fileURLToPath} from 'node:url';
import {resolve as resolvePath} from 'node:path';
import {buildCountAttributionSql} from '../../scripts/build-count-attribution-release.mjs';
export async function runCountAttributionSuite() {
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const db=new PGlite();
const checks=[];
let activeTest='bootstrap';
function extract(source,name){const re=new RegExp('CREATE(?: OR REPLACE)? FUNCTION (?:public\\.)?'+name+'\\s*\\(','i');const start=source.search(re);if(start<0)throw Error('Missing actual function '+name);const end=source.indexOf('$$;',start);if(end<0)throw Error('Missing actual function end');return source.slice(start,end+3);}
async function q(sql,args=[]){return(await db.query(sql,args)).rows;}
async function test(name,fn){activeTest=name;await db.exec('BEGIN;');try{await fn();checks.push(name);}finally{await db.exec('ROLLBACK;');}}
async function scenario(branch='BR001',variance=-1){
 const x=Object.fromEntries(['org','branch','staff','actor','shift','payment','location','stock','otherStock','product','bom','otherBom','count','previous','capture','batch'].map(k=>[k,randomUUID()]));x.ref='9000000001';x.branchCode=branch;x.variance=variance;
 await q('INSERT INTO organizations VALUES($1)',[x.org]);
 await q('INSERT INTO branches VALUES($1,$2,$3)',[x.branch,x.org,branch]);
 await q("INSERT INTO profiles VALUES($1,$3,'ACTIVE','STAFF'),($2,$3,'ACTIVE','FINANCE')",[x.staff,x.actor,x.org]);
 await q("INSERT INTO pos_shifts(id,organization_id,branch_id,status,closed_at) VALUES($1,$2,$3,'CLOSED','2026-01-01T03:00:00Z')",[x.shift,x.org,x.branch]);
 await q("INSERT INTO inventory_locations VALUES($1,$2,$3,'BRANCH_KIOSK')",[x.location,x.org,x.branch]);
 await q("INSERT INTO stock_items VALUES($1,$3,'Synthetic bread','Roti','PCS'),($2,$3,'Synthetic ingredient','Other','GRAM')",[x.stock,x.otherStock,x.org]);
 await q("INSERT INTO products(id,organization_id,name,sku) VALUES($1,$2,'Synthetic menu','TEST-SKU')",[x.product,x.org]);
 await q("INSERT INTO product_bom VALUES($1,$3,$4,$5,1,'PCS',true,'2025-01-01Z','2025-01-01Z'),($2,$3,$4,$6,2,'GRAM',true,'2025-01-01Z','2025-01-01Z')",[x.bom,x.otherBom,x.org,x.product,x.stock,x.otherStock]);
 await q("INSERT INTO inventory_balances(organization_id,location_id,stock_item_id,quantity,unit) VALUES($1,$2,$3,1,'PCS'),($1,$2,$4,20,'GRAM')",[x.org,x.location,x.stock,x.otherStock]);
 await q("INSERT INTO stock_batches(id,organization_id,location_id,stock_item_id,quantity_remaining,unit,production_date,expires_on,status) VALUES($1,$2,$3,$4,0,'PCS','2025-12-31','2026-01-03','DEPLETED')",[x.batch,x.org,x.location,x.stock]);
 await q("INSERT INTO stock_counts VALUES($1,$3,$4,'APPROVED','2026-01-01T01:00:00Z','2026-01-01T01:01:00Z',$5,$6,$7,true),($2,$3,$4,'APPROVED','2026-01-01T00:00:00Z','2026-01-01T00:01:00Z',$5,$6,NULL,true)",[x.count,x.previous,x.org,x.location,x.staff,x.actor,x.capture]);
 await q("INSERT INTO stock_count_items(id,count_id,stock_item_id,system_quantity,counted_quantity,unit) VALUES($1,$2,$3,$4,0,'PCS'),($5,$6,$3,10,10,'PCS')",[randomUUID(),x.count,x.stock,-variance,randomUUID(),x.previous]);
 await q("INSERT INTO pos_stock_count_captures VALUES($1,$2,$3,$4,'2026-01-01T01:00:00Z',$5::jsonb)",[x.capture,x.location,x.staff,x.shift,JSON.stringify({[x.stock]:{unit:'PCS',quantity:-variance,approval_version:1,movement_version:1}})]);
 // The original COUNT actually happened before the late-sale operation. Its
 // ledger trigger produces zero at the target balance. No test sets a fake
 // current positive balance to make the new operation pass.
 await q('UPDATE inventory_balances SET quantity=$1 WHERE stock_item_id=$2',[-variance,x.stock]);
 await q("INSERT INTO stock_movements(organization_id,movement_type,location_id,stock_item_id,quantity,unit,reference_type,reference_id,created_by,created_at) VALUES($1,'COUNT',$2,$3,$4,'PCS','stock_count',$5,$6,'2026-01-01T01:01:00Z')",[x.org,x.location,x.stock,variance,x.count,x.actor]);
 await q("INSERT INTO audit_logs(organization_id,user_id,action,entity_type,entity_id,new_values) VALUES($1,$2,'STOCK_COUNT_APPROVE','stock_count',$3,$4::jsonb)",[x.org,x.actor,x.count,JSON.stringify({items:[{stock_item_id:x.stock,unit:'PCS',snapshot_balance:-variance,counted_quantity:0,delta:variance}]})]);
 const payload={items:[{product_id:x.product,quantity:1}],pricing_snapshot:[{product_id:x.product,quantity:1,unit_price:7,line_total:7}],subtotal:7,discount:0,total:7,cash_amount:0,qr_amount:7,payment_method:'QR',cart_session_id:randomUUID()};
 await q("INSERT INTO pos_online_payments(id,organization_id,branch_id,shift_id,created_by,provider,status,provider_order_id,amount_rm,created_at,expires_at,sale_payload,fiuu_vt_review_required,fiuu_vt_reconciliation_state,fiuu_vt_review_evidence) VALUES($1,$2,$3,$4,$5,'fiuu_vt','QUARANTINED',$6,7,'2026-01-01T00:10:00Z','2026-01-01T00:13:00Z',$7::jsonb,true,'PROVIDER_ERROR_REVIEW','{}')",[x.payment,x.org,x.branch,x.shift,x.staff,'RKJ_'+x.payment.replaceAll('-','').toUpperCase(),JSON.stringify(payload)]);
 await q('INSERT INTO pos_fiuu_vt_shift_closures VALUES($1,$2,$3,$4)',[x.shift,x.org,x.branch,[x.payment]]);
 await annotate(x);
 x.pins=await pins(x);return x;
}
async function annotate(x){
 const e={eventType:'HQ_PORTAL_RECONCILIATION_EVIDENCE',source:'AUTHENTICATED_FIUU_PORTAL_EXPORT',providerProofClass:'POSITIVE_CAPTURE_OR_SETTLEMENT',holdingReason:'CURRENT_STOCK_SHORTAGE_AS_OF_EXPORTED_GUARD',originalOrderId:'RKJ_'+x.payment.replaceAll('-','').toUpperCase(),portalMerchantId:'masterkayajunus'+x.branchCode.slice(-2),providerReference:x.ref,nativeCallbackVerified:false,salePosted:false,financialResolutionPerformed:false,sourceZipSha256:'a'.repeat(64),annotationManifestSha256:'b'.repeat(64),grossAmountMyr:7,providerPaidAtMyt:'2026-01-01 08:11:00',reviewerId:x.actor};
 e.evidenceKey=`OMEGA_PORTAL_EVIDENCE:${x.payment}:${x.ref}:${e.sourceZipSha256}`;
 await q("UPDATE pos_online_payments SET fiuu_vt_review_evidence=jsonb_build_object('events',jsonb_build_array(jsonb_build_object('eventType','OLD_A'),jsonb_build_object('eventType','OLD_B'),jsonb_build_object('eventType','OLD_A'),$2::jsonb)) WHERE id=$1",[x.payment,JSON.stringify(e)]);
 const [p]=await q("SELECT fiuu_vt_review_evidence AS evidence,md5((to_jsonb(p)-'fiuu_vt_review_evidence'-'updated_at')::text) AS fingerprint FROM pos_online_payments p WHERE id=$1",[x.payment]);
 await q("INSERT INTO audit_logs(organization_id,user_id,action,entity_type,entity_id,old_values,new_values) VALUES($1,$2,'FIUU_VT_PORTAL_EVIDENCE_RECORDED','pos_online_payments',$3,$4::jsonb,$5::jsonb)",[x.org,x.actor,x.payment,JSON.stringify({nonEvidenceFingerprint:p.fingerprint}),JSON.stringify({nonEvidenceFingerprint:p.fingerprint,portalEvidence:e,reviewEvidence:p.evidence,financialFieldsUnchanged:true,evidenceKey:e.evidenceKey,annotationManifestSha256:e.annotationManifestSha256})]);
}
async function pins(x){return(await q('SELECT public.prepare_pos_fiuu_vt_count_attribution($1,$2,$3,$4) AS p',[x.payment,x.actor,x.count,x.stock]))[0].p;}
async function resolve(x,p=x.pins){return(await q('SELECT public.resolve_pos_fiuu_vt_count_attribution($1,$2,$3,$4,$5,$6::jsonb,$7) AS r',[x.payment,x.actor,x.count,x.stock,x.ref,JSON.stringify(p),'Finance attribution: verified paid order to otherwise unexplained first-period count loss, not a witnessed handoff.']))[0].r;}
async function fails(x,message,p=x.pins){await db.exec('SAVEPOINT guarded_call;');try{await assert.rejects(()=>resolve(x,p),message);}finally{await db.exec('ROLLBACK TO SAVEPOINT guarded_call;');}assert.equal(Number((await q('SELECT quantity FROM inventory_balances WHERE stock_item_id=$1',[x.stock]))[0].quantity),0);assert.equal((await q('SELECT * FROM pos_fiuu_vt_count_attributions WHERE payment_id=$1',[x.payment])).length,0);assert.equal((await q('SELECT * FROM pos_transactions WHERE shift_id=$1',[x.shift])).length,0);}
try{
 await db.exec(read('./fiuu_vt_count_attribution_fixture.sql'));
 const triggers=read('../migrations/20261127220000_am_scoped_stock_posting_and_count_review.sql');
 await db.exec(extract(triggers,'lock_stock_balance')+'\n'+extract(triggers,'apply_stock_movement')+'\nCREATE TRIGGER stock_movement_apply_balance BEFORE INSERT ON public.stock_movements FOR EACH ROW EXECUTE FUNCTION public.apply_stock_movement();');
 const batch=read('../migrations/20260708090000_pos_batch_reject_stock_count.sql');
 await db.exec(extract(batch,'consume_stock_batches_targeted')+'\n'+extract(batch,'sync_stock_batch_on_movement')+'\nCREATE TRIGGER stock_movement_sync_batch AFTER INSERT ON public.stock_movements FOR EACH ROW EXECUTE FUNCTION public.sync_stock_batch_on_movement();');
 await db.exec(extract(read('../migrations/20260826223000_harden_fiuu_fulfillment_concurrency.sql'),'generate_pos_number'));
 await db.exec(read('../migrations/20261213091000_validate_aggregate_pos_inventory.sql'));
 await db.exec(extract(read('../migrations/20261121210000_harden_fiuu_vt_provider_error_quarantine.sql'),'append_pos_fiuu_vt_review_event'));
 const closed=read('../migrations/20261125121000_post_late_fiuu_vt_to_original_shift.sql');
 await db.exec(extract(closed,'post_pos_fiuu_vt_closed_shift_review')+'\n'+extract(closed,'resolve_pos_fiuu_vt_review_for_shift'));
 await db.exec('REVOKE ALL ON FUNCTION public.post_pos_fiuu_vt_closed_shift_review(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;');
 await db.exec(extract(read('../migrations/20261213100000_preserve_fiuu_vt_captured_pricing.sql'),'process_pos_fiuu_vt_snapshot_sale'));
 await db.exec(extract(read('../migrations/20260804235500_fiuu_pos_dynamic_qr.sql'),'process_pos_sale_internal'));
 await db.exec(read('../migrations/20261214030000_attribute_late_fiuu_sale_to_count_loss.sql'));
 for(const [i,variance]of[-1,-1,-7,-1].entries())await test('actual official sale + COUNT/batch triggers candidate '+(i+1),async()=>{
  const x=await scenario('BR00'+(i+1),variance);const before=(await q('SELECT to_jsonb(b) AS row FROM stock_batches b WHERE id=$1',[x.batch]))[0].row;
  const r=await resolve(x);assert.equal(r.status,'PAID');assert.equal(r.allocated_stock_net_change,0);
  assert.equal(Number((await q('SELECT quantity FROM inventory_balances WHERE stock_item_id=$1',[x.stock]))[0].quantity),0);
  assert.equal(Number((await q('SELECT quantity FROM inventory_balances WHERE stock_item_id=$1',[x.otherStock]))[0].quantity),18);
  assert.deepEqual((await q('SELECT to_jsonb(b) AS row FROM stock_batches b WHERE id=$1',[x.batch]))[0].row,before);
  assert.equal((await q('SELECT * FROM pos_receipts WHERE transaction_id=$1',[r.transaction_id])).length,1);
  const line=(await q('SELECT quantity,unit_price,line_total FROM pos_transaction_items WHERE transaction_id=$1',[r.transaction_id]))[0];
  assert.deepEqual([Number(line.quantity),Number(line.unit_price),Number(line.line_total)],[1,7,7]);
  assert.equal((await q("SELECT * FROM stock_movements WHERE reference_type='pos_count_loss_attribution'" )).length,1);
  assert.equal((await q('SELECT * FROM pos_stock_deductions WHERE transaction_id=$1',[r.transaction_id])).length,2);
  const retry=await resolve(x);assert.equal(retry.reused,true);assert.equal(retry.transaction_id,r.transaction_id);
  assert.equal((await q('SELECT * FROM pos_transactions WHERE shift_id=$1',[x.shift])).length,1);
 });
 await test('UTC pin contract remains stable from MYT caller',async()=>{const x=await scenario();await db.exec("SET LOCAL timezone='Asia/Kuala_Lumpur';");assert.deepEqual(await pins(x),x.pins);await resolve(x);});
 await test('original late-success review with matching stored SALE success uses official path without relabelling',async()=>{
  const x=await scenario();await q("UPDATE pos_online_payments SET fiuu_vt_reconciliation_state='LATE_SUCCESS_REVIEW',provider_result=$2::jsonb WHERE id=$1",[x.payment,JSON.stringify({opType:'SALE',status:'00',transactionId:x.ref,orderId:'RKJ_'+x.payment.replaceAll('-','').toUpperCase()})]);await annotate(x);
  const before=(await q('SELECT fiuu_vt_review_evidence AS e FROM pos_online_payments WHERE id=$1',[x.payment]))[0].e;
  const r=await resolve(x,await pins(x));assert.equal(r.status,'PAID');
  const [audit]=await q("SELECT old_values,new_values FROM audit_logs WHERE entity_id=$1 AND action='FIUU_VT_COUNT_LOSS_ATTRIBUTED'",[x.payment]);
  assert.equal(audit.old_values.reconciliationState,'LATE_SUCCESS_REVIEW');assert.equal(audit.new_values.originalReviewState,'LATE_SUCCESS_REVIEW');
  const after=(await q('SELECT fiuu_vt_review_evidence AS e FROM pos_online_payments WHERE id=$1',[x.payment]))[0].e;
  assert.deepEqual(after.events.slice(0,-1),before.events);assert.equal(after.events.length,before.events.length+1);
 });
 await test('late-success review still rejects contradictory stored native outcome',async()=>{const x=await scenario();await q("UPDATE pos_online_payments SET fiuu_vt_reconciliation_state='LATE_SUCCESS_REVIEW',provider_result=$2::jsonb WHERE id=$1",[x.payment,JSON.stringify({opType:'VOID',status:'00',transactionId:x.ref})]);await annotate(x);await fails(x,/stored provider result/,await pins(x));});
 await test('changed row fingerprint rejects without positive credit',async()=>{const x=await scenario();await q("UPDATE pos_online_payments SET updated_at=clock_timestamp() WHERE id=$1",[x.payment]);await fails(x,/fingerprint/);});
 await test('stored native VOID/reversal/foreign reference contradicts even audited portal',async()=>{for(const result of[{opType:'VOID',status:'00'},{nested:{opType:'STATUS',status:'11'}},{opType:'SALE',status:'00',transactionId:'OTHER_REFERENCE'}]){const x=await scenario();await q('UPDATE pos_online_payments SET provider_result=$2::jsonb WHERE id=$1',[x.payment,JSON.stringify(result)]);await annotate(x);await fails(x,/stored provider result/,await pins(x));}});
 await test('provider reference owned by another organization rejects',async()=>{const x=await scenario();const other=randomUUID();await q('INSERT INTO organizations VALUES($1)',[other]);await q("INSERT INTO pos_online_payments(id,organization_id,provider,status,provider_transaction_id) VALUES($1,$2,'fiuu_vt','PAID',$3)",[randomUUID(),other,x.ref]);await fails(x,/owns this evidence/);});
 await test('unrelated review metadata is rejected before legacy appender can erase it',async()=>{const x=await scenario();await q("UPDATE pos_online_payments SET fiuu_vt_review_evidence=fiuu_vt_review_evidence||'{\"preserved\":true}' WHERE id=$1",[x.payment]);await fails(x,/original provider/);});
 await test('zero and positive variance cannot be allocated',async()=>{for(const value of[0,1]){const x=await scenario('BR001',value);await fails(x,/negative|postings|capture/i,await pins(x));}});
 await test('foreign or inactive Finance actor denied',async()=>{const x=await scenario();await q("UPDATE profiles SET status='INACTIVE' WHERE id=$1",[x.actor]);await fails(x,/Finance/);});
 await test('missing actual portal audit denied',async()=>{const x=await scenario();await q("DELETE FROM audit_logs WHERE entity_id=$1",[x.payment]);await fails(x,/portal proof/);});
 await test('marked trial never ordinary sale',async()=>{const x=await scenario();await q('INSERT INTO pos_trial_payment_markers VALUES($1)',[x.payment]);await fails(x,/original provider/);});
 await test('changed BOM rejects even freshly prepared pins',async()=>{const x=await scenario();await q("UPDATE product_bom SET updated_at='2026-01-01T02:00Z' WHERE id=$1",[x.bom]);await fails(x,/BOM/,await pins(x));});
 await test('a newly earlier approved count changes the first period',async()=>{const x=await scenario();const earlier=randomUUID();await q("INSERT INTO stock_counts(id,organization_id,location_id,status,captured_at,created_at) VALUES($1,$2,$3,'APPROVED','2026-01-01T00:30Z','2026-01-01T00:31Z')",[earlier,x.org,x.location]);await q("INSERT INTO stock_count_items(id,count_id,stock_item_id,system_quantity,counted_quantity,unit) VALUES($1,$2,$3,1,0,'PCS')",[randomUUID(),earlier,x.stock]);await fails(x,/First count/);});
 await test('approved future count cannot supply completed physical evidence',async()=>{const x=await scenario();await q("UPDATE stock_counts SET captured_at=clock_timestamp()+interval '1 day' WHERE id=$1",[x.count]);await q('UPDATE pos_stock_count_captures SET captured_at=(SELECT captured_at FROM stock_counts WHERE id=$1) WHERE id=$2',[x.count,x.capture]);await fails(x,/physical PCS bread count/,await pins(x));});
 await test('target stock master unit must be PCS even when BOM and balance say PCS',async()=>{const x=await scenario();await q("UPDATE stock_items SET base_unit='GRAM' WHERE id=$1",[x.stock]);await fails(x,/PCS bread count/,await pins(x));});
 await test('another unresolved claim inside the exact count period blocks allocation',async()=>{const x=await scenario();await q("INSERT INTO pos_online_payments(id,organization_id,branch_id,provider,status,created_at,sale_payload) SELECT $1,organization_id,branch_id,'fiuu_vt','QUARANTINED','2026-01-01T00:20Z',jsonb_set(sale_payload,'{cart_session_id}',to_jsonb($2::text)) FROM pos_online_payments WHERE id=$3",[randomUUID(),randomUUID(),x.payment]);await fails(x,/Competing unresolved/);});
 await test('positive batch would be consumed: reject before journal',async()=>{const x=await scenario();await q("UPDATE stock_batches SET quantity_remaining=1,status='ACTIVE' WHERE id=$1",[x.batch]);await fails(x,/batch/,await pins(x));});
 await test('shared source-count capacity cannot be overspent',async()=>{const x=await scenario();const another=randomUUID();await q("INSERT INTO pos_online_payments(id,provider,status) VALUES($1,'manual','CANCELLED')",[another]);await q("INSERT INTO pos_fiuu_vt_count_attributions(organization_id,payment_id,count_id,stock_item_id,location_id,quantity,unit,original_negative_capacity,provider_reference,reviewer_id,basis,evidence_pins) VALUES($1,$2,$3,$4,$5,1,'PCS',1,'9000000002',$6,'VERIFIED_PAID_ORDER_UNEXPLAINED_FIRST_PERIOD_COUNT_LOSS','{}')",[x.org,another,x.count,x.stock,x.location,x.actor]);await fails(x,/already allocated/);});
 await test('ordinary other-BOM shortage rolls back +COUNT and allocation',async()=>{const x=await scenario();await q('UPDATE inventory_balances SET quantity=0 WHERE stock_item_id=$1',[x.otherStock]);await fails(x,/Stok tidak mencukupi/);});
 await test('fault after receipt insertion rolls back the entire pair',async()=>{const x=await scenario();await db.exec("CREATE FUNCTION fail_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'INJECTED_RECEIPT_FAILURE'; END $$; CREATE TRIGGER fail_receipt AFTER INSERT ON pos_receipts FOR EACH ROW EXECUTE FUNCTION fail_receipt();");await fails(x,/INJECTED_RECEIPT_FAILURE/);});
 await test('post-SALE STABLE pins see and roll back count/capture/BOM/batch/audit mutations',async()=>{
  for(const target of['count','capture','bom','batch','items','countAudit','oldPaymentAudit','stockMaster']){
   const x=await scenario();
   const changes={count:`UPDATE stock_counts SET staff_observation=false WHERE id='${x.count}';`,capture:`UPDATE pos_stock_count_captures SET items='{}' WHERE id='${x.capture}';`,bom:`UPDATE product_bom SET quantity=2 WHERE id='${x.bom}';`,batch:`UPDATE stock_batches SET updated_at=clock_timestamp() WHERE id='${x.batch}';`,items:`UPDATE stock_count_items SET counted_quantity=1 WHERE count_id='${x.count}';`,countAudit:`DELETE FROM audit_logs WHERE entity_id='${x.count}';`,oldPaymentAudit:`DELETE FROM audit_logs WHERE entity_id='${x.payment}' AND action='FIUU_VT_PORTAL_EVIDENCE_RECORDED';`,stockMaster:`UPDATE stock_items SET base_unit='GRAM' WHERE id='${x.stock}';`};
   const before=(await q("SELECT public._pos_fiuu_count_attribution_pins($1,$2,$3) AS p",[x.payment,x.count,x.stock]))[0].p;
   await db.exec(`CREATE OR REPLACE FUNCTION sabotage_metadata() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${changes[target]} RETURN NEW; END $$; DROP TRIGGER IF EXISTS sabotage_metadata ON pos_receipts; CREATE TRIGGER sabotage_metadata AFTER INSERT ON pos_receipts FOR EACH ROW EXECUTE FUNCTION sabotage_metadata();`);
   await fails(x,/history changed/);
   assert.deepEqual((await q("SELECT public._pos_fiuu_count_attribution_pins($1,$2,$3) AS p",[x.payment,x.count,x.stock]))[0].p,before);
   await db.exec('DROP TRIGGER sabotage_metadata ON pos_receipts;');
  }
 });
 await test('ordered duplicate evidence prefix cannot be reordered or truncated',async()=>{for(const mode of['reverse','drop']){const x=await scenario();const select=mode==='reverse'?"SELECT jsonb_agg(value ORDER BY ordinality DESC) FROM jsonb_array_elements(NEW.fiuu_vt_review_evidence->'events') WITH ORDINALITY":"SELECT jsonb_agg(value ORDER BY ordinality) FROM jsonb_array_elements(NEW.fiuu_vt_review_evidence->'events') WITH ORDINALITY WHERE ordinality<>3";await db.exec(`CREATE OR REPLACE FUNCTION scramble_evidence() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status='PAID' THEN NEW.fiuu_vt_review_evidence=jsonb_build_object('events',(${select})); END IF; RETURN NEW; END $$;`);await db.exec('DROP TRIGGER IF EXISTS scramble_evidence ON pos_online_payments; CREATE TRIGGER scramble_evidence BEFORE UPDATE ON pos_online_payments FOR EACH ROW EXECUTE FUNCTION scramble_evidence();');await fails(x,/history changed/);await db.exec('DROP TRIGGER scramble_evidence ON pos_online_payments;');}});
 await test('new paired journal quantities, stock, units and references are asserted after SALE',async()=>{
  for(const target of['creditQty','creditRef','saleStock','saleUnit']){
   const x=await scenario();
   const where=`organization_id='${x.org}' AND stock_item_id='${x.stock}'`;
   const changes={creditQty:`UPDATE stock_movements SET quantity=2 WHERE ${where} AND reference_type='pos_count_loss_attribution';`,creditRef:`UPDATE stock_movements SET reference_type='wrong_reference' WHERE ${where} AND reference_type='pos_count_loss_attribution';`,saleStock:`UPDATE stock_movements SET stock_item_id='${x.otherStock}' WHERE ${where} AND movement_type='SALE_DEDUCT';`,saleUnit:`UPDATE stock_movements SET unit='GRAM' WHERE ${where} AND movement_type='SALE_DEDUCT';`};
   await db.exec(`CREATE OR REPLACE FUNCTION corrupt_journal() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${changes[target]} RETURN NEW; END $$; DROP TRIGGER IF EXISTS corrupt_journal ON pos_receipts; CREATE TRIGGER corrupt_journal AFTER INSERT ON pos_receipts FOR EACH ROW EXECUTE FUNCTION corrupt_journal();`);
   await fails(x,/COUNT journal|Paired allocation/);await db.exec('DROP TRIGGER corrupt_journal ON pos_receipts;');
  }
 });
 await test('service-only grants and forced RLS on attribution',async()=>{const r=(await q("SELECT has_function_privilege('authenticated','public.resolve_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid,text,jsonb,text)','EXECUTE') AS browser,has_function_privilege('service_role','public.resolve_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid,text,jsonb,text)','EXECUTE') AS service,has_table_privilege('service_role','public.pos_fiuu_vt_count_attributions','INSERT') AS direct_write,relrowsecurity AND relforcerowsecurity AS forced FROM pg_class WHERE oid='public.pos_fiuu_vt_count_attributions'::regclass"))[0];assert.equal(r.browser,false);assert.equal(r.service,true);assert.equal(r.direct_write,false);assert.equal(r.forced,true);});
 activeTest='full release controller CRLF transport and exact source registration rollback';
 const catalog=JSON.parse(read('../../scripts/count-attribution-prerequisites.json'));
 const fixtureCatalog=[];
 for(const item of catalog){const row=(await q("SELECT $1::text AS routine,md5(replace(pg_get_functiondef(p.oid),chr(13),'')) AS md5,pg_get_userbyid(p.proowner) AS owner,p.proconfig AS config,p.proacl::text AS acl FROM pg_proc p WHERE p.oid=to_regprocedure('public.'||$1)",[item.routine]))[0];if(!row)throw Error('Missing actual fixture routine '+item.routine);fixtureCatalog.push(row);}
 await db.exec('DROP FUNCTION public.resolve_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid,text,jsonb,text); DROP FUNCTION public.prepare_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid); DROP FUNCTION public._pos_fiuu_count_attribution_pins(uuid,uuid,uuid); DROP FUNCTION public._pos_fiuu_count_portal_proof(uuid,text); DROP TABLE public.pos_fiuu_vt_count_attributions; CREATE SCHEMA supabase_migrations; CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY,name text,statements text[]);');
 const bundle=buildCountAttributionSql({target:'production',rehearse:true,filename:'20261214030000_attribute_late_fiuu_sale_to_count_loss.sql',sourceText:read('../migrations/20261214030000_attribute_late_fiuu_sale_to_count_loss.sql'),prerequisites:fixtureCatalog});
 const withProof=bundle.sql.replace(/ROLLBACK;\s*$/, "SELECT statements[1] AS stored_source FROM supabase_migrations.schema_migrations WHERE version='20261214030000';\nROLLBACK;");
 const output=await db.exec(withProof.replaceAll('\n','\r\n'));
 const stored=output.flatMap(r=>r.rows??[]).find(r=>r.stored_source)?.stored_source;
 assert.equal(stored,bundle.canonicalSource);assert.equal(stored.includes('\r'),false);
 assert.equal((await q('SELECT * FROM supabase_migrations.schema_migrations')).length,0);
 assert.equal((await q("SELECT to_regclass('public.pos_fiuu_vt_count_attributions') AS table_name"))[0].table_name,null);
 checks.push(activeTest);
 return {result:'PASS',checks:checks.length,actual_official_closed_shift_resolver:true,actual_aggregate_guard_and_batch_movement_triggers:true,financial_writes_to_live_database:0,tests:checks};
}catch(error){throw new Error(activeTest+': '+error.message+' '+(error.where??''),{cause:error});}finally{await db.close();}
}
if(process.argv[1]&&resolvePath(process.argv[1])===fileURLToPath(import.meta.url)) {
 try { console.log(JSON.stringify(await runCountAttributionSuite(),null,2)); }
 catch(error) { console.error(error.message);process.exitCode=1; }
}
