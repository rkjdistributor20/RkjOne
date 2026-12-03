// Disposable PostgreSQL only. Business data and actors are fixture records.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { PGlite } = createRequire(import.meta.url)(process.env.RKJ_TEST_PGLITE_MODULE || '@electric-sql/pglite');
const id = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const db = new PGlite();
try {
 await db.exec(`
  CREATE ROLE anon;
  CREATE ROLE authenticated;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
    $$ SELECT nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
  CREATE TABLE organizations (id uuid PRIMARY KEY);
  CREATE TABLE profiles (id uuid PRIMARY KEY, organization_id uuid, role text, status text, full_name text);
  CREATE TABLE branches (id uuid PRIMARY KEY, organization_id uuid, branch_code text, branch_name text, status text);
  CREATE TABLE profile_branch_access (profile_id uuid, branch_id uuid);
  CREATE TABLE pos_online_payments (id uuid, organization_id uuid, branch_id uuid, shift_id uuid, status text, created_at timestamptz, fiuu_vt_review_required boolean);
  CREATE TABLE pos_trial_payment_markers (payment_id uuid);
  CREATE TABLE pos_trial_shift_markers (shift_id uuid);
  CREATE TABLE inventory_locations (id uuid, organization_id uuid, branch_id uuid, location_type text, is_active boolean);
  CREATE TABLE stock_items (id uuid, organization_id uuid, status text, item_code text, name text, category text,
    base_unit text, pack_unit text, pack_quantity numeric, min_threshold numeric, critical_threshold numeric);
  CREATE TABLE inventory_balances (location_id uuid, organization_id uuid, stock_item_id uuid, quantity numeric, unit text, updated_at timestamptz);
  CREATE TABLE stock_counts (organization_id uuid, location_id uuid, status text);
  CREATE TABLE stock_transfers (organization_id uuid, to_location_id uuid, status text);
  CREATE TABLE pos_operational_shifts (id uuid, organization_id uuid, branch_id uuid, status text, shift_number text,
    opened_at timestamptz, actual_work_ended_at timestamptz, closed_at timestamptz);
  CREATE TABLE pos_shift_staff_members (id uuid, organization_id uuid, branch_id uuid, shift_id uuid,
    full_name text, status text, started_at timestamptz, ended_at timestamptz);
  CREATE TABLE fixture_rollup (branch_id uuid, summary_date date, total_sales numeric,
    total_cash numeric, total_qr numeric, transaction_count bigint);

  -- Simulate the existing ledger RPC independently of the new scope: even an
  -- OM with legacy access to the whole organization must get only delegated rows.
  CREATE FUNCTION public.has_branch_access(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
  CREATE FUNCTION public.read_myt_pos_rollups(uuid,uuid[],date,date)
  RETURNS SETOF fixture_rollup LANGUAGE sql STABLE AS $$
    SELECT * FROM public.fixture_rollup WHERE branch_id = ANY($2) AND summary_date BETWEEN $3 AND $4
  $$;
 `);
 await db.exec(readFileSync(new URL('../migrations/20261203180000_scoped_om_kiosk_dashboard.sql', import.meta.url), 'utf8'));
 await db.exec(`
  INSERT INTO organizations VALUES ('${id(1)}'),('${id(2)}');
  INSERT INTO profiles VALUES
    ('${id(3)}','${id(1)}','OPERATION_MANAGER','ACTIVE','OM'),
    ('${id(4)}','${id(1)}','OPERATION_MANAGER','ACTIVE','Other OM'),
    ('${id(5)}','${id(1)}','AREA_MANAGER','ACTIVE','AM 1'),
    ('${id(6)}','${id(1)}','AREA_MANAGER','ACTIVE','AM 2'),
    ('${id(7)}','${id(1)}','AREA_MANAGER','ACTIVE','AM 3'),
    ('${id(8)}','${id(1)}','AREA_MANAGER','ACTIVE','Outside AM'),
    ('${id(9)}','${id(2)}','AREA_MANAGER','ACTIVE','Other tenant AM');
  INSERT INTO branches VALUES
    ('${id(11)}','${id(1)}','B11','Shared branch','ACTIVE'),
    ('${id(12)}','${id(1)}','B12','Third AM branch','ACTIVE'),
    ('${id(13)}','${id(1)}','B13','Outside branch','ACTIVE'),
    ('${id(14)}','${id(1)}','B14','Inactive branch','INACTIVE'),
    ('${id(15)}','${id(2)}','B15','Foreign branch','ACTIVE');
  INSERT INTO profile_branch_access VALUES
    ('${id(5)}','${id(11)}'),('${id(6)}','${id(11)}'),('${id(7)}','${id(12)}'),
    ('${id(8)}','${id(13)}'),('${id(7)}','${id(14)}'),('${id(7)}','${id(15)}');
  INSERT INTO private_rkj.om_kiosk_am_scope (organization_id,om_id,am_id) VALUES
    ('${id(1)}','${id(3)}','${id(5)}'),('${id(1)}','${id(3)}','${id(6)}'),('${id(1)}','${id(3)}','${id(7)}'),
    ('${id(1)}','${id(3)}','${id(9)}');
  INSERT INTO fixture_rollup VALUES ('${id(11)}','2026-12-03',40,12,21,3),
    ('${id(13)}','2026-12-03',600,600,0,90);
  INSERT INTO pos_online_payments VALUES
    ('${id(20)}','${id(1)}','${id(11)}','${id(31)}','QUARANTINED','2026-12-03 09:00+08',true),
    ('${id(21)}','${id(1)}','${id(11)}','${id(31)}','PENDING','2026-12-03 09:00+08',false);
  INSERT INTO pos_trial_payment_markers VALUES ('${id(21)}');
  INSERT INTO inventory_locations VALUES ('${id(22)}','${id(1)}','${id(11)}','BRANCH_KIOSK',true);
  INSERT INTO stock_items VALUES
    ('${id(23)}','${id(1)}','ACTIVE','ST-PLANTA','Roti','Roti','PCS','BAG',20,10,5),
    ('${id(24)}','${id(1)}','ACTIVE','ST-KAYA','Kaya','Bahan','GRAM','TONG',5000,1000,500),
    ('${id(25)}','${id(1)}','ACTIVE','ST-BUTTER','Butter','Bahan','GRAM','TONG',4800,1000,500);
  INSERT INTO inventory_balances VALUES
    ('${id(22)}','${id(1)}','${id(23)}',0,'PCS',now()),
    ('${id(22)}','${id(1)}','${id(25)}',2,'KG',now());
  INSERT INTO stock_counts VALUES ('${id(1)}','${id(22)}','PENDING');
  INSERT INTO stock_transfers VALUES ('${id(1)}','${id(22)}','IN_TRANSIT');
  INSERT INTO pos_operational_shifts VALUES
    ('${id(31)}','${id(1)}','${id(11)}','OPEN','FIXTURE-SHIFT',now()-interval '1 hour',NULL,NULL);
  INSERT INTO pos_shift_staff_members VALUES
    ('${id(32)}','${id(1)}','${id(11)}','${id(31)}','On duty','ACTIVE',now(),NULL),
    ('${id(33)}','${id(1)}','${id(11)}','${id(31)}','Not approved','PENDING_APPROVAL',now(),NULL);
  SET ROLE authenticated;
 `);
 const actor = async (n) => db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [id(n)]);
 const load = async (am = null, branch = null, from = '2026-12-03', to = '2026-12-03') => (await db.query(
  'SELECT public.read_om_kiosk_dashboard($1,$2,$3,$4) AS dashboard', [am, branch, from, to],
 )).rows[0].dashboard;
 await actor(3);
 const data = await load();
 assert.equal(data.managers.length,3);
 assert.deepEqual(data.rows.map(b=>b.code), ['B11','B12']);
 const shared = data.rows[0];
 assert.deepEqual(shared.managers,['AM 1','AM 2']);
 assert.equal(shared.recorded_sales,40);
 assert.equal(shared.cash,12);
 assert.equal(shared.confirmed_qr,21);
 assert.equal(shared.qr_review_attempts,1);
 assert.equal(shared.transactions,3);
 assert.equal(shared.stock.find(s=>s.item_code==='ST-PLANTA').quantity,0);
 assert.equal(shared.stock.find(s=>s.item_code==='ST-KAYA').quantity,null);
 assert.equal(shared.stock.find(s=>s.item_code==='ST-BUTTER').reported_unit,'KG');
 assert.equal(shared.stock.find(s=>s.item_code==='ST-BUTTER').quantity,null);
 assert.equal(shared.pending_counts,1);
 assert.equal(shared.inbound_transfers,1);
 assert.deepEqual(shared.shift.members.map(m=>m.name),['On duty']);
 assert.equal(data.rows[1].has_kiosk,false);
 assert.deepEqual((await load(id(7))).rows.map(b=>b.code),['B12']);
 await assert.rejects(load(id(8)), {code:'42501'});
 await assert.rejects(load(null,id(13)), {code:'42501'});
 await assert.rejects(load(null,id(15)), {code:'42501'});
 await assert.rejects(load(id(7),id(11)), {code:'42501'});
 await assert.rejects(load(null,null,'2026-10-01','2026-12-03'), {code:'22023'});
 await assert.rejects(db.query('SELECT * FROM private_rkj.om_kiosk_am_scope'), {code:'42501'});
 await actor(4);
 assert.equal(await load(),null);
 await assert.rejects(load(null,id(11)), {code:'42501'});
 await actor(5);
 await assert.rejects(load(), {code:'42501'});
 await db.exec(`RESET ROLE; UPDATE profiles SET status='INACTIVE' WHERE id='${id(7)}'; SET ROLE authenticated;`);
 await actor(3);
 assert.deepEqual((await load()).rows.map(b=>b.code),['B11']);
 console.log('OM kiosk: scoped three-AM union, tenant and role isolation, stock units, QR isolation and shift data passed (local PostgreSQL)');
} catch(error) {
 console.error(error.message,error.code ?? '',error.where ?? '',error.detail ?? '');
 process.exitCode = 1;
} finally {
 await db.close();
}
