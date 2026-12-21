import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const migration = readFileSync('supabase/migrations/20261221063246_om_am_supervision.sql', 'utf8');
const org = '10000000-0000-0000-0000-000000000001';
const om = '20000000-0000-0000-0000-000000000001';
const am = '20000000-0000-0000-0000-000000000002';
const peer = '20000000-0000-0000-0000-000000000003';
const other = '20000000-0000-0000-0000-000000000004';
const branch = '30000000-0000-0000-0000-000000000001';
const excluded = '30000000-0000-0000-0000-000000000002';
const region = '40000000-0000-0000-0000-000000000001';
const booking = '50000000-0000-0000-0000-000000000001';
const approval = '60000000-0000-0000-0000-000000000001';
let db: PGlite;

async function actor(id: string) {
 await db.exec(`SET ROLE authenticated; SET request.jwt.claim.sub='${id}';`);
}

beforeAll(async () => {
 db = await PGlite.create();
 await db.exec(`
  CREATE ROLE authenticated; CREATE ROLE anon; CREATE SCHEMA auth; CREATE SCHEMA private_rkj;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT current_setting('request.jwt.claim.sub', true)::uuid $$;
  CREATE TABLE profiles(id uuid,organization_id uuid,role text,status text,full_name text);
  CREATE TABLE branches(id uuid,organization_id uuid,status text,region_id uuid,branch_code text,branch_name text);
  CREATE TABLE regions(id uuid,organization_id uuid,name text);
  CREATE TABLE profile_branch_access(profile_id uuid,branch_id uuid);
  CREATE TABLE private_rkj.om_kiosk_am_scope(organization_id uuid,om_id uuid,am_id uuid);
  CREATE TYPE notification_type AS ENUM ('ROSTER_DUE');
  CREATE TABLE notifications(id uuid DEFAULT gen_random_uuid(),organization_id uuid,recipient_id uuid,type notification_type,
   title text,message text,link text,created_at timestamptz DEFAULT now(),entity_type text,entity_id uuid);
  CREATE TABLE bookings(id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,created_by uuid,assigned_to uuid,booking_number text,
   booking_type text,status text,priority text,title text,description text,scheduled_date date,source text);
  CREATE TABLE approval_requests(id uuid,organization_id uuid,branch_id uuid,status text,entity_type text);
  CREATE TABLE audit_logs(organization_id uuid,user_id uuid,action text,entity_type text,entity_id uuid,new_values jsonb);
  CREATE TABLE pos_online_payments(id uuid,organization_id uuid,branch_id uuid,amount_rm numeric,provider text,status text,
   fiuu_vt_reconciliation_state text,created_at timestamptz,fiuu_vt_review_required boolean,shift_id uuid);
  CREATE TABLE pos_trial_payment_markers(payment_id uuid); CREATE TABLE pos_trial_shift_markers(shift_id uuid);
  CREATE FUNCTION public.read_myt_pos_rollups(uuid,uuid[],date,date)
   RETURNS TABLE(summary_date date,total_sales numeric) LANGUAGE sql AS $$ SELECT $3, 50::numeric $$;
  CREATE FUNCTION public.resolve_approval_request(uuid,text,text) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('decision',$2) $$;
  CREATE FUNCTION public.user_role() RETURNS text LANGUAGE sql AS $$ SELECT role FROM public.profiles WHERE id=auth.uid() $$;
  CREATE FUNCTION public.has_branch_access(uuid) RETURNS boolean LANGUAGE sql AS $$
   SELECT EXISTS(SELECT 1 FROM public.profile_branch_access WHERE branch_id=$1 AND profile_id=auth.uid()) $$;
  GRANT USAGE ON SCHEMA auth TO authenticated;
  GRANT SELECT ON profiles,profile_branch_access,bookings,notifications TO authenticated;
  INSERT INTO profiles VALUES
   ('${om}','${org}','OPERATION_MANAGER','ACTIVE','Mohd Ali'),
   ('${am}','${org}','AREA_MANAGER','ACTIVE','Hanif'),
   ('${peer}','${org}','AREA_MANAGER','ACTIVE','Safuan'),
   ('${other}','${org}','AREA_MANAGER','ACTIVE','Outside');
  INSERT INTO regions VALUES ('${region}','${org}','Utara');
  INSERT INTO branches VALUES ('${branch}','${org}','ACTIVE','${region}','BR001','Dalam skop'),
   ('${excluded}','${org}','ACTIVE','${region}','BR002','Luar skop');
  INSERT INTO profile_branch_access VALUES ('${am}','${branch}'),('${peer}','${branch}'),('${other}','${excluded}');
  INSERT INTO private_rkj.om_kiosk_am_scope VALUES ('${org}','${om}','${am}'),('${org}','${om}','${peer}');
  INSERT INTO approval_requests VALUES ('${approval}','${org}','${branch}','PENDING','POS_SHIFT_STAFF');
  BEGIN;
  ${migration}
  COMMIT;
 `);
}, 30_000);

afterAll(async () => { await db?.close(); });

describe('scoped OM supervision', () => {
 it('keeps both shared AMs and reads the branch ledger once', async () => {
  await actor(om);
  const roster = (await db.query<{ roster: { managerId: string; branchId: string }[] }>('SELECT read_om_am_roster() AS roster')).rows[0].roster;
  expect(roster.map(row => row.managerId)).toEqual([am,peer]);
  expect(new Set(roster.map(row => row.branchId))).toEqual(new Set([branch]));
  const read = 'SELECT read_om_am_branch_detail($1,current_date-1,current_date-1) AS detail';
  expect((await db.query(read,[branch])).rows[0]).toMatchObject({detail:{ sales:[{total_sales:50}],qr:[]}});
  await expect(db.query(read,[excluded])).rejects.toMatchObject({code:'42501'});
 });

 it('creates one Booking and one notice on retries, and delivers notices only to the assigned AM', async () => {
  await actor(om);
  const assign = "SELECT manage_om_am_task('ASSIGN',$1,$2,$3,'Semak POS',NULL,(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)";
  await expect(db.query(assign,[booking,excluded,other])).rejects.toMatchObject({code:'42501'});
  await db.query(assign,[booking,branch,am]);
  await db.query(assign,[booking,branch,am]);
  expect((await db.query('SELECT count(*)::int AS n FROM notifications')).rows).toEqual([{n:1}]);
  await db.query("SELECT manage_om_am_task('REMIND',$1)",[booking]);
  await db.query("SELECT manage_om_am_task('REMIND',$1)",[booking]);
  expect((await db.query('SELECT count(*)::int AS n FROM notifications')).rows).toEqual([{n:2}]);
  await actor(am);
  expect((await db.query('SELECT booking_id FROM read_am_task_notifications()')).rows).toEqual([{booking_id:booking}]);
  await actor(peer);
  expect((await db.query('SELECT booking_id FROM read_am_task_notifications()')).rows).toEqual([]);
  expect((await db.query('SELECT read_om_am_roster() AS roster')).rows).toEqual([{roster:[]}]);
 });

 it('uses the existing approval resolver and rejects requests from an AM through the OM path', async () => {
  await actor(om);
  const approve = "SELECT resolve_om_am_approval($1,'APPROVE') AS result";
  expect((await db.query(approve,[approval])).rows).toEqual([{result:{decision:'APPROVE'}}]);
  await actor(am);
  await expect(db.query(approve,[approval])).rejects.toMatchObject({code:'42501'});
 });
});
