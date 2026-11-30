// Run with an isolated @electric-sql/pglite module:
// node supabase/tests/am_verified_pos_local.mjs /absolute/path/to/pglite/dist/index.js
// Add --staff-opening-schedule-only to exercise the new gate without running any payment fixture.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();
const migration = (name) => readFileSync(new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8');

const staff = '00000000-0000-4000-a000-000000000001';
const am = '00000000-0000-4000-a000-000000000002';
const admin = '00000000-0000-4000-a000-000000000003';
const org = '00000000-0000-4000-a000-000000000010';
const region = '00000000-0000-4000-a000-000000000011';
const branch = '00000000-0000-4000-a000-000000000012';
const laterBranch = '00000000-0000-4000-a000-000000000013';
const device = '00000000-0000-4000-a000-000000000014';
const wrongOrg = '00000000-0000-4000-a000-000000000015';
const outside = '00000000-0000-4000-a000-000000000016';
const plan = '00000000-0000-4000-a000-000000000017';
const joiner = '00000000-0000-4000-a000-000000000018';

try {
 await db.exec(`
 CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE anon;
 CREATE SCHEMA auth;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
   SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
 $$;
 CREATE TYPE public.user_role AS ENUM ('SUPER_ADMIN','ADMIN','OPERATION_MANAGER','AREA_MANAGER','STAFF','HR','FINANCE','CEO_FACTORY');
 CREATE TYPE public.entity_status AS ENUM ('ACTIVE','INACTIVE');
 CREATE TYPE public.payment_method AS ENUM ('CASH','QR','MIXED');
 CREATE TABLE public.profiles (id uuid PRIMARY KEY,organization_id uuid,role public.user_role,status public.entity_status,branch_id uuid,region_id uuid);
 CREATE FUNCTION public.user_role() RETURNS public.user_role LANGUAGE sql STABLE AS $$ SELECT role FROM profiles WHERE id=auth.uid() $$;
 CREATE TABLE public.branches (id uuid PRIMARY KEY,organization_id uuid,status text,region_id uuid);
 CREATE TABLE public.profile_branch_access(profile_id uuid,branch_id uuid, UNIQUE(profile_id,branch_id));
 CREATE TABLE public.staff (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid,profile_id uuid,branch_id uuid,status text,full_name text);
 CREATE TABLE public.staff_shifts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid,staff_id uuid,branch_id uuid,
   shift_date date,scheduled_start time,scheduled_end time,status text);
 CREATE TABLE public.pos_devices (id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,status text,
   enrolled_at timestamptz,asset_verified_at timestamptz,asset_verified_by uuid,secret_hash text,enrollment_generation integer);
 CREATE TABLE public.pos_shifts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid,branch_id uuid,
   opened_at timestamptz DEFAULT now(),opened_by uuid,opening_cash numeric,status text);
 CREATE TABLE public.pos_shift_staff_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid,branch_id uuid,
  shift_id uuid,profile_id uuid,staff_id uuid,full_name text,role_in_shift text,status text,started_at timestamptz,started_by uuid,
  ended_at timestamptz,ended_by uuid,approved_at timestamptz,approved_by uuid,approval_notes text,created_at timestamptz DEFAULT now());
 CREATE TABLE public.approval_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid,branch_id uuid,
  entity_type text,entity_id uuid,status text,metadata jsonb DEFAULT '{}',approved_by uuid,rejected_by uuid,
  rejection_reason text,resolved_at timestamptz);
 CREATE TABLE public.notifications(organization_id uuid,recipient_id uuid,type text,title text,message text,link text,entity_type text,entity_id uuid);
 CREATE TABLE public.audit_logs(organization_id uuid,user_id uuid,action text,entity_type text,entity_id uuid,old_values jsonb,new_values jsonb);
 CREATE TABLE public.pos_transactions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shift_id uuid,branch_id uuid,
   organization_id uuid,payment_method public.payment_method,qr_amount numeric,cash_amount numeric,offline_id text,created_by uuid);
 CREATE FUNCTION public.open_pos_shift(uuid,numeric,uuid) RETURNS jsonb LANGUAGE sql AS $$
  INSERT INTO public.pos_shifts(organization_id,branch_id,opened_by,opening_cash,status)
  SELECT organization_id,id,auth.uid(),$2,'OPEN' FROM public.branches WHERE id=$1
  RETURNING jsonb_build_object('shift_id',id)
 $$;
 CREATE FUNCTION public.process_pos_sale(uuid,uuid,jsonb,public.payment_method,numeric,numeric,numeric,text,text,text)
 RETURNS jsonb LANGUAGE sql AS $$
  INSERT INTO public.pos_transactions(shift_id,branch_id,organization_id,payment_method,cash_amount,qr_amount,offline_id,created_by)
  SELECT $1,$2,organization_id,$4,$5,$6,$8,auth.uid() FROM public.branches WHERE id=$2
  RETURNING jsonb_build_object('transaction_id',id)
 $$;
 CREATE FUNCTION public.process_pos_manual_qr_sale(p_actor_id uuid,p_device_id uuid,p_generation integer,p_shift_id uuid,p_branch_id uuid,p_sale jsonb)
 RETURNS jsonb LANGUAGE plpgsql AS $$
 DECLARE
  v_before_subject text:=current_setting('request.jwt.claim.sub',true);
  v_result jsonb;
 BEGIN
  PERFORM set_config('request.jwt.claim.sub',p_actor_id::text,true);
  v_result := public.process_pos_sale(p_shift_id,p_branch_id,'[]','QR',0,3.5,0,p_sale->>'offline_id',null,null);
  PERFORM set_config('request.jwt.claim.sub',coalesce(v_before_subject,''),true);
  RETURN v_result;
 END;
 $$;
 INSERT INTO public.branches VALUES('${branch}','${org}','ACTIVE','${region}'),('${outside}','${wrongOrg}','ACTIVE','${region}');
 INSERT INTO public.profiles VALUES('${staff}','${org}','STAFF','ACTIVE','${branch}','${region}'),
   ('${am}','${org}','AREA_MANAGER','ACTIVE',NULL,'${region}'),
   ('${admin}','${org}','SUPER_ADMIN','ACTIVE',NULL,NULL);
 INSERT INTO public.staff(organization_id,profile_id,branch_id,status,full_name) VALUES('${org}','${staff}','${branch}','ACTIVE','Synthetic POS staff');
 INSERT INTO public.pos_devices VALUES('${device}','${org}','${branch}','ACTIVE',now(),now(),'${admin}','isolated-fixture',4);
 `);
 await db.exec(migration('20260807193000_sync_pos_shift_staff_approvals').split('-- Repair central approvals')[0]);
 await db.exec(migration('20261123191000_harden_offline_pos_sync'));
 for (const name of [
  '20261127090000_pin_area_manager_branch_assignments','20261127090500_verified_staff_pos_self_start',
  '20261127090700_distinguish_atomic_manual_qr_from_offline_cash','20261127091200_limit_pos_open_and_cash_to_registered_devices',
 ]) await db.exec('BEGIN;\n' + migration(name) + '\nCOMMIT;');

 const uid = (id) => db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[id]);
 const query = async (sql, args) => (await db.query(sql,args)).rows[0];
 const open = (generation) => query('SELECT public.start_verified_pos_staff_shift($1,$2,$3,$4,NULL,10) AS result', [staff,device,generation,branch]);
 assert.equal((await query("SELECT has_function_privilege('authenticated','public.open_pos_shift(uuid,numeric,uuid)','EXECUTE') AS allowed")).allowed,false);
 await assert.rejects(open(5),/Tablet POS rasmi/);
 if (process.argv.includes('--staff-opening-schedule-only')) {
  const prior = (await open(4)).result;
  assert.equal(prior.schedule, 'NO_PUBLISHED_SCHEDULE');
  const staffId = prior.member.staff_id;
  const today = "(clock_timestamp() AT TIME ZONE 'Asia/Kuala_Lumpur')::date";
  await db.exec(`
   CREATE SCHEMA private_rkj;
   ALTER TABLE public.staff ADD COLUMN on_hold boolean NOT NULL DEFAULT false;
   ALTER TABLE public.staff_shifts ADD COLUMN notes text, ADD COLUMN approved_by uuid, ADD COLUMN approved_at timestamptz;
   CREATE TYPE public.weekly_roster_status AS ENUM ('DRAFT','PUBLISHED');
   CREATE TABLE public.weekly_roster_plans (id uuid PRIMARY KEY, organization_id uuid, branch_id uuid,
     week_start_date date, status public.weekly_roster_status, published_at timestamptz, published_by uuid);
   CREATE TABLE public.weekly_roster_entries (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), plan_id uuid, staff_id uuid,
     day_index integer, is_off boolean NOT NULL DEFAULT false, template_id uuid, scheduled_start time, scheduled_end time);
   CREATE TABLE public.shift_templates (id uuid PRIMARY KEY, organization_id uuid, start_time time, end_time time);
   CREATE FUNCTION public.organization_id() RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT organization_id FROM public.profiles WHERE id = auth.uid()
   $$;
   CREATE FUNCTION public.can_manage_roster_branch(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT public.user_role() IN ('SUPER_ADMIN','ADMIN','OPERATION_MANAGER','AREA_MANAGER') AND public.has_branch_access($1)
   $$;
   INSERT INTO public.weekly_roster_plans VALUES
    ('${plan}','${org}','${branch}',date_trunc('week',${today}::timestamp)::date,'DRAFT',NULL,NULL);
   INSERT INTO public.weekly_roster_entries(plan_id,staff_id,day_index,scheduled_start,scheduled_end)
    VALUES('${plan}','${staffId}', extract(isodow FROM ${today})::int-1, '13:00','17:00');
   INSERT INTO public.profiles VALUES('${joiner}','${org}','STAFF','ACTIVE','${branch}','${region}');
   INSERT INTO public.staff(organization_id,profile_id,branch_id,status,full_name)
    VALUES('${org}','${joiner}','${branch}','ACTIVE','Synthetic POS joiner');
  `);
  const rosterMigration = migration('20261127223000_guard_and_audit_weekly_roster');
  await db.exec(rosterMigration.slice(rosterMigration.indexOf('CREATE VIEW public.roster_planned_shifts'),
   rosterMigration.indexOf('-- Local calendar timestamps')));
  await db.exec(rosterMigration.slice(rosterMigration.indexOf('CREATE FUNCTION private_rkj.guard_am_legacy_shift_decision'),
   rosterMigration.indexOf('CREATE POLICY am_staff_shifts_no_direct_insert')));
  await db.exec('BEGIN;\n' + migration('20261201011500_gate_staff_pos_shift_open_on_schedule') + '\nCOMMIT;');
  const configure = (enabled, branchId = branch) => query('SELECT private_rkj.configure_pos_staff_open_schedule($1,$2) AS changed',
   [branchId,enabled]);
  const eligible = (at) => query(`SELECT private_rkj.pos_has_opening_schedule($1,$2,$3,${at ? '$4::timestamptz' : 'clock_timestamp()'}) AS ok`,
   at ? [org,branch,staffId,at] : [org,branch,staffId]);
  const sameBranchAssignment = (shiftDate, start, end, status = 'PENDING') => query(`
    INSERT INTO public.staff_shifts(organization_id,staff_id,branch_id,shift_date,scheduled_start,scheduled_end,status)
    VALUES($1,$2,$3,${shiftDate ? '$7' : today},$4,$5,$6) RETURNING id`,
    [...[org,staffId,branch,start,end,status], ...(shiftDate ? [shiftDate] : [])]);
  assert.equal((await query('SELECT count(*)::int AS n FROM private_rkj.pos_staff_open_schedule_gates')).n, 0);
  for (const role of ['anon', 'authenticated', 'service_role']) {
   assert.equal((await query(`SELECT has_function_privilege($1,
    'private_rkj.configure_pos_staff_open_schedule(uuid,boolean)','EXECUTE') AS allowed`, [role])).allowed,false);
  }
  assert.equal((await eligible()).ok,false);
  await db.query("INSERT INTO public.branches VALUES($1,$2,'INACTIVE',$3)",[laterBranch,org,region]);
  await assert.rejects(configure(true,laterBranch),/hanya boleh diaktifkan untuk cawangan aktif/);
  await db.query("UPDATE public.branches SET status='ACTIVE' WHERE id=$1",[laterBranch]);
  // Activation is possible even with neither a verified tablet nor a roster.
  assert.equal((await configure(true,laterBranch)).changed,true);
  assert.equal((await configure(false,laterBranch)).changed,true);
  assert.equal((await configure(true)).changed,true);
  assert.equal((await configure(true)).changed,false);
  assert.equal((await open(4)).result.reused,true);
  await db.query('SELECT public.start_verified_pos_staff_shift($1,$2,4,$3,$4,NULL)',[joiner,device,branch,prior.shift.id]);
  await db.query("UPDATE public.pos_shifts SET status='CLOSED' WHERE id=$1",[prior.shift.id]);
  const scheduleRequired = e => e.code === '42501' && e.message.includes('Hubungi AM cawangan');
  await assert.rejects(open(4),scheduleRequired);
  assert.equal((await query("SELECT count(*)::int AS n FROM public.pos_shifts WHERE status='OPEN'")).n,0);
  await db.query("UPDATE public.weekly_roster_plans SET status='PUBLISHED', published_by=$1 WHERE id=$2",[am,plan]);
  assert.equal((await eligible()).ok,false);
  await assert.rejects(open(4),scheduleRequired);
  // Use the same staff session and the existing tablet; honor HQ publication too.
  await db.query("UPDATE public.weekly_roster_plans SET published_at=clock_timestamp(), published_by=$1 WHERE id=$2",[admin,plan]);
  assert.equal((await eligible()).ok,true);
  assert.notEqual((await open(4)).result.shift.id,prior.shift.id);
  await db.query("UPDATE public.pos_shifts SET status='CLOSED' WHERE status='OPEN' AND branch_id=$1",[branch]);
  await db.query("UPDATE public.weekly_roster_entries SET is_off=true WHERE plan_id=$1",[plan]);
  await db.query(`INSERT INTO public.staff_shifts(organization_id,staff_id,branch_id,shift_date,scheduled_start,scheduled_end,status,notes)
   VALUES($1,$2,$3,${today},'08:00','17:00','APPROVED','roster:'||$4::text),
         ($1,$2,$5,${today},'08:00','17:00','APPROVED',NULL)`,[org,staffId,branch,plan,outside]);
  const pending = await sameBranchAssignment(null,'06:00','14:00');
  await assert.rejects(open(4),scheduleRequired);
  await uid(staff);
  const unverified = await sameBranchAssignment(null,'06:00','13:00');
  await db.query("UPDATE public.staff_shifts SET status='APPROVED', approved_by=$1, approved_at=clock_timestamp() WHERE id=$2",[am,unverified.id]);
  assert.equal((await eligible()).ok,false);
  await uid(am);
  await db.query("UPDATE public.staff_shifts SET status='APPROVED', approved_by=$1, approved_at=clock_timestamp() WHERE id=$2",[am,pending.id]);
  assert.equal((await eligible()).ok,true);
  const assigned = (await open(4)).result;
  await db.query("UPDATE public.pos_shifts SET status='CLOSED' WHERE id=$1",[assigned.shift.id]);
  await db.query("UPDATE public.staff_shifts SET scheduled_end='12:00' WHERE id=$1",[pending.id]);
  assert.equal((await eligible()).ok,false);
  await assert.rejects(open(4),scheduleRequired);
  await uid(admin);
  const overnight = await sameBranchAssignment('2026-11-29','22:00','03:00');
  await db.query("UPDATE public.staff_shifts SET status='APPROVED', approved_by=$1, approved_at='2026-11-29 12:00:00+08' WHERE id=$2",[admin,overnight.id]);
  assert.equal((await eligible('2026-11-30T01:00:00+08:00')).ok,true);
  assert.equal((await eligible('2026-11-30T03:00:00+08:00')).ok,false);
  assert.equal((await configure(false)).changed,true);
  assert.equal((await configure(false)).changed,false);
  assert.ok((await open(4)).result.shift.id);
  assert.equal((await query('SELECT count(*)::int AS n FROM public.pos_transactions')).n,0);
  assert.equal((await query("SELECT count(*)::int AS n FROM public.audit_logs WHERE action='POS_STAFF_OPEN_SCHEDULE_GATE_CHANGED' AND entity_id=$1",[branch])).n,2);
  console.log('PASS: active-branch enforcement even without roster/tablet, draft denial, retry after publication, existing-shift join/retry, approved replacement proof, MYT overnight cutoff, rollback; no payment fixtures executed.');
 } else {
 const result = (await open(4)).result;
 assert.equal(result.member.status,'ACTIVE');
 assert.equal(result.member.approved_by,null);
 assert.equal(result.schedule,'NO_PUBLISHED_SCHEDULE');
 assert.equal((await open(4)).result.reused,true);
 assert.equal((await query('SELECT count(*)::int AS n FROM public.notifications WHERE recipient_id=$1',[am])).n,1);
 const shift = result.shift.id;
 const key = `manual-qr:${shift}:cart-1795674000000-a7kp17x8m`;
 await uid(staff);
 await assert.rejects(query("SELECT public.process_pos_sale($1,$2,'[]','QR',0,3.5,0,$3,null,null)",[shift,branch,key]), /Offline POS only accepts cash/);
 assert.ok((await query('SELECT public.process_pos_manual_qr_sale($1,$2,4,$3,$4,$5::jsonb) AS result',
  [staff,device,shift,branch,{offline_id:key}])).result.transaction_id);
 await assert.rejects(query("SELECT public.process_registered_pos_cash_sale($1,$2,4,$3,$4,'{\"payment_method\":\"QR\"}')",[staff,device,shift,branch]),/jualan tunai/);
 assert.ok((await query('SELECT public.process_registered_pos_cash_sale($1,$2,4,$3,$4,$5::jsonb) AS result',
  [staff,device,shift,branch,{payment_method:'CASH',cash_amount:10,qr_amount:0,offline_id:'offline-fixture',items:[]}])).result.transaction_id);
 await uid(am);
 await db.query("INSERT INTO public.branches VALUES($1,$2,'ACTIVE',$3)",[laterBranch,org,region]);
 assert.equal((await query('SELECT has_branch_access($1) AS allowed',[branch])).allowed,true);
 assert.equal((await query('SELECT has_branch_access($1) AS allowed',[laterBranch])).allowed,false);
 await assert.rejects(db.query('SELECT replace_area_manager_branch_grants($1,$2::uuid[])',[am,[laterBranch]]), /Pentadbir Utama/);
 await uid(admin);
 await assert.rejects(db.query('SELECT replace_area_manager_branch_grants($1,$2::uuid[])',[am,[outside]]), /di luar organisasi/);
 await db.query('SELECT replace_area_manager_branch_grants($1,$2::uuid[])',[am,[laterBranch]]);
 await uid(am);
 assert.equal((await query('SELECT has_branch_access($1) AS allowed',[branch])).allowed,false);
 assert.equal((await query('SELECT has_branch_access($1) AS allowed',[laterBranch])).allowed,true);
 await db.query("UPDATE public.profiles SET role='STAFF' WHERE id=$1",[am]);
 assert.equal((await query('SELECT has_branch_access($1) AS allowed',[laterBranch])).allowed,false);
 console.log('PASS: registered POS, schedule advisory, idempotent self-start, offline/online QR separation, branch revocation and cross-tenant grant denial.');
 }
} finally {
 await db.close();
}
