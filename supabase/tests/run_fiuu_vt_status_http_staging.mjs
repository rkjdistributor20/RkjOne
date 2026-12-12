// Synthetic QA only. From this checkout, pass the absolute Supabase CLI executable.
// Boots the actual Next.js route on loopback; the only remote destination is staging.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { setTimeout } from 'node:timers/promises';

const cli = process.argv[2];
if (!cli || !isAbsolute(cli)) throw Error('Pass the absolute staging CLI path');
const ref = 'lktggxwgaormnzfwcogx';
const host = `https://${ref}.supabase.co`;
const port = 3397;
const origin = `http://127.0.0.1:${port}`;
const endpoint = origin + '/api/pos/fiuu-vt/status-evidence';
const signature = 'public.record_fiuu_vt_status_scan_evidence(uuid,uuid,uuid,uuid,text,integer,text,text)';
const org = 'd1fd89c1-80a4-49ba-bc1a-36aa5e7300d1';
const prod = '4c6a2501-151c-42b3-b63f-41ccfca29420';
const [branch, device, shift, payment, attempt] = Array.from({ length: 5 }, () => randomUUID());
const order = 'RKJ_' + payment.replaceAll('-', '').toUpperCase();
const tag = 'QA-STATUS-HTTP-' + payment;
const key = randomBytes(32);
const statusPayload = { opType: 'STATUS', organizationId: org, branchId: branch, paymentId: payment,
 attemptId: attempt, orderId: order, amountCents: 250, currency: 'MYR', status: '00', transactionId: tag };
const report = { staging: ref, scenarios: {} };
const migration = readFileSync('supabase/migrations/20261212145500_isolate_fiuu_vt_status_scan_evidence.sql', 'utf8');

function remote(args, label) {
 const result = spawnSync(cli, [...args, `--remote=${ref}`, '--output', 'json'],
  { encoding: 'utf8', timeout: 45000, windowsHide: true });
 if (result.status !== 0 || !result.stderr?.includes(`(${ref})`)) {
  // Only report diagnostic lines from SQL, never from the credential command.
  const details = args[0] === 'db'
   ? (result.stderr + '\n' + result.stdout).split('\n')
    .filter(line => /error|failed|denied|refus|unable|cannot|invalid|requires/i.test(line))
    .slice(0, 3).join(' ').slice(0, 400)
   : '';
  throw Error(`${label}: staging CLI failed (exit ${result.status}, ${result.error?.code ?? 'no spawn error'}) ${details}`);
 }
 return JSON.parse(result.stdout);
}
const sql = (query, label, write = false) => remote(['db', 'query', write ? '--yes' : '--read-only', query], label).rows[0];
const snapshot = `SELECT
 (SELECT count(*) FROM public.pos_online_payments) AS payments,
 (SELECT count(*) FROM public.pos_transactions) AS pos,
 (SELECT count(*) FROM public.pos_fiuu_vt_attempts) AS attempts,
 (SELECT count(*) FROM public.pos_online_payments WHERE organization_id='${org}') AS qa_payments,
 (SELECT count(*) FROM public.branches WHERE organization_id='${org}' AND branch_code='BR001') AS qa_branch,
 (SELECT count(*) FROM cron.job WHERE active) AS active_cron,
 to_regnamespace('fiuu_vt_status_scan') IS NULL AS schema_absent,
 to_regprocedure('${signature}') IS NULL AS rpc_absent,
 EXISTS(SELECT 1 FROM public.organizations WHERE id='${org}' AND code='QA-FIUU-676C140' AND status='ACTIVE') AS qa_org,
 NOT EXISTS(SELECT 1 FROM public.organizations WHERE id='${prod}') AS no_live_org,
 jsonb_build_array(
  (SELECT md5(coalesce(string_agg(to_jsonb(t)::text, ',' ORDER BY t.id), '')) FROM public.pos_online_payments t),
  (SELECT md5(coalesce(string_agg(to_jsonb(t)::text, ',' ORDER BY t.id), '')) FROM public.pos_fiuu_vt_attempts t),
  (SELECT md5(coalesce(string_agg(to_jsonb(t)::text, ',' ORDER BY t.id), '')) FROM public.pos_transactions t),
  (SELECT md5(coalesce(string_agg(to_jsonb(t)::text, ',' ORDER BY t.id), '')) FROM public.pos_transaction_items t),
  (SELECT md5(coalesce(string_agg(to_jsonb(t)::text, ',' ORDER BY t.id), '')) FROM public.pos_receipts t),
  (SELECT md5(coalesce(string_agg(to_jsonb(t)::text, ',' ORDER BY t.id), '')) FROM public.stock_movements t),
  (SELECT md5(coalesce(string_agg(to_jsonb(t)::text, ',' ORDER BY t.id), '')) FROM public.pos_shifts t),
  (SELECT md5(coalesce(string_agg(to_jsonb(t)::text, ',' ORDER BY t.id), '')) FROM public.pos_devices t),
  (SELECT md5(coalesce(string_agg(to_jsonb(t)::text, ',' ORDER BY t.id), '')) FROM public.branches t)
 ) AS digests;`;
const before = sql(snapshot, 'preflight');
assert(before.qa_org && before.no_live_org && before.schema_absent && before.rpc_absent
 && [before.qa_payments, before.qa_branch, before.active_cron].every(x => x === 0), 'Isolated staging guard failed');
const keys = remote(['projects', 'api-keys', '--reveal'], 'keys');
function stageKey(role) {
 const value = keys.find(k => k.name === role)?.api_key;
 const claims = value?.split('.').length === 3 ? JSON.parse(Buffer.from(value.split('.')[1], 'base64url')) : {};
 assert(claims.ref === ref && claims.role === role, 'Non-staging credential refused');
 return value;
}
const identityGuard = `IF NOT EXISTS(SELECT 1 FROM public.organizations WHERE id='${org}' AND code='QA-FIUU-676C140')
 OR EXISTS(SELECT 1 FROM public.organizations WHERE id='${prod}') THEN RAISE EXCEPTION 'Wrong target'; END IF;`;
const setup = `
BEGIN;
SET LOCAL lock_timeout='5s';
DO $fixture$
DECLARE region uuid; actor uuid; opened jsonb;
BEGIN
 ${identityGuard}
 IF EXISTS(SELECT 1 FROM public.branches WHERE organization_id='${org}' AND branch_code='BR001')
   OR EXISTS(SELECT 1 FROM public.pos_online_payments WHERE organization_id='${org}')
   OR EXISTS(SELECT 1 FROM cron.job WHERE active)
   OR to_regnamespace('fiuu_vt_status_scan') IS NOT NULL OR to_regprocedure('${signature}') IS NOT NULL
 THEN RAISE EXCEPTION 'Fixture guard failed'; END IF;
 SELECT region_id INTO STRICT region FROM public.branches WHERE organization_id='${org}' AND branch_code='QA-FIUU-A';
 SELECT id INTO STRICT actor FROM public.profiles WHERE organization_id='${org}'
  AND role='STAFF' AND status='ACTIVE' AND email='qa-fiuu-676c140-staff@example.invalid';
 INSERT INTO public.branches(id,organization_id,region_id,branch_code,branch_name,status)
   VALUES('${branch}','${org}',region,'BR001','${tag}','ACTIVE');
 INSERT INTO public.pos_devices(id,organization_id,branch_id,device_code,device_name,status,enrolled_at,enrolled_by,asset_verified_at,asset_verified_by,serial_number,imei,enrollment_generation,metadata,created_by)
   VALUES('${device}','${org}','${branch}','${tag}','Synthetic STATUS evidence device','ACTIVE',now(),actor,now(),actor,
    '${tag}','9999999999'||lpad(floor(random()*100000)::text,5,'0'),1,'{"official_hardware_profile":"SAMSUNG_TAB_S10_LITE_5G_128"}',actor);
 INSERT INTO public.pos_shifts(id,organization_id,branch_id,shift_number,opened_by,status,opening_cash)
   VALUES('${shift}','${org}','${branch}','${tag}',actor,'OPEN',0);
 INSERT INTO public.pos_online_payments(id,organization_id,branch_id,shift_id,amount_rm,status,provider,sale_payload,created_by,expires_at,provider_order_id)
   VALUES('${payment}','${org}','${branch}','${shift}',2.50,'PENDING','fiuu_vt',
    jsonb_build_object('branchId','${branch}','shiftId','${shift}','qr_amount',2.50,'fiuu_branch_code','BR001',
     'fiuu_device_id','${device}','fiuu_device_code','${tag}','fiuu_enrollment_generation',1),
    actor,now()+interval '5 minutes','${order}');
 UPDATE public.pos_online_payments SET status='QUARANTINED', fiuu_vt_review_required=true,
   fiuu_vt_reconciliation_state='PROVIDER_ERROR_REVIEW'
   WHERE id='${payment}' AND organization_id='${org}' AND branch_id='${branch}';
 opened := public.claim_pos_fiuu_vt_review_status_lease(
   '${payment}','${attempt}','a-${attempt.replaceAll('-', '')}.fiuu-vt.rkj.one',gen_random_uuid(),actor);
 IF opened->>'outcome' IS DISTINCT FROM 'LAUNCH' OR opened#>>'{attempt,id}' IS DISTINCT FROM '${attempt}'
 THEN RAISE EXCEPTION 'Synthetic STATUS not prepared'; END IF;
END $fixture$;
${migration}
COMMENT ON SCHEMA fiuu_vt_status_scan IS '${tag}';
NOTIFY pgrst, 'reload schema';
COMMIT;
SELECT NOT has_function_privilege('anon','${signature}','execute')
 AND NOT has_function_privilege('authenticated','${signature}','execute')
 AND has_function_privilege('service_role','${signature}','execute') AS restricted_rpc;
`;
const rollback = `
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
 ${identityGuard}
 IF to_regnamespace('fiuu_vt_status_scan') IS NULL AND to_regprocedure('${signature}') IS NULL THEN RETURN; END IF;
 IF obj_description(to_regnamespace('fiuu_vt_status_scan')::oid,'pg_namespace') IS DISTINCT FROM '${tag}'
   OR EXISTS(SELECT 1 FROM fiuu_vt_status_scan.evidence
      WHERE attempt_id<>'${attempt}' OR organization_id<>'${org}' OR branch_id<>'${branch}' OR payment_id<>'${payment}')
   OR EXISTS(SELECT 1 FROM public.pos_transactions WHERE organization_id='${org}' AND branch_id='${branch}')
 THEN RAISE EXCEPTION 'Rollback refused: non-fixture schema or rows'; END IF;
 DROP FUNCTION ${signature};
 DROP TABLE fiuu_vt_status_scan.evidence;
 DROP SCHEMA fiuu_vt_status_scan;
 DELETE FROM public.pos_fiuu_vt_attempts a WHERE a.id='${attempt}' AND a.payment_id='${payment}'
   AND EXISTS(SELECT 1 FROM public.pos_online_payments p WHERE p.id=a.payment_id AND p.organization_id='${org}' AND p.branch_id='${branch}' AND p.provider_order_id='${order}');
 DELETE FROM public.pos_online_payments WHERE id='${payment}' AND organization_id='${org}' AND branch_id='${branch}'
   AND provider_order_id='${order}' AND status='QUARANTINED' AND transaction_id IS NULL AND paid_at IS NULL;
 DELETE FROM public.pos_shifts WHERE id='${shift}' AND organization_id='${org}' AND shift_number='${tag}';
 DELETE FROM public.pos_devices WHERE id='${device}' AND organization_id='${org}' AND device_code='${tag}';
 DELETE FROM public.branches WHERE id='${branch}' AND organization_id='${org}' AND branch_name='${tag}';
 IF EXISTS(SELECT 1 FROM public.pos_online_payments WHERE id='${payment}')
  OR EXISTS(SELECT 1 FROM public.pos_fiuu_vt_attempts WHERE id='${attempt}')
  OR EXISTS(SELECT 1 FROM public.pos_shifts WHERE id='${shift}')
  OR EXISTS(SELECT 1 FROM public.pos_devices WHERE id='${device}')
  OR EXISTS(SELECT 1 FROM public.branches WHERE id='${branch}')
 THEN RAISE EXCEPTION 'Rollback incomplete'; END IF;
END $guard$;
NOTIFY pgrst, 'reload schema';
COMMIT;
SELECT NOT EXISTS(SELECT 1 FROM public.branches WHERE id='${branch}') AS rolled_back;
`;
const inspect = `SELECT
 (SELECT count(*) FROM fiuu_vt_status_scan.evidence) AS entries,
 (SELECT count(*) FROM fiuu_vt_status_scan.evidence WHERE attempt_id='${attempt}' AND payment_id='${payment}'
   AND organization_id='${org}' AND branch_id='${branch}' AND provider_order_id='${order}'
   AND provider_transaction_id='${tag}' AND provider_status='00' AND amount_cents=250) AS matches,
 (SELECT count(*) FROM public.pos_transactions WHERE organization_id='${org}') AS qa_pos,
 (SELECT md5(to_jsonb(p)::text) FROM public.pos_online_payments p WHERE id='${payment}'
   AND status='QUARANTINED' AND transaction_id IS NULL AND paid_at IS NULL) AS payment_snapshot,
 (SELECT md5(to_jsonb(a)::text) FROM public.pos_fiuu_vt_attempts a WHERE id='${attempt}'
   AND state='PREPARED' AND reconciliation_purpose='NATIVE_RELEASE'
   AND result_fingerprint IS NULL AND result_json IS NULL) AS attempt_snapshot;`;

async function send(payload, options = {}) {
 const timestamp = String(Math.floor(Date.now() / 1000) + (options.offset ?? 0));
 const text = JSON.stringify(payload);
 const mac = createHmac('sha256', options.key ?? key)
  .update(`rkj-vt-status-evidence/v1.${timestamp}.`).update(options.signedBody ?? text).digest('hex');
 return fetch(endpoint, {
  method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15000), body: text,
  headers: { 'content-type': 'application/json', ...(options.unsigned ? {} :
   { 'x-rkj-status-timestamp': timestamp, 'x-rkj-status-signature': `v1=${mac}` }) },
 });
}

async function expectStatus(label, payload, code, outcome, options) {
 const response = await send(payload, options);
 assert.equal(response.status, code, label);
 assert.deepEqual(await response.json(), { outcome }, label);
 assert(response.headers.get('cache-control')?.split(',').some(directive => directive.trim() === 'no-store'));
 report.scenarios[label] = code;
}

let app, startedSetup = false;
try {
 assert(!(await fetch(origin, { signal: AbortSignal.timeout(500) }).catch(() => null)), 'Loopback port already in use');
 // Supply only basic runtime variables plus staging credentials; no Fiuu/Gmail environment is inherited.
 const childEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  /^(path|systemroot|windir|comspec|pathext|temp|tmp|userprofile|localappdata|appdata|homedrive|homepath)$/i.test(name)));
 app = spawn(process.execPath,
  ['node_modules/next/dist/bin/next', 'dev', '--webpack', '--hostname', '127.0.0.1', '--port', String(port)],
  { windowsHide: true, stdio: 'ignore', env: {
   ...childEnv, NEXT_TELEMETRY_DISABLED: '1', NEXT_PUBLIC_APP_URL: origin, NEXT_PUBLIC_SUPABASE_URL: host,
   NEXT_PUBLIC_SUPABASE_ANON_KEY: stageKey('anon'), SUPABASE_SERVICE_ROLE_KEY: stageKey('service_role'),
   FIUU_VT_STATUS_SCAN_MODE: 'evidence-only', FIUU_VT_STATUS_SCAN_ORG_ID: org,
   FIUU_VT_STATUS_SCAN_BRANCH_ID: branch, FIUU_VT_STATUS_SCAN_KEY_HEX: key.toString('hex'),
  } });
 for (let i = 0; ; i++) {
  if (app.exitCode !== null || i >= 55) throw Error('Loopback Next.js did not become ready');
  const probe = await fetch(origin + '/api/release', { signal: AbortSignal.timeout(1500) }).catch(() => null);
  if (probe?.ok) break;
  await setTimeout(500);
 }
 await expectStatus('unsigned', statusPayload, 401, 'NOT_AUTHORIZED', { unsigned: true });
 startedSetup = true;
 assert.equal(sql(setup, 'staging setup', true).restricted_rpc, true, 'RPC privileges');
 report.restricted_rpc = true;
 const fixtureBefore = sql(inspect, 'before HTTP');
 assert(fixtureBefore.entries === 0 && fixtureBefore.payment_snapshot && fixtureBefore.attempt_snapshot && fixtureBefore.qa_pos === 0);

 await expectStatus('invalid_signature', statusPayload, 401, 'NOT_AUTHORIZED', { key: randomBytes(32) });
 await expectStatus('tampered_body', { ...statusPayload, amountCents: 251 }, 401, 'NOT_AUTHORIZED',
  { signedBody: JSON.stringify(statusPayload) });
 await expectStatus('expired_envelope', statusPayload, 401, 'NOT_AUTHORIZED', { offset: -180 });
 await expectStatus('wrong_branch', { ...statusPayload, branchId: randomUUID() }, 403, 'OUT_OF_SCOPE');
 await expectStatus('non_status', { ...statusPayload, opType: 'SALE' }, 422, 'INVALID_STATUS');
 await expectStatus('wrong_order', { ...statusPayload, orderId: 'RKJ_WRONGORDER' }, 404, 'OUT_OF_SCOPE');
 await expectStatus('wrong_lease', { ...statusPayload, attemptId: randomUUID() }, 404, 'OUT_OF_SCOPE');
 assert.deepEqual(sql(inspect, 'after rejection checks'), fixtureBefore, 'Rejected events must not write');

 await expectStatus('valid_evidence', statusPayload, 202, 'STORED');
 await expectStatus('duplicate', statusPayload, 200, 'DUPLICATE');
 await expectStatus('conflict', { ...statusPayload, transactionId: 'QA-CONFLICT' }, 409, 'CONFLICT');
 assert.deepEqual(sql(inspect, 'after accepted evidence'), { ...fixtureBefore, entries: 1, matches: 1 },
  'Only one separate evidence row may change; native attempt and quarantine remain unchanged');
 report.native_quarantine_and_lease_unchanged = true;
} finally {
 try {
  if (startedSetup) {
   assert.equal(sql(rollback, 'staging rollback', true).rolled_back, true);
   const after = sql(snapshot, 'independent post-rollback');
   assert.deepEqual(after, before, 'Whole staging snapshot must equal baseline');
   report.rollback = { payments: after.payments, pos: after.pos, attempts: after.attempts, qa_payments: after.qa_payments,
    qa_branch: after.qa_branch, active_cron: after.active_cron, schema_removed: after.schema_absent, rpc_removed: after.rpc_absent };
   if (app?.exitCode === null) await expectStatus('signed_after_rollback', statusPayload, 503, 'EVIDENCE_UNAVAILABLE');
   console.log(JSON.stringify(report, null, 2));
  }
 } finally {
  if (app?.pid && app.exitCode === null) {
   if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
   else app.kill('SIGTERM');
  }
 }
}
