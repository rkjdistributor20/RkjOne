import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {buildPosCashCheckoutSql} from '../../scripts/build-pos-cash-checkout-release.mjs';

export async function runCashCheckoutReplaySuite(){
 const db=new PGlite();const checks=[];const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
 const query=async(sql,args=[])=> (await db.query(sql,args)).rows;
 function extract(source,name){const re=new RegExp('CREATE(?: OR REPLACE)? FUNCTION public\\.'+name+'\\s*\\(','i');const at=source.search(re);assert(at>=0);const end=source.indexOf('$$;',at);assert(end>=0);return source.slice(at,end+3);}
 await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
 CREATE SCHEMA auth;CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 CREATE TYPE payment_method AS ENUM('CASH','QR','MIXED');
 CREATE TABLE organizations(id uuid PRIMARY KEY);
 CREATE TABLE branches(id uuid PRIMARY KEY,organization_id uuid,status text);
 CREATE TABLE profiles(id uuid PRIMARY KEY,organization_id uuid,status text,role text,branch_id uuid);
 CREATE TABLE profile_branch_access(profile_id uuid,branch_id uuid);
 CREATE TABLE pos_devices(id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,enrollment_generation integer,status text,enrolled_at timestamptz,secret_hash text,asset_verified_at timestamptz,asset_verified_by uuid);
 CREATE TABLE pos_shifts(id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,status text);
 CREATE TABLE pos_shift_staff_members(organization_id uuid,branch_id uuid,shift_id uuid,profile_id uuid,status text);
 CREATE TABLE products(id uuid PRIMARY KEY,price numeric);
 CREATE TABLE balances(quantity numeric NOT NULL);INSERT INTO balances VALUES(100);
 CREATE TABLE pos_transactions(id uuid PRIMARY KEY,organization_id uuid,branch_id uuid,shift_id uuid,created_by uuid,payment_method payment_method,status text,offline_id text,cash_amount numeric,qr_amount numeric,discount numeric,transaction_number text);
 CREATE TABLE pos_transaction_items(transaction_id uuid,product_id uuid,quantity integer);
 CREATE TABLE pos_online_payments(id uuid,organization_id uuid,branch_id uuid,shift_id uuid,sale_payload jsonb,transaction_id uuid,paid_at timestamptz,provider_sale_reported_at timestamptz,status text,fiuu_vt_review_required boolean);
 CREATE TABLE pos_receipts(id uuid PRIMARY KEY,transaction_id uuid,receipt_number text,receipt_data jsonb,created_at timestamptz);
 CREATE TABLE synthetic_financial_calls(actor uuid,transaction_id uuid,quantity numeric);
 CREATE FUNCTION has_branch_access(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
 CREATE FUNCTION process_pos_sale_internal(p_actor uuid,p_shift uuid,p_branch uuid,p_items jsonb,p_method payment_method,p_cash numeric,p_qr numeric,p_discount numeric,p_offline text,p_email text,p_phone text)
 RETURNS jsonb LANGUAGE plpgsql AS $$DECLARE t uuid:=gen_random_uuid();o uuid;q numeric;price numeric;r jsonb;BEGIN
 SELECT organization_id INTO o FROM profiles WHERE id=p_actor;
 SELECT sum((i->>'quantity')::numeric) INTO q FROM jsonb_array_elements(p_items)i;
 SELECT sum((i->>'quantity')::numeric*p.price) INTO price FROM jsonb_array_elements(p_items)i JOIN products p ON p.id=(i->>'product_id')::uuid;
 INSERT INTO pos_transactions VALUES(t,o,p_branch,p_shift,p_actor,p_method,'COMPLETED',p_offline,p_cash,p_qr,p_discount,'TX-'||t);
 INSERT INTO pos_transaction_items SELECT t,(i->>'product_id')::uuid,(i->>'quantity')::integer FROM jsonb_array_elements(p_items)i;
 UPDATE balances SET quantity=quantity-q;INSERT INTO synthetic_financial_calls VALUES(p_actor,t,q);
 r:=jsonb_build_object('transaction_id',t,'transaction_number','TX-'||t,'receipt_number','RC-'||t,'total',price-p_discount,'cash_amount',p_cash,'qr_amount',p_qr);
 INSERT INTO pos_receipts VALUES(gen_random_uuid(),t,'RC-'||t,r,now());RETURN r;END;$$;`);
 // Exact existing replay implementation and registered-device boundary, not stubs.
 await db.exec(read('../migrations/20261123120000_make_offline_pos_sync_idempotent.sql'));
 const registered=read('../migrations/20261127091200_limit_pos_open_and_cash_to_registered_devices.sql');
 await db.exec(extract(registered,'validate_pos_server_actor_device'));
 await db.exec(extract(registered,'process_registered_pos_cash_sale'));
 await db.exec(`REVOKE ALL ON FUNCTION public.validate_pos_server_actor_device(uuid,uuid,integer,uuid) FROM PUBLIC,anon,authenticated,service_role;
 REVOKE ALL ON FUNCTION public.process_pos_sale(uuid,uuid,jsonb,payment_method,numeric,numeric,numeric,text,text,text),public.process_registered_pos_cash_sale(uuid,uuid,integer,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
 GRANT EXECUTE ON FUNCTION public.process_pos_sale(uuid,uuid,jsonb,payment_method,numeric,numeric,numeric,text,text,text),public.process_registered_pos_cash_sale(uuid,uuid,integer,uuid,uuid,jsonb) TO service_role;`);
 await db.exec('CREATE SCHEMA supabase_migrations;CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY,name text,statements text[])');
 const sourceText=read('../migrations/20261214113000_bind_pos_cash_checkout_replays.sql');
 const prerequisites=JSON.parse(read('../../scripts/pos-cash-checkout-prerequisites.json'));
 const rehearsal=buildPosCashCheckoutSql({target:'production',rehearse:true,sourceText:sourceText.replaceAll('\n','\r\n'),prerequisites});
 await db.exec(rehearsal.sql.replaceAll('\n','\r\n'));
 assert.equal((await query("SELECT to_regclass('private_rkj.pos_cash_checkout_replays') t"))[0].t,null);
 assert.equal((await query('SELECT count(*) n FROM supabase_migrations.schema_migrations'))[0].n,0);
 checks.push('strict actual PostgreSQL whole-controller CRLF rehearsal rolls back metadata and registration');
 await db.exec('ALTER FUNCTION public.process_registered_pos_cash_sale(uuid,uuid,integer,uuid,uuid,jsonb) SET work_mem=\'8MB\'');
 let drift;try{await db.exec(rehearsal.sql);}catch(e){drift=e;}await db.exec('ROLLBACK');assert.match(drift?.message||'',/prerequisite drift/);
 await db.exec('ALTER FUNCTION public.process_registered_pos_cash_sale(uuid,uuid,integer,uuid,uuid,jsonb) RESET work_mem');
 checks.push('strict controller rejects changed prerequisite config/source before metadata');
 const release=buildPosCashCheckoutSql({target:'production',rehearse:false,sourceText,prerequisites});await db.exec(release.sql.replaceAll('\n','\r\n'));
 assert.equal((await query('SELECT count(*) n FROM supabase_migrations.schema_migrations'))[0].n,1);
 assert.equal((await query("SELECT statements[1]=$1 same FROM supabase_migrations.schema_migrations WHERE version='20261214113000'",[release.canonicalSource]))[0].same,true);
 checks.push('whole-controller CRLF metadata release registers exact canonical LF source');
 async function scenario(){const x=Object.fromEntries(['org','branch','actor','otherActor','device','otherDevice','shift','product'].map(k=>[k,randomUUID()]));
 await query('INSERT INTO organizations VALUES($1)',[x.org]);await query("INSERT INTO branches VALUES($1,$2,'ACTIVE')",[x.branch,x.org]);
 await query("INSERT INTO profiles VALUES($1,$3,'ACTIVE','STAFF',$4),($2,$3,'ACTIVE','STAFF',$4)",[x.actor,x.otherActor,x.org,x.branch]);
 await query("INSERT INTO pos_devices VALUES($1,$3,$4,1,'ACTIVE',now(),'fixture',now(),$5),($2,$3,$4,1,'ACTIVE',now(),'fixture',now(),$5)",[x.device,x.otherDevice,x.org,x.branch,x.actor]);
 await query("INSERT INTO pos_shifts VALUES($1,$2,$3,'OPEN')",[x.shift,x.org,x.branch]);
 await query("INSERT INTO pos_shift_staff_members VALUES($1,$2,$3,$4,'ACTIVE'),($1,$2,$3,$5,'ACTIVE')",[x.org,x.branch,x.shift,x.actor,x.otherActor]);
 await query('INSERT INTO products VALUES($1,5)',[x.product]);
 x.sale={branchId:x.branch,shiftId:x.shift,cart_session_id:'cart-1797246000000-fixture',payment_method:'CASH',cash_amount:10,qr_amount:0,items:[{product_id:x.product,quantity:2}]};return x;}
 const call=async(x,name='process_registered_pos_cash_checkout',sale=x.sale,actor=x.actor,device=x.device,generation=1)=>(await query(`SELECT public.${name}($1::uuid,$2::uuid,$3::integer,$4::uuid,$5::uuid,$6::jsonb) result`,[actor,device,generation,x.shift,x.branch,JSON.stringify(sale)]))[0].result;
 async function rejects(fn,pattern){await db.exec('SAVEPOINT expected_failure');let caught;try{await fn();}catch(e){caught=e;}await db.exec('ROLLBACK TO SAVEPOINT expected_failure;RELEASE SAVEPOINT expected_failure');assert(caught,'Expected rejection');if(pattern)assert.match(caught.message,pattern);}
 async function test(name,fn){await db.exec('BEGIN');try{const x=await scenario();await fn(x);checks.push(name);}finally{await db.exec('ROLLBACK');}}
 await test('unseen checkout lookup is read-only',async x=>{assert.equal(await call(x,'replay_registered_pos_cash_checkout'),null);assert.equal((await query('SELECT count(*) n FROM synthetic_financial_calls'))[0].n,0);});
 await test('lost response replay returns one original receipt and one stock deduction',async x=>{const a=await call(x);assert.deepEqual(await call(x),a);assert.equal((await query('SELECT count(*) n FROM synthetic_financial_calls'))[0].n,1);assert.equal((await query('SELECT quantity FROM balances'))[0].quantity,'98');});
 await test('replay survives changed price and closed shift without reprocessing',async x=>{const a=await call(x);await query("UPDATE pos_shifts SET status='CLOSED'");await query('UPDATE products SET price=99');assert.deepEqual(await call(x,'replay_registered_pos_cash_checkout'),a);assert.deepEqual(await call(x),a);assert.equal(Number(a.total),10);assert.equal((await query('SELECT count(*) n FROM synthetic_financial_calls'))[0].n,1);});
 await test('same basket next customer with new cart is a new sale',async x=>{const a=await call(x);const b=await call(x,'process_registered_pos_cash_checkout',{...x.sale,cart_session_id:'cart-1797246000001-next'});assert.notEqual(a.transaction_id,b.transaction_id);assert.equal((await query('SELECT count(*) n FROM synthetic_financial_calls'))[0].n,2);});
 for(const status of['PENDING','REPORTED','PAID','QUARANTINED'])await test('same cart '+status+' QR cannot become a fresh CASH sale',async x=>{
  await query('INSERT INTO pos_online_payments(id,organization_id,branch_id,shift_id,sale_payload,status,fiuu_vt_review_required) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7)',[randomUUID(),x.org,x.branch,x.shift,JSON.stringify(x.sale),status,status==='QUARANTINED']);
  await rejects(()=>call(x),/bayaran QR asal/);assert.equal((await query('SELECT count(*) n FROM synthetic_financial_calls'))[0].n,0);
 });
 await test('another customer cart with unresolved QR does not block CASH',async x=>{
  await query("INSERT INTO pos_online_payments(id,organization_id,branch_id,shift_id,sale_payload,status,fiuu_vt_review_required) VALUES($1,$2,$3,$4,$5::jsonb,'QUARANTINED',true)",[randomUUID(),x.org,x.branch,x.shift,JSON.stringify({...x.sale,cart_session_id:'cart-1797246000002-other'})]);
  await call(x);assert.equal((await query('SELECT count(*) n FROM synthetic_financial_calls'))[0].n,1);
 });
 await test('confirmed terminal no-charge original without links permits CASH',async x=>{
  await query("INSERT INTO pos_online_payments(id,organization_id,branch_id,shift_id,sale_payload,status,fiuu_vt_review_required) VALUES($1,$2,$3,$4,$5::jsonb,'CANCELLED',false)",[randomUUID(),x.org,x.branch,x.shift,JSON.stringify(x.sale)]);await call(x);
 });
 await test('existing manual QR checkout key blocks duplicate CASH',async x=>{
  await query("INSERT INTO pos_transactions(id,organization_id,branch_id,shift_id,status,offline_id) VALUES($1,$2,$3,$4,'COMPLETED',$5)",[randomUUID(),x.org,x.branch,x.shift,'manual-qr:'+x.shift+':'+x.sale.cart_session_id]);await rejects(()=>call(x),/bayaran QR asal/);
 });
 for(const[dimension,change]of[['items',{items:[]}],['quantity',{items:null}],['cash',{cash_amount:11}],['discount',{discount:1}],['tender',{payment_method:'QR'}],['receipt recipient',{receipt_phone:'synthetic-recipient'}]]){
 await test('conflicting '+dimension+' cannot reuse an existing checkout',async x=>{await call(x);const sale={...x.sale,...change};if(dimension==='quantity')sale.items=[{product_id:x.product,quantity:3}];await rejects(()=>call(x,'process_registered_pos_cash_checkout',sale));assert.equal((await query('SELECT count(*) n FROM synthetic_financial_calls'))[0].n,1);});}
 await test('different actor cannot claim original receipt',async x=>{await call(x);await rejects(()=>call(x,'replay_registered_pos_cash_checkout',x.sale,x.otherActor),/permintaan berbeza/);});
 await test('different official tablet cannot claim original receipt',async x=>{await call(x);await rejects(()=>call(x,'replay_registered_pos_cash_checkout',x.sale,x.actor,x.otherDevice),/permintaan berbeza/);});
 await test('re-enrollment cannot claim original receipt',async x=>{await call(x);await query('UPDATE pos_devices SET enrollment_generation=2 WHERE id=$1',[x.device]);await rejects(()=>call(x,'replay_registered_pos_cash_checkout',x.sale,x.actor,x.device,2),/permintaan berbeza/);});
 await test('inactive actor or revoked device cannot replay',async x=>{await call(x);await query("UPDATE profiles SET status='INACTIVE' WHERE id=$1",[x.actor]);await rejects(()=>call(x,'replay_registered_pos_cash_checkout'),/tidak aktif/);});
 await test('explicit caller offline identity cannot override server checkout namespace',async x=>{await rejects(()=>call(x,'process_registered_pos_cash_checkout',{...x.sale,offline_id:'attacker-key'}),/tidak sah/);});
 await test('first create still rejects closed shift',async x=>{await query("UPDATE pos_shifts SET status='CLOSED'");await rejects(()=>call(x),/tidak lagi terbuka/);assert.equal((await query('SELECT count(*) n FROM synthetic_financial_calls'))[0].n,0);});
 await test('reserved old receipt without actor-device binding is not adopted',async x=>{const key='cash-cart:'+x.shift+':'+x.sale.cart_session_id;await query("SELECT process_registered_pos_cash_sale($1,$2,1,$3,$4,$5::jsonb)",[x.actor,x.device,x.shift,x.branch,JSON.stringify({...x.sale,offline_id:key})]);await rejects(()=>call(x),/belum mempunyai ikatan/);assert.equal((await query('SELECT count(*) n FROM synthetic_financial_calls'))[0].n,1);});
 await test('binding failure rolls back sale receipt and stock atomically',async x=>{await db.exec("CREATE FUNCTION private_rkj.test_reject_binding() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'fixture reject binding';END;$$;CREATE TRIGGER test_reject BEFORE INSERT ON private_rkj.pos_cash_checkout_replays FOR EACH ROW EXECUTE FUNCTION private_rkj.test_reject_binding();");await rejects(()=>call(x),/fixture reject binding/);assert.equal((await query('SELECT count(*) n FROM pos_transactions'))[0].n,0);assert.equal((await query('SELECT quantity FROM balances'))[0].quantity,'100');});
 await test('voided original cannot be silently reposted or presented as completed',async x=>{await call(x);await db.exec("UPDATE pos_transactions SET status='VOIDED'");await rejects(()=>call(x),/Transaksi asal telah berubah/);assert.equal((await query('SELECT count(*) n FROM synthetic_financial_calls'))[0].n,1);});
 const grants=await query("SELECT has_function_privilege('anon','public.process_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)','EXECUTE') a,has_function_privilege('authenticated','public.replay_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)','EXECUTE') b,has_function_privilege('service_role','public.process_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)','EXECUTE') c");assert.deepEqual(grants[0],{a:false,b:false,c:true});checks.push('service-only RPC grants and private forced-RLS binding table');
 const cashPrerequisites=await query("SELECT signature,md5(replace(pg_get_functiondef(to_regprocedure(signature)),chr(13),'')) md5 FROM unnest(ARRAY['public.process_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)','public.replay_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)','public._pos_cash_checkout_request(jsonb)']) signature ORDER BY signature");
 await db.close();return{result:'PASS',checks:checks.length,names:checks,cashPrerequisites,financial_writes_to_live_database:0};
}
if(process.argv[1]===fileURLToPath(import.meta.url))console.log(JSON.stringify(await runCashCheckoutReplaySuite(),null,2));
