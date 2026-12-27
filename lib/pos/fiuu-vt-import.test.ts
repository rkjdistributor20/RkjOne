import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FIUU_VT_STATUS_CSV_HEADER, parseFiuuVtImport } from './fiuu-vt-import';

const order = 'RKJ_00000000000000000000000000000001';
const row = `${order},masterkayajunus19,1234567890,250,MYR,Captured,2026-12-27 12:00:00`;
const input = `${FIUU_VT_STATUS_CSV_HEADER}\n${row}`;

describe('Fiuu export parser', () => {
 it('reads a native settlement report with quoted details', () => {
  const header = 'H,MYR,1,000,1,masterkayajunus19,20261228,000,"Bank, Finance"';
  const detail = ['D','masterkayajunus19',order,'','1234567890','','','','','','20261227','120000','250','MYR','','','','','','SETTLED'];
  const parsed = parseFiuuVtImport(`${header}\n${detail.join(',')}`);
  expect(parsed).toEqual({ source: 'FIUU_SETTLEMENT_UPLOAD', skipped: 0, rows: [
   { order, branch: 'BR019', reference: '1234567890', cents: 250, status: 'SETTLED', providerAt: '2026-12-27T04:00:00.000Z', reportDate: '20261228' },
  ] });
  expect(() => parseFiuuVtImport(`${header}\n${detail.join(',').replace('masterkayajunus19','masterkayajunus20')}`)).toThrow(/Pedagang/);
  expect(() => parseFiuuVtImport(`${header.replace(',1,mast', ',2,mast')}\n${detail.join(',')}`)).toThrow();
 });

 it('accepts repeat copies of a row, rejects conflicts and parses MYT precisely', () => {
  expect(parseFiuuVtImport(`\uFEFF${input}\r\n${row}`).rows).toHaveLength(1);
  expect(() => parseFiuuVtImport(`${input}\n${row.replace('Captured', 'Failed')}`)).toThrow(/bercanggah/);
  expect(() => parseFiuuVtImport(input.replace('2026-12-27', '2026-02-31'))).toThrow();
  expect(() => parseFiuuVtImport(input.replace(',MYR,', ',USD,'))).toThrow();
 });
});

describe('Finance evidence staging in PostgreSQL', () => {
 const org = '00000000-0000-4000-8000-000000000010';
 const branch = '00000000-0000-4000-8000-000000000011';
 const shift = '00000000-0000-4000-8000-000000000012';
 const finance = '00000000-0000-4000-8000-000000000013';
 const staff = '00000000-0000-4000-8000-000000000014';
 const p = '00000000-0000-4000-8000-000000000001';
 let db: PGlite;

 beforeAll(async () => {
  db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
   CREATE TABLE profiles(id uuid,organization_id uuid,role text,status text);
   CREATE TABLE branches(id uuid,organization_id uuid,branch_code text);
   CREATE TABLE pos_shifts(id uuid,organization_id uuid,branch_id uuid,status text);
   CREATE TABLE pos_transactions(id uuid,organization_id uuid,branch_id uuid,shift_id uuid,status text,total numeric,created_at timestamptz);
   CREATE TABLE pos_online_payments(id uuid,organization_id uuid,branch_id uuid,shift_id uuid,provider text,status text,
    provider_order_id text,amount_rm numeric,created_at timestamptz,fiuu_vt_review_required boolean,fiuu_vt_review_resolved_at timestamptz,
    provider_transaction_id text,gateway_ref text,transaction_id uuid);
   CREATE TABLE audit_logs(organization_id uuid,user_id uuid,action text,entity_type text,entity_id uuid,new_values jsonb);
   INSERT INTO profiles VALUES('${finance}','${org}','FINANCE','ACTIVE'),('${staff}','${org}','STAFF','ACTIVE');
   INSERT INTO branches VALUES('${branch}','${org}','BR019');
   INSERT INTO pos_shifts VALUES('${shift}','${org}','${branch}','CLOSED');
   INSERT INTO pos_online_payments VALUES('${p}','${org}','${branch}','${shift}','fiuu_vt','QUARANTINED',
    '${order}',2.50,'2026-12-27 03:59:51+00',true,null,'1234567890',null,null);`);
  const migration = readFileSync('supabase/migrations/20261227164116_fiuu_vt_import_evidence.sql', 'utf8');
  await db.exec(migration);
 });
 afterAll(() => db.close());

 const run = async (record: boolean, csv = input, profile = finance) => (await db.query<{ v: { reason: string; saved: boolean }[] }>(
  'SELECT import_pos_fiuu_vt_review_evidence($1,$2,$3,$4::jsonb,$5) v',
  [profile, 'FIUU_STATUS_UPLOAD', 'a'.repeat(64), JSON.stringify(parseFiuuVtImport(csv).rows), record],
 )).rows[0].v[0];
 it('previews without writes, stages once and leaves the original ledger untouched', async () => {
  const previous = (await db.query('SELECT * FROM pos_online_payments')).rows;
  expect(await run(false)).toMatchObject({ reason: 'REVIEW_ORIGINAL_SHIFT', saved: false });
  expect((await db.query('SELECT * FROM audit_logs')).rows).toHaveLength(0);
  expect(await run(true)).toMatchObject({ reason: 'REVIEW_ORIGINAL_SHIFT', saved: true });
  expect(await run(true)).toMatchObject({ saved: false });
  expect((await db.query('SELECT * FROM audit_logs')).rows).toHaveLength(1);
  expect((await db.query('SELECT * FROM pos_online_payments')).rows).toEqual(previous);
  expect((await db.query('SELECT * FROM pos_transactions')).rows).toHaveLength(0);
 });

 it('refuses mismatched branch, amount, reference, time and actors', async () => {
  expect(await run(true, input.replace('junus19', 'junus20'))).toMatchObject({ reason: 'BRANCH_MISMATCH', saved: false });
  expect(await run(true, input.replace(',250,', ',350,'))).toMatchObject({ reason: 'AMOUNT_MISMATCH', saved: false });
  expect(await run(true, input.replace('1234567890', '9999999999'))).toMatchObject({ reason: 'REFERENCE_CONFLICT', saved: false });
  expect(await run(true, input.replace('12:00:00', '15:00:00'))).toMatchObject({ reason: 'TIME_MISMATCH', saved: false });
  await expect(run(true, input, staff)).rejects.toThrow(/Finance/);
 });
});
