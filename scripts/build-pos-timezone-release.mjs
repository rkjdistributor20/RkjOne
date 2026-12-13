// Exact metadata-only release/rehearsal bundle; never connects to a database.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const target = process.argv[2];
if (!['staging', 'production'].includes(target)) throw new Error('Usage: node scripts/build-pos-timezone-release.mjs staging|production [--rehearse]');
const rehearse = process.argv.includes('--rehearse');
const filename = '20261214013000_set_pos_sale_business_timezone.sql';
const bytes = await readFile(path.join(process.cwd(), 'supabase/migrations', filename));
const source = bytes.toString('utf8');
const version = filename.slice(0, 14);
const signatures = [
 'public.process_pos_fiuu_vt_snapshot_sale(uuid)',
 'public.process_pos_sale_internal(uuid,uuid,uuid,jsonb,public.payment_method,numeric,numeric,numeric,text,text,text)',
];
const targets = signatures.map(s => `'${s}'::regprocedure`).join(',');
const catalog = `SELECT p.oid::regprocedure AS routine, md5(pg_get_functiondef(p.oid)) AS definition_md5,
 p.proconfig,p.prosecdef,pg_get_userbyid(p.proowner) AS owner,p.proacl::text AS execute_acl
 FROM pg_proc p WHERE p.oid IN (${targets}) ORDER BY p.oid::regprocedure::text`;
const baselineGuard = target === 'production' ? `
 IF md5(pg_get_functiondef('public.process_pos_fiuu_vt_snapshot_sale(uuid)'::regprocedure))
   <> '39ca0f01a5a682211ec7021a54bd6b64'
 OR md5(pg_get_functiondef('public.process_pos_sale_internal(uuid,uuid,uuid,jsonb,public.payment_method,numeric,numeric,numeric,text,text,text)'::regprocedure))
   <> '6371bac233af29f38729ad4db2f34dde' THEN
   RAISE EXCEPTION 'Production sale processor definition drift: abort exact release'; END IF;` : '';
const verification = `DO $verify$ BEGIN
 IF (SELECT count(*) FROM pg_proc p WHERE p.oid IN (${targets}) AND EXISTS(
   SELECT 1 FROM unnest(p.proconfig) setting WHERE lower(setting)='timezone=asia/kuala_lumpur')) <> 2 THEN
   RAISE EXCEPTION 'Expected two sale routines scoped to MYT'; END IF;
 END $verify$;
 ${catalog};`;
const sql = `-- Exact ${target} ${rehearse ? 'ROLLBACK rehearsal' : 'release'}; confirm project identity first.
-- No financial record, provider, global timezone or aggregator-body change.
BEGIN;
SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
${catalog};
DO $preflight$ BEGIN
 ${baselineGuard}
 IF EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='${version}') THEN
   RAISE EXCEPTION 'Version already recorded: inspect before retry'; END IF;
 IF (SELECT count(*) FROM pg_proc p WHERE p.oid IN (${targets}) AND p.prosecdef
   AND strpos(pg_get_functiondef(p.oid),'Asia/Kuala_Lumpur')>0)<>2 THEN
   RAISE EXCEPTION 'Unexpected sale processor contract: inspect definitions'; END IF;
END $preflight$;
${source.replace(/^(?:BEGIN;|COMMIT;)\s*$/gm, '')}
${verification}
INSERT INTO supabase_migrations.schema_migrations(version,name,statements)
 VALUES('${version}','${filename.slice(15,-4)}',ARRAY[$timezone_source$${source}$timezone_source$]);
SELECT 'POS_TIMEZONE_${rehearse ? 'REHEARSAL' : 'RELEASE'}_PASS' AS result;
${rehearse ? 'ROLLBACK' : 'COMMIT'};
`;
const directory = path.join(process.cwd(), 'outputs/omega');
await mkdir(directory, { recursive: true });
const stem = `${target}-pos-timezone-${rehearse ? 'rehearsal' : 'release'}`;
await writeFile(path.join(directory, `${stem}.sql`), sql);
await writeFile(path.join(directory, `${stem}-manifest.json`), JSON.stringify({ target,rehearse,
 migrations:[{filename,version,sha256:createHash('sha256').update(bytes).digest('hex')}],
 scope:'Function timezone metadata only; no financial data changes',
},null,2));
await writeFile(path.join(directory, 'pos-timezone-verification.sql'), verification);
await writeFile(path.join(directory, 'pos-timezone-preflight.sql'), `${catalog};`);
console.log(`Built ${stem}; no database contacted.`);
