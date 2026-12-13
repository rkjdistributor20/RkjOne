import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

// Disposable PostgreSQL WASM instance; exact public migration functions are
// exercised against synthetic tables. No network, provider or live DB access.
const db = new PGlite();
try {
 await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;');
 const migration = readFileSync(new URL('../migrations/20261213160000_monitor_fiuu_vt_recovery.sql',import.meta.url),'utf8')
  .replace(/^BEGIN;\r?\n/m,'').replace(/^COMMIT;\s*$/m,'');
 const harness = readFileSync(new URL('./fiuu_vt_recovery_monitor_local.sql',import.meta.url),'utf8')
  .replace('CREATE SCHEMA rkj_monitor_qa;','')
  .replaceAll('rkj_monitor_qa.','public.')
  .replace(/^-- MONITOR_MIGRATION$/m,() => migration);
 await db.exec(harness);
 const result = await db.query("SELECT to_regclass('public.pos_fiuu_vt_recovery_observation') IS NULL AS rolled_back");
 if (!result.rows[0]?.rolled_back) throw new Error('Harness did not roll back');
 console.log('PASS: actual PostgreSQL migration, startup roster, invalid config, tenant/role scope, dedup, metric allowlist, stale/reopened alerts, least privilege, invalid counter, rollback');
} catch (error) {
 console.error(error instanceof Error ? error.message : 'SQL harness failed');
 process.exitCode = 1;
} finally {
 await db.close();
}
