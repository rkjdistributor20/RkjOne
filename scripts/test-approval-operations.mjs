import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const base=new URL('../supabase/migrations/',import.meta.url);
const db=new PGlite();
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const user=n=>db.query("SELECT set_config('fixture.user', $1, false)",[id(n)]);
const follow=(actor,request,event,action,note,recipient=null)=>user(actor).then(()=>db.query(
 "SELECT public.follow_up_approval_request($1,$2,$3,$4,$5)",[id(request),id(event),action,note,recipient===null?null:id(recipient)]));
await db.exec(`
 CREATE ROLE authenticated; CREATE ROLE anon;
 CREATE SCHEMA auth; CREATE SCHEMA private_rkj;
 CREATE FUNCTION auth.uid() RETURNS uuid STABLE LANGUAGE sql AS $$SELECT nullif(current_setting('fixture.user',true),'')::uuid$$;
 CREATE TABLE profiles(id uuid PRIMARY KEY,organization_id uuid,role text,status text,full_name text);
 CREATE TABLE branches(id uuid PRIMARY KEY,organization_id uuid);
 CREATE TABLE grants(profile_id uuid, branch_id uuid);
 CREATE TABLE om_grants(profile_id uuid,organization_id uuid,branch_id uuid);
 CREATE FUNCTION organization_id() RETURNS uuid STABLE SECURITY DEFINER LANGUAGE sql AS $$SELECT organization_id FROM public.profiles WHERE id=auth.uid()$$;
 CREATE FUNCTION has_branch_access(p_branch uuid) RETURNS boolean STABLE SECURITY DEFINER LANGUAGE sql
 AS $$SELECT EXISTS(SELECT 1 FROM public.grants WHERE profile_id=auth.uid() AND branch_id=p_branch)$$;
 CREATE FUNCTION private_rkj.om_branch_assignments() RETURNS TABLE(organization_id uuid,branch_id uuid)
 STABLE LANGUAGE sql AS $$SELECT organization_id,branch_id FROM public.om_grants WHERE profile_id=auth.uid()$$;
 CREATE TABLE approval_requests(id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,entity_type text,entity_id uuid,
 title text,status text DEFAULT 'PENDING',requested_by uuid,assigned_to uuid,updated_at timestamptz DEFAULT now());
 ALTER TABLE approval_requests ENABLE ROW LEVEL SECURITY;
 CREATE POLICY fixture_request_read ON approval_requests FOR SELECT TO authenticated USING
 (organization_id=public.organization_id() AND (requested_by=auth.uid() OR assigned_to=auth.uid() OR has_branch_access(branch_id)));
 GRANT SELECT ON approval_requests TO authenticated;
 CREATE TABLE stock_counts(id uuid PRIMARY KEY,organization_id uuid);
 CREATE TABLE audit_logs(organization_id uuid,user_id uuid,action text,entity_type text,entity_id uuid,old_values jsonb,new_values jsonb);
 CREATE TABLE notifications(organization_id uuid,recipient_id uuid,type text,title text,message text,link text,entity_type text,entity_id uuid);
 CREATE TABLE pos_shifts(id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,status text);
 CREATE TABLE pos_trial_shift_markers(shift_id uuid PRIMARY KEY);
 CREATE TABLE pos_shift_staff_members(organization_id uuid,shift_id uuid,branch_id uuid,profile_id uuid,status text);
 CREATE TABLE staff(id uuid PRIMARY KEY,profile_id uuid,organization_id uuid);
 CREATE TABLE pos_staff_presence_logs(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid,branch_id uuid,shift_id uuid,staff_profile_id uuid,staff_id uuid,
 reason text,notes text,status text DEFAULT 'OUT',left_at timestamptz DEFAULT now(),returned_at timestamptz,
 duration_minutes numeric,excess_minutes numeric,payroll_deductible boolean,updated_at timestamptz DEFAULT now());
`);
const originals = await readFile(new URL('00097_pos_mandatory_stock_presence.sql',base),'utf8');
await db.exec(originals.slice(originals.indexOf('CREATE OR REPLACE FUNCTION pos_staff_leave_start'), originals.indexOf('GRANT EXECUTE ON FUNCTION pos_sop_status')));
const migrations=await readdir(base);
await db.exec(await readFile(new URL(migrations.find(name=>name.endsWith('_approval_follow_up_queue.sql')),base),'utf8'));
await db.exec(`
 INSERT INTO profiles VALUES
 ('${id(1)}','${id(10)}','AREA_MANAGER','ACTIVE','AM Tengah A'),
 ('${id(2)}','${id(10)}','AREA_MANAGER','ACTIVE','AM Tengah B'),
 ('${id(3)}','${id(10)}','STAFF','ACTIVE','Pemohon'),
 ('${id(4)}','${id(10)}','SUPER_ADMIN','ACTIVE','Owner'),
 ('${id(5)}','${id(11)}','ADMIN','ACTIVE','Tenant lain'),
 ('${id(6)}','${id(10)}','STAFF','ACTIVE','Penjaga kedua'),
 ('${id(7)}','${id(10)}','OPERATION_MANAGER','ACTIVE','OM');
 INSERT INTO branches VALUES ('${id(20)}','${id(10)}'),('${id(21)}','${id(10)}');
 INSERT INTO grants VALUES ('${id(1)}','${id(20)}'),('${id(2)}','${id(20)}'),('${id(3)}','${id(20)}'),('${id(6)}','${id(20)}');
 INSERT INTO om_grants VALUES ('${id(7)}','${id(10)}','${id(20)}');
 INSERT INTO approval_requests(id,organization_id,branch_id,entity_type,entity_id,title,requested_by) VALUES
 ('${id(30)}','${id(10)}','${id(20)}','POS_SHIFT_STAFF','${id(40)}','Semakan kaunter','${id(3)}'),
 ('${id(31)}','${id(10)}','${id(21)}','POS_SHIFT_STAFF','${id(41)}','Di luar skop','${id(3)}'),
 ('${id(32)}','${id(10)}','${id(20)}','SHIFT','${id(42)}','Belum disemak','${id(3)}');
 INSERT INTO pos_shifts VALUES ('${id(40)}','${id(10)}','${id(20)}','OPEN'),('${id(41)}','${id(10)}','${id(20)}','CLOSED');
 INSERT INTO pos_shift_staff_members VALUES
 ('${id(10)}','${id(40)}','${id(20)}','${id(3)}','ACTIVE'),('${id(10)}','${id(40)}','${id(20)}','${id(6)}','ACTIVE');
`);
await assert.rejects(follow(1,31,50,'REVIEW','Luar skop'),{code:'42501'});
await assert.rejects(follow(1,30,51,'ESCALATE','Tenant lain',5),{code:'42501'});
await assert.rejects(follow(5,30,51,'REVIEW','Tenant lain'),{code:'42501'});
await follow(1,30,52,'REQUEST_INFO','Sertakan laporan syif');
await follow(1,30,52,'REQUEST_INFO','Sertakan laporan syif');
await assert.rejects(db.query("UPDATE approval_requests SET status='APPROVED' WHERE id=$1",[id(30)]),{code:'PT409'});
await assert.rejects(follow(2,30,53,'REVIEW','Pemilik lain'),{code:'PT409'});
await assert.rejects(follow(6,30,54,'REPLY','Bukan pemohon'),{code:'42501'});
await follow(3,30,55,'REPLY','Rujukan 105 dilampirkan');
await follow(1,30,56,'REVIEW','Semak rekod');
await follow(1,30,57,'ESCALATE','Perlu keputusan Owner',4);
await follow(1,30,57,'ESCALATE','Perlu keputusan Owner',4);
await assert.rejects(db.query("UPDATE approval_requests SET status='APPROVED' WHERE id=$1",[id(30)]),{code:'42501'});
await user(4);
await db.query("UPDATE approval_requests SET status='APPROVED' WHERE id=$1",[id(30)]);
await assert.rejects(follow(4,30,58,'REVIEW','Sudah diluluskan'),{code:'PT409'});
await follow(7,32,59,'REVIEW','Dalam skop operasi');
assert.equal((await db.query('SELECT count(*)::integer AS n FROM notifications')).rows[0].n,3);
assert.equal((await db.query('SELECT count(*)::integer AS n FROM audit_logs')).rows[0].n,5);
await user(2);
await db.exec('SET ROLE authenticated');
assert.equal((await db.query("SELECT count(*)::integer AS n FROM approval_review_events WHERE request_id=$1",[id(30)])).rows[0].n,4);
await user(5);
assert.equal((await db.query("SELECT count(*)::integer AS n FROM approval_review_events")).rows[0].n,0);
await assert.rejects(db.exec("DELETE FROM approval_review_events"),{code:'42501'});
await db.exec('RESET ROLE');
console.log('PASS review scope and RLS, shared AM, duplicate submissions, requester handoff, owner escalation, audit, decision guard');

const start=(shift,ack=false)=>db.query("SELECT start_current_pos_staff_leave($1,$2,'MEAL',null,$3) AS result",[id(20),id(shift),ack]);
await user(3);
await assert.rejects(start(41),{code:'42501'});
const {presence_id:first}=(await start(40)).rows[0].result;
await assert.rejects(start(40));
await user(6);
await assert.rejects(start(40),{code:'PT409'});
await assert.rejects(db.query("SELECT return_current_pos_staff_leave($1)",[first]),{code:'42501'});
const {presence_id:second}=(await start(40,true)).rows[0].result;
await db.query("SELECT return_current_pos_staff_leave($1)",[second]);
const again=(await db.query("SELECT return_current_pos_staff_leave($1) AS result",[second])).rows[0].result;
assert.equal(again.status,'RETURNED');
await user(3);
await db.query("SELECT return_current_pos_staff_leave($1)",[first]);
console.log('PASS active shift, duplicate absence, unconfirmed cover, change of cover, own return only, idempotent return');
await db.close();
