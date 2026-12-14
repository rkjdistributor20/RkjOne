// Exact reporting metadata only; no transaction mutation or historical refresh.
import{readFile,mkdir,writeFile}from'node:fs/promises';import{createHash}from'node:crypto';import{execFileSync}from'node:child_process';import{fileURLToPath}from'node:url';import path from'node:path';
const digest=x=>createHash('sha256').update(x).digest('hex');const quote=x=>"'"+String(x).replaceAll("'","''")+"'";
export function buildPosNetCashSql({target,rehearse,sourceText,prerequisite}){
 if(!['production','staging'].includes(target)||prerequisite.routine!=='refresh_pos_daily_summary(uuid,uuid,date)'||prerequisite.body_md5!=='af0de36cf5551bd66b651adba3546e8a'||prerequisite.md5!=='a7471c1c312d2caebbfd4cbbf061006d')throw Error('Exact reviewed net-cash baseline required');
 const canonicalSource=sourceText.replace(/^\uFEFF/,'').replaceAll('\r',''),canonicalSha256=digest(canonicalSource),version='20261214114500',name='net_pos_daily_cash_of_change';
 const migration=canonicalSource.replace(/^(?:BEGIN;|COMMIT;)\s*$/gm,'');
 const sql=`-- ${target} net-cash reporting ${rehearse?'ROLLBACK rehearsal':'metadata release'}; no financial or refresh calls.
-- Canonical migration SHA256 ${canonicalSha256}
BEGIN;SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='30s';SET LOCAL search_path=pg_catalog,public;
DO $prerequisites$
DECLARE p pg_proc%ROWTYPE;
BEGIN
 SELECT*INTO p FROM pg_proc WHERE oid=to_regprocedure('public.refresh_pos_daily_summary(uuid,uuid,date)');
 IF NOT FOUND OR md5(replace(p.prosrc,chr(13),''))<>${quote(prerequisite.body_md5)}
  OR pg_get_userbyid(p.proowner) IS DISTINCT FROM ${quote(prerequisite.owner)} OR p.proacl::text IS DISTINCT FROM ${quote(prerequisite.acl)}
  OR p.proconfig IS DISTINCT FROM ARRAY['search_path=public, pg_temp','TimeZone=Asia/Kuala_Lumpur']::text[] THEN RAISE EXCEPTION 'Net-cash prerequisite body/owner/ACL or earlier timezone migration missing';END IF;
 IF EXISTS(SELECT1 FROM supabase_migrations.schema_migrations WHERE version=${quote(version)})THEN RAISE EXCEPTION 'Net-cash migration already recorded';END IF;
END $prerequisites$;
${migration}
DO $register$
DECLARE v_source text:=replace(${quote(canonicalSource)},chr(13),'');
BEGIN
 IF encode(sha256(convert_to(v_source,'UTF8')),'hex')<>${quote(canonicalSha256)} THEN RAISE EXCEPTION 'Canonical net-cash source checksum changed';END IF;
 INSERT INTO supabase_migrations.schema_migrations(version,name,statements)VALUES(${quote(version)},${quote(name)},ARRAY[v_source]);
 IF NOT EXISTS(SELECT1 FROM supabase_migrations.schema_migrations WHERE version=${quote(version)} AND name=${quote(name)} AND cardinality(statements)=1 AND statements[1]=v_source AND encode(sha256(convert_to(statements[1],'UTF8')),'hex')=${quote(canonicalSha256)})THEN RAISE EXCEPTION 'Exact net-cash migration registration failed';END IF;
END $register$;
SELECT 'POS_NET_CASH_${rehearse?'REHEARSAL':'RELEASE'}_PASS'AS result,${quote(version)}AS exact_version;
${rehearse?'ROLLBACK;':'COMMIT;'}`.replaceAll('SELECT1','SELECT 1');
 return{sql,canonicalSource,canonicalSha256,version};
}
async function main(){const args=process.argv.slice(2),target=args[0],expected=args[args.indexOf('--expected-sha256')+1],rehearse=args.includes('--rehearse');if(!['production','staging'].includes(target)||!/^[0-9a-f]{64}$/.test(expected??''))throw Error('Usage: production|staging --expected-sha256 <reviewed raw SHA256> [--rehearse]');
 const filename='20261214114500_net_pos_daily_cash_of_change.sql',bytes=await readFile(path.join('supabase/migrations',filename));if(digest(bytes)!==expected)throw Error('Reviewed net-cash migration checksum changed');
 const prerequisite=JSON.parse(await readFile('scripts/pos-net-cash-prerequisites.json','utf8'));const built=buildPosNetCashSql({target,rehearse,sourceText:bytes.toString('utf8'),prerequisite}),destination='outputs/pos-net-cash';await mkdir(destination,{recursive:true});const stem=target+'-'+(rehearse?'rehearsal':'release');await writeFile(path.join(destination,stem+'.sql'),built.sql);await writeFile(path.join(destination,stem+'-manifest.json'),JSON.stringify({target,rehearse,filename,version:built.version,sha256:digest(bytes),canonicalSha256:built.canonicalSha256,prerequisite:{...prerequisite,body:undefined},requiresEarlierTimezoneVersion:'20261214103000',sourceCommit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),dirty:Boolean(execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim()),financialCallsIncluded:0,historicalRefreshCallsIncluded:0},null,2));console.log('Built exact net-cash reporting metadata bundle; no database contacted.');}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
