// Emits an isolated QA-schema harness for two real PostgreSQL sessions.
// No connection, provider call, public fixture write or secret is used here.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const directory = resolve(process.argv[2] || 'output/omega-inventory-concurrency');
const source = await readFile(new URL('../supabase/migrations/20261213091000_validate_aggregate_pos_inventory.sql', import.meta.url), 'utf8');
const validator = source.slice(source.indexOf('CREATE OR REPLACE FUNCTION'), source.lastIndexOf('COMMIT;'))
 .replaceAll('public.', 'qa_omega_inventory.')
 .replace('SET search_path = public, pg_temp', 'SET search_path = qa_omega_inventory, pg_temp');
const org = '00000000-0000-4000-8000-000000000001';
const location = '00000000-0000-4000-8000-000000000002';
const product = '00000000-0000-4000-8000-000000000003';
const stock = '00000000-0000-4000-8000-000000000004';
const setup = `-- STAGING/local only. CREATE fails if this QA schema already exists.
BEGIN;
CREATE SCHEMA qa_omega_inventory;
REVOKE ALL ON SCHEMA qa_omega_inventory FROM PUBLIC;
CREATE TABLE qa_omega_inventory.inventory_locations(id uuid PRIMARY KEY, organization_id uuid);
CREATE TABLE qa_omega_inventory.products(id uuid PRIMARY KEY, organization_id uuid, price numeric);
CREATE TABLE qa_omega_inventory.stock_items(id uuid PRIMARY KEY, organization_id uuid, name text);
CREATE TABLE qa_omega_inventory.product_bom(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid,
 product_id uuid REFERENCES qa_omega_inventory.products(id), stock_item_id uuid, quantity numeric, unit text, auto_deduct boolean);
CREATE TABLE qa_omega_inventory.inventory_balances(organization_id uuid, location_id uuid, stock_item_id uuid, quantity numeric, unit text);
CREATE FUNCTION qa_omega_inventory.generate_pos_number(text,uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN PERFORM pg_advisory_xact_lock(hashtextextended('qa-omega-inventory-number',0)); RETURN $1||'-QA'; END; $$;
INSERT INTO qa_omega_inventory.inventory_locations VALUES ('${location}','${org}');
INSERT INTO qa_omega_inventory.products VALUES ('${product}','${org}',1);
INSERT INTO qa_omega_inventory.stock_items VALUES ('${stock}','${org}','QA shared ingredient');
INSERT INTO qa_omega_inventory.product_bom(organization_id,product_id,stock_item_id,quantity,unit,auto_deduct)
 VALUES('${org}','${product}','${stock}',1,'PCS',true);
INSERT INTO qa_omega_inventory.inventory_balances VALUES ('${org}','${location}','${stock}',1,'PCS');
${validator}
COMMIT;
`;
const sessionA = `-- Run first; while sleeping run session B in another tab/session.
BEGIN;
SET LOCAL statement_timeout='45s';
SELECT qa_omega_inventory.validate_pos_sale_stock('${location}',
 '[{"product_id":"${product}","quantity":1}]'::jsonb);
SELECT pg_sleep(25);
ROLLBACK;
SELECT 'PASS session A locks released, no sale or stock mutations' AS result;
`;
const sessionB = `-- Run while session A sleeps. Five blocked mutations must time out.
BEGIN;
SET LOCAL lock_timeout='500ms';
SET LOCAL statement_timeout='10s';
DO $tests$
DECLARE sql text; blocked boolean; passes integer:=0;
BEGIN
 FOREACH sql IN ARRAY ARRAY[
  'UPDATE qa_omega_inventory.product_bom SET quantity=2',
  'UPDATE qa_omega_inventory.product_bom SET unit=''GRAM''',
  'DELETE FROM qa_omega_inventory.product_bom',
  'INSERT INTO qa_omega_inventory.product_bom(organization_id,product_id,stock_item_id,quantity,unit,auto_deduct) VALUES(''${org}'',''${product}'',gen_random_uuid(),1,''PCS'',true)',
  'UPDATE qa_omega_inventory.inventory_balances SET quantity=0'
 ] LOOP
  blocked:=false;
  BEGIN EXECUTE sql; EXCEPTION WHEN lock_not_available THEN blocked:=true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'FAIL mutation was not blocked: %',sql; END IF;
  passes:=passes+1;
 END LOOP;
 RAISE NOTICE 'PASS % concurrent recipe/unit/delete/insert/balance mutations blocked',passes;
END;
$tests$;
ROLLBACK;
`;
const cleanup = `-- Exact isolated QA schema only; never drop public or restore Production.
DROP SCHEMA qa_omega_inventory CASCADE;
`;
await mkdir(directory, { recursive: true });
for (const [name, sql] of Object.entries({ setup, sessionA, sessionB, cleanup })) {
 await writeFile(resolve(directory, `${name}.sql`), sql);
}
console.log(`Generated isolated concurrency harness: ${directory}`);
