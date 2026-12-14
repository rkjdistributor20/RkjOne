// One additive metadata migration only; no payment-specific or financial calls.
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {buildCountAttributionSql} from './build-count-attribution-release.mjs';
const quote=x=>"'"+String(x).replaceAll("'","''")+"'";
const digest=x=>createHash('sha256').update(x).digest('hex');
const additional=new Set(['_pos_fiuu_count_portal_proof(uuid,text)','prepare_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid)','resolve_pos_fiuu_vt_count_attribution(uuid,uuid,uuid,uuid,text,jsonb,text)']);
export function buildLegacyCountAttributionSql({target,rehearse,filename,sourceText,prerequisites}){
 if(prerequisites.length!==16||new Set(prerequisites.map(x=>x.routine)).size!==16||[...additional].some(r=>!prerequisites.some(x=>x.routine===r)))throw Error('Exact sixteen reviewed prerequisite routines required');
 const baseline=prerequisites.filter(x=>!additional.has(x.routine));
 const built=buildCountAttributionSql({target,rehearse,filename,sourceText,prerequisites:baseline});
 const guard=`DO $legacy_dependencies$
 DECLARE expected record;actual record;target regprocedure;
 BEGIN
 FOR expected IN SELECT * FROM jsonb_to_recordset(${quote(JSON.stringify(prerequisites.filter(x=>additional.has(x.routine))))}::jsonb) AS x(routine text,md5 text,owner text,config text[],acl text) LOOP
  target:=to_regprocedure('public.'||expected.routine);
  IF target IS NULL THEN RAISE EXCEPTION 'Legacy prerequisite missing: %',expected.routine;END IF;
  SELECT md5(replace(pg_get_functiondef(p.oid),chr(13),'')) AS md5,pg_get_userbyid(p.proowner) AS owner,p.proconfig AS config,p.proacl::text AS acl INTO actual FROM pg_proc p WHERE p.oid=target;
  IF actual.md5 IS DISTINCT FROM expected.md5 OR actual.owner IS DISTINCT FROM expected.owner OR actual.config IS DISTINCT FROM expected.config OR actual.acl IS DISTINCT FROM expected.acl THEN RAISE EXCEPTION 'Legacy reviewed prerequisite drift: %',expected.routine;END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.pos_fiuu_vt_count_attributions'::regclass AND tgname='fiuu_count_shared_budget') THEN RAISE EXCEPTION 'Shared budget trigger already exists; inspect migration history';END IF;
 END $legacy_dependencies$;`;
 const verify=`DO $legacy_verify$ BEGIN
 IF has_function_privilege('authenticated','public.resolve_pos_fiuu_vt_legacy_count_attribution(uuid,uuid,uuid,jsonb,text,jsonb,text)','EXECUTE')
  OR has_function_privilege('anon','public.prepare_pos_fiuu_vt_legacy_count_attribution(uuid,uuid,uuid,jsonb)','EXECUTE')
  OR NOT has_function_privilege('service_role','public.resolve_pos_fiuu_vt_legacy_count_attribution(uuid,uuid,uuid,jsonb,text,jsonb,text)','EXECUTE')
  OR has_function_privilege('service_role','public._pos_fiuu_legacy_count_pins(uuid,uuid,jsonb)','EXECUTE')
  OR has_function_privilege('service_role','public._check_fiuu_shared_count_budget()','EXECUTE')
  OR has_table_privilege('service_role','public.pos_fiuu_vt_legacy_count_allocations','INSERT')
  OR has_table_privilege('authenticated','public.pos_fiuu_vt_legacy_count_attributions','SELECT')
  OR(SELECT count(*) FROM pg_class WHERE oid IN('public.pos_fiuu_vt_legacy_count_attributions'::regclass,'public.pos_fiuu_vt_legacy_count_allocations'::regclass) AND relrowsecurity AND relforcerowsecurity)<>2
  OR(SELECT count(*) FROM pg_trigger WHERE tgname IN('fiuu_count_shared_budget','fiuu_legacy_count_shared_budget') AND tgenabled='O' AND tgfoid='public._check_fiuu_shared_count_budget()'::regprocedure)<>2 THEN RAISE EXCEPTION 'Legacy attribution ACL/RLS/shared-trigger verification failed';END IF;
 END $legacy_verify$;`;
 return{...built,sql:built.sql.replace('DO $prerequisites$',guard+'\n\nDO $prerequisites$').replace("SELECT 'COUNT_ATTRIBUTION_",verify+"\n\nSELECT 'LEGACY_COUNT_ATTRIBUTION_")};
}
async function main(){
 const args=process.argv.slice(2),target=args[0],expected=args[args.indexOf('--expected-sha256')+1],rehearse=args.includes('--rehearse');
 if(!['production','staging'].includes(target)||!/^[0-9a-f]{64}$/.test(expected??''))throw Error('Usage: staging|production --expected-sha256 <reviewed raw SHA256> [--rehearse]');
 const filename='20261214093000_attribute_legacy_fiuu_count_losses.sql';
 const bytes=await readFile(path.join('supabase/migrations',filename));if(digest(bytes)!==expected)throw Error('Reviewed raw migration checksum changed');
 const prerequisites=JSON.parse(await readFile('scripts/legacy-count-attribution-prerequisites.json','utf8'));
 const built=buildLegacyCountAttributionSql({target,rehearse,filename,sourceText:bytes.toString('utf8'),prerequisites});
 const destination='outputs/legacy-count-attribution';await mkdir(destination,{recursive:true});const stem=target+'-'+(rehearse?'rehearsal':'release');
 await writeFile(path.join(destination,stem+'.sql'),built.sql);
 await writeFile(path.join(destination,stem+'-manifest.json'),JSON.stringify({target,rehearse,filename,version:built.version,sha256:digest(bytes),canonicalSha256:built.canonicalSha256,sourceCommit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),dirty:Boolean(execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim()),prerequisites,financialCallsIncluded:0,sourceCanonicalization:'remove BOM and CR; exact LF source registration verified'},null,2));
 console.log('Built exact additive legacy-count metadata bundle; no database contacted.');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
