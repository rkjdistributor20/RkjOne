// Real sale processor, aggregate validator, numbering, daily summary, balance
// and FIFO triggers in disposable PostgreSQL. No network or production writes.
import{PGlite}from'@electric-sql/pglite';import{readFileSync}from'node:fs';import{randomUUID}from'node:crypto';import assert from'node:assert/strict';
import{buildPosCheckoutSerializationSql}from'../../scripts/build-pos-checkout-serialization-release.mjs';
export async function runCashCheckoutRealCoreSuite({serializeCheckout=false}={}){
 const db=new PGlite();const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');const q=async(s,a=[])=>(await db.query(s,a)).rows;
 function extract(source,name){const at=source.search(new RegExp('CREATE(?: OR REPLACE)? FUNCTION (?:public\\.)?'+name+'\\s*\\(','i'));assert(at>=0,name);const end=source.indexOf('$$;',at);assert(end>=0);return source.slice(at,end+3);}
 await db.exec(read('./fiuu_vt_count_attribution_fixture.sql'));
 await db.exec(`SET timezone='Asia/Kuala_Lumpur';CREATE SCHEMA auth;CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 CREATE FUNCTION public.has_branch_access(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
 ALTER TABLE branches ADD COLUMN status text DEFAULT 'ACTIVE';ALTER TABLE profiles ADD COLUMN branch_id uuid;
 ALTER TABLE products ADD COLUMN status text DEFAULT 'ACTIVE';
 ALTER TABLE pos_online_payments ADD COLUMN provider_sale_reported_at timestamptz;
 ALTER TABLE pos_online_payments ALTER COLUMN id SET DEFAULT gen_random_uuid();
 ALTER TABLE pos_transactions ALTER COLUMN payment_method TYPE payment_method USING payment_method::payment_method;
 ALTER TABLE pos_daily_summaries ADD COLUMN void_count integer DEFAULT 0,ADD COLUMN refund_count integer DEFAULT 0,ADD COLUMN updated_at timestamptz DEFAULT now();
 CREATE TABLE pos_devices(id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,enrollment_generation integer,status text,enrolled_at timestamptz,secret_hash text,asset_verified_at timestamptz,asset_verified_by uuid);
 CREATE TABLE profile_branch_access(profile_id uuid,branch_id uuid);
 CREATE TABLE pos_shift_staff_members(organization_id uuid,branch_id uuid,shift_id uuid,profile_id uuid,status text);`);
 const balance=read('../migrations/20261127220000_am_scoped_stock_posting_and_count_review.sql');
 await db.exec(extract(balance,'lock_stock_balance')+'\n'+extract(balance,'apply_stock_movement')+'\nCREATE TRIGGER stock_movement_apply_balance BEFORE INSERT ON stock_movements FOR EACH ROW EXECUTE FUNCTION apply_stock_movement();');
 const batch=read('../migrations/20260708090000_pos_batch_reject_stock_count.sql');
 await db.exec(extract(batch,'consume_stock_batches_targeted')+'\n'+extract(batch,'sync_stock_batch_on_movement')+'\nCREATE TRIGGER stock_movement_sync_batch AFTER INSERT ON stock_movements FOR EACH ROW EXECUTE FUNCTION sync_stock_batch_on_movement();');
 await db.exec(extract(read('../migrations/20260826223000_harden_fiuu_fulfillment_concurrency.sql'),'generate_pos_number'));
 await db.exec(read('../migrations/20261213091000_validate_aggregate_pos_inventory.sql'));
 await db.exec('DROP FUNCTION public.refresh_pos_daily_summary(uuid,uuid,date)');
 await db.exec(extract(read('../migrations/00010_functions_triggers.sql'),'refresh_pos_daily_summary'));
 await db.exec(extract(read('../migrations/20260804235500_fiuu_pos_dynamic_qr.sql'),'process_pos_sale_internal'));
 await db.exec("ALTER FUNCTION public.process_pos_sale_internal(uuid,uuid,uuid,jsonb,payment_method,numeric,numeric,numeric,text,text,text) SET timezone='Asia/Kuala_Lumpur';ALTER FUNCTION public.refresh_pos_daily_summary(uuid,uuid,date) SET timezone='Asia/Kuala_Lumpur';");
 await db.exec(read('../migrations/20261123120000_make_offline_pos_sync_idempotent.sql'));
 const registered=read('../migrations/20261127091200_limit_pos_open_and_cash_to_registered_devices.sql');
 await db.exec(extract(registered,'validate_pos_server_actor_device')+'\n'+extract(registered,'process_registered_pos_cash_sale'));
 await db.exec(`REVOKE ALL ON FUNCTION public.validate_pos_server_actor_device(uuid,uuid,integer,uuid) FROM PUBLIC,anon,authenticated,service_role;
 REVOKE ALL ON FUNCTION public.process_pos_sale(uuid,uuid,jsonb,payment_method,numeric,numeric,numeric,text,text,text),public.process_registered_pos_cash_sale(uuid,uuid,integer,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
 GRANT EXECUTE ON FUNCTION public.process_pos_sale(uuid,uuid,jsonb,payment_method,numeric,numeric,numeric,text,text,text),public.process_registered_pos_cash_sale(uuid,uuid,integer,uuid,uuid,jsonb) TO service_role;`);
 await db.exec(read('../migrations/20261214113000_bind_pos_cash_checkout_replays.sql'));
 await db.exec(extract(read('../migrations/20261126183000_separate_pos_qr_review_from_shift_close.sql'),'process_pos_manual_qr_sale'));
 if(serializeCheckout){
  await db.exec("ALTER TABLE organizations ADD COLUMN status text DEFAULT 'ACTIVE';ALTER TABLE pos_devices ADD COLUMN device_code text DEFAULT 'SYNTHETIC',ADD COLUMN serial_number text DEFAULT 'SYNTHETIC-SERIAL',ADD COLUMN imei text DEFAULT '000000000000000',ADD COLUMN metadata jsonb DEFAULT '{\"official_hardware_profile\":\"SAMSUNG_TAB_S10_LITE_5G_128\"}';");
  await db.exec(extract(read('../migrations/20261104130000_expand_fiuu_vt_registered_branches.sql'),'guard_fiuu_vt_payment_active_device'));
  await db.exec(extract(read('../migrations/20260808133000_guard_shift_close_pending_payments.sql'),'guard_pending_payment_open_shift'));
  await db.exec('CREATE TRIGGER guard_fiuu_vt_payment_active_device BEFORE INSERT OR UPDATE ON pos_online_payments FOR EACH ROW EXECUTE FUNCTION guard_fiuu_vt_payment_active_device();CREATE TRIGGER guard_pending_payment_open_shift BEFORE INSERT ON pos_online_payments FOR EACH ROW EXECUTE FUNCTION guard_pending_payment_open_shift();');
  await db.exec('CREATE DOMAIN user_role AS text;CREATE DOMAIN entity_status AS text;');
  await db.exec(extract(read('../migrations/20261123191000_harden_offline_pos_sync.sql'),'guard_offline_pos_transaction_insert'));
  await db.exec(read('../migrations/20261127090700_distinguish_atomic_manual_qr_from_offline_cash.sql').replaceAll('\r',''));
  await db.exec('CREATE TRIGGER guard_offline_pos_transaction_insert BEFORE INSERT ON pos_transactions FOR EACH ROW EXECUTE FUNCTION guard_offline_pos_transaction_insert();');
  // The release controller pins all 12 production catalog identities. Unrelated
  // existing triggers are no-op catalog fixtures here, never claimed as real
  // financial logic. Device/open-shift/offline guards above are actual sources.
  const reviewed=JSON.parse(read('../../scripts/pos-checkout-serialization-prerequisites.json'));
  for(const t of reviewed.triggers){if((await q('SELECT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass($1) AND tgname=$2) present',['public.'+t.table,t.name]))[0].present)continue;
   if(!(await q('SELECT to_regprocedure($1) f',['public.'+t.function]))[0].f)await db.exec(`CREATE FUNCTION public.${t.function} RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RETURN NEW;END;$$;`);
   await db.exec(`CREATE TRIGGER ${t.name} BEFORE UPDATE ON public.${t.table} FOR EACH ROW EXECUTE FUNCTION public.${t.function};`);
  }
  await db.exec('ALTER TABLE pos_online_payments ENABLE ROW LEVEL SECURITY;ALTER TABLE pos_transactions ENABLE ROW LEVEL SECURITY;ALTER TABLE pos_shifts ENABLE ROW LEVEL SECURITY;CREATE SCHEMA supabase_migrations;CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY,name text,statements text[]);');
  await q('INSERT INTO supabase_migrations.schema_migrations VALUES($1,$2,ARRAY[$3])',['20261214113000','bind_pos_cash_checkout_replays',read('../migrations/20261214113000_bind_pos_cash_checkout_replays.sql').replaceAll('\r','')]);
  const triggerPins=await q("SELECT t.tgrelid::regclass::text AS table,t.tgname AS name,t.tgenabled::text AS enabled,t.tgfoid::regprocedure::text AS function,md5(replace(pg_get_triggerdef(t.oid),chr(13),'')) AS \"definitionMd5\",md5(replace(pg_get_functiondef(t.tgfoid),chr(13),'')) AS \"functionMd5\" FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgrelid IN('pos_online_payments'::regclass,'pos_transactions'::regclass,'pos_shifts'::regclass) ORDER BY t.tgrelid::regclass::text,t.tgname");
  const prerequisites={...reviewed,triggers:triggerPins};const sourceText=read('../migrations/20261214114000_serialize_pos_checkout_payment_creation.sql');
  const rehearsal=buildPosCheckoutSerializationSql({target:'production',rehearse:true,sourceText,prerequisites});
  await db.exec(rehearsal.sql.replaceAll('\n','\r\n'));assert.equal((await q("SELECT to_regprocedure('public.guard_pos_checkout_payment_creation()') f"))[0].f,null);
  await db.exec('ALTER TABLE pos_online_payments DISABLE TRIGGER guard_pending_payment_open_shift');let drift;try{await db.exec(rehearsal.sql);}catch(e){drift=e;}await db.exec('ROLLBACK');assert.match(drift?.message||'',/baseline drift/);await db.exec('ALTER TABLE pos_online_payments ENABLE TRIGGER guard_pending_payment_open_shift');
  const release=buildPosCheckoutSerializationSql({target:'production',rehearse:false,sourceText,prerequisites});await db.exec(release.sql.replaceAll('\n','\r\n'));
  assert.equal((await q("SELECT statements[1]=$1 same FROM supabase_migrations.schema_migrations WHERE version='20261214114000'",[release.canonicalSource]))[0].same,true);
 }
 async function scenario(){const x=Object.fromEntries(['org','branch','actor','device','shift','product','location','bread','ingredient','breadBom','ingredientBom','batch'].map(k=>[k,randomUUID()]));
 await q('INSERT INTO organizations VALUES($1)',[x.org]);await q("INSERT INTO branches(id,organization_id,branch_code) VALUES($1,$2,'BR001')",[x.branch,x.org]);
 await q("INSERT INTO profiles(id,organization_id,status,role,branch_id) VALUES($1,$2,'ACTIVE','STAFF',$3)",[x.actor,x.org,x.branch]);
 await q("INSERT INTO pos_devices VALUES($1,$2,$3,1,'ACTIVE',now(),'fixture',now(),$4)",[x.device,x.org,x.branch,x.actor]);
 await q("INSERT INTO pos_shifts(id,organization_id,branch_id,status) VALUES($1,$2,$3,'OPEN')",[x.shift,x.org,x.branch]);
 await q("INSERT INTO pos_shift_staff_members VALUES($1,$2,$3,$4,'ACTIVE')",[x.org,x.branch,x.shift,x.actor]);
 await q("INSERT INTO inventory_locations VALUES($1,$2,$3,'BRANCH_KIOSK')",[x.location,x.org,x.branch]);
 await q("INSERT INTO products(id,organization_id,name,sku,price) VALUES($1,$2,'Synthetic menu','SYNTHETIC',5)",[x.product,x.org]);
 await q("INSERT INTO stock_items VALUES($1,$3,'Synthetic bread','Roti','PCS'),($2,$3,'Synthetic ingredient','Other','GRAM')",[x.bread,x.ingredient,x.org]);
 await q("INSERT INTO product_bom VALUES($1,$3,$4,$5,1,'PCS',true,now(),now()),($2,$3,$4,$6,1.5,'GRAM',true,now(),now())",[x.breadBom,x.ingredientBom,x.org,x.product,x.bread,x.ingredient]);
 await q("INSERT INTO inventory_balances(organization_id,location_id,stock_item_id,quantity,unit) VALUES($1,$2,$3,10,'PCS'),($1,$2,$4,20,'GRAM')",[x.org,x.location,x.bread,x.ingredient]);
 await q("INSERT INTO stock_batches(id,organization_id,location_id,stock_item_id,quantity_remaining,unit,production_date,expires_on,status) VALUES($1,$2,$3,$4,10,'PCS',CURRENT_DATE,CURRENT_DATE+3,'ACTIVE')",[x.batch,x.org,x.location,x.bread]);
 x.sale={branchId:x.branch,shiftId:x.shift,cart_session_id:'cart-1797246000000-realcore',payment_method:'CASH',cash_amount:10,qr_amount:0,items:[{product_id:x.product,quantity:2}]};return x;}
 const call=async x=>(await q('SELECT process_registered_pos_cash_checkout($1,$2,1,$3,$4,$5::jsonb) result',[x.actor,x.device,x.shift,x.branch,JSON.stringify(x.sale)]))[0].result;
 const names=[];
 await db.exec('BEGIN');try{
  const x=await scenario();const a=await call(x);const b=await call(x);assert.deepEqual(b,a);
  for(const[table,n]of[['pos_transactions',1],['pos_transaction_items',1],['pos_receipts',1],['pos_payments',1],['pos_stock_deductions',2],['stock_movements',2],['private_rkj.pos_cash_checkout_replays',1]])assert.equal((await q('SELECT count(*) n FROM '+table))[0].n,n,table);
  const movements=await q("SELECT stock_item_id,quantity,balance_before,balance_after FROM stock_movements WHERE reference_id=$1 ORDER BY stock_item_id",[a.transaction_id]);
  const bread=movements.find(m=>m.stock_item_id===x.bread),ingredient=movements.find(m=>m.stock_item_id===x.ingredient);
  assert.deepEqual([Number(bread.quantity),Number(bread.balance_before),Number(bread.balance_after)],[-2,10,8]);assert.deepEqual([Number(ingredient.quantity),Number(ingredient.balance_before),Number(ingredient.balance_after)],[-3,20,17]);
  assert.equal(Number((await q('SELECT quantity_remaining FROM stock_batches WHERE id=$1',[x.batch]))[0].quantity_remaining),8);
  const daily=(await q('SELECT total_sales,total_cash,total_qr,transaction_count FROM pos_daily_summaries'))[0];assert.deepEqual(Object.values(daily).map(Number),[10,10,0,1]);
  const shift=(await q('SELECT total_sales,total_cash,transaction_count FROM pos_shifts WHERE id=$1',[x.shift]))[0];assert.deepEqual(Object.values(shift).map(Number),[10,10,1]);
  names.push('real sale/aggregate validator/balance/FIFO: duplicate request yields one receipt, two exact BOM deductions and one daily/shift total');
  await q("UPDATE pos_shifts SET status='CLOSED' WHERE id=$1",[x.shift]);await q('UPDATE products SET price=99');await q('UPDATE inventory_balances SET quantity=0');
  assert.deepEqual(await call(x),a);assert.equal(Number((await q('SELECT unit_price FROM pos_transaction_items'))[0].unit_price),5);assert.equal((await q('SELECT count(*) n FROM stock_movements'))[0].n,2);
  names.push('real posted checkout replay survives closed shift, changed price and depleted current inventory');
 }finally{await db.exec('ROLLBACK');}
 await db.exec('BEGIN');try{
  const x=await scenario();await db.exec("CREATE FUNCTION private_rkj.reject_real_binding() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'real binding fault';END;$$;CREATE TRIGGER reject_real_binding BEFORE INSERT ON private_rkj.pos_cash_checkout_replays FOR EACH ROW EXECUTE FUNCTION private_rkj.reject_real_binding();SAVEPOINT call_guard");
  await assert.rejects(()=>call(x),/real binding fault/);await db.exec('ROLLBACK TO SAVEPOINT call_guard');
  for(const table of['pos_transactions','pos_transaction_items','pos_receipts','pos_payments','pos_stock_deductions','stock_movements','pos_daily_summaries','private_rkj.pos_cash_checkout_replays'])assert.equal((await q('SELECT count(*) n FROM '+table))[0].n,0,table);
  assert.equal(Number((await q('SELECT quantity FROM inventory_balances WHERE stock_item_id=$1',[x.bread]))[0].quantity),10);assert.equal(Number((await q('SELECT quantity FROM inventory_balances WHERE stock_item_id=$1',[x.ingredient]))[0].quantity),20);assert.equal(Number((await q('SELECT quantity_remaining FROM stock_batches WHERE id=$1',[x.batch]))[0].quantity_remaining),10);
  assert.equal(Number((await q('SELECT total_sales FROM pos_shifts WHERE id=$1',[x.shift]))[0].total_sales),0);
  names.push('binding fault rolls back real receipt, tenders, stock journal, balances, FIFO batch and daily/shift aggregates');
 }finally{await db.exec('ROLLBACK');}
 if(serializeCheckout){
  const vtPayload=(x,cart=x.sale.cart_session_id)=>({...x.sale,cart_session_id:cart,fiuu_device_id:x.device,fiuu_device_code:'SYNTHETIC',fiuu_enrollment_generation:1,fiuu_branch_code:'BR001'});
  const auto=async(x,cart=x.sale.cart_session_id,provider='fiuu_vt',scope={})=>q("INSERT INTO pos_online_payments(id,organization_id,branch_id,shift_id,provider,status,sale_payload,amount_rm,fiuu_vt_review_required) VALUES($1,$2,$3,$4,$5,'PENDING',$6::jsonb,10,false)",[randomUUID(),scope.org||x.org,scope.branch||x.branch,scope.shift||x.shift,provider,JSON.stringify(vtPayload(x,cart))]);
  const manual=async x=>(await q('SELECT process_pos_manual_qr_sale($1,$2,1,$3,$4,$5::jsonb) result',[x.actor,x.device,x.shift,x.branch,JSON.stringify({...x.sale,payment_method:'QR',cash_amount:0,qr_amount:10,offline_id:'manual-qr:'+x.shift+':'+x.sale.cart_session_id})]))[0].result;
  async function rejected(fn,pattern){await db.exec('SAVEPOINT expected_rejection');let e;try{await fn();}catch(error){e=error;}await db.exec('ROLLBACK TO SAVEPOINT expected_rejection;RELEASE SAVEPOINT expected_rejection');assert(e);assert.match(e.message,pattern);}
  async function test(name,fn,isolation='READ COMMITTED'){await db.exec('BEGIN ISOLATION LEVEL '+isolation);try{const x=await scenario();await fn(x);names.push(name);}finally{await db.exec('ROLLBACK');}}
  await test('CASH commits first: automatic QR INSERT cannot reuse its exact cart',async x=>{await call(x);await rejected(()=>auto(x),/jangan caj semula/);assert.equal((await q('SELECT count(*) n FROM pos_transactions'))[0].n,1);assert.equal((await q('SELECT count(*) n FROM pos_online_payments'))[0].n,0);});
  await test('automatic QR commits first: CASH cannot post its exact cart',async x=>{await auto(x);await rejected(()=>call(x),/bayaran QR asal/);assert.equal((await q('SELECT count(*) n FROM pos_transactions'))[0].n,0);});
  await test('automatic QR first: manual QR cannot post a second sale',async x=>{await auto(x);await rejected(()=>manual(x),/jangan caj semula/);assert.equal((await q('SELECT count(*) n FROM stock_movements'))[0].n,0);});
  await test('manual QR first: automatic QR blocked and original manual receipt replay preserved',async x=>{const first=await manual(x);await rejected(()=>auto(x),/jangan caj semula/);const retry=await manual(x);assert.deepEqual(retry.manual_payment_review,first.manual_payment_review);for(const k of Object.keys(first.result))assert.deepEqual(retry.result[k],first.result[k]);assert.equal((await q('SELECT count(*) n FROM pos_transactions'))[0].n,1);assert.equal((await q('SELECT count(*) n FROM stock_movements'))[0].n,2);});
  await test('different customer cart remains available despite prior automatic checkout',async x=>{await auto(x,'cart-1797246000001-another');await call(x);assert.equal((await q('SELECT count(*) n FROM pos_transactions'))[0].n,1);});
  await test('normalized UUID cart case cannot bypass committed CASH identity',async x=>{x.sale.cart_session_id=randomUUID();await call(x);await rejected(()=>auto(x,x.sale.cart_session_id.toUpperCase()),/jangan caj semula/);});
  await test('closed or mismatched organization/branch shift rejected before allocation',async x=>{await rejected(()=>auto(x,x.sale.cart_session_id,'fiuu_vt',{branch:randomUUID()}),/Syif/);await q("UPDATE pos_shifts SET status='CLOSED'");await rejected(()=>auto(x),/Syif/);});
  await test('unrelated provider and cart-less automatic records remain outside the checkout guard',async x=>{await auto(x,x.sale.cart_session_id,'agent_gateway');const payload=vtPayload(x);delete payload.cart_session_id;await q("INSERT INTO pos_online_payments(id,organization_id,branch_id,shift_id,provider,status,sale_payload) VALUES($1,$2,$3,$4,'fiuu_vt','PENDING',$5::jsonb)",[randomUUID(),x.org,x.branch,x.shift,JSON.stringify(payload)]);assert.equal((await q('SELECT count(*) n FROM pos_online_payments'))[0].n,2);});
  await test('terminal confirmed-no-charge original does not block a replacement tender',async x=>{await q("INSERT INTO pos_online_payments(id,organization_id,branch_id,shift_id,provider,status,sale_payload,fiuu_vt_review_required) VALUES($1,$2,$3,$4,'fiuu_vt','CANCELLED',$5::jsonb,false)",[randomUUID(),x.org,x.branch,x.shift,JSON.stringify(vtPayload(x))]);await call(x);});
  await test('same cart distinct QR key is rejected before a second provider attempt',async x=>{await auto(x);await rejected(()=>auto(x),/jangan caj semula/);assert.equal((await q('SELECT count(*) n FROM pos_online_payments'))[0].n,1);});
  await test('actual trigger catalog and executed automatic insert hold the shared shift relation lock',async x=>{
   await auto(x);const triggers=await q("SELECT t.tgname,t.tgtype,t.tgrelid::regclass::text target FROM pg_trigger t WHERE t.tgfoid='public.guard_pos_checkout_payment_creation()'::regprocedure ORDER BY t.tgname");assert.equal(triggers.length,2);assert(triggers.every(t=>t.tgtype===7));
   const lock=await q("SELECT count(*) n FROM pg_locks WHERE relation='public.pos_shifts'::regclass AND pid=pg_backend_pid() AND mode='RowShareLock' AND granted");assert(Number(lock[0].n)>0);
   const first=(await q("SELECT tgname FROM pg_trigger WHERE tgrelid='public.pos_online_payments'::regclass AND NOT tgisinternal AND (tgtype & 2)=2 AND (tgtype & 4)=4 ORDER BY tgname LIMIT 1"))[0];assert.equal(first.tgname,'a_pos_online_checkout_creation_guard');
   const definition=(await q("SELECT pg_get_functiondef('public.guard_pos_checkout_payment_creation()'::regprocedure) d"))[0].d;assert(definition.indexOf('FOR UPDATE')<definition.indexOf('IF EXISTS(SELECT 1 FROM public.pos_transactions'));
  });
  for(const isolation of['REPEATABLE READ','SERIALIZABLE'])await test('fresh automatic and CASH inserts fail closed at '+isolation,async x=>{await rejected(()=>auto(x),/READ COMMITTED/);await rejected(()=>call(x),/READ COMMITTED/);assert.equal((await q('SELECT count(*) n FROM pos_transactions'))[0].n,0);},isolation);
  // A committed original can still be read/replayed under another isolation:
  // this path does not INSERT and cannot charge or deduct stock again.
  await db.exec('BEGIN');const x=await scenario();const first=await call(x);await db.exec('COMMIT;BEGIN ISOLATION LEVEL REPEATABLE READ');assert.deepEqual(await call(x),first);await db.exec('ROLLBACK');names.push('exact committed CASH receipt replay remains allowed under repeatable read');
 }
 await db.close();return{result:'PASS',checks:names.length,names,native_two_session_race_executed:false,financial_writes_to_live_database:0};
}
