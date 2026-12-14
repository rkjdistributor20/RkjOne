// Exact additive checkout metadata only. Does not connect to any database.
import{readFileSync,mkdirSync,writeFileSync}from'node:fs';import{createHash}from'node:crypto';
import{execFileSync}from'node:child_process';import{fileURLToPath}from'node:url';import path from'node:path';
const hash=v=>createHash('sha256').update(v).digest('hex');const quote=v=>"'"+String(v).replaceAll("'","''")+"'";
const signatures=['public.process_pos_sale(uuid,uuid,jsonb,public.payment_method,numeric,numeric,numeric,text,text,text)','public.process_registered_pos_cash_sale(uuid,uuid,integer,uuid,uuid,jsonb)','public.validate_pos_server_actor_device(uuid,uuid,integer,uuid)'];
export function buildPosCashCheckoutSql({target,rehearse,sourceText,prerequisites}){
 if(!['production','staging'].includes(target)||prerequisites.functions.length!==3||new Set(prerequisites.functions.map(p=>p.signature)).size!==3||signatures.some(s=>!prerequisites.functions.some(p=>p.signature===s)))throw Error('Exact three reviewed CASH prerequisites required');
 const canonicalSource=sourceText.replace(/^\uFEFF/,'').replaceAll('\r\n','\n');const canonicalSha256=hash(canonicalSource);
 if((canonicalSource.match(/^BEGIN;$/gm)||[]).length!==1||(canonicalSource.match(/^COMMIT;$/gm)||[]).length!==1)throw Error('Expected one outer migration transaction');
 const migration=canonicalSource.replace(/^BEGIN;\n/m,'').replace(/^COMMIT;\s*$/m,'');const version='20261214113000',name='bind_pos_cash_checkout_replays';
 const sql=`-- ${target} additive CASH checkout ${rehearse?'ROLLBACK rehearsal':'metadata release'}; no financial calls.
-- Canonical migration SHA256 ${canonicalSha256}
BEGIN;SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='30s';SET LOCAL search_path=pg_catalog,public;
DO $prerequisites$
DECLARE r record;p pg_proc%ROWTYPE;
BEGIN
 FOR r IN SELECT * FROM jsonb_to_recordset(${quote(JSON.stringify(prerequisites.functions))}::jsonb) AS x(signature text,"md5Lf" text,owner text,config jsonb,acl jsonb) LOOP
 SELECT * INTO p FROM pg_proc WHERE oid=to_regprocedure(r.signature);
 IF NOT FOUND OR md5(replace(pg_get_functiondef(p.oid),chr(13)||chr(10),chr(10))) IS DISTINCT FROM r."md5Lf"
 OR pg_get_userbyid(p.proowner) IS DISTINCT FROM r.owner OR to_jsonb(p.proconfig) IS DISTINCT FROM r.config
 OR to_jsonb(p.proacl::text[]) IS DISTINCT FROM r.acl THEN RAISE EXCEPTION 'Reviewed CASH prerequisite drift: %',r.signature;END IF;
 END LOOP;
 IF to_regclass('private_rkj.pos_cash_checkout_replays') IS NOT NULL
 OR to_regprocedure('public.process_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)') IS NOT NULL
 OR to_regprocedure('public.replay_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)') IS NOT NULL
 OR to_regprocedure('public._pos_cash_checkout_request(jsonb)') IS NOT NULL
 OR EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version=${quote(version)}) THEN RAISE EXCEPTION 'CASH checkout metadata already present; inspect before retry';END IF;
 IF pg_get_indexdef(to_regclass('public.idx_pos_tx_offline_org_unique')) IS DISTINCT FROM
 'CREATE UNIQUE INDEX idx_pos_tx_offline_org_unique ON public.pos_transactions USING btree (organization_id, offline_id) WHERE (offline_id IS NOT NULL)' THEN RAISE EXCEPTION 'Reviewed CASH unique index drift';END IF;
END;$prerequisites$;
${migration}
DO $verify$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='private_rkj.pos_cash_checkout_replays'::regclass AND relrowsecurity AND relforcerowsecurity)
 OR has_function_privilege('anon','public.process_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)','EXECUTE')
 OR has_function_privilege('authenticated','public.replay_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.process_registered_pos_cash_checkout(uuid,uuid,integer,uuid,uuid,jsonb)','EXECUTE')
 OR EXISTS(SELECT 1 FROM private_rkj.pos_cash_checkout_replays) THEN RAISE EXCEPTION 'CASH checkout metadata postcondition failed';END IF;
END;$verify$;
DO $register$
DECLARE source text:=replace(${quote(canonicalSource)},chr(13),'');
BEGIN
 IF encode(sha256(convert_to(source,'UTF8')),'hex')<>${quote(canonicalSha256)} THEN RAISE EXCEPTION 'CASH migration source checksum changed';END IF;
 INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES(${quote(version)},${quote(name)},ARRAY[source]);
 IF NOT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version=${quote(version)} AND name=${quote(name)} AND cardinality(statements)=1
 AND statements[1]=source AND encode(sha256(convert_to(statements[1],'UTF8')),'hex')=${quote(canonicalSha256)}) THEN RAISE EXCEPTION 'Exact CASH migration registration failed';END IF;
END;$register$;
SELECT 'POS_CASH_CHECKOUT_${rehearse?'REHEARSAL':'RELEASE'}_PASS' result,${quote(version)} version;
${rehearse?'ROLLBACK;':'COMMIT;'}`;
 return{sql,canonicalSource,canonicalSha256,version};
}
function main(){const args=process.argv.slice(2),target=args[0],rehearse=args.includes('--rehearse'),expected=args[args.indexOf('--expected-sha256')+1];
 if(!['production','staging'].includes(target)||!/^[a-f0-9]{64}$/.test(expected||''))throw Error('Usage: production|staging --expected-sha256 <reviewed raw source SHA256> [--rehearse]');
 const filename='20261214113000_bind_pos_cash_checkout_replays.sql',bytes=readFileSync(path.join('supabase/migrations',filename));if(hash(bytes)!==expected)throw Error('Reviewed CASH migration checksum changed');
 const prerequisites=JSON.parse(readFileSync('scripts/pos-cash-checkout-prerequisites.json','utf8'));const built=buildPosCashCheckoutSql({target,rehearse,sourceText:bytes.toString('utf8'),prerequisites});const destination='outputs/pos-cash-checkout';mkdirSync(destination,{recursive:true});const stem=target+'-'+(rehearse?'rehearsal':'release');writeFileSync(path.join(destination,stem+'.sql'),built.sql);
 writeFileSync(path.join(destination,stem+'-manifest.json'),JSON.stringify({target,rehearse,filename,version:built.version,sha256:hash(bytes),canonicalSha256:built.canonicalSha256,sourceCommit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),dirty:Boolean(execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim()),prerequisites,financialCallsIncluded:0,historicalUpdatesIncluded:0},null,2));console.log('Built exact CASH checkout metadata bundle. No database contacted.');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main();
