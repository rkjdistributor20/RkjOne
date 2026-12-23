import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db=new PGlite();
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const actor=n=>db.query("select set_config('fixture.actor',$1,false)",[id(n)]);
const rpc=(fn,args=[])=>db.query(`select ${fn}(${args.map((_,i)=>'$'+(i+1)).join(',')}) as result`,args);
const decision=(record,event,revision,action,recipient=null)=>rpc('act_on_operations_case',[record,id(event),revision,action,'Bukti ujian disemak',recipient]);
try {
 await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE SCHEMA auth; CREATE SCHEMA private_rkj;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT NULLIF(current_setting('fixture.actor',true),'')::uuid$$;
 CREATE TABLE organizations(id uuid PRIMARY KEY);
 CREATE TABLE profiles(id uuid PRIMARY KEY,organization_id uuid,status text,role text,full_name text);
 CREATE TABLE branches(id uuid PRIMARY KEY,organization_id uuid,status text,branch_name text);
 CREATE TABLE profile_branch_access(profile_id uuid,branch_id uuid);
 CREATE TABLE private_rkj.om_kiosk_am_scope(organization_id uuid,om_id uuid,am_id uuid);
 CREATE TABLE cash_reconciliations(id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,reconciliation_number text,expected_cash numeric,actual_cash numeric,variance numeric,status text,created_at timestamptz);
 CREATE TABLE stock_counts(id uuid PRIMARY KEY,organization_id uuid,location_id uuid,count_number text,status text,updated_at timestamptz);
 CREATE TABLE stock_count_items(id uuid PRIMARY KEY,count_id uuid,stock_item_id uuid,system_quantity numeric,counted_quantity numeric,variance numeric,unit text);
 CREATE TABLE stock_items(id uuid PRIMARY KEY,organization_id uuid,name text);
 CREATE TABLE inventory_locations(id uuid PRIMARY KEY,organization_id uuid,branch_id uuid);
 CREATE TABLE pos_online_payments(id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,shift_id uuid,transaction_id uuid,
  provider text,provider_result jsonb,provider_order_id text,provider_transaction_id text,provider_status_checked_at timestamptz,
  provider_sale_reported_at timestamptz,amount_rm numeric,updated_at timestamptz,fiuu_vt_review_required boolean,
  fiuu_opa_reconcile_state text,fiuu_opa_reversed_at timestamptz,fiuu_opa_reversal_reference_id text,status text,paid_at timestamptz,expires_at timestamptz);
 CREATE TABLE pos_transactions(id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,shift_id uuid,
  transaction_number text,created_at timestamptz,qr_amount numeric,status text,payment_method text);
 CREATE TABLE pos_trial_payment_markers(payment_id uuid);
 CREATE TABLE pos_trial_shift_markers(shift_id uuid);
 CREATE TABLE notifications(organization_id uuid,recipient_id uuid,type text,title text,message text,link text,entity_type text,entity_id uuid);
 CREATE TABLE audit_logs(organization_id uuid,user_id uuid,action text,entity_type text,entity_id uuid,old_values jsonb,new_values jsonb);
 CREATE TABLE approval_requests(id uuid PRIMARY KEY,organization_id uuid,assigned_to uuid,branch_id uuid,entity_type text,entity_id uuid,created_at timestamptz,status text,requested_by uuid);
 CREATE TABLE approval_review_events(id uuid PRIMARY KEY,request_id uuid,action text,created_at timestamptz,recipient_id uuid);
 INSERT INTO organizations VALUES ('${id(10)}'),('${id(11)}');
 INSERT INTO profiles VALUES ('${id(1)}','${id(10)}','ACTIVE','AREA_MANAGER','AM A'),
 ('${id(2)}','${id(10)}','ACTIVE','AREA_MANAGER','AM B'),
 ('${id(3)}','${id(10)}','ACTIVE','AREA_MANAGER','AM Luar'),
 ('${id(4)}','${id(10)}','ACTIVE','SUPER_ADMIN','Owner'),
 ('${id(5)}','${id(10)}','ACTIVE','OPERATION_MANAGER','OM'),
 ('${id(6)}','${id(11)}','ACTIVE','ADMIN','Tenant lain');
 INSERT INTO branches VALUES ('${id(20)}','${id(10)}','ACTIVE','BR036'),('${id(21)}','${id(10)}','ACTIVE','BR001');
 INSERT INTO profile_branch_access VALUES ('${id(1)}','${id(20)}'),('${id(2)}','${id(20)}'),('${id(3)}','${id(21)}');
 INSERT INTO private_rkj.om_kiosk_am_scope VALUES ('${id(10)}','${id(5)}','${id(1)}'),('${id(10)}','${id(5)}','${id(2)}');
 INSERT INTO cash_reconciliations VALUES ('${id(30)}','${id(10)}','${id(20)}','CASH-001',150,132,-18,'APPROVED',now());
 INSERT INTO stock_counts VALUES ('${id(70)}','${id(10)}','${id(71)}','COUNT-001','APPROVED',now());
 INSERT INTO inventory_locations VALUES ('${id(71)}','${id(10)}','${id(20)}');
 INSERT INTO stock_items VALUES ('${id(72)}','${id(10)}','Roti');
 INSERT INTO stock_count_items VALUES ('${id(73)}','${id(70)}','${id(72)}',20,19,-1,'PCS');
 INSERT INTO pos_transactions VALUES ('${id(40)}','${id(10)}','${id(20)}','${id(41)}','POS-001',now(),12,'COMPLETED','QR');
 INSERT INTO pos_online_payments VALUES ('${id(50)}','${id(10)}','${id(20)}','${id(41)}','${id(40)}',
  'fiuu_vt','{"opType":"STATUS","status":"00","orderId":"RKJ-ORDER-1","transactionId":"PROV-001","currency":"MYR","channel":"RPP_DuitNowQR-Offline","amountRm":10,"private":"hidden"}',
  'RKJ-ORDER-1','PROV-001',now(),null,12,now(),false,null,null,null,'PAID',now(),now());
 INSERT INTO approval_requests VALUES ('${id(60)}','${id(10)}','${id(2)}','${id(20)}','POS_SHIFT_STAFF','${id(41)}',now()-interval '2 hours','PENDING','${id(1)}'),
 ('${id(61)}','${id(10)}','${id(3)}','${id(20)}','POS_SHIFT_STAFF','${id(41)}',now()-interval '2 hours','PENDING','${id(1)}'),
 ('${id(62)}','${id(10)}','${id(2)}','${id(20)}','POS_SHIFT_STAFF','${id(41)}',now()-interval '3 hours','PENDING','${id(1)}');
 INSERT INTO approval_review_events VALUES ('${id(63)}','${id(62)}','REQUEST_INFO',now()-interval '2 hours','${id(1)}');
 `);
 const dir=new URL('../supabase/migrations/',import.meta.url);
 const migration=(await readdir(dir)).find(name=>name.endsWith('_operations_discrepancy_cases.sql'));
 await db.exec(await readFile(new URL(migration,dir),'utf8'));
 await actor(1);
 const source=(await rpc('read_operations_case_source',['QR',id(50)])).rows[0].result;
 assert.equal(source.actual,10);
 assert.equal(source.difference,-2);
 assert.equal(source.sourceStatus,'CONFLICT');
 assert.equal(source.private,undefined);
 assert.equal((await rpc('find_operations_case_sources',['QR','POS-001',null])).rows.length,1);
 assert.equal((await rpc('find_operations_case_sources',['STOCK','COUNT-001',null])).rows[0].result.difference,-1);
 const cash=(await rpc('open_operations_case',['CASH',id(30),'2020-01-01T00:00Z','Perbezaan tunai'])).rows[0].result;
 const qr=(await rpc('open_operations_case',['QR',id(50),null,'Semak padanan QR'])).rows[0].result;
 await actor(2);
 assert.equal((await rpc('open_operations_case',['CASH',id(30),null,'Semak rekod sama'])).rows[0].result,cash);
 await assert.rejects(decision(cash,80,0,'REVIEW'),{code:'42501'});
 await actor(3);
 assert.equal((await rpc('read_operations_case_source',['QR',id(50)])).rows[0].result,null);
 await assert.rejects(rpc('open_operations_case',['CASH',id(30),null,'Luar skop']),{code:'42501'});
 await actor(6);
 assert.equal((await rpc('read_operations_cases',[cash,null,null])).rows.length,0);
 await actor(5);
 assert.equal((await rpc('read_operations_cases',[cash,null,null])).rows.length,1);
 await actor(1);
 await decision(cash,81,0,'REQUEST_INFO',id(2));
 const dry=(await rpc('process_operations_overdue_reminders',[true,null])).rows[0].result;
 assert.deepEqual(dry.recipients.map(r=>[r.kind,r.recipientId,r.stage]).sort(),[
  ['approval',id(1),'EVIDENCE_OVERDUE'],['approval',id(2),'OVERDUE'],['case',id(2),'EVIDENCE_OVERDUE'],
 ]);
 const first=(await rpc('process_operations_overdue_reminders',[false,null])).rows[0].result;
 assert.equal(first.sent,3);
 assert.equal((await rpc('process_operations_overdue_reminders',[false,null])).rows[0].result.sent,0);
 const delivery=(await db.query("select recipient_id,link from notifications where title='Tindakan lewat' order by link")).rows;
 assert.deepEqual(delivery,[{recipient_id:id(2),link:`/approvals?case=${cash}`},
  {recipient_id:id(2),link:`/approvals?request=${id(60)}`},{recipient_id:id(1),link:`/approvals?request=${id(62)}`}]);
 await actor(2);
 await decision(cash,82,1,'REPLY');
 await actor(1);
 await assert.rejects(decision(cash,83,1,'ESCALATE',id(4)),{code:'PT409'});
 await assert.rejects(decision(cash,84,2,'CONFIRMED_LOSS'),{code:'42501'});
 await decision(cash,85,2,'ESCALATE',id(4));
 await decision(qr,86,0,'ESCALATE',id(4));
 await actor(4);
 await assert.rejects(decision(qr,87,1,'NO_LOSS'),{code:'PT409'});
 await decision(cash,88,3,'CONFIRMED_LOSS');
 await decision(cash,88,3,'CONFIRMED_LOSS');
 await assert.rejects(decision(cash,89,3,'NO_LOSS'),{code:'PT409'});
 assert.equal((await rpc('read_operations_cases',[cash,null,null])).rows[0].result.events[0].evidence.difference,-18);
 await db.exec("UPDATE pos_online_payments SET provider_result=jsonb_set(provider_result,'{orderId}','\"WRONG\"')");
 assert.equal((await rpc('read_operations_case_source',['QR',id(50)])).rows[0].result.actual,null);
 await assert.rejects(decision(qr,90,1,'CONFIRMED_LOSS'),{code:'PT409'});
 await db.exec('SET ROLE authenticated');
 await assert.rejects(db.query('SELECT * FROM operations_cases'),{code:'42501'});
 await assert.rejects(rpc('process_operations_overdue_reminders',[false,null]),{code:'42501'});
 assert.equal((await rpc('read_operations_cases',[cash,null,null])).rows.length,1);
 console.log('PASS: evidence identity and redaction, four management scopes, single-source cases, review and escalation, revision checks, recipient routing, suppression and deduplication.');
} finally {
 await db.close();
}
