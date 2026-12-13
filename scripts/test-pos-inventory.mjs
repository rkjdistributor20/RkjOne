// Executes the actual PL/pgSQL validator and rollback-only SQL cases against
// isolated PostgreSQL WASM. Does not connect to Supabase or load .env files.
// Uses the pinned @electric-sql/pglite dev dependency. PGLITE_MODULE_PATH may
// optionally select an isolated temporary installation for this local harness.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { PGlite } = require(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite');
const db = new PGlite();
try {
  // Minimal table contract, not the full deployed schema/RLS/trigger stack.
  // The same SQL cases can be run against staging to verify that integration.
  await db.exec(`
    CREATE TYPE stock_unit AS ENUM('PCS','GRAM');
    CREATE TABLE organizations(id uuid PRIMARY KEY,code text,name text);
    CREATE TABLE inventory_locations(id uuid PRIMARY KEY,organization_id uuid,location_type text,name text);
    CREATE TABLE products(id uuid PRIMARY KEY,organization_id uuid,sku text,name text,price numeric);
    CREATE TABLE stock_items(id uuid PRIMARY KEY,organization_id uuid,item_code text,name text,base_unit stock_unit);
    CREATE TABLE product_bom(id uuid DEFAULT gen_random_uuid(),organization_id uuid,product_id uuid REFERENCES products(id),stock_item_id uuid,quantity numeric,unit stock_unit,auto_deduct boolean DEFAULT true);
    CREATE TABLE inventory_balances(organization_id uuid,location_id uuid,stock_item_id uuid,quantity numeric,unit stock_unit);
    CREATE FUNCTION generate_pos_number(text,uuid) RETURNS text LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_advisory_xact_lock(hashtextextended($2::text,0)); RETURN $1||'-TEST'; END; $$;
  `);
  await db.exec(await readFile(new URL('../supabase/migrations/20261213091000_validate_aggregate_pos_inventory.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('./test-pos-inventory.sql', import.meta.url), 'utf8'));
  const { rows } = await db.query('SELECT count(*)::int AS count FROM organizations');
  assert.equal(rows[0].count, 0, 'SQL harness must roll back every fixture');
  console.log('PASS: 8 isolated PostgreSQL inventory regression cases; zero fixtures retained');
} finally {
  await db.close();
}
