// Exact reviewable DDL release only. Never connects to a DB or changes finance.
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const quote=x=>"'"+String(x).replaceAll("'","''")+"'";
const digest=x=>createHash('sha256').update(x).digest('hex');
export function buildCountAttributionSql({target,rehearse,filename,sourceText,prerequisites}) {
 if(!['staging','production'].includes(target)||prerequisites.length!==13||new Set(prerequisites.map(x=>x.routine)).size!==13)throw Error('Exact thirteen routine prerequisites required');
 const canonicalSource=sourceText.replace(/^\uFEFF/,'').replaceAll('\r','');
 const canonicalSha256=digest(canonicalSource);
 const version=filename.slice(0,14),name=filename.slice(15,-4);
 const migration=canonicalSource.replace(/^(?:BEGIN;|COMMIT;)\s*$/gm,'');
 const preflight=`DO $prerequisites$
DECLARE expected record; actual record; routine_oid regprocedure;
BEGIN
 FOR expected IN SELECT * FROM jsonb_to_recordset(${quote(JSON.stringify(prerequisites))}::jsonb) AS p(routine text,md5 text,owner text,config text[],acl text) LOOP
  routine_oid:=to_regprocedure('public.'||expected.routine);
  IF routine_oid IS NULL THEN RAISE EXCEPTION 'Missing reviewed prerequisite: %',expected.routine; END IF;
  SELECT md5(replace(pg_get_functiondef(p.oid),chr(13),'')) AS md5,pg_get_userbyid(p.proowner) AS owner,p.proconfig AS config,p.proacl::text AS acl INTO actual FROM pg_proc p WHERE p.oid=routine_oid;
  IF actual.md5 IS DISTINCT FROM expected.md5 OR actual.owner IS DISTINCT FROM expected.owner OR actual.config IS DISTINCT FROM expected.config OR actual.acl IS DISTINCT FROM expected.acl THEN
   RAISE EXCEPTION 'Reviewed definition/owner/config/ACL drift: %',expected.routine; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version=${quote(version)}) THEN RAISE EXCEPTION 'Migration version already recorded; inspect before retry'; END IF;
END $prerequisites$;`;
 const registration=`DO $register$
DECLARE v_source text:=replace(${quote(canonicalSource)},chr(13),'');
BEGIN
 IF encode(sha256(convert_to(v_source,'UTF8')),'hex')<>${quote(canonicalSha256)} THEN RAISE EXCEPTION 'Canonical migration source checksum changed'; END IF;
 INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES(${quote(version)},${quote(name)},ARRAY[v_source]);
 IF NOT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version=${quote(version)} AND name=${quote(name)}
  AND cardinality(statements)=1 AND statements[1]=v_source AND encode(sha256(convert_to(statements[1],'UTF8')),'hex')=${quote(canonicalSha256)}) THEN
  RAISE EXCEPTION 'Exact migration version/name/statements/source verification failed'; END IF;
END $register$;`;
 const sql=[`-- Exact ${target} count-attribution ${rehearse?'ROLLBACK rehearsal':'DDL release'}; confirm project identity first.`,
  `-- File ${filename}; canonical LF SHA256 ${canonicalSha256}; no payment-specific recovery calls.`,
  "BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='2min'; SET LOCAL search_path=pg_catalog,public;",
  preflight,migration,registration,
  `DO $verify$ BEGIN
 IF has_function_privilege('authenticated','public.resolve_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid,text,jsonb,text)','EXECUTE')
  OR has_function_privilege('anon','public.prepare_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid)','EXECUTE')
  OR NOT has_function_privilege('service_role','public.resolve_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid,text,jsonb,text)','EXECUTE')
  OR has_function_privilege('service_role','public._pos_fiuu_count_portal_proof(uuid,text)','EXECUTE')
  OR has_function_privilege('service_role','public._pos_fiuu_count_attribution_pins(uuid,uuid,uuid)','EXECUTE')
  OR has_table_privilege('service_role','public.pos_fiuu_vt_count_attributions','INSERT')
  OR NOT(SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid='public.pos_fiuu_vt_count_attributions'::regclass) THEN RAISE EXCEPTION 'Attribution ACL/RLS verification failed'; END IF;
 END $verify$;`,
  `SELECT 'COUNT_ATTRIBUTION_${rehearse?'REHEARSAL':'RELEASE'}_PASS' AS result,${quote(version)} AS exact_version;`,
  rehearse?'ROLLBACK;':'COMMIT;'].join('\n\n');
 return {sql,canonicalSource,canonicalSha256,version};
}
async function main() {
 const args=process.argv.slice(2),target=args[0],index=args.indexOf('--expected-sha256');
 const expected=index>=0?args[index+1]:'';
 if(!['staging','production'].includes(target)||!/^[a-f0-9]{64}$/.test(expected))throw Error('Usage: node scripts/build-count-attribution-release.mjs staging|production --expected-sha256 <reviewed raw migration SHA256> [--rehearse]');
 const rehearse=args.includes('--rehearse');
 const filename='20261214030000_attribute_late_fiuu_sale_to_count_loss.sql';
 const bytes=await readFile(path.join('supabase/migrations',filename));
 const sha256=digest(bytes);
 if(sha256!==expected)throw Error('Reviewed raw migration checksum changed; abort');
 const prerequisites=JSON.parse(await readFile('scripts/count-attribution-prerequisites.json','utf8'));
 const {sql,canonicalSha256,version}=buildCountAttributionSql({target,rehearse,filename,sourceText:bytes.toString('utf8'),prerequisites});
 const sourceCommit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
 const dirty=Boolean(execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim());
 const destination='outputs/count-attribution';await mkdir(destination,{recursive:true});
 const stem=target+'-'+(rehearse?'rehearsal':'release');
 await writeFile(path.join(destination,stem+'.sql'),sql);
 await writeFile(path.join(destination,stem+'-manifest.json'),JSON.stringify({target,rehearse,sourceCommit,dirty,filename,version,sha256,canonicalSha256,sourceCanonicalization:'remove BOM and CR; LF source stored and verified',baselineHashRule:"md5(replace(pg_get_functiondef(oid),chr(13),''))",prerequisites,financialCallsIncluded:0},null,2));
 console.log(`Built exact ${stem}, one migration, raw and canonical checksums verified. No DB contacted.`);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
 try{await main();}catch(error){console.error(error.message);process.exitCode=1;}
}
