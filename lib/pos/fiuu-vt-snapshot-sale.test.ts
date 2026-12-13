import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const migration = readFileSync(resolve(process.cwd(),
 'supabase/migrations/20261213100000_preserve_fiuu_vt_captured_pricing.sql'), 'utf8');
const timezoneMigration = readFileSync(resolve(process.cwd(),
 'supabase/migrations/20261214013000_set_pos_sale_business_timezone.sql'), 'utf8');
function existingFunction(filename: string, name: string) {
 const source = readFileSync(resolve(process.cwd(), 'supabase/migrations', filename), 'utf8');
 let start = source.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
 if (start < 0) start = source.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
 const end = source.indexOf('\n$$;', start);
 if (start < 0 || end < 0) throw new Error(`Existing function unavailable: ${name}`);
 return source.slice(start, end + 4);
}
const originalResolvers = existingFunction('20261113120000_serialize_fiuu_vt_review_and_fulfillment.sql',
 'fulfill_pos_fiuu_vt_payment') + '\n' + existingFunction('20261121210000_harden_fiuu_vt_provider_error_quarantine.sql',
 'resolve_pos_fiuu_vt_provider_error');
const org = '00000000-0000-4000-8000-000000000001';
const branch = '00000000-0000-4000-8000-000000000002';
const shift = '00000000-0000-4000-8000-000000000003';
const actor = '00000000-0000-4000-8000-000000000004';
const product = '00000000-0000-4000-8000-000000000005';
const location = '00000000-0000-4000-8000-000000000006';
const stock = '00000000-0000-4000-8000-000000000007';
const payment = '00000000-0000-4000-8000-000000000008';

// Real embedded PostgreSQL, entirely in memory. No credentials/provider/network.
// The fixture schema is deliberately minimal; production RLS, triggers and
// migration compatibility still require the staging release gate.
const schema = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TYPE public.payment_method AS ENUM ('CASH','QR','MIXED');
CREATE TABLE public.pos_shifts (id uuid PRIMARY KEY, organization_id uuid, branch_id uuid,
 status text, total_sales numeric DEFAULT 0, total_cash numeric DEFAULT 0,
 total_qr numeric DEFAULT 0, transaction_count integer DEFAULT 0, updated_at timestamptz);
CREATE TABLE public.profiles (id uuid PRIMARY KEY, organization_id uuid, status text);
CREATE TABLE public.pos_online_payments (id uuid PRIMARY KEY, organization_id uuid,
 branch_id uuid, shift_id uuid, provider text, status text, created_by uuid,
 transaction_id uuid, paid_at timestamptz, sale_payload jsonb, amount_rm numeric);
CREATE TABLE public.inventory_locations (id uuid PRIMARY KEY, organization_id uuid, branch_id uuid, location_type text);
CREATE TABLE public.products (id uuid PRIMARY KEY, organization_id uuid, name text, sku text, price numeric, status text);
CREATE TABLE public.stock_items (id uuid PRIMARY KEY, organization_id uuid);
CREATE TABLE public.product_bom (product_id uuid, organization_id uuid, stock_item_id uuid,
 unit text, quantity numeric, auto_deduct boolean);
CREATE TABLE public.inventory_balances (organization_id uuid, location_id uuid, stock_item_id uuid, unit text, quantity numeric);
CREATE TABLE public.pos_transactions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid, branch_id uuid, shift_id uuid, transaction_number text, status text,
 subtotal numeric, discount numeric, total numeric, payment_method public.payment_method,
 cash_amount numeric, qr_amount numeric, change_amount numeric, offline_id text,
 synced_at timestamptz, receipt_email text, receipt_phone text, created_by uuid);
CREATE TABLE public.pos_transaction_items (id uuid DEFAULT gen_random_uuid(), transaction_id uuid,
 product_id uuid, product_name text, sku text, quantity integer, unit_price numeric, line_total numeric);
CREATE TABLE public.stock_movements (id uuid DEFAULT gen_random_uuid(), organization_id uuid,
 movement_type text, location_id uuid, stock_item_id uuid, quantity numeric, unit text,
 reference_type text, reference_id uuid, created_by uuid);
CREATE TABLE public.pos_stock_deductions (transaction_id uuid, transaction_item_id uuid,
 stock_item_id uuid, quantity numeric, unit text, location_id uuid, movement_id uuid);
CREATE TABLE public.pos_payments (transaction_id uuid, payment_method public.payment_method, amount numeric);
CREATE TABLE public.pos_receipts (transaction_id uuid, receipt_number text, receipt_data jsonb);
CREATE FUNCTION public.generate_pos_number(text,uuid) RETURNS text LANGUAGE sql AS $$
 SELECT $1 || '-TEST-' || gen_random_uuid()::text $$;
CREATE FUNCTION public.refresh_pos_daily_summary(uuid,uuid,date) RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE FUNCTION public.test_apply_stock() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 UPDATE public.inventory_balances SET quantity = quantity + NEW.quantity
 WHERE location_id = NEW.location_id AND stock_item_id = NEW.stock_item_id;
 RETURN NEW; END $$;
CREATE TRIGGER test_apply_stock AFTER INSERT ON public.stock_movements
 FOR EACH ROW EXECUTE FUNCTION public.test_apply_stock();
INSERT INTO public.profiles VALUES ('${actor}','${org}','ACTIVE');
INSERT INTO public.pos_shifts (id,organization_id,branch_id,status) VALUES ('${shift}','${org}','${branch}','OPEN');
INSERT INTO public.products VALUES ('${product}','${org}','Test bun','TEST',10,'ACTIVE');
INSERT INTO public.inventory_locations VALUES ('${location}','${org}','${branch}','BRANCH_KIOSK');
INSERT INTO public.stock_items VALUES ('${stock}','${org}');
INSERT INTO public.product_bom VALUES ('${product}','${org}','${stock}','UNIT',1,true);
INSERT INTO public.inventory_balances VALUES ('${org}','${location}','${stock}','UNIT',10);
`;

function payload(method = 'MIXED', cash = 5, qr = 5) {
 return {
  items: [{ product_id: product, quantity: 1 }],
  pricing_snapshot: [{ product_id: product, quantity: 1, unit_price: 10, line_total: 10 }],
  subtotal: 10, discount: 0, total: 10, payment_method: method, cash_amount: cash, qr_amount: qr,
 };
}

describe('captured Fiuu VT immutable snapshot posting', () => {
 let db: PGlite;
 beforeEach(async () => {
  db = new PGlite();
  await db.exec(schema);
  await db.exec(originalResolvers);
  await db.exec(migration);
  await db.query(`INSERT INTO public.pos_online_payments
   (id,organization_id,branch_id,shift_id,provider,status,created_by,amount_rm,sale_payload)
   VALUES ($1,$2,$3,$4,'fiuu_vt','REPORTED',$5,5,$6)`,
  [payment, org, branch, shift, actor, JSON.stringify(payload())]);
 });
 afterEach(async () => { await db.close(); });

 async function post() {
  return (await db.query<{ receipt: { total: number; cash_amount: number; qr_amount: number; change_amount: number } }>(
   'SELECT public.process_pos_fiuu_vt_snapshot_sale($1) AS receipt', [payment])).rows[0].receipt;
 }
 async function count(table: string) {
  return Number((await db.query<{ count: number }>(`SELECT count(*)::integer AS count FROM public.${table}`)).rows[0].count);
 }
 async function rejectWithoutWrites(message: RegExp) {
  await expect(post()).rejects.toThrow(message);
  expect(await count('pos_transactions')).toBe(0);
  expect(await count('pos_receipts')).toBe(0);
  expect(await count('stock_movements')).toBe(0);
 }

 async function realDailySummaryFixture() {
  await db.exec(`
   SET timezone='UTC';
   ALTER TABLE public.pos_transactions ADD COLUMN created_at timestamptz DEFAULT
    (((now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date + time '00:05') AT TIME ZONE 'Asia/Kuala_Lumpur');
   ALTER TABLE public.stock_items ADD COLUMN name text DEFAULT 'Fixture ingredient';
   CREATE TABLE public.pos_daily_summaries(organization_id uuid,branch_id uuid,summary_date date,
    total_sales numeric,total_cash numeric,total_qr numeric,transaction_count integer,
    void_count integer,refund_count integer,updated_at timestamptz,
    PRIMARY KEY(organization_id,branch_id,summary_date));
   CREATE FUNCTION public.validate_pos_sale_stock(uuid,jsonb) RETURNS void LANGUAGE sql AS $$ SELECT $$;
  `);
  await db.exec(existingFunction('00010_functions_triggers.sql', 'refresh_pos_daily_summary'));
  await db.exec(existingFunction('20260804235500_fiuu_pos_dynamic_qr.sql', 'process_pos_sale_internal'));
 }

 async function postForTimezone(processor: string) {
  if (processor === 'snapshot') return post();
  return db.query(`SELECT public.process_pos_sale_internal($1,$2,$3,$4,'MIXED',5,5,0,NULL,NULL,NULL)`,
   [actor,shift,branch,JSON.stringify(payload().items)]);
 }

 it.each(['snapshot','ordinary'])('reproduces %s summary omission for a MYT-midnight row under UTC', async (processor) => {
  await realDailySummaryFixture();
  await postForTimezone(processor);
  const result = await db.query('SELECT total_sales,transaction_count FROM public.pos_daily_summaries');
  expect(result.rows).toEqual([{ total_sales: '0', transaction_count: 0 }]);
 });

 it.each(['snapshot','ordinary'])('scopes MYT to the %s processor and real nested aggregator without changing the UTC caller', async (processor) => {
  await realDailySummaryFixture();
  const aclBefore = await db.query("SELECT proname,prosrc,prosecdef,proowner,proacl::text FROM pg_proc WHERE proname IN ('process_pos_fiuu_vt_snapshot_sale','process_pos_sale_internal') ORDER BY proname");
  await db.exec(timezoneMigration);
  await postForTimezone(processor);
  expect((await db.query('SELECT total_sales,total_cash,total_qr,transaction_count FROM public.pos_daily_summaries')).rows)
   .toEqual([{ total_sales: '10', total_cash: '5', total_qr: '5', transaction_count: 1 }]);
  expect((await db.query("SELECT current_setting('timezone') AS zone")).rows).toEqual([{ zone: 'UTC' }]);
  const configs = await db.query<{ proconfig: string[] }>("SELECT proconfig FROM pg_proc WHERE proname IN ('process_pos_fiuu_vt_snapshot_sale','process_pos_sale_internal')");
  expect(configs.rows).toHaveLength(2);
  for (const row of configs.rows) expect(row.proconfig).toContain('TimeZone=Asia/Kuala_Lumpur');
  expect((await db.query("SELECT proname,prosrc,prosecdef,proowner,proacl::text FROM pg_proc WHERE proname IN ('process_pos_fiuu_vt_snapshot_sale','process_pos_sale_internal') ORDER BY proname")).rows)
   .toEqual(aclBefore.rows);
 });

 it('migrates both real authorized resolvers to the private snapshot processor', async () => {
  const definitions = await db.query<{ definition: string }>(`SELECT pg_get_functiondef(oid) AS definition
   FROM pg_proc WHERE proname IN ('fulfill_pos_fiuu_vt_payment','resolve_pos_fiuu_vt_provider_error')`);
  expect(definitions.rows).toHaveLength(2);
  for (const row of definitions.rows) {
   expect(row.definition).toContain('public.process_pos_fiuu_vt_snapshot_sale(v_payment.id)');
   expect(row.definition).not.toContain('public.process_pos_sale_internal(');
  }
  expect((await db.query<{ allowed: boolean }>(`SELECT has_function_privilege('service_role',
   'public.process_pos_fiuu_vt_snapshot_sale(uuid)', 'EXECUTE') AS allowed`)).rows[0].allowed).toBe(false);
 });

 it('accepts CRLF SQL editor normalization and alternate whitespace around exact argument tokens', async () => {
  await db.close();
  db = new PGlite();
  await db.exec(schema);
  await db.exec(originalResolvers.replaceAll('public.process_pos_sale_internal(',
   'public . process_pos_sale_internal (').replaceAll('\n', '\r\n'));
  await db.exec(migration.replaceAll('\n', '\r\n'));
  expect((await db.query<{ count: number }>(`SELECT count(*)::integer AS count FROM pg_proc
   WHERE proname IN ('fulfill_pos_fiuu_vt_payment','resolve_pos_fiuu_vt_provider_error')
   AND strpos(pg_get_functiondef(oid),'public.process_pos_fiuu_vt_snapshot_sale(v_payment.id)')>0`)).rows[0].count).toBe(2);
 });

 it('aborts the complete migration when a deployed resolver has an unexpected argument', async () => {
  await db.close();
  db = new PGlite();
  await db.exec(schema);
  await db.exec(originalResolvers.replaceAll("v_payment.sale_payload->'items'", "v_payment.sale_payload->'other_items'"));
  await expect(db.exec(migration)).rejects.toThrow(/Unexpected VT sale processor definition/);
  await db.exec('ROLLBACK');
  expect((await db.query<{ helper: string | null }>(
   "SELECT to_regprocedure('public.process_pos_fiuu_vt_snapshot_sale(uuid)')::text AS helper")).rows[0].helper).toBeNull();
 });

 it.each([9, 11])('preserves RM10 mixed tender after catalogue price changes to RM%i', async (price) => {
  await db.query('UPDATE public.products SET price=$1', [price]);
  expect(await post()).toMatchObject({ total: 10, cash_amount: 5, qr_amount: 5, change_amount: 0 });
  expect((await db.query('SELECT subtotal,total,cash_amount,qr_amount,change_amount FROM public.pos_transactions')).rows)
   .toEqual([{ subtotal: '10', total: '10', cash_amount: '5', qr_amount: '5', change_amount: '0' }]);
  expect((await db.query('SELECT unit_price,line_total FROM public.pos_transaction_items')).rows)
   .toEqual([{ unit_price: '10', line_total: '10' }]);
  expect((await db.query('SELECT total_cash,total_qr,total_sales,transaction_count FROM public.pos_shifts')).rows)
   .toEqual([{ total_cash: '5', total_qr: '5', total_sales: '10', transaction_count: 1 }]);
  expect((await db.query('SELECT quantity FROM public.inventory_balances')).rows).toEqual([{ quantity: '9' }]);
  expect(await count('pos_receipts')).toBe(1);
  expect(await count('pos_stock_deductions')).toBe(1);
 });

 it('posts a captured full QR payment using original price after a catalogue edit', async () => {
  await db.query('UPDATE public.pos_online_payments SET amount_rm=10,sale_payload=$1', [JSON.stringify(payload('QR', 0, 10))]);
  await db.exec('UPDATE public.products SET price=12');
  expect(await post()).toMatchObject({ total: 10, cash_amount: 0, qr_amount: 10, change_amount: 0 });
 });

 it('preserves Finance quarantined open-shift posting', async () => {
  await db.exec("UPDATE public.pos_online_payments SET status='QUARANTINED'");
  expect(await post()).toMatchObject({ total: 10, change_amount: 0 });
 });

 it('rejects a malformed numeric snapshot without partial sale/receipt/stock writes', async () => {
  await db.exec(`UPDATE public.pos_online_payments SET sale_payload=jsonb_set(sale_payload,'{pricing_snapshot,0,unit_price}','"NaN"')`);
  await rejectWithoutWrites(/malformed/);
 });

 it('rejects duplicate snapshot products', async () => {
  await db.exec(`UPDATE public.pos_online_payments SET sale_payload=jsonb_set(sale_payload,'{pricing_snapshot}',
   (sale_payload->'pricing_snapshot') || (sale_payload->'pricing_snapshot'))`);
  await rejectWithoutWrites(/duplicate or missing/);
 });

 it('rejects a snapshot tender that disagrees with captured provider amount', async () => {
  await db.exec('UPDATE public.pos_online_payments SET amount_rm=6');
  await rejectWithoutWrites(/captured amount/);
 });

 it('rejects insufficient current stock without partial posting', async () => {
  await db.exec('UPDATE public.inventory_balances SET quantity=0');
  await rejectWithoutWrites(/Stock requires reconciliation/);
 });

 it('rejects missing inventory balances instead of silently passing NULL checks', async () => {
  await db.exec('DELETE FROM public.inventory_balances');
  await rejectWithoutWrites(/Stock requires reconciliation/);
 });

 it('rejects tenant-mismatched recipes', async () => {
  await db.exec("UPDATE public.stock_items SET organization_id='00000000-0000-4000-8000-000000000099'");
  await rejectWithoutWrites(/another organization/);
 });

 it('rejects a closed original shift without moving the charge to a successor shift', async () => {
  await db.exec("UPDATE public.pos_shifts SET status='CLOSED'");
  await rejectWithoutWrites(/must be open/);
 });

 it('cannot post again once the authorized resolver linked the committed sale', async () => {
  await post();
  await db.exec("UPDATE public.pos_online_payments SET status='PAID',transaction_id=(SELECT id FROM public.pos_transactions),paid_at=now()");
  await expect(post()).rejects.toThrow(/not eligible/);
  expect(await count('pos_transactions')).toBe(1);
  expect(await count('pos_receipts')).toBe(1);
  expect(await count('stock_movements')).toBe(1);
 });
});
