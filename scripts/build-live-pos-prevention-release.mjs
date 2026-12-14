// Assemble already reviewed strict controllers into ONE atomic transaction.
// This script never connects to a database or executes a financial operation.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

const directory = 'supabase/releases/20261214-live-prevention';
const manifest = JSON.parse(readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
const hash = value => createHash('sha256').update(value).digest('hex');
const expectedVersions = ['20261214103000', '20261214104500', '20261214113000', '20261214114000', '20261214114500'];
if (manifest.target !== 'production'
 || JSON.stringify(manifest.controllers.map(row => row.version)) !== JSON.stringify(expectedVersions)) throw Error('Exact five reviewed controllers in dependency order required');
const parts = manifest.controllers.map(row => {
 if (!/^[a-z-]+\.sql$/.test(row.file) || !/^20261214\d{6}$/.test(row.version)) throw Error('Unexpected release controller');
 const text = readFileSync(path.join(directory, row.file), 'utf8').replaceAll('\r', '');
 if (hash(text) !== row.sha256 || !/^BEGIN;(?=\s*SET LOCAL)/m.test(text) || !/COMMIT;\s*$/.test(text)) throw Error(`Reviewed controller drift: ${row.file}`);
 // First top-level BEGIN and final COMMIT only. Embedded canonical source
 // literals (including their own BEGIN/COMMIT text) remain byte-for-byte intact.
 return text.replace(/^BEGIN;(?=\s*SET LOCAL)/m, '').replace(/COMMIT;\s*$/, '');
});
const versions = manifest.controllers.map(row => `'${row.version}'`).join(',');
for (const rehearse of [true, false]) {
 const mode = rehearse ? 'REHEARSAL' : 'RELEASE';
 const sql = `-- Reviewed live POS prevention: five strict controllers, one ${mode} transaction.\nBEGIN;\n${parts.join('\n')}\nNOTIFY pgrst, 'reload schema';\nSELECT 'LIVE_PREVENTION_${mode}_PASS' AS result, jsonb_agg(jsonb_build_object('version',version,'name',name,'source_sha256',encode(sha256(convert_to(statements[1],'UTF8')),'hex')) ORDER BY version) AS migrations FROM supabase_migrations.schema_migrations WHERE version IN (${versions});\n${rehearse ? 'ROLLBACK;' : 'COMMIT;'}\n`;
 writeFileSync(path.join(directory, `combined-production-${rehearse ? 'rehearsal' : 'release'}.sql`), sql);
 console.log(`${mode} ${hash(sql)} (${Buffer.byteLength(sql)} bytes). No database contacted.`);
}
