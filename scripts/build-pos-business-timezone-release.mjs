// Exact three-routine metadata forward migration. Never connects to a database.
import{readFile,mkdir,writeFile}from'node:fs/promises';
import{createHash}from'node:crypto';import{execFileSync}from'node:child_process';
import{fileURLToPath}from'node:url';import path from'node:path';
const digest=x=>createHash('sha256').update(x).digest('hex');
const quote=x=>"'"+String(x).replaceAll("'","''")+"'";
const routines=['void_pos_transaction_internal(uuid,text,uuid)','refund_pos_transaction_internal(uuid,text,uuid)','refresh_pos_daily_summary(uuid,uuid,date)'];
export function buildPosBusinessTimezoneSql({target,rehearse,sourceText,prerequisites}){
 if(!['staging','production'].includes(target)||prerequisites.length!==3||new Set(prerequisites.map(x=>x.routine)).size!==3||routines.some(r=>!prerequisites.some(x=>x.routine===r)))throw Error('Exact three reviewed routine prerequisites required');
 const canonicalSource=sourceText.replace(/^\uFEFF/,'').replaceAll('\r',''),canonicalSha256=digest(canonicalSource),version='20261214103000',name='set_pos_reversal_summary_business_timezone';
 const migration=canonicalSource.replace(/^(?:BEGIN;|COMMIT;)\s*$/gm,'');
 const sql=`-- ${target} exact POS business-timezone metadata ${rehearse?'ROLLBACK rehearsal':'release'}.
-- Canonical migration SHA256 ${canonicalSha256}; no historical data refresh or financial calls.
BEGIN;SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='30s';SET LOCAL search_path=pg_catalog,public;
DO $prerequisites$
DECLARE expected record;actual record;target regprocedure;
BEGIN
 FOR expected IN SELECT*FROM jsonb_to_recordset(${quote(JSON.stringify(prerequisites))}::jsonb)AS x(routine text,md5 text,owner text,config text[],acl text)LOOP
  target:=to_regprocedure('public.'||expected.routine);
  IF target IS NULL THEN RAISE EXCEPTION 'Missing reviewed timezone prerequisite: %',expected.routine;END IF;
  SELECT md5(replace(pg_get_functiondef(p.oid),chr(13),''))AS md5,pg_get_userbyid(p.proowner)AS owner,p.proconfig AS config,p.proacl::text AS acl INTO actual FROM pg_proc p WHERE p.oid=target;
  IF actual.md5 IS DISTINCT FROM expected.md5 OR actual.owner IS DISTINCT FROM expected.owner OR actual.config IS DISTINCT FROM expected.config OR actual.acl IS DISTINCT FROM expected.acl THEN RAISE EXCEPTION 'Reviewed timezone prerequisite drift: %',expected.routine;END IF;
 END LOOP;
 IF EXISTS(SELECT1 FROM supabase_migrations.schema_migrations WHERE version=${quote(version)})THEN RAISE EXCEPTION 'Timezone migration version already recorded';END IF;
END $prerequisites$;
${migration}
DO $register$
DECLARE v_source text:=replace(${quote(canonicalSource)},chr(13),'');
BEGIN
 IF encode(sha256(convert_to(v_source,'UTF8')),'hex')<>${quote(canonicalSha256)} THEN RAISE EXCEPTION 'Canonical timezone migration source checksum changed';END IF;
 INSERT INTO supabase_migrations.schema_migrations(version,name,statements)VALUES(${quote(version)},${quote(name)},ARRAY[v_source]);
 IF NOT EXISTS(SELECT1 FROM supabase_migrations.schema_migrations WHERE version=${quote(version)} AND name=${quote(name)} AND cardinality(statements)=1 AND statements[1]=v_source AND encode(sha256(convert_to(statements[1],'UTF8')),'hex')=${quote(canonicalSha256)}) THEN RAISE EXCEPTION 'Exact timezone migration registration failed';END IF;
END $register$;
SELECT 'POS_BUSINESS_TIMEZONE_${rehearse?'REHEARSAL':'RELEASE'}_PASS'AS result,${quote(version)}AS exact_version;
${rehearse?'ROLLBACK;':'COMMIT;'}`.replaceAll('SELECT1','SELECT 1');
 return{sql,canonicalSource,canonicalSha256,version};
}
async function main(){
 const args=process.argv.slice(2),target=args[0],expected=args[args.indexOf('--expected-sha256')+1],rehearse=args.includes('--rehearse');
 if(!['staging','production'].includes(target)||!/^[0-9a-f]{64}$/.test(expected??''))throw Error('Usage: staging|production --expected-sha256 <reviewed raw SHA256> [--rehearse]');
 const filename='20261214103000_set_pos_reversal_summary_business_timezone.sql',bytes=await readFile(path.join('supabase/migrations',filename));if(digest(bytes)!==expected)throw Error('Reviewed raw timezone migration checksum changed');
 const prerequisites=JSON.parse(await readFile('scripts/pos-business-timezone-prerequisites.json','utf8'));
 const built=buildPosBusinessTimezoneSql({target,rehearse,sourceText:bytes.toString('utf8'),prerequisites});const destination='outputs/pos-business-timezone';await mkdir(destination,{recursive:true});const stem=target+'-'+(rehearse?'rehearsal':'release');
 await writeFile(path.join(destination,stem+'.sql'),built.sql);await writeFile(path.join(destination,stem+'-manifest.json'),JSON.stringify({target,rehearse,filename,version:built.version,sha256:digest(bytes),canonicalSha256:built.canonicalSha256,sourceCommit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),dirty:Boolean(execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim()),prerequisites,financialCallsIncluded:0,historicalRefreshCallsIncluded:0},null,2));console.log('Built exact three-routine metadata bundle. No database contacted.');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
