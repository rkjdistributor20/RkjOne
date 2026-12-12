// Synthetic policy reference. No database connection, network call, deletion, or deployment.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const DAY = 86_400_000;
const NOW = '2026-12-12T01:00:00+08:00';
const ORG = 'fixture-org-a';
const OTHER_ORG = 'fixture-org-b';
const TERMINAL_RUNS = new Set(['SUCCEEDED', 'FAILED', 'INTERRUPTED']);

const time = (value) => typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(value)
 ? Date.parse(value) : NaN;
const keyOf = (kind, org, id) => JSON.stringify([kind, org, id]);
const past = (days, delta = 0) => new Date(time(NOW) - days * DAY + delta).toISOString();
const evidence = (id, fields = {}) => ({ id, org: ORG, reviewStatus: 'CLOSED', hqClosedAt: past(91), ...fields });
const log = (id, fields = {}) => ({ id, org: ORG, status: 'SUCCEEDED', finishedAt: past(31), ...fields });
const hold = (id, fields = {}) => ({ id, org: ORG, kind: 'evidence', startedAt: past(3), releasedAt: null, ...fields });
const marker = (id, fields = {}) => ({ id, org: ORG, kind: 'evidence', deletedAt: past(2), ...fields });

function planRetention({ scope, asOf, evidenceRows = [], runRows = [], holds = [] }) {
 const now = time(asOf);
 assert.ok(typeof scope === 'string' && scope.length > 0 && Number.isFinite(now), 'scope and zoned audit time required');
 const activeHolds = new Set(holds.filter((h) => h.org === scope &&
   (!Number.isFinite(time(h.startedAt)) || time(h.startedAt) <= now) &&
   (!Number.isFinite(time(h.releasedAt)) || time(h.releasedAt) > now))
  .map((h) => keyOf(h.kind, h.org, h.id)));
 const expired = (at, days) => Number.isFinite(time(at)) && now - time(at) >= days * DAY;
 return {
  evidenceCandidates: evidenceRows.filter((r) => r.org === scope && r.reviewStatus === 'CLOSED' &&
   expired(r.hqClosedAt, 90) && !activeHolds.has(keyOf('evidence', r.org, r.id))).map((r) => r.id),
  runCandidates: runRows.filter((r) => r.org === scope && TERMINAL_RUNS.has(r.status) &&
   expired(r.finishedAt, 30) && !activeHolds.has(keyOf('run', r.org, r.id))).map((r) => r.id),
 };
}

function restorePreview({ scope, snapshot, deletionMarkers, ledgerVerified }) {
 if (!ledgerVerified || !scope || deletionMarkers.some((r) => r.org === scope &&
   (!r.id || !['evidence', 'run'].includes(r.kind) || !Number.isFinite(time(r.deletedAt))))) {
  return { state: 'KEEP_ISOLATED', suppressed: [] };
 }
 const deleted = new Set(deletionMarkers.filter((r) => r.org === scope && Number.isFinite(time(r.deletedAt)))
  .map((r) => keyOf(r.kind, r.org, r.id)));
 const suppressed = [
  ...snapshot.evidenceRows.filter((r) => r.org === scope && deleted.has(keyOf('evidence', r.org, r.id)))
   .map((r) => ({ kind: 'evidence', id: r.id })),
  ...snapshot.runRows.filter((r) => r.org === scope && deleted.has(keyOf('run', r.org, r.id)))
   .map((r) => ({ kind: 'run', id: r.id })),
 ];
 // This is a rehearsal: report what must be suppressed, do not delete even from the fixture.
 return { state: suppressed.length ? 'SUPPRESSION_REQUIRED' : 'NO_REPLAY_FOUND', suppressed };
}

function canReimport({ scope, messageId, deletionMarkers }) {
 return Boolean(scope && messageId) && !deletionMarkers.some((r) => r.org === scope &&
  r.kind === 'evidence' && r.id === messageId);
}

function backupTarget({ deletedAt, backupExpiresAt, verified }) {
 const deleted = time(deletedAt);
 const expiry = time(backupExpiresAt);
 if (!verified || !Number.isFinite(deleted) || !Number.isFinite(expiry)) return 'UNVERIFIED';
 return expiry <= deleted + 30 * DAY ? 'WITHIN_TARGET' : 'EXCEEDS_TARGET';
}

const dryRun = (options) => planRetention({ scope: ORG, asOf: NOW, ...options });

test('90 days is inclusive from HQ closure, not Gmail receipt or import', () => {
 const rows = [evidence('before', { hqClosedAt: past(90, 1), receivedAt: past(360) }),
  evidence('at', { hqClosedAt: past(90) }), evidence('after', { hqClosedAt: past(90, -1) })];
 assert.deepEqual(dryRun({ evidenceRows: rows }).evidenceCandidates, ['at', 'after']);
});

test('an open case stays out of the candidate list even with an old closure timestamp', () => {
 assert.deepEqual(dryRun({ evidenceRows: [evidence('open', { reviewStatus: 'OPEN' })] }).evidenceCandidates, []);
});

test('missing, future, or unzoned closure dates fail closed', () => {
 const rows = [evidence('unknown', { hqClosedAt: null }), evidence('future', { hqClosedAt: past(-1) }),
  evidence('no-zone', { hqClosedAt: '2026-08-01T00:00:00' })];
 assert.deepEqual(dryRun({ evidenceRows: rows }).evidenceCandidates, []);
});

test('active documented holds override both expiry clocks', () => {
 const result = dryRun({ evidenceRows: [evidence('case-held')], runRows: [log('run-held')],
  holds: [hold('case-held'), hold('run-held', { kind: 'run' })] });
 assert.deepEqual(result, { evidenceCandidates: [], runCandidates: [] });
});

test('released holds return to original expiry; future releases still protect', () => {
 const result = dryRun({ evidenceRows: [evidence('past-due'), evidence('not-due', { hqClosedAt: past(89) }), evidence('still-held')],
  holds: [hold('past-due', { releasedAt: past(0) }), hold('not-due', { releasedAt: past(1) }),
   hold('still-held', { releasedAt: past(-1) })] });
 assert.deepEqual(result.evidenceCandidates, ['past-due']);
});

test('an unparseable hold release cannot authorise deletion', () => {
 assert.deepEqual(dryRun({ evidenceRows: [evidence('hold')], holds: [hold('hold', { releasedAt: 'unknown' })] }).evidenceCandidates, []);
});

test('logs reach 30 days from finished_at, not from started_at', () => {
 const rows = [log('too-new', { startedAt: past(80), finishedAt: past(30, 1) }),
  log('exact', { finishedAt: past(30), status: 'FAILED' }), log('older', { status: 'INTERRUPTED' })];
 assert.deepEqual(dryRun({ runRows: rows }).runCandidates, ['exact', 'older']);
});

test('running, unfinished, and unknown-status runs are never selected', () => {
 const rows = [log('running', { status: 'RUNNING' }), log('unfinished', { finishedAt: null }), log('unknown', { status: '?' })];
 assert.deepEqual(dryRun({ runRows: rows }).runCandidates, []);
});

test('organization scope isolates rows and prevents cross-organization hold collisions', () => {
 const result = dryRun({ evidenceRows: [evidence('same'), evidence('same', { org: OTHER_ORG })],
  runRows: [log('other-run', { org: OTHER_ORG })], holds: [hold('same', { org: OTHER_ORG })] });
 assert.deepEqual(result, { evidenceCandidates: ['same'], runCandidates: [] });
 assert.throws(() => dryRun({ scope: '', evidenceRows: [evidence('same')] }));
});

test('MYT and UTC representations of the same instant produce the same decision', () => {
 const options = { evidenceRows: [evidence('edge', { hqClosedAt: past(90) })], runRows: [log('edge', { finishedAt: past(30) })] };
 assert.deepEqual(dryRun(options), dryRun({ ...options, asOf: new Date(time(NOW)).toISOString() }));
});

const snapshot = {
 evidenceRows: [evidence('removed-notice'), evidence('removed-notice', { org: OTHER_ORG }), evidence('keep')],
 runRows: [log('removed-run'), log('keep-run')],
 posLedger: [{ id: 'original-sale', amount: 1250 }],
 paymentRows: [{ id: 'original-payment', status: 'APPROVED' }],
};
const ledger = [marker('removed-notice'), marker('removed-run', { kind: 'run' }), marker('keep', { org: OTHER_ORG })];

test('a pre-deletion backup only suppresses previously deleted rows in the selected tenant', () => {
 assert.deepEqual(restorePreview({ scope: ORG, snapshot, deletionMarkers: ledger, ledgerVerified: true }), {
  state: 'SUPPRESSION_REQUIRED', suppressed: [{ kind: 'evidence', id: 'removed-notice' }, { kind: 'run', id: 'removed-run' }],
 });
});

test('a restore cannot be reopened without independently verified deletion markers', () => {
 assert.deepEqual(restorePreview({ scope: ORG, snapshot, deletionMarkers: [], ledgerVerified: false }),
  { state: 'KEEP_ISOLATED', suppressed: [] });
});

test('an invalid deletion marker blocks restore release and reimport rather than silently passing', () => {
 const deletionMarkers = [marker('removed-notice', { deletedAt: 'invalid' })];
 assert.deepEqual(restorePreview({ scope: ORG, snapshot, deletionMarkers, ledgerVerified: true }),
  { state: 'KEEP_ISOLATED', suppressed: [] });
 assert.equal(canReimport({ scope: ORG, messageId: 'removed-notice', deletionMarkers }), false);
});

test('an older notice cannot re-enter through a later scan; another tenant is unaffected', () => {
 assert.equal(canReimport({ scope: ORG, messageId: 'removed-notice', deletionMarkers: ledger }), false);
 assert.equal(canReimport({ scope: OTHER_ORG, messageId: 'removed-notice', deletionMarkers: ledger }), true);
 assert.equal(canReimport({ scope: ORG, messageId: 'keep', deletionMarkers: ledger }), true);
});

test('dry run and restore preview leave both fixture snapshots and original POS records unchanged', () => {
 const before = structuredClone({ snapshot, ledger });
 dryRun({ evidenceRows: snapshot.evidenceRows, runRows: snapshot.runRows });
 restorePreview({ scope: ORG, snapshot, deletionMarkers: ledger, ledgerVerified: true });
 assert.deepEqual({ snapshot, ledger }, before);
});

test('backup target is 30 days after active deletion; missing verification is not a pass', () => {
 assert.equal(backupTarget({ deletedAt: past(0), backupExpiresAt: past(-30), verified: true }), 'WITHIN_TARGET');
 assert.equal(backupTarget({ deletedAt: past(0), backupExpiresAt: past(-30, 1), verified: true }), 'EXCEEDS_TARGET');
 assert.equal(backupTarget({ deletedAt: past(0), backupExpiresAt: past(-5), verified: false }), 'UNVERIFIED');
});
