// Builds one strictly reviewed operational DDL migration. No network or financial calls.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const quote=x=>"'"+String(x).replaceAll("'","''")+"'";
const sha=x=>createHash('sha256').update(x).digest('hex');
export function buildStalledPendingSql({target,rehearse,sourceText,prerequisite}){
 if(!['production','staging'].includes(target)||prerequisite.routine!=='record_pos_fiuu_vt_recovery_observation(text[],integer,jsonb)')throw Error('Exact operational prerequisite required');
 const canonicalSource=sourceText.replace(/^\uFEFF/,'').replaceAll('\r',''),canonicalSha256=sha(canonicalSource);
 const version='20261214104500',name='monitor_stalled_fiuu_pending';
 const sql=`-- Exact ${target} stalled-pending ${rehearse?'ROLLBACK rehearsal':'operational DDL release'}.
-- No provider, lane, payment, attempt, sale, receipt, stock or shift writes.
BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
CREATE TEMP TABLE omega_stalled_observation_baseline ON COMMIT DROP AS
 SELECT pg_get_functiondef(p.oid) AS definition,to_jsonb(p)-'prosrc' AS identity
 FROM pg_proc p WHERE p.oid=to_regprocedure('public.${prerequisite.routine}');
DO $preflight$
DECLARE p record;
BEGIN
 SELECT md5(replace(pg_get_functiondef(z.oid),chr(13),'')) AS md5,pg_get_userbyid(z.proowner) AS owner,z.proconfig,z.proacl::text AS acl,z.prosecdef
 INTO p FROM pg_proc z WHERE z.oid=to_regprocedure('public.${prerequisite.routine}');
 IF p.md5 IS DISTINCT FROM ${quote(prerequisite.md5)} OR p.owner IS DISTINCT FROM ${quote(prerequisite.owner)}
 OR p.proconfig IS DISTINCT FROM ARRAY[${prerequisite.config.map(quote).join(',')}]::text[]
 OR p.acl IS DISTINCT FROM ${quote(prerequisite.acl)} OR p.prosecdef IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'Exact observation prerequisite owner/ACL/config/body drift'; END IF;
 IF EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='${version}')
 OR to_regclass('public.pos_fiuu_vt_stalled_pending_monitor') IS NOT NULL
 OR to_regprocedure('public.inspect_pos_fiuu_vt_stalled_pending(text[])') IS NOT NULL THEN RAISE EXCEPTION 'Operational migration already present; inspect before retry'; END IF;
END $preflight$;
${canonicalSource.replace(/^(?:BEGIN;|COMMIT;)\s*$/gm,'')}
DO $verify$
DECLARE original text;current_definition text;old_anchor text:=$old$'review_unavailable','configuration_invalid']$old$;
 new_anchor text:=$new$'review_unavailable','configuration_invalid','stalled_examined','stalled_attention','stalled_deferred','stalled_truncated_branches']$new$;
BEGIN
 SELECT definition INTO STRICT original FROM omega_stalled_observation_baseline;
 SELECT pg_get_functiondef(p.oid) INTO current_definition FROM pg_proc p WHERE p.oid=to_regprocedure('public.${prerequisite.routine}');
 IF current_definition IS DISTINCT FROM replace(original,old_anchor,new_anchor)
 OR(SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=to_regprocedure('public.${prerequisite.routine}')) IS DISTINCT FROM(SELECT identity FROM omega_stalled_observation_baseline)
 THEN RAISE EXCEPTION 'Observation changed beyond exact numeric counter extension'; END IF;
 IF has_function_privilege('anon','public.inspect_pos_fiuu_vt_stalled_pending(text[])','EXECUTE')
 OR has_function_privilege('authenticated','public.inspect_pos_fiuu_vt_stalled_pending(text[])','EXECUTE')
 OR NOT has_function_privilege('service_role','public.inspect_pos_fiuu_vt_stalled_pending(text[])','EXECUTE')
 OR has_table_privilege('service_role','public.pos_fiuu_vt_stalled_pending_monitor','UPDATE')
 OR NOT(SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid='public.pos_fiuu_vt_stalled_pending_monitor'::regclass)
 THEN RAISE EXCEPTION 'Operational RLS/grant verification failed'; END IF;
END $verify$;
DO $register$
DECLARE source text:=replace(${quote(canonicalSource)},chr(13),'');
BEGIN
 IF encode(sha256(convert_to(source,'UTF8')),'hex')<>${quote(canonicalSha256)} THEN RAISE EXCEPTION 'Canonical source checksum mismatch'; END IF;
 INSERT INTO supabase_migrations.schema_migrations(version,name,statements)VALUES('${version}','${name}',ARRAY[source]);
 IF NOT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='${version}' AND name='${name}' AND statements=ARRAY[source]
 AND encode(sha256(convert_to(statements[1],'UTF8')),'hex')=${quote(canonicalSha256)})THEN RAISE EXCEPTION 'Exact operational source registration failed';END IF;
END $register$;
SELECT 'STALLED_PENDING_${rehearse?'REHEARSAL':'RELEASE'}_PASS' AS result,'${version}' AS version;
${rehearse?'ROLLBACK;':'COMMIT;'}
`;
 return{sql,canonicalSource,canonicalSha256,version};
}
async function main(){
 const args=process.argv.slice(2),target=args[0],idx=args.indexOf('--expected-sha256'),expected=idx<0?'':args[idx+1],rehearse=args.includes('--rehearse');
 if(!['production','staging'].includes(target)||!/^[a-f0-9]{64}$/.test(expected??''))throw Error('Usage: production|staging --expected-sha256 <reviewed source> [--rehearse]');
 const filename='20261214104500_monitor_stalled_fiuu_pending.sql',bytes=await readFile(path.join('supabase/migrations',filename));
 if(sha(bytes)!==expected)throw Error('Reviewed operational source changed');
 const prerequisite=JSON.parse(await readFile('scripts/stalled-fiuu-pending-prerequisite.json','utf8'));
 const built=buildStalledPendingSql({target,rehearse,sourceText:bytes.toString('utf8'),prerequisite});const directory='outputs/stalled-fiuu-pending';await mkdir(directory,{recursive:true});
 const stem=target+'-'+(rehearse?'rehearsal':'release');await writeFile(path.join(directory,stem+'.sql'),built.sql);
 await writeFile(path.join(directory,stem+'-manifest.json'),JSON.stringify({target,rehearse,filename,version:built.version,sha256:sha(bytes),canonicalSha256:built.canonicalSha256,prerequisite,financialCallsIncluded:0},null,2));
 console.log('Built exact operational DDL bundle; no database contacted.');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
