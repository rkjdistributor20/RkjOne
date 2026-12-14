// Additive insert guards only. Never connects to a database or invokes payments.
import{readFileSync,mkdirSync,writeFileSync}from'node:fs';import{createHash}from'node:crypto';import{fileURLToPath}from'node:url';import path from'node:path';
const quote=x=>"'"+String(x).replaceAll("'","''")+"'";const sha=x=>createHash('sha256').update(x).digest('hex');
export function buildPosCheckoutSerializationSql({target,rehearse,sourceText,prerequisites}){
 if(!['production','staging'].includes(target)||prerequisites.tables.length!==3||prerequisites.triggers.length!==12
 ||new Set(prerequisites.triggers.map(t=>t.table+':'+t.name)).size!==12)throw Error('Exact three-table/twelve-trigger baseline required');
 const canonicalSource=sourceText.replace(/^\uFEFF/,'').replaceAll('\r',''),canonicalSha256=sha(canonicalSource),version='20261214114000',name='serialize_pos_checkout_payment_creation';
 if((canonicalSource.match(/^BEGIN;$/gm)||[]).length!==1||(canonicalSource.match(/^COMMIT;$/gm)||[]).length!==1)throw Error('Expected one outer transaction');
 const migration=canonicalSource.replace(/^BEGIN;\n/m,'').replace(/^COMMIT;\s*$/m,'');
 const verifyBaseline=`FOR r IN SELECT value FROM jsonb_array_elements(${quote(JSON.stringify(prerequisites.tables))}::jsonb) LOOP
 SELECT pg_get_userbyid(c.relowner) owner,c.relrowsecurity rls,c.relforcerowsecurity forced_rls INTO actual FROM pg_class c WHERE c.oid=to_regclass('public.'||(r->>'table'));
 IF actual.owner IS DISTINCT FROM r->>'owner' OR actual.rls IS DISTINCT FROM(r->>'rls')::boolean OR actual.forced_rls IS DISTINCT FROM(r->>'forced_rls')::boolean THEN RAISE EXCEPTION 'Checkout table metadata drift';END IF;
 END LOOP;
 FOR r IN SELECT value FROM jsonb_array_elements(${quote(JSON.stringify(prerequisites.triggers))}::jsonb) LOOP
 SELECT t.tgenabled::text enabled,t.tgfoid,md5(replace(pg_get_triggerdef(t.oid),chr(13),'')) definition_md5,
 md5(replace(pg_get_functiondef(t.tgfoid),chr(13),'')) function_md5 INTO actual FROM pg_trigger t
 WHERE t.tgrelid=to_regclass('public.'||(r->>'table')) AND t.tgname=r->>'name' AND NOT t.tgisinternal;
 IF NOT FOUND OR actual.enabled IS DISTINCT FROM r->>'enabled' OR actual.definition_md5 IS DISTINCT FROM r->>'definitionMd5'
 OR actual.function_md5 IS DISTINCT FROM r->>'functionMd5' OR actual.tgfoid IS DISTINCT FROM to_regprocedure('public.'||(r->>'function')) THEN RAISE EXCEPTION 'Checkout trigger baseline drift: %',r->>'name';END IF;
 END LOOP;`;
 const sql=`-- ${target} exact checkout insert guard ${rehearse?'ROLLBACK rehearsal':'metadata release'}; no financial calls.
-- Canonical migration SHA256 ${canonicalSha256}
BEGIN;SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='30s';SET LOCAL search_path=pg_catalog,public;
DO $prerequisites$
DECLARE r jsonb;actual record;
BEGIN
 ${verifyBaseline}
 IF(SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN('public.pos_online_payments'::regclass,'public.pos_transactions'::regclass,'public.pos_shifts'::regclass))<>12
 OR to_regprocedure('public.guard_pos_checkout_payment_creation()') IS NOT NULL
 OR EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='${version}') THEN RAISE EXCEPTION 'Checkout trigger catalog/version already changed';END IF;
 IF(SELECT to_jsonb(array_agg(enumlabel ORDER BY enumsortorder)) FROM pg_enum WHERE enumtypid='public.payment_method'::regtype) IS DISTINCT FROM ${quote(JSON.stringify(prerequisites.paymentMethodType))}::jsonb THEN RAISE EXCEPTION 'Checkout payment method type drift';END IF;
 IF NOT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261214113000' AND cardinality(statements)=1
 AND encode(sha256(convert_to(replace(statements[1],chr(13),''),'UTF8')),'hex')='a26676745e63ded306716872e44b7837cc44f10ac23dfbe8a00a46c8d9bd4570') THEN RAISE EXCEPTION 'Exact reviewed CASH checkout migration registration required';END IF;
END;$prerequisites$;
${migration}
DO $verify$
DECLARE r jsonb;actual record;
BEGIN
 ${verifyBaseline}
 IF(SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN('public.pos_online_payments'::regclass,'public.pos_transactions'::regclass,'public.pos_shifts'::regclass))<>14 THEN RAISE EXCEPTION 'Unexpected checkout trigger count';END IF;
 FOR r IN SELECT * FROM jsonb_array_elements('[{"table":"pos_online_payments","name":"a_pos_online_checkout_creation_guard"},{"table":"pos_transactions","name":"a_pos_transaction_checkout_creation_guard"}]'::jsonb) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('public.'||(r->>'table')) AND tgname=r->>'name' AND tgtype=7 AND tgenabled='O'
 AND tgfoid='public.guard_pos_checkout_payment_creation()'::regprocedure)
 OR(SELECT tgname::text FROM pg_trigger WHERE tgrelid=to_regclass('public.'||(r->>'table')) AND NOT tgisinternal AND(tgtype & 2)=2 AND(tgtype & 4)=4 ORDER BY tgname LIMIT 1) IS DISTINCT FROM r->>'name' THEN RAISE EXCEPTION 'Checkout guard is not first BEFORE INSERT row trigger';END IF;
 END LOOP;
 IF has_function_privilege('anon','public.guard_pos_checkout_payment_creation()','EXECUTE') OR has_function_privilege('authenticated','public.guard_pos_checkout_payment_creation()','EXECUTE') OR has_function_privilege('service_role','public.guard_pos_checkout_payment_creation()','EXECUTE') THEN RAISE EXCEPTION 'Unexpected direct trigger RPC access';END IF;
END;$verify$;
DO $register$
DECLARE source text:=replace(${quote(canonicalSource)},chr(13),'');
BEGIN
 IF encode(sha256(convert_to(source,'UTF8')),'hex')<>${quote(canonicalSha256)} THEN RAISE EXCEPTION 'Checkout serialization source checksum changed';END IF;
 INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES('${version}','${name}',ARRAY[source]);
 IF NOT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='${version}' AND cardinality(statements)=1 AND statements[1]=source) THEN RAISE EXCEPTION 'Checkout source registration mismatch';END IF;
END;$register$;
SELECT 'POS_CHECKOUT_SERIALIZATION_${rehearse?'REHEARSAL':'RELEASE'}_PASS' result,'${version}' version;
${rehearse?'ROLLBACK;':'COMMIT;'}`;
 return{sql,canonicalSource,canonicalSha256,version};
}
function main(){const args=process.argv.slice(2),target=args[0],expected=args[args.indexOf('--expected-sha256')+1],rehearse=args.includes('--rehearse');if(!['production','staging'].includes(target)||!/^[0-9a-f]{64}$/.test(expected||''))throw Error('Usage: production|staging --expected-sha256 <reviewed source SHA256> [--rehearse]');
 const filename='20261214114000_serialize_pos_checkout_payment_creation.sql',bytes=readFileSync(path.join('supabase/migrations',filename));if(sha(bytes)!==expected)throw Error('Reviewed serialization source changed');const prerequisites=JSON.parse(readFileSync('scripts/pos-checkout-serialization-prerequisites.json','utf8'));
 const result=buildPosCheckoutSerializationSql({target,rehearse,sourceText:bytes.toString('utf8'),prerequisites});const dir='outputs/pos-checkout-serialization';mkdirSync(dir,{recursive:true});const stem=target+'-'+(rehearse?'rehearsal':'release');writeFileSync(path.join(dir,stem+'.sql'),result.sql);writeFileSync(path.join(dir,stem+'-manifest.json'),JSON.stringify({target,rehearse,filename,sha256:sha(bytes),canonicalSha256:result.canonicalSha256,version:result.version,financialCallsIncluded:0,historicalUpdatesIncluded:0,concurrencyVerification:'Actual trigger/financial/isolation/catalog tests; native two-session race not executed locally.'},null,2));console.log('Built exact checkout serialization metadata. No database contacted.');}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main();
