// Logical restore rehearsal only. Both databases are in-memory synthetic SQLite
// fixtures. This does not run a Supabase migration or prove physical backup restoration.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const ORG = 'fixture-hq';
const OTHER = 'fixture-other';
const SNAPSHOT_ID = 'fixture-backup-7';
const LEDGER_SEQUENCE = 42;
const sha = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const rows = (db, table) => db.prepare(`SELECT * FROM ${table} ORDER BY org, id`).all().map((row) => ({ ...row }));

function memoryDatabase(t) {
 const db = new DatabaseSync(':memory:');
 t.after(() => db.close());
 db.exec(`CREATE TABLE evidence (org TEXT, id TEXT, PRIMARY KEY (org, id));
  CREATE TABLE runs (org TEXT, id TEXT, PRIMARY KEY (org, id));
  CREATE TABLE pos (org TEXT, id TEXT, cents INTEGER, PRIMARY KEY (org, id));
  CREATE TABLE controls (org TEXT PRIMARY KEY, emergency_stopped INTEGER, posting_enabled INTEGER CHECK (posting_enabled=0),
   automation_enabled INTEGER, scan_requested INTEGER, lease_id TEXT);`);
 return db;
}

function makeFixture(t) {
 const source = memoryDatabase(t);
 source.exec(`INSERT INTO evidence VALUES ('fixture-hq','notice-expired'), ('fixture-hq','notice-kept'), ('fixture-other','notice-expired');
  INSERT INTO runs VALUES ('fixture-hq','run-expired'), ('fixture-hq','run-kept'), ('fixture-other','run-expired');
  INSERT INTO pos VALUES ('fixture-hq','original-sale',1250), ('fixture-other','other-sale',650);
  INSERT INTO controls VALUES ('fixture-hq',0,0,1,1,'stale-worker');`);
 const snapshot = { id: SNAPSHOT_ID, evidence: rows(source, 'evidence'), runs: rows(source, 'runs'),
  pos: rows(source, 'pos'), controls: source.prepare('SELECT * FROM controls').all().map((row) => ({ ...row })) };
 // These markers are generated after the snapshot and kept outside it. The
 // digest and expected sequence are an independent checkpoint in the fixture.
 const ledger = { sequence: LEDGER_SEQUENCE, items: [
  { org: ORG, kind: 'evidence', id: 'notice-expired' }, { org: ORG, kind: 'runs', id: 'run-expired' },
 ] };
 const checkpoint = { snapshotId: SNAPSHOT_ID, digest: sha(ledger), sequence: LEDGER_SEQUENCE, org: ORG };
 return { source, snapshot, ledger, checkpoint, target: memoryDatabase(t) };
}

function restoreAndReconcile(target, snapshot, ledger, checkpoint) {
 const isVerified = checkpoint?.org === ORG && checkpoint.snapshotId === snapshot?.id &&
  Number.isSafeInteger(checkpoint.sequence) && ledger?.sequence === checkpoint.sequence && sha(ledger) === checkpoint.digest &&
  Array.isArray(ledger.items) && ledger.items.every((item) => item.org === ORG &&
    ['evidence', 'runs'].includes(item.kind) && typeof item.id === 'string' && item.id.length > 0);
 if (!isVerified) return 'KEEP_ISOLATED';

 target.exec('BEGIN');
 try {
  // Quiesce on import: stale settings and leases from the snapshot are not restored.
  target.prepare(`INSERT INTO controls VALUES (?,1,0,0,0,NULL)
   ON CONFLICT (org) DO UPDATE SET emergency_stopped=1, posting_enabled=0,
   automation_enabled=0, scan_requested=0, lease_id=NULL`).run(ORG);
  for (const table of ['evidence', 'runs']) {
   const insert = target.prepare(`INSERT INTO ${table} VALUES (?,?) ON CONFLICT DO NOTHING`);
   for (const row of snapshot[table]) insert.run(row.org, row.id);
  }
  const insertPos = target.prepare('INSERT INTO pos VALUES (?,?,?) ON CONFLICT DO NOTHING');
  for (const row of snapshot.pos) insertPos.run(row.org, row.id, row.cents);
  for (const marker of ledger.items) {
   // Only controlled table names and tenant-scoped fixture IDs reach this DELETE.
   target.prepare(`DELETE FROM ${marker.kind} WHERE org=? AND id=?`).run(ORG, marker.id);
  }
  assert.deepEqual(rows(target, 'pos'), snapshot.pos, 'restored financial fixture must be unchanged');
  target.exec('COMMIT');
  return 'RECONCILED_AND_STOPPED';
 } catch (error) {
  target.exec('ROLLBACK');
  throw error;
 }
}

test('logical backup replay suppresses deleted evidence and logs only for the audited tenant', (t) => {
 const { source, snapshot, ledger, checkpoint, target } = makeFixture(t);
 assert.equal(restoreAndReconcile(target, snapshot, ledger, checkpoint), 'RECONCILED_AND_STOPPED');
 assert.deepEqual(rows(target, 'evidence'), [{ org: ORG, id: 'notice-kept' }, { org: OTHER, id: 'notice-expired' }]);
 assert.deepEqual(rows(target, 'runs'), [{ org: ORG, id: 'run-kept' }, { org: OTHER, id: 'run-expired' }]);
 assert.deepEqual(rows(source, 'evidence'), snapshot.evidence);
 assert.deepEqual(rows(source, 'runs'), snapshot.runs);
 assert.deepEqual(rows(target, 'pos'), snapshot.pos);
});

test('replaying the same snapshot twice is idempotent and discards the stale scan lease', (t) => {
 const { snapshot, ledger, checkpoint, target } = makeFixture(t);
 restoreAndReconcile(target, snapshot, ledger, checkpoint);
 const previous = { evidence: rows(target, 'evidence'), runs: rows(target, 'runs'), pos: rows(target, 'pos') };
 restoreAndReconcile(target, snapshot, ledger, checkpoint);
 assert.deepEqual({ evidence: rows(target, 'evidence'), runs: rows(target, 'runs'), pos: rows(target, 'pos') }, previous);
 assert.deepEqual({ ...target.prepare('SELECT * FROM controls WHERE org=?').get(ORG) },
  { org: ORG, emergency_stopped: 1, posting_enabled: 0, automation_enabled: 0, scan_requested: 0, lease_id: null });
 assert.throws(() => target.prepare('UPDATE controls SET posting_enabled=1 WHERE org=?').run(ORG), /CHECK/);
});

test('missing, modified, stale, or wrong-snapshot checkpoints leave the target isolated', (t) => {
 const { snapshot, ledger, checkpoint, target } = makeFixture(t);
 for (const proof of [null, { ...checkpoint, sequence: 41 }, { ...checkpoint, snapshotId: 'other-backup' },
  { ...checkpoint, digest: sha({ ...ledger, items: [] }) }]) {
  assert.equal(restoreAndReconcile(target, snapshot, ledger, proof), 'KEEP_ISOLATED');
 }
 assert.equal(restoreAndReconcile(target, snapshot, { ...ledger, sequence: 41 }, checkpoint), 'KEEP_ISOLATED');
 assert.deepEqual(rows(target, 'evidence'), []);
 assert.deepEqual(rows(target, 'pos'), []);
});

test('a checkpoint cannot authorize cross-tenant or non-retention table mutation', (t) => {
 const { snapshot, ledger, checkpoint, target } = makeFixture(t);
 for (const invalid of [{ org: OTHER, kind: 'evidence', id: 'notice-expired' }, { org: ORG, kind: 'pos', id: 'original-sale' }]) {
  const suspect = { ...ledger, items: [invalid] };
  assert.equal(restoreAndReconcile(target, snapshot, suspect, { ...checkpoint, digest: sha(suspect) }), 'KEEP_ISOLATED');
 }
 assert.deepEqual(rows(target, 'evidence'), []);
 assert.deepEqual(rows(target, 'pos'), []);
});

test('a conflicting financial target prevents a partial fixture recovery', (t) => {
 const { snapshot, ledger, checkpoint, target } = makeFixture(t);
 target.prepare('INSERT INTO pos VALUES (?,?,?)').run(ORG, 'original-sale', 999);
 assert.throws(() => restoreAndReconcile(target, snapshot, ledger, checkpoint), /financial fixture/);
 assert.deepEqual(rows(target, 'evidence'), []);
 assert.deepEqual(rows(target, 'runs'), []);
 assert.deepEqual(rows(target, 'pos'), [{ org: ORG, id: 'original-sale', cents: 999 }]);
 assert.equal(target.prepare('SELECT count(*) AS count FROM controls').get().count, 0);
});
