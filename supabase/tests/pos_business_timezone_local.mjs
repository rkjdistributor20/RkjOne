// Actual void/refund/aggregator and ledger-trigger PostgreSQL regression suite.
import{readFileSync}from'node:fs';import{randomUUID}from'node:crypto';import assert from'node:assert/strict';import{PGlite}from'@electric-sql/pglite';
import{fileURLToPath}from'node:url';import{resolve as resolvePath}from'node:path';
import{buildPosBusinessTimezoneSql}from'../../scripts/build-pos-business-timezone-release.mjs';
export async function runPosBusinessTimezoneSuite(){
const db=new PGlite(),read=p=>readFileSync(new URL('../../'+p,import.meta.url),'utf8');
const checks=[];
function extract(source,name){const start=source.search(new RegExp('CREATE(?: OR REPLACE)? FUNCTION (?:public\\.)?'+name+'\\s*\\(','i'));return source.slice(start,source.indexOf('$$;',start)+3);}
const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
try{
 await db.exec(read('supabase/tests/fiuu_vt_count_attribution_fixture.sql'));
 await db.exec("CREATE TYPE public.user_role AS ENUM('SUPER_ADMIN','ADMIN','OPERATION_MANAGER','AREA_MANAGER','FINANCE','STAFF');ALTER TABLE profiles ALTER COLUMN role TYPE public.user_role USING role::public.user_role;ALTER TABLE profiles ADD COLUMN region_id uuid;ALTER TABLE branches ADD COLUMN region_id uuid;ALTER TABLE pos_transactions ADD COLUMN void_reason text,ADD COLUMN voided_by uuid,ADD COLUMN voided_at timestamptz,ADD COLUMN refund_reason text,ADD COLUMN refunded_by uuid,ADD COLUMN refunded_at timestamptz,ADD COLUMN updated_at timestamptz;ALTER TABLE pos_daily_summaries ADD COLUMN void_count bigint DEFAULT0,ADD COLUMN refund_count bigint DEFAULT0,ADD COLUMN updated_at timestamptz;".replaceAll('DEFAULT0','DEFAULT 0'));
 await db.exec('DROP FUNCTION public.refresh_pos_daily_summary(uuid,uuid,date);');
 await db.exec(extract(read('supabase/migrations/00010_functions_triggers.sql'),'refresh_pos_daily_summary'));
 await db.exec('ALTER FUNCTION refresh_pos_daily_summary(uuid,uuid,date)SET search_path=public,pg_temp;');
 const source=read('supabase/migrations/20260808134000_guard_pos_void_refund_rpc_access.sql');await db.exec(extract(source,'void_pos_transaction_internal')+'\n'+extract(source,'refund_pos_transaction_internal'));
 const inv=read('supabase/migrations/20261127220000_am_scoped_stock_posting_and_count_review.sql');await db.exec(extract(inv,'lock_stock_balance')+'\n'+extract(inv,'apply_stock_movement')+'\nCREATE TRIGGER apply_balance BEFORE INSERT ON stock_movements FOR EACH ROW EXECUTE FUNCTION apply_stock_movement();');
 await db.exec('REVOKE ALL ON FUNCTION void_pos_transaction_internal(uuid,text,uuid),refund_pos_transaction_internal(uuid,text,uuid)FROM PUBLIC,anon,authenticated;GRANT EXECUTE ON FUNCTION void_pos_transaction_internal(uuid,text,uuid),refund_pos_transaction_internal(uuid,text,uuid)TO service_role;');
 const migration=read('supabase/migrations/20261214103000_set_pos_reversal_summary_business_timezone.sql');
 const routines=['void_pos_transaction_internal(uuid,text,uuid)','refund_pos_transaction_internal(uuid,text,uuid)','refresh_pos_daily_summary(uuid,uuid,date)'];
 const catalog=async()=>q("SELECT n.routine,md5(replace(pg_get_functiondef(p.oid),chr(13),''))AS md5,pg_get_userbyid(p.proowner)AS owner,p.proconfig AS config,p.proacl::text AS acl,to_jsonb(p)-'proconfig' AS identity FROM unnest($1::text[])n(routine)JOIN pg_proc p ON p.oid=('public.'||n.routine)::regprocedure ORDER BY n.routine",[routines]);
 const beforeCatalog=await catalog();const evidence=[];
 const financeSnapshot=async()=>q("SELECT 'transactions'AS name,coalesce(jsonb_agg(to_jsonb(t)ORDER BY id),'[]')AS data FROM pos_transactions t UNION ALL SELECT 'movements',coalesce(jsonb_agg(to_jsonb(t)ORDER BY id),'[]')FROM stock_movements t UNION ALL SELECT 'balances',coalesce(jsonb_agg(to_jsonb(t)ORDER BY id),'[]')FROM inventory_balances t UNION ALL SELECT 'shifts',coalesce(jsonb_agg(to_jsonb(t)ORDER BY id),'[]')FROM pos_shifts t UNION ALL SELECT 'summaries',coalesce(jsonb_agg(to_jsonb(t)ORDER BY organization_id,branch_id,summary_date),'[]')FROM pos_daily_summaries t ORDER BY name");
 for(const operation of['void','refund'])for(const fixed of[false,true]){
  await db.exec('BEGIN;SET LOCAL timezone=\'UTC\';');
  // Strip only transaction wrappers so this actual migration is exercised in
  // the fixture's outer rollback transaction, without persisting test data.
  if(fixed)await db.exec(migration.replace(/^(?:BEGIN;|COMMIT;)\s*$/gm,''));
  const x=Object.fromEntries(['org','branch','actor','shift','tx','other','prior','stock','location','deduction'].map(k=>[k,randomUUID()]));
  await q('INSERT INTO organizations VALUES($1)',[x.org]);await q("INSERT INTO branches(id,organization_id,branch_code)VALUES($1,$2,'BR001')",[x.branch,x.org]);await q("INSERT INTO profiles(id,organization_id,status,role)VALUES($1,$2,'ACTIVE','ADMIN')",[x.actor,x.org]);
  await q("INSERT INTO pos_shifts(id,organization_id,branch_id,status,total_sales,total_cash,total_qr,transaction_count)VALUES($1,$2,$3,'OPEN',60,60,0,3)",[x.shift,x.org,x.branch]);
  await q("INSERT INTO inventory_locations VALUES($1,$2,$3,'BRANCH_KIOSK')",[x.location,x.org,x.branch]);await q("INSERT INTO stock_items VALUES($1,$2,'Synthetic','Other','PCS')",[x.stock,x.org]);await q("INSERT INTO inventory_balances(organization_id,location_id,stock_item_id,quantity,unit)VALUES($1,$2,$3,10,'PCS')",[x.org,x.location,x.stock]);
  for(const[id,at,total]of[[x.tx,'2026-12-13T18:30Z',10],[x.other,'2026-12-14T02:30Z',20],[x.prior,'2026-12-13T02:00Z',30]])await q("INSERT INTO pos_transactions(id,organization_id,branch_id,shift_id,created_by,created_at,status,total,cash_amount,qr_amount)VALUES($1,$2,$3,$4,$5,$6,'COMPLETED',$7,$7,0)",[id,x.org,x.branch,x.shift,x.actor,at,total]);
  const[m]=await q("INSERT INTO stock_movements(organization_id,movement_type,location_id,stock_item_id,quantity,unit,reference_type,reference_id,created_by,created_at)VALUES($1,'SALE_DEDUCT',$2,$3,-2,'PCS','pos_transaction',$4,$5,'2026-12-13T18:30Z')RETURNING id",[x.org,x.location,x.stock,x.tx,x.actor]);await q("INSERT INTO pos_stock_deductions(id,transaction_id,stock_item_id,quantity,unit,location_id,movement_id)VALUES($1,$2,$3,2,'PCS',$4,$5)",[x.deduction,x.tx,x.stock,x.location,m.id]);
  await db.exec("SET LOCAL timezone='Asia/Kuala_Lumpur';");await q("SELECT refresh_pos_daily_summary($1,$2,'2026-12-13'),refresh_pos_daily_summary($1,$2,'2026-12-14')",[x.org,x.branch]);await db.exec("SET LOCAL timezone='UTC';");
  await db.exec('SAVEPOINT original_case');
  await q(`SELECT ${operation}_pos_transaction_internal($1,'Synthetic timezone regression',$2)`,[x.tx,x.actor]);
  const rows=await q('SELECT summary_date::text AS day,total_sales,void_count,refund_count FROM pos_daily_summaries ORDER BY summary_date');
  const day14=rows.find(r=>r.day==='2026-12-14'),day13=rows.find(r=>r.day==='2026-12-13');
  assert.equal(Number(day14.total_sales),fixed?20:30);assert.equal(Number(day13.total_sales),30);assert.equal(Number(day14[operation==='void'?'void_count':'refund_count']),fixed?1:0);
  assert.equal(Number((await q('SELECT quantity FROM inventory_balances WHERE stock_item_id=$1',[x.stock]))[0].quantity),10);assert.equal((await q('SHOW timezone'))[0].TimeZone,'UTC');
  evidence.push({operation,fixed,summaries:rows,stockRestoreCorrect:true,callerTimezonePreserved:true});checks.push(operation+(fixed?' correct MYT cache and stock restoration':' baseline UTC cache bug reproduced'));
  if(fixed){
   const afterCatalog=await catalog();assert.deepEqual(afterCatalog.map(x=>x.identity),beforeCatalog.map(x=>x.identity));assert(afterCatalog.every(x=>x.config.includes('TimeZone=Asia/Kuala_Lumpur')));checks.push(operation+' body owner ACL security metadata preserved');
   await db.exec('SAVEPOINT replay');await assert.rejects(()=>q(`SELECT ${operation}_pos_transaction_internal($1,'Repeated synthetic operation',$2)`,[x.tx,x.actor]),/Only completed/);await db.exec('ROLLBACK TO SAVEPOINT replay');assert.equal(Number((await q('SELECT quantity FROM inventory_balances WHERE stock_item_id=$1',[x.stock]))[0].quantity),10);checks.push(operation+' repeat rejected without duplicate stock restoration');
   for(const[at,total]of[['2026-12-14T15:59:59.999Z',3],['2026-12-14T16:00:00Z',5]])await q("INSERT INTO pos_transactions(id,organization_id,branch_id,shift_id,created_by,created_at,status,total,cash_amount,qr_amount)VALUES($1,$2,$3,$4,$5,$6,'COMPLETED',$7,$7,0)",[randomUUID(),x.org,x.branch,x.shift,x.actor,at,total]);
   for(const zone of['UTC','Pacific/Auckland','America/Los_Angeles']){
    await q('SELECT set_config(\'TimeZone\',$1,true)',[zone]);await q("SELECT refresh_pos_daily_summary($1,$2,'2026-12-14'),refresh_pos_daily_summary($1,$2,'2026-12-15')",[x.org,x.branch]);
    const totals=await q("SELECT summary_date::text AS day,total_sales FROM pos_daily_summaries ORDER BY summary_date");assert.equal(Number(totals.find(r=>r.day==='2026-12-14').total_sales),23);assert.equal(Number(totals.find(r=>r.day==='2026-12-15').total_sales),5);assert.equal((await q('SHOW timezone'))[0].TimeZone,zone);checks.push(operation+' direct refresh fixed MYT midnight range from '+zone);
   }
   await db.exec('ROLLBACK TO SAVEPOINT original_case');
   const beforeFault=await financeSnapshot();await db.exec("CREATE FUNCTION fail_daily_cache()RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'synthetic cache fault';END$$;CREATE TRIGGER fail_daily_cache BEFORE INSERT OR UPDATE ON pos_daily_summaries FOR EACH ROW EXECUTE FUNCTION fail_daily_cache();SAVEPOINT fault_call;");
   await assert.rejects(()=>q(`SELECT ${operation}_pos_transaction_internal($1,'Synthetic rollback fault',$2)`,[x.tx,x.actor]),/synthetic cache fault/);await db.exec('ROLLBACK TO SAVEPOINT fault_call');assert.deepEqual(await financeSnapshot(),beforeFault);assert.equal((await q('SHOW timezone'))[0].TimeZone,'UTC');checks.push(operation+' downstream cache exception rolls back status stock shift cache and restores caller UTC');
   await db.exec('DROP TRIGGER fail_daily_cache ON pos_daily_summaries;DROP FUNCTION fail_daily_cache();');
   await q("UPDATE profiles SET status='INACTIVE'WHERE id=$1",[x.actor]);await db.exec('SAVEPOINT unauthorized');await assert.rejects(()=>q(`SELECT ${operation}_pos_transaction_internal($1,'Unauthorized synthetic call',$2)`,[x.tx,x.actor]),/Active POS actor/);await db.exec('ROLLBACK TO SAVEPOINT unauthorized');assert.deepEqual(await financeSnapshot(),beforeFault);checks.push(operation+' authorization remains enforced without financial changes');
  }else{
   const beforeMetadata=await financeSnapshot();await db.exec(migration.replace(/^(?:BEGIN;|COMMIT;)\s*$/gm,''));assert.deepEqual(await financeSnapshot(),beforeMetadata);checks.push(operation+' metadata migration changes no existing financial or summary rows');
  }
  await db.exec('ROLLBACK');
 }
 await db.exec('CREATE SCHEMA supabase_migrations;CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY,name text,statements text[]);');
 const prerequisites=(await catalog()).map(p=>({routine:p.routine,md5:p.md5,owner:p.owner,config:p.config,acl:p.acl}));
 const bundle=buildPosBusinessTimezoneSql({target:'production',rehearse:true,sourceText:migration.replaceAll('\n','\r\n'),prerequisites});
 const instrumented=bundle.sql.replace(/ROLLBACK;$/,"SELECT version,name,encode(sha256(convert_to(statements[1],'UTF8')),'hex')AS source_sha FROM supabase_migrations.schema_migrations;\nROLLBACK;");
 const controller=await db.exec(instrumented.replaceAll('\n','\r\n'));const registered=controller.flatMap(x=>x.rows??[]).find(x=>x.source_sha);assert.equal(registered.source_sha,bundle.canonicalSha256);assert.equal(registered.version,'20261214103000');assert.equal(registered.name,'set_pos_reversal_summary_business_timezone');assert.deepEqual(await catalog(),beforeCatalog);assert.equal((await q('SELECT*FROM supabase_migrations.schema_migrations')).length,0);checks.push('actual CRLF controller registers exact canonical source and rollback restores all metadata/history');
 for(const routine of routines)for(const field of['md5','owner','config','acl']){
  const bad=prerequisites.map(p=>p.routine===routine?{...p,[field]:field==='config'?['TimeZone=UTC']:'changed'}:p);
  await assert.rejects(()=>db.exec(buildPosBusinessTimezoneSql({target:'production',rehearse:true,sourceText:migration,prerequisites:bad}).sql),/prerequisite drift/);await db.exec('ROLLBACK');assert.deepEqual(await catalog(),beforeCatalog);checks.push('controller rejects '+field+' drift: '+routine);
 }
 for(const routine of routines){
  const short=routine.slice(0,routine.indexOf('(')),args=routine.slice(routine.indexOf('('));await db.exec(`ALTER FUNCTION public.${short}${args}RENAME TO held_timezone_prerequisite;`);
  await assert.rejects(()=>db.exec(buildPosBusinessTimezoneSql({target:'production',rehearse:true,sourceText:migration,prerequisites}).sql),/Missing reviewed timezone prerequisite/);await db.exec('ROLLBACK');await db.exec(`ALTER FUNCTION public.held_timezone_prerequisite${args}RENAME TO ${short};`);checks.push('controller rejects absent prerequisite '+routine);
 }
 await assert.rejects(()=>db.exec(bundle.sql.replaceAll(bundle.canonicalSha256,'0'.repeat(64))),/checksum changed/);await db.exec('ROLLBACK');assert.deepEqual(await catalog(),beforeCatalog);checks.push('controller checksum failure rolls back all three GUC changes');
 return{result:'PASS',checks:checks.length,names:checks,evidence,liveWrites:0};
}finally{await db.close();}
}
if(process.argv[1]&&resolvePath(process.argv[1])===fileURLToPath(import.meta.url))runPosBusinessTimezoneSuite().then(x=>console.log(JSON.stringify(x,null,2))).catch(e=>{console.error(JSON.stringify({message:e.message,where:e.where,position:e.position}));process.exitCode=1;});
