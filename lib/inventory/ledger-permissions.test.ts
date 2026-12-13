import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const migration = readFileSync(resolve(process.cwd(),
 'supabase/migrations/20261213110000_protect_inventory_ledger_writes.sql'), 'utf8');
let db: PGlite;
const tables = ['inventory_balances', 'stock_movements', 'stock_batches'];

beforeEach(async () => {
 db = new PGlite();
 await db.exec(`
  CREATE ROLE authenticated NOLOGIN;
  CREATE ROLE anon NOLOGIN;
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
  GRANT USAGE ON SCHEMA public TO authenticated, anon, service_role;
  CREATE TABLE inventory_balances(id int PRIMARY KEY, organization_id text, quantity int);
  CREATE TABLE stock_movements(id int PRIMARY KEY, organization_id text, quantity int);
  CREATE TABLE stock_batches(id int PRIMARY KEY, organization_id text, quantity int);
  INSERT INTO inventory_balances VALUES (1,'A',10),(2,'B',20);
  INSERT INTO stock_batches VALUES (1,'A',10),(2,'B',20);
  INSERT INTO stock_movements VALUES (1,'A',1),(2,'B',1);
  SET test.organization = 'A';
  SET test.profile_role = 'STAFF';
 `);
 for (const table of tables) {
  await db.exec(`
   ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;
   GRANT ALL ON ${table} TO authenticated, anon, service_role;
   GRANT INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON ${table} TO PUBLIC;
   CREATE POLICY old_org_scope ON ${table} FOR ALL TO PUBLIC
     USING (organization_id = current_setting('test.organization'))
     WITH CHECK (organization_id = current_setting('test.organization'));
   CREATE POLICY am_write_restriction ON ${table} AS RESTRICTIVE FOR UPDATE TO authenticated
     USING (current_setting('test.profile_role') <> 'AREA_MANAGER');
  `);
 }
 // Reproduce the deployed flaw before applying the exact migration.
 await db.exec(`SET ROLE authenticated; UPDATE inventory_balances SET quantity=11 WHERE id=1; RESET ROLE;`);
 await db.exec(migration);
});
afterEach(async () => { await db.close(); });

describe('inventory ledger database privileges', () => {
 it.each(tables)('keeps organization-scoped SELECT while blocking direct writes to %s', async (table) => {
  await db.exec('SET ROLE authenticated');
  expect((await db.query(`SELECT id FROM ${table} ORDER BY id`)).rows).toEqual([{ id: 1 }]);
  for (const sql of [
   `INSERT INTO ${table} VALUES (3,'A',999)`,
   `UPDATE ${table} SET quantity=999 WHERE id=1`,
   `DELETE FROM ${table} WHERE id=1`,
   `TRUNCATE ${table}`,
  ]) {
   await expect(db.exec(sql)).rejects.toMatchObject({ code: '42501' });
  }
 });

 it('removes grants from PUBLIC as well as the authenticated and anonymous roles', async () => {
  for (const role of ['authenticated', 'anon']) {
   for (const table of tables) {
    const result = await db.query<{ allowed: boolean }>(`
     SELECT has_table_privilege('${role}','public.${table}', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS allowed`);
    expect(result.rows[0].allowed).toBe(false);
   }
  }
 });

 it('preserves service maintenance and a guarded definer write with an invoker trigger', async () => {
  // Match the production privilege chain: authenticated -> authorized definer
  // RPC -> movement insert -> invoker trigger -> balance + batch write.
  await db.exec(`
   CREATE FUNCTION apply_test_movement() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN
    UPDATE inventory_balances SET quantity=quantity+NEW.quantity
      WHERE organization_id=NEW.organization_id AND id=1;
    UPDATE stock_batches SET quantity=quantity+NEW.quantity
      WHERE organization_id=NEW.organization_id AND id=1;
    RETURN NEW;
   END; $$;
   CREATE TRIGGER apply_test_movement AFTER INSERT ON stock_movements
     FOR EACH ROW EXECUTE FUNCTION apply_test_movement();
   CREATE FUNCTION authorized_test_sale(p_org text) RETURNS void LANGUAGE plpgsql
     SECURITY DEFINER SET search_path = pg_catalog, public AS $$
   BEGIN
    IF p_org IS DISTINCT FROM current_setting('test.organization') THEN
     RAISE EXCEPTION 'Organization denied' USING ERRCODE='42501';
    END IF;
    INSERT INTO stock_movements VALUES (3,p_org,-2);
   END; $$;
   REVOKE ALL ON FUNCTION authorized_test_sale(text) FROM PUBLIC;
   GRANT EXECUTE ON FUNCTION authorized_test_sale(text) TO authenticated;
   SET ROLE authenticated;
  `);
  await expect(db.exec("SELECT authorized_test_sale('B')")).rejects.toMatchObject({ code: '42501' });
  await db.exec("SELECT authorized_test_sale('A')");
  expect((await db.query('SELECT quantity FROM inventory_balances WHERE id=1')).rows).toEqual([{ quantity: 9 }]);
  expect((await db.query('SELECT quantity FROM stock_batches WHERE id=1')).rows).toEqual([{ quantity: 8 }]);
  await db.exec("RESET ROLE; SET ROLE service_role; UPDATE inventory_balances SET quantity=12 WHERE id=1; RESET ROLE");
  expect((await db.query('SELECT quantity FROM inventory_balances WHERE id=1')).rows).toEqual([{ quantity: 12 }]);
 });
});
