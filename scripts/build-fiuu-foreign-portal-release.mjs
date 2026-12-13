// Builds reviewable SQL only. Never connects to a database.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const target=process.argv[2];
if(!['staging','production'].includes(target)) throw new Error('Usage: node scripts/build-fiuu-foreign-portal-release.mjs staging|production [--rehearse]');
const rehearse=process.argv.includes('--rehearse');
const filename='20261214023000_resolve_exact_foreign_fiuu_sale_portal_match.sql';
const source=await readFile(path.join(process.cwd(),'supabase/migrations',filename),'utf8');
const sourceMd5='37db13135d4ac83e786938672afbf9fe';
if(source.includes('\r')||createHash('md5').update(source).digest('hex')!==sourceMd5) throw new Error('Canonical migration source changed: review before bundling');
const version=filename.slice(0,14);
const routine="'public.post_pos_fiuu_vt_closed_shift_review(uuid,uuid,text,text)'::regprocedure";
const contract=`pg_get_userbyid(p.proowner)='postgres' AND p.prosecdef
 AND p.proconfig=ARRAY['search_path=pg_catalog, public','TimeZone=Asia/Kuala_Lumpur']::text[]
 AND p.proacl::text='{postgres=X/postgres}'`;
const preflight=`SELECT p.oid::regprocedure::text AS routine,md5(pg_get_functiondef(p.oid)) AS definition_md5,
 p.proconfig,p.prosecdef,pg_get_userbyid(p.proowner) AS owner,p.proacl::text AS execute_acl,
 md5(replace(pg_get_functiondef(p.oid),chr(13),''))='39e8970d5c7eba03d2fbb7d22008fe9e' AND ${contract} AS exact_baseline_ready
 FROM pg_proc p WHERE p.oid=to_regprocedure('public.post_pos_fiuu_vt_closed_shift_review(uuid,uuid,text,text)');
SELECT to_regprocedure('public.post_pos_fiuu_vt_closed_shift_review(uuid,uuid,text,text)') IS NOT NULL AS prerequisite_exists;
`;
const catalog=`SELECT p.oid::regprocedure::text AS routine,md5(pg_get_functiondef(p.oid)) AS definition_md5,
 md5(p.prosrc) AS body_md5,p.proconfig,p.prosecdef,pg_get_userbyid(p.proowner) AS owner,p.proacl::text AS execute_acl
 FROM pg_proc p WHERE p.oid IN (${routine},'public.is_pos_fiuu_vt_foreign_portal_match(uuid,uuid,text)'::regprocedure)
 ORDER BY p.oid::regprocedure::text;`;
const verification=`DO $verify$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE oid=${routine} AND ${contract})
 OR has_function_privilege('authenticated',${routine},'EXECUTE')
 OR has_function_privilege('service_role','public.is_pos_fiuu_vt_foreign_portal_match(uuid,uuid,text)'::regprocedure,'EXECUTE')
 OR has_function_privilege('anon','public.is_pos_fiuu_vt_foreign_portal_match(uuid,uuid,text)'::regprocedure,'EXECUTE')
 OR has_function_privilege('authenticated','public.is_pos_fiuu_vt_foreign_portal_match(uuid,uuid,text)'::regprocedure,'EXECUTE') THEN
 RAISE EXCEPTION 'Unexpected foreign adjudication privilege contract'; END IF;
END $verify$;
${catalog}`;
const sql=`-- ${target} exact ${rehearse?'ROLLBACK rehearsal':'release'}; confirm project before execution.
-- Metadata only: no payments, inventory, shifts or provider operations are mutated.
BEGIN;
SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
DO $preflight$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure('public.post_pos_fiuu_vt_closed_shift_review(uuid,uuid,text,text)')
 AND ${contract} AND md5(replace(pg_get_functiondef(p.oid),chr(13),''))='39e8970d5c7eba03d2fbb7d22008fe9e') THEN
 RAISE EXCEPTION 'Exact original closed-helper prerequisite or ownership/ACL/config missing'; END IF;
 IF EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='${version}') THEN
 RAISE EXCEPTION 'Version already recorded: inspect before retry'; END IF;
END $preflight$;
${source.replace(/^(?:BEGIN;|COMMIT;)\s*$/gm,'')}
${verification}
DO $register$
DECLARE v_source text:=replace($foreign_source$${source}$foreign_source$,chr(13),'');
BEGIN
 IF md5(v_source)<>'${sourceMd5}' THEN RAISE EXCEPTION 'Canonical migration source checksum mismatch'; END IF;
 INSERT INTO supabase_migrations.schema_migrations(version,name,statements)
 VALUES('${version}','${filename.slice(15,-4)}',ARRAY[v_source]);
 IF NOT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='${version}'
 AND name='${filename.slice(15,-4)}' AND statements=ARRAY[v_source] AND md5(statements[1])='${sourceMd5}') THEN
 RAISE EXCEPTION 'Exact migration registration mismatch'; END IF;
END $register$;
SELECT 'FIUU_FOREIGN_PORTAL_${rehearse?'REHEARSAL':'RELEASE'}_PASS' AS result;
${rehearse?'ROLLBACK':'COMMIT'};
`;
const directory=path.join(process.cwd(),'outputs/omega');await mkdir(directory,{recursive:true});
const stem=`${target}-fiuu-foreign-portal-${rehearse?'rehearsal':'release'}`;
await writeFile(path.join(directory,`${stem}.sql`),sql);
await writeFile(path.join(directory,`${stem}-manifest.json`),JSON.stringify({target,rehearse,
 migrations:[{filename,version,sha256:createHash('sha256').update(source).digest('hex')}],
 scope:'Private audited exact foreign SALE eligibility extension; no financial mutation during migration'},null,2));
await writeFile(path.join(directory,'fiuu-foreign-portal-verification.sql'),verification);
await writeFile(path.join(directory,`${target}-fiuu-foreign-portal-preflight.sql`),preflight);
console.log(`Built ${stem}; no database contacted.`);
