import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { it, expect } from 'vitest';
import { amDashboardLink, amReportPeriod } from './am-command-data';

it('preserves the branch and MYT period in dashboard links', () => {
 const now = new Date('2026-12-20T17:02:00Z');
 expect(amReportPeriod('week',now)).toEqual({period:'week',from:'2026-12-21',to:'2026-12-21'});
 expect(amReportPeriod('month',now)).toEqual({period:'month',from:'2026-12-01',to:'2026-12-21'});
 expect(amDashboardLink('branch-a','month')).toBe('/dashboard?branch=branch-a&period=month#butiran-cawangan');
});

it('limits payments and operational records to actual grants, and counts a shared branch once per AM', async () => {
 const db=await PGlite.create();
 try {
  await db.exec(`
   CREATE ROLE authenticated; CREATE ROLE anon; CREATE SCHEMA auth;
   CREATE FUNCTION auth.uid() RETURNS text LANGUAGE sql AS $$ SELECT current_setting('app.uid',true) $$;
   CREATE TABLE profiles(id text,organization_id text,role text,status text);
   CREATE TABLE branches(id uuid,organization_id text,status text);
   CREATE TABLE profile_branch_access(profile_id text,branch_id uuid);
   CREATE FUNCTION public.user_role() RETURNS text LANGUAGE sql AS $$ SELECT role FROM public.profiles WHERE id=auth.uid() $$;
   CREATE FUNCTION public.has_branch_access(uuid) RETURNS boolean LANGUAGE sql AS $$
    SELECT EXISTS(SELECT 1 FROM public.profile_branch_access WHERE profile_id=auth.uid() AND branch_id=$1) $$;
   CREATE TABLE pos_fiuu_vt_shift_close_rollout(branch_id uuid);
   CREATE TABLE pos_shifts(id text,branch_id uuid,organization_id text,status text);
   CREATE TABLE pos_online_payments(id text,shift_id text,branch_id uuid,organization_id text,status text,expires_at timestamptz,
    provider text,sale_payload jsonb,transaction_id text,paid_at timestamptz,fiuu_vt_cashier_released_at timestamptz,
    fiuu_vt_review_required boolean,amount_rm numeric);
   CREATE TABLE pos_transactions(id text,shift_id text,branch_id uuid,organization_id text,status text,payment_method text,qr_amount numeric);
   CREATE TABLE pos_fiuu_vt_attempts(payment_id text,op_type text,state text,launch_lease_expires_at timestamptz,expires_at timestamptz,
    processing_lease_token text,processing_lease_expires_at timestamptz);
   CREATE TABLE pos_trial_payment_markers(payment_id text); CREATE TABLE pos_trial_shift_markers(shift_id text);
   CREATE TABLE maintenance_reports(branch_id uuid); CREATE TABLE bookings(branch_id uuid); CREATE TABLE approval_requests(branch_id uuid);
   ALTER TABLE pos_online_payments ENABLE ROW LEVEL SECURITY;
   ALTER TABLE maintenance_reports ENABLE ROW LEVEL SECURITY;
   ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
   ALTER TABLE approval_requests ENABLE ROW LEVEL SECURITY;
   CREATE POLICY base ON pos_online_payments FOR SELECT TO authenticated USING (true);
   CREATE POLICY base ON maintenance_reports FOR SELECT TO authenticated USING (true);
   CREATE POLICY base ON bookings FOR SELECT TO authenticated USING (true);
   CREATE POLICY base ON approval_requests FOR SELECT TO authenticated USING (true);
   GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
   GRANT USAGE ON SCHEMA auth TO authenticated;
   INSERT INTO profiles VALUES ('a','rkj','AREA_MANAGER','ACTIVE'),('b','rkj','AREA_MANAGER','ACTIVE'),
    ('other','rkj','AREA_MANAGER','ACTIVE'),('om','rkj','OPERATION_MANAGER','ACTIVE'),
    ('owner','rkj','SUPER_ADMIN','ACTIVE'),('admin','rkj','ADMIN','ACTIVE'),('away','away','SUPER_ADMIN','ACTIVE'),
    ('inactive','rkj','ADMIN','INACTIVE');
   INSERT INTO branches VALUES ('00000000-0000-0000-0000-000000000001','rkj','ACTIVE'),('00000000-0000-0000-0000-000000000002','rkj','ACTIVE');
   INSERT INTO profile_branch_access SELECT 'a',id FROM branches WHERE id::text LIKE '%1';
   INSERT INTO profile_branch_access SELECT 'b',id FROM branches WHERE id::text LIKE '%1';
   INSERT INTO profile_branch_access SELECT 'other',id FROM branches WHERE id::text LIKE '%2';
   INSERT INTO pos_fiuu_vt_shift_close_rollout SELECT id FROM branches;
   INSERT INTO pos_shifts SELECT 's'||right(id::text,1),id,'rkj','OPEN' FROM branches;
   INSERT INTO pos_online_payments SELECT 'warm',id,branch_id,'rkj','PENDING',now()+interval '10 minutes','fiuu_vt','{"payment_method":"QR","cash_amount":0}',NULL,NULL,NULL,false,5 FROM pos_shifts WHERE id='s1';
   INSERT INTO pos_online_payments SELECT 'old',id,branch_id,'rkj','PENDING',now()-interval '45 minutes','fiuu_vt','{"payment_method":"QR","cash_amount":0}',NULL,NULL,NULL,false,5 FROM pos_shifts WHERE id='s1';
   INSERT INTO pos_online_payments SELECT 'hq',id,branch_id,'rkj','QUARANTINED',now()-interval '45 minutes','fiuu_vt','{"payment_method":"QR","cash_amount":0}',NULL,NULL,NULL,true,5 FROM pos_shifts WHERE id='s1';
   INSERT INTO pos_online_payments SELECT 'mixed',id,branch_id,'rkj','QUARANTINED',now()-interval '45 minutes','fiuu_vt','{"payment_method":"MIXED","cash_amount":2}',NULL,NULL,NULL,true,5 FROM pos_shifts WHERE id='s1';
   INSERT INTO pos_online_payments SELECT 'outside',id,branch_id,'rkj','PENDING',now()-interval '45 minutes','fiuu_vt','{"payment_method":"QR","cash_amount":0}',NULL,NULL,NULL,false,5 FROM pos_shifts WHERE id='s2';
   INSERT INTO bookings SELECT id FROM branches;
   INSERT INTO maintenance_reports SELECT id FROM branches;
   INSERT INTO approval_requests SELECT id FROM branches;
   BEGIN;
   ${readFileSync('supabase/migrations/20261222072416_am_branch_command_center.sql','utf8')}
   ${readFileSync('supabase/migrations/20261222073721_am_report_payment_grant_lookup.sql','utf8')}
   ${readFileSync('supabase/migrations/20261222075352_management_dashboard_qr_scope.sql','utf8')}
   COMMIT;
   SET ROLE authenticated;
  `);
  for(const id of ['a','b']) {
   await db.exec(`SET app.uid='${id}'`);
   expect((await db.query('SELECT active::int,blocked::int,hq::int FROM read_am_qr_position()')).rows)
    .toEqual([{active:1,blocked:2,hq:2}]);
   expect((await db.query("SELECT id FROM pos_online_payments WHERE id='outside'")).rows).toEqual([]);
   expect((await db.query('SELECT count(*)::int AS n FROM pos_online_payments')).rows).toEqual([{n:4}]);
   for(const table of ['bookings','maintenance_reports','approval_requests']) {
    expect((await db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows).toEqual([{n:1}]);
   }
  }
  await db.exec("SET app.uid='om'");
  expect((await db.query('SELECT * FROM read_am_qr_position()')).rows).toEqual([]);
  expect((await db.query('SELECT * FROM read_management_qr_position()')).rows).toEqual([]);
  expect((await db.query("SELECT id FROM pos_online_payments WHERE id='outside'")).rows).toEqual([{id:'outside'}]);
  for (const id of ['owner','admin','away','inactive']) {
   await db.exec(`SET app.uid='${id}'`);
   const inTenant = id==='owner' || id==='admin';
   expect((await db.query('SELECT count(*)::int AS n FROM read_management_qr_position()')).rows)
    .toEqual([{n:inTenant?2:0}]);
   expect((await db.query('SELECT * FROM read_am_qr_position()')).rows).toEqual([]);
  }
 } finally {await db.close();}
},30_000);
