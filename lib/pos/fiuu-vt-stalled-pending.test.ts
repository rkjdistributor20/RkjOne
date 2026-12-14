import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {PGlite} from '@electric-sql/pglite';
import {afterEach,beforeEach,describe,it,expect} from 'vitest';
import {buildStalledPendingSql} from '../../scripts/build-stalled-fiuu-pending-release.mjs';

let db:PGlite;
const org='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const finance='00000000-0000-4000-8000-000000000003';
const read=(file:string)=>readFileSync(resolve(process.cwd(),'supabase/migrations',file),'utf8');
const inspect=async(codes=['BR001'])=>(await db.query<{result:{examined:number;attention:number;deferred:number;truncatedBranches:number}}>('SELECT inspect_pos_fiuu_vt_stalled_pending($1::text[]) result',[codes])).rows[0].result;
async function pending(){
 return(await db.query<{id:string}>(`INSERT INTO pos_online_payments(organization_id,branch_id,provider,status,fiuu_vt_review_required,created_at,expires_at,provider_order_id,amount_rm)
 SELECT '${org}',id,'fiuu_vt','PENDING',false,now()-interval '1 hour',now()-interval '40 minutes','RKJ_'||upper(replace(gen_random_uuid()::text,'-','')),7 FROM branches WHERE branch_code='BR001' RETURNING id`)).rows[0].id;
}
beforeEach(async()=>{
 db=new PGlite();await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
 CREATE TABLE organizations(id uuid PRIMARY KEY);INSERT INTO organizations VALUES('${org}'),('${other}');
 CREATE TABLE branches(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid,branch_code text,status text);
 INSERT INTO branches(organization_id,branch_code,status) SELECT '${org}','BR'||lpad(n::text,3,'0'),'ACTIVE' FROM generate_series(1,36)n;
 CREATE TABLE profiles(id uuid PRIMARY KEY,organization_id uuid,status text,role text);
 INSERT INTO profiles VALUES('${finance}','${org}','ACTIVE','FINANCE'),(gen_random_uuid(),'${org}','ACTIVE','STAFF'),(gen_random_uuid(),'${org}','INACTIVE','ADMIN'),(gen_random_uuid(),'${other}','ACTIVE','FINANCE');
 CREATE TABLE notifications(id uuid DEFAULT gen_random_uuid(),organization_id uuid,recipient_id uuid,type text,title text,message text,link text,entity_type text);
 CREATE TABLE pos_online_payments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid,branch_id uuid,provider text,status text,fiuu_vt_review_required boolean,
 fiuu_vt_cashier_released_at timestamptz,transaction_id uuid,paid_at timestamptz,created_at timestamptz,expires_at timestamptz,provider_result jsonb,provider_order_id text,provider_transaction_id text,amount_rm numeric,provider_status_checked_at timestamptz,provider_sale_reported_at timestamptz);
 CREATE TABLE pos_fiuu_vt_attempts(id uuid DEFAULT gen_random_uuid(),payment_id uuid,state text,launch_lease_expires_at timestamptz,expires_at timestamptz,processing_lease_token uuid,processing_lease_expires_at timestamptz);
 `);await db.exec(read('20261213160000_monitor_fiuu_vt_recovery.sql'));await db.exec(read('20261214104500_monitor_stalled_fiuu_pending.sql'));
});
afterEach(async()=>{await db.close();});
describe('aged PENDING operational attention in real PostgreSQL',()=>{
 it('finds absent callback evidence, deduplicates HQ alerts and never changes financial rows',async()=>{
  await pending();await db.exec(`INSERT INTO pos_online_payments(organization_id,provider,status,fiuu_vt_review_required) SELECT '${org}','fiuu_vt','QUARANTINED',true FROM generate_series(1,153)`);
  const before=(await db.query<{rows:unknown}>('SELECT jsonb_agg(to_jsonb(p) ORDER BY id) rows FROM pos_online_payments p')).rows[0].rows;
  expect(await inspect()).toEqual({examined:1,attention:1,deferred:0,truncatedBranches:0});await inspect();
  const notifications=(await db.query<{recipient_id:string;message:string}>('SELECT * FROM notifications')).rows;
  expect(notifications).toHaveLength(1);expect(notifications[0].recipient_id).toBe(finance);expect(notifications[0].message).toContain('bukan bukti gagal');
  expect((await db.query<{rows:unknown}>('SELECT jsonb_agg(to_jsonb(p) ORDER BY id) rows FROM pos_online_payments p')).rows[0].rows).toEqual(before);
  expect((await db.query<{n:number}>('SELECT count(*)::int n FROM pos_fiuu_vt_attempts')).rows[0].n).toBe(0);
 });
 it.each(['RECEIVED','PREPARED','LAUNCHED','PROCESSING'])('defers active callback %s without any provider/state operation',async(state)=>{
  const id=await pending();await db.query(`INSERT INTO pos_fiuu_vt_attempts(payment_id,state,launch_lease_expires_at,processing_lease_token,processing_lease_expires_at) VALUES($1,$2,now()+interval '1 minute',gen_random_uuid(),now()+interval '1 minute')`,[id,state]);
  expect(await inspect()).toMatchObject({attention:0,deferred:1});expect((await db.query<{n:number}>('SELECT count(*)::int n FROM notifications')).rows[0].n).toBe(0);
 });
 it('defers a recent exact success, but malformed or stale success never hides an indefinitely pending order',async()=>{
  const id=await pending();await db.query(`UPDATE pos_online_payments SET provider_transaction_id='1234567890',provider_result=jsonb_build_object('opType','STATUS','status','00','orderId',provider_order_id,'transactionId','1234567890','currency','MYR','channel','RPP_DuitNowQR-Offline','amountRm',7),provider_status_checked_at=now() WHERE id=$1`,[id]);
  expect(await inspect()).toMatchObject({attention:0,deferred:1});
  await db.exec("UPDATE pos_online_payments SET provider_result=jsonb_set(provider_result,'{amountRm}','99')");expect(await inspect()).toMatchObject({attention:1,deferred:0});
  await db.exec("UPDATE pos_online_payments SET provider_result=jsonb_set(provider_result,'{amountRm}','7'),provider_status_checked_at=now()-interval '10 minutes'");expect(await inspect()).toMatchObject({attention:1});
 });
 it('covers all36 branches and exposes truncation rather than starving later branches',async()=>{
  await db.exec(`INSERT INTO pos_online_payments(organization_id,branch_id,provider,status,fiuu_vt_review_required,created_at,expires_at)
   SELECT '${org}',id,'fiuu_vt','PENDING',false,now()-interval '1 hour',now()-interval '40 minutes' FROM branches CROSS JOIN generate_series(1,101) WHERE branch_code='BR001';
   INSERT INTO pos_online_payments(organization_id,branch_id,provider,status,fiuu_vt_review_required,created_at,expires_at)
   SELECT '${org}',id,'fiuu_vt','PENDING',false,now()-interval '1 hour',now()-interval '40 minutes' FROM branches WHERE branch_code='BR036';`);
  const codes=Array.from({length:36},(_,i)=>`BR${String(i+1).padStart(3,'0')}`);expect(await inspect(codes)).toEqual({examined:101,attention:101,deferred:0,truncatedBranches:1});
  expect((await db.query<{codes:string[]}>('SELECT branch_codes codes FROM pos_fiuu_vt_stalled_pending_monitor')).rows[0].codes).toHaveLength(36);
 });
 it('includes null-expiry stale intents but excludes fresh/released/paid and foreign provider rows',async()=>{
  const id=await pending();await db.query('UPDATE pos_online_payments SET expires_at=NULL WHERE id=$1',[id]);expect(await inspect()).toMatchObject({attention:1});
  for(const sql of ["created_at=now()","fiuu_vt_cashier_released_at=now()","status='PAID'","provider='other'"]){await db.exec(`UPDATE pos_online_payments SET created_at=now()-interval '1 hour',fiuu_vt_cashier_released_at=NULL,status='PENDING',provider='fiuu_vt'`);await db.exec(`UPDATE pos_online_payments SET ${sql}`);expect(await inspect()).toMatchObject({examined:0});}
 });
 it('resolves operational alerts without resolving payments and alerts on a later recurrence',async()=>{
  await pending();await inspect();await db.exec("UPDATE pos_online_payments SET expires_at=now()");await inspect();
  expect((await db.query<{resolved_at:string}>('SELECT resolved_at FROM pos_fiuu_vt_stalled_pending_monitor')).rows[0].resolved_at).not.toBeNull();
  await db.exec("UPDATE pos_online_payments SET expires_at=now()-interval '40 minutes'");await inspect();expect((await db.query<{n:number}>('SELECT count(*)::int n FROM notifications')).rows[0].n).toBe(2);
 });
 it('keeps separate tenant branch observations and HQ recipients scoped',async()=>{
  await pending();await db.exec(`UPDATE branches SET organization_id='${other}' WHERE branch_code='BR036';
   INSERT INTO pos_online_payments(organization_id,branch_id,provider,status,fiuu_vt_review_required,created_at,expires_at)
   SELECT '${other}',id,'fiuu_vt','PENDING',false,now()-interval '1 hour',now()-interval '40 minutes' FROM branches WHERE branch_code='BR036';`);
  expect(await inspect(['BR001','BR036'])).toMatchObject({attention:2});
  const rows=(await db.query<{organization_id:string;recipient_id:string}>('SELECT * FROM notifications')).rows;
  expect(rows).toHaveLength(2);expect(rows.find(r=>r.organization_id===org)?.recipient_id).toBe(finance);
  expect((await db.query<{n:number}>(`SELECT count(*)::int n FROM notifications n JOIN profiles p ON p.id=n.recipient_id WHERE n.organization_id<>p.organization_id`)).rows[0].n).toBe(0);
 });
 it('does not clear prior organizational attention when a later run supplies only a healthy branch',async()=>{
  const id=await pending();await db.exec(`UPDATE pos_online_payments SET branch_id=(SELECT id FROM branches WHERE branch_code='BR036')`);
  expect(await inspect(['BR001','BR036'])).toMatchObject({attention:1});
  expect(await inspect(['BR001'])).toMatchObject({attention:1});
  const row=(await db.query<{resolved_at:string|null;branch_codes:string[]}>('SELECT * FROM pos_fiuu_vt_stalled_pending_monitor')).rows[0];
  expect(row.resolved_at).toBeNull();expect(row.branch_codes).toEqual(['BR001','BR036']);
  expect((await db.query<{n:number}>('SELECT count(*)::int n FROM notifications')).rows[0].n).toBe(1);
  expect((await db.query<{status:string}>('SELECT status FROM pos_online_payments WHERE id=$1',[id])).rows[0].status).toBe('PENDING');
 });
 it('preserves private RLS/grants and rejects duplicate or ambiguous branch scope',async()=>{
  expect((await db.query<{allowed:boolean}>("SELECT has_function_privilege('authenticated','inspect_pos_fiuu_vt_stalled_pending(text[])','EXECUTE') allowed")).rows[0].allowed).toBe(false);
  expect((await db.query<{allowed:boolean}>("SELECT has_table_privilege('service_role','pos_fiuu_vt_stalled_pending_monitor','UPDATE') allowed")).rows[0].allowed).toBe(false);
  await expect(inspect(['BR001','BR001'])).rejects.toThrow(/roster/);await db.exec(`INSERT INTO branches(organization_id,branch_code,status)VALUES('${other}','BR001','ACTIVE')`);await expect(inspect()).rejects.toThrow(/roster/);
 });
 it('persists only added bounded numeric observation counters',async()=>{
  await db.query('SELECT record_pos_fiuu_vt_recovery_observation($1,200,$2::jsonb)',[['BR001'],JSON.stringify({stalled_examined:2,stalled_attention:1,stalled_deferred:1,stalled_truncated_branches:0,untrusted:'ignored'})]);
  expect((await db.query<{metrics:unknown}>('SELECT metrics FROM pos_fiuu_vt_recovery_observation')).rows[0].metrics).toEqual({stalled_examined:2,stalled_attention:1,stalled_deferred:1,stalled_truncated_branches:0});
 });
 it('rehearses the complete CRLF controller, restores metadata and registers exact source on release',async()=>{
  await db.exec('DROP FUNCTION inspect_pos_fiuu_vt_stalled_pending(text[]);DROP TABLE pos_fiuu_vt_stalled_pending_monitor;DROP INDEX pos_fiuu_vt_stalled_pending_scan;DROP FUNCTION record_pos_fiuu_vt_recovery_observation(text[],integer,jsonb)');
  const previous=read('20261213160000_monitor_fiuu_vt_recovery.sql');const start=previous.indexOf('CREATE FUNCTION public.record_pos_fiuu_vt_recovery_observation(');
  await db.exec(previous.slice(start,previous.indexOf('\n$$;',start)+4));
  await db.exec('REVOKE ALL ON FUNCTION record_pos_fiuu_vt_recovery_observation(text[],integer,jsonb) FROM PUBLIC,anon,authenticated;GRANT EXECUTE ON FUNCTION record_pos_fiuu_vt_recovery_observation(text[],integer,jsonb) TO service_role;CREATE SCHEMA supabase_migrations;CREATE TABLE supabase_migrations.schema_migrations(version text,name text,statements text[])');
  const prerequisite=JSON.parse(readFileSync(resolve(process.cwd(),'scripts/stalled-fiuu-pending-prerequisite.json'),'utf8'));
  const sourceText=read('20261214104500_monitor_stalled_fiuu_pending.sql');
  const baseline=(await db.query<{row:unknown}>("SELECT to_jsonb(p) row FROM pg_proc p WHERE oid='record_pos_fiuu_vt_recovery_observation(text[],integer,jsonb)'::regprocedure")).rows[0].row;
  const rehearsal=buildStalledPendingSql({target:'production',rehearse:true,sourceText,prerequisite});
  await db.exec(rehearsal.sql.replaceAll('\r\n','\n').replaceAll('\n','\r\n'));
  expect((await db.query<{row:unknown}>("SELECT to_jsonb(p) row FROM pg_proc p WHERE oid='record_pos_fiuu_vt_recovery_observation(text[],integer,jsonb)'::regprocedure")).rows[0].row).toEqual(baseline);
  expect((await db.query<{name:string|null}>("SELECT to_regclass('public.pos_fiuu_vt_stalled_pending_monitor')::text name")).rows[0].name).toBeNull();
  expect((await db.query<{name:string|null}>("SELECT to_regclass('public.pos_fiuu_vt_stalled_pending_scan')::text name")).rows[0].name).toBeNull();
  for(const bad of [{md5:'0'.repeat(32)},{owner:'service_role'},{config:['TimeZone=UTC']},{acl:'{postgres=X/postgres}'}]){
   const refused=buildStalledPendingSql({target:'production',rehearse:true,sourceText,prerequisite:{...prerequisite,...bad}});
   await expect(db.exec(refused.sql)).rejects.toThrow(/prerequisite/);await db.exec('ROLLBACK');
   expect((await db.query<{name:string|null}>("SELECT to_regclass('public.pos_fiuu_vt_stalled_pending_monitor')::text name")).rows[0].name).toBeNull();
  }
  const release=buildStalledPendingSql({target:'production',rehearse:false,sourceText,prerequisite});await db.exec(release.sql.replaceAll('\r\n','\n').replaceAll('\n','\r\n'));
  expect((await db.query<{source:string}>('SELECT statements[1] source FROM supabase_migrations.schema_migrations')).rows[0].source).toBe(release.canonicalSource);
 });
});
