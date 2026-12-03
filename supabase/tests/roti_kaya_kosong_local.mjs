// Disposable PostgreSQL only. No provider, production connection, or real payment.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { PGlite } = createRequire(import.meta.url)(process.env.RKJ_TEST_PGLITE_MODULE || '@electric-sql/pglite');
const sql = (name) => readFileSync(new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
function fn(migration, name) {
  const definition = sql(migration).match(new RegExp(`CREATE OR REPLACE FUNCTION (?:public\\.)?${name}\\([\\s\\S]+?\\n\\$\\$;`, 'i'));
  assert.ok(definition, name);
  return definition[0];
}

const catalog = sql('20261203133000_add_roti_kaya_kosong_pelbagai');
const db = new PGlite();
try {
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  `);
  for (const migration of ['00001_extensions_enums', '00002_core_organization', '00003_master_data', '00004_inventory', '00005_pos']) {
    await db.exec(sql(migration).replace(/^CREATE EXTENSION IF NOT EXISTS .*;$/gm, ''));
  }
  await db.exec(`
    CREATE FUNCTION public.has_branch_access(p_branch uuid) RETURNS boolean LANGUAGE sql STABLE AS
      $$ SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND branch_id=p_branch AND status='ACTIVE') $$;
    ${fn('00012_pos_rpc', 'generate_pos_number')}
    ${fn('00010_functions_triggers', 'refresh_pos_daily_summary')}
    ${fn('00010_functions_triggers', 'apply_stock_movement')}
    CREATE TRIGGER stock_movement_apply_balance BEFORE INSERT ON public.stock_movements
      FOR EACH ROW EXECUTE FUNCTION public.apply_stock_movement();
    ${fn('00023_pos_stock_validation', 'validate_pos_sale_stock')}
    ${fn('20260804235500_fiuu_pos_dynamic_qr', 'process_pos_sale_internal')}
    ${sql('20261123120000_make_offline_pos_sync_idempotent')}
  `);

  const org = '10000000-0000-4000-8000-000000000001';
  const outside = '10000000-0000-4000-8000-000000000002';
  const region = '20000000-0000-4000-8000-000000000001';
  const branch = '30000000-0000-4000-8000-000000000001';
  const actor = '40000000-0000-4000-8000-000000000001';
  const shift = '50000000-0000-4000-8000-000000000001';
  const kiosk = '60000000-0000-4000-8000-000000000001';
  await db.exec(`
    SET TIME ZONE 'Asia/Kuala_Lumpur';
    INSERT INTO organizations (id,code,name) VALUES ('${org}','RKJ','Fixture'),('${outside}','OTHER','Other firm');
    INSERT INTO regions (id,organization_id,code,name) VALUES ('${region}','${org}','UTARA','Fixture');
    INSERT INTO branches (id,organization_id,region_id,branch_code,branch_name)
      VALUES ('${branch}','${org}','${region}','TEST','Fixture');
    INSERT INTO auth.users VALUES ('${actor}');
    INSERT INTO profiles (id,organization_id,branch_id,full_name) VALUES ('${actor}','${org}','${branch}','Fixture Staff');
    SELECT set_config('request.jwt.claim.sub','${actor}',false);
    INSERT INTO pos_shifts (id,organization_id,branch_id,opened_by,shift_number)
      VALUES ('${shift}','${org}','${branch}','${actor}','FIXTURE-SHIFT');
    INSERT INTO inventory_locations (id,organization_id,branch_id,location_type,name)
      VALUES ('${kiosk}','${org}','${branch}','BRANCH_KIOSK','Fixture shop');
    INSERT INTO stock_items (organization_id,item_code,name,base_unit,pack_unit,pack_quantity)
      VALUES
        ('${org}','ST-PLANTA','Roti Kaya','PCS','BAG',19),
        ('${org}','ST-PLASTIC-S','Plastic S','PCS','BAG',100),
        ('${org}','ST-PLASTIC-M','Plastic M','PCS','BAG',100);
    INSERT INTO products (organization_id,sku,name,category,price,sort_order)
      VALUES ('${org}','PLG-KBS-1','Existing Butter','Pelbagai',2.5,51),
             ('${outside}','PLG-RKK-1','Unrelated','Other',7.5,17);
    INSERT INTO inventory_balances (organization_id,location_id,stock_item_id,quantity,unit)
      SELECT '${org}','${kiosk}',id,100,'PCS' FROM stock_items WHERE organization_id='${org}';
  `);

  const products = async () => (await db.query(
    "SELECT id,sku,price::float8 AS price FROM products WHERE organization_id=$1 AND sku LIKE 'PLG-RKK-%' ORDER BY sku", [org],
  )).rows;
  await db.exec(catalog);
  assert.deepEqual((await products()).map((row) => [row.sku,row.price]), [['PLG-RKK-1',2], ['PLG-RKK-3',5]]);
  await db.query("UPDATE stock_items SET pack_quantity=20 WHERE organization_id=$1 AND item_code='ST-PLANTA'", [org]);
  await db.exec(catalog);
  const variants = await products();
  assert.deepEqual(variants.map((row) => [row.sku,row.price]), [['PLG-RKK-1',2], ['PLG-RKK-3',5], ['PLG-RKK-BAG',35]]);
  await db.exec(catalog);
  assert.deepEqual(await products(), variants, 'Catalog retry must not duplicate products');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM stock_movements')).rows[0].n, 0);
  assert.deepEqual((await db.query(
    'SELECT name,price::float8 AS price,sort_order FROM products WHERE name IN ($1,$2) ORDER BY name', ['Existing Butter', 'Unrelated'],
  )).rows, [{ name: 'Existing Butter', price: 2.5, sort_order: 51 }, { name: 'Unrelated', price: 7.5, sort_order: 17 }]);

  const commitFixtureSale = async (id, product, quantity, cash) => (await db.query(
    "SELECT process_pos_sale($1::uuid,$2::uuid,$3::jsonb,'CASH',$4::numeric,0,0,$5) AS sale",
    [shift,branch,JSON.stringify([{ product_id: product.id, quantity }]),cash,id],
  )).rows[0].sale;
  for (const [i, quantity, expected, expectedTotal] of [
    [0,1,[['ST-PLANTA',1],['ST-PLASTIC-S',1]],2],
    [1,2,[['ST-PLANTA',6],['ST-PLASTIC-M',2]],10],
    [2,1,[['ST-PLANTA',20]],35],
  ]) {
    const id = `kosong-fixture-${i}`;
    const sale = await commitFixtureSale(id, variants[i], quantity, expectedTotal);
    const replay = await commitFixtureSale(id, variants[i], quantity, expectedTotal);
    assert.equal(replay.transaction_id, sale.transaction_id);
    assert.equal(replay.receipt_number, sale.receipt_number);
    assert.equal(Number(sale.total), expectedTotal);
    assert.equal(sale.items[0].sku, variants[i].sku);
    assert.match(sale.items[0].name, /Roti Kaya \(Kosong\)/);
    const { rows } = await db.query(`
      SELECT s.item_code, d.quantity::float8 AS quantity
      FROM pos_stock_deductions d JOIN stock_items s ON s.id=d.stock_item_id
      WHERE d.transaction_id=$1 AND d.location_id=$2 AND d.unit='PCS' ORDER BY s.item_code
    `, [sale.transaction_id,kiosk]);
    assert.deepEqual(rows.map((row) => [row.item_code,row.quantity]), expected);
  }
  assert.deepEqual((await db.query(`
    SELECT s.item_code,b.quantity::float8 AS quantity
    FROM inventory_balances b JOIN stock_items s ON s.id=b.stock_item_id
    WHERE b.location_id=$1 ORDER BY s.item_code
  `, [kiosk])).rows.map((row) => [row.item_code,row.quantity]), [
    ['ST-PLANTA',73],['ST-PLASTIC-M',98],['ST-PLASTIC-S',99],
  ]);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM pos_transactions')).rows[0].n, 3);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM pos_receipts')).rows[0].n, 3);
  // Each variant would fit individually, but the shared bread for the cart does not.
  await assert.rejects(db.query(
    "SELECT process_pos_sale($1::uuid,$2::uuid,$3::jsonb,'CASH',155,0,0,'kosong-mixed-insufficient')",
    [shift,branch,JSON.stringify([
      { product_id: variants[2].id, quantity: 3 }, // 60 pieces
      { product_id: variants[1].id, quantity: 10 }, // 30 pieces; only 73 left
    ])],
  ), /Stok tidak mencukupi: Roti Kaya/);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM pos_transactions')).rows[0].n, 3);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM stock_movements')).rows[0].n, 5);
  console.log('Roti Kaya Kosong: bag gate, catalog isolation, receipt, exact deductions, mixed-cart stock guard and replay passed (local PostgreSQL)');
} catch (error) {
  console.error(error.message, error.code ?? '', error.where ?? '', error.detail ?? '');
  if (error.position && error.query) {
    const at = Number(error.position) - 1;
    console.error(error.query.slice(Math.max(0, at - 70), at + 70));
  }
  process.exitCode = 1;
} finally {
  await db.close();
}
