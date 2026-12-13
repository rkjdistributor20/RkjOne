// Build an exact, reviewable SQL manifest. This script never connects to a DB.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const target = process.argv[2];
if (!['staging', 'production'].includes(target)) {
 throw new Error('Usage: node scripts/build-omega-release.mjs staging|production [--rehearse]');
}
const rehearse = process.argv.includes('--rehearse');
const filenames = [
 '20261213091000_validate_aggregate_pos_inventory.sql',
 '20261213100000_preserve_fiuu_vt_captured_pricing.sql',
 '20261213110000_protect_inventory_ledger_writes.sql',
 '20261213160000_monitor_fiuu_vt_recovery.sql',
];
const root = process.cwd();
const entries = await Promise.all(filenames.map(async filename => {
 const bytes = await readFile(path.join(root, 'supabase/migrations', filename));
 return { filename, version: filename.slice(0, 14), sha256: createHash('sha256').update(bytes).digest('hex'), sql: bytes.toString('utf8') };
}));
const stockHash = target === 'production' ? '8549a3e1bb1aaaccafc3a04a39704850' : '180b5ddcf7cb559149e41b519f1e90d2';
const sql = [
 `-- RKJ OMEGA exact ${target} ${rehearse ? 'ROLLBACK rehearsal' : 'release'}. Confirm project in dashboard before execution.`,
 `-- No provider operations, business-record updates, or generic migration push.`,
 `BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='2min';`,
 `DO $preflight$ BEGIN
 IF md5(pg_get_functiondef('public.fulfill_pos_fiuu_vt_payment(uuid,text,text,numeric,text,text,jsonb,uuid)'::regprocedure)) <> '2688444ab00fffe6b2d64b6f2b0d83d9'
 OR md5(pg_get_functiondef('public.validate_pos_sale_stock(uuid,jsonb)'::regprocedure)) <> '${stockHash}' THEN
 RAISE EXCEPTION 'Target definition drift: abort exact release'; END IF;
 IF EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version IN (${entries.map(e => `'${e.version}'`).join(',')})) THEN
 RAISE EXCEPTION 'Release version already recorded: inspect before retry'; END IF;
 END $preflight$;`,
 ...entries.flatMap(entry => [
  `-- FILE ${entry.filename} SHA256 ${entry.sha256}`,
  entry.sql.replace(/^\uFEFF/, '').replace(/^(?:BEGIN;|COMMIT;)\s*$/gm, ''),
  `INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES ('${entry.version}','${entry.filename.slice(15, -4)}',ARRAY[$omega_sql$${entry.sql}$omega_sql$]);`,
 ]),
 `SELECT 'OMEGA_${rehearse ? 'REHEARSAL' : 'RELEASE'}_PASS' AS result, count(*) AS exact_versions FROM supabase_migrations.schema_migrations WHERE version IN (${entries.map(e => `'${e.version}'`).join(',')});`,
 rehearse ? 'ROLLBACK;' : 'COMMIT;',
];
const out = path.join(root, 'outputs/omega');
await mkdir(out, { recursive: true });
const stem = `${target}-${rehearse ? 'rehearsal' : 'release'}`;
await writeFile(path.join(out, `${stem}.sql`), sql.join('\n\n'));
await writeFile(path.join(out, `${stem}-manifest.json`), JSON.stringify({ target, rehearse, baselineCommit: '6475964', migrations: entries.map(({ sql: _sql, ...entry }) => entry) }, null, 2));
console.log(`Built ${stem}: ${entries.length} exact migrations. No database contacted.`);
