import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/auth/session';
import { assertCanAccessPosBranch, posAccessErrorStatus } from '@/lib/pos/access';
import { assertOfficialPosDevice } from '@/lib/pos/device-auth';
import { getReleaseMetadata } from '@/lib/pwa/release-metadata';
import { enforceRateLimit } from '@/lib/security/rate-limit';
import { createAdminClient } from '@/lib/supabase/admin';

export const preferredRegion = 'syd1';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isTimestamp(value: unknown): value is number {
 return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function parseTiming(body: unknown) {
 if (!body || typeof body !== 'object' || !('handedOffAt' in body) || !('visibleAt' in body)
  || !('status' in body) || !isTimestamp(body.handedOffAt) || !isTimestamp(body.visibleAt)) return null;
 const { handedOffAt, visibleAt, status } = body;
 const started = 'recoveryStartedAt' in body ? body.recoveryStartedAt : null;
 const recoveryToReceiptMs = isTimestamp(started)
  && started <= handedOffAt && visibleAt - started >= 0 && visibleAt - started <= 600_000
  ? visibleAt - started : null;
 if (status === null) return { handedOffAt, visibleAt, status, recoveryToReceiptMs };
 if (!status || typeof status !== 'object' || !('attemptId' in status) || !('nativeReceivedAt' in status)
  || !('webReceivedAt' in status) || !('resultAcceptedAt' in status) || typeof status.attemptId !== 'string'
  || !UUID_PATTERN.test(status.attemptId) || !isTimestamp(status.webReceivedAt)
  || !isTimestamp(status.resultAcceptedAt)
  || (status.nativeReceivedAt !== null && !isTimestamp(status.nativeReceivedAt))) return null;
 return {
  handedOffAt,
  visibleAt,
  recoveryToReceiptMs,
  status: {
   attemptId: status.attemptId,
   nativeReceivedAt: status.nativeReceivedAt,
   webReceivedAt: status.webReceivedAt,
   resultAcceptedAt: status.resultAcceptedAt,
  },
 };
}

export async function POST(request: Request, context: { params: Promise<{ paymentId: string }> }) {
 const profile = await getCurrentProfile();
 if (!profile) return new NextResponse(null, { status: 401 });
 const limited = enforceRateLimit(request, {
  key: 'pos-fiuu-vt-receipt-timing',
  identity: profile.id,
  limit: 30,
  windowMs: 60_000,
 });
 if (limited) return limited;

 const { paymentId } = await context.params;
 if (!UUID_PATTERN.test(paymentId)) return new NextResponse(null, { status: 400 });
 if (!request.headers.get('content-type')?.startsWith('application/json')) {
  return new NextResponse(null, { status: 415 });
 }
 let body: unknown;
 try {
  const raw = await request.text();
  if (raw.length > 1_024) return new NextResponse(null, { status: 413 });
  body = JSON.parse(raw);
 } catch {
  return new NextResponse(null, { status: 400 });
 }
 const timing = parseTiming(body);
 if (!timing) return new NextResponse(null, { status: 400 });
 const { handedOffAt, visibleAt, status } = timing;
 const now = Date.now();
 if (Math.abs(now - visibleAt) > 10 * 60_000 || handedOffAt > visibleAt
  || visibleAt - handedOffAt > 60_000
  || (status && (status.webReceivedAt > status.resultAcceptedAt || status.resultAcceptedAt > handedOffAt
   || visibleAt - status.webReceivedAt > 24 * 60 * 60_000
   || (status.nativeReceivedAt !== null && (status.nativeReceivedAt > status.webReceivedAt
    || visibleAt - status.nativeReceivedAt > 24 * 60 * 60_000))))) {
  return new NextResponse(null, { status: 400 });
 }

 const admin = createAdminClient();
 const { data: payment, error } = await admin.from('pos_online_payments')
  .select('id, branch_id, transaction_id, provider_order_id, sale_payload')
  .eq('id', paymentId)
  .eq('organization_id', profile.organization_id)
  .eq('created_by', profile.id)
  .eq('provider', 'fiuu_vt')
  .eq('status', 'PAID')
  .eq('fiuu_vt_review_required', false)
  .maybeSingle();
 if (error) return new NextResponse(null, { status: 503 });
 if (!payment?.transaction_id) return new NextResponse(null, { status: 404 });

 try {
  await assertCanAccessPosBranch(admin, profile, payment.branch_id);
  const device = await assertOfficialPosDevice(profile, payment.branch_id, { recordSeen: false });
  const payload = payment.sale_payload;
  if (!device.branchCode
   || !payload || typeof payload !== 'object' || Array.isArray(payload)
   || payload.fiuu_device_id !== device.id || payload.fiuu_device_code !== device.deviceCode
   || Number(payload.fiuu_enrollment_generation) !== device.enrollmentGeneration
   || payload.fiuu_branch_code !== device.branchCode) return new NextResponse(null, { status: 403 });

  const attempt = status && await admin.from('pos_fiuu_vt_attempts')
   .select('launched_at, received_at')
   .eq('id', status.attemptId)
   .eq('payment_id', payment.id)
   .eq('provider_order_id', payment.provider_order_id ?? '')
   .eq('op_type', 'STATUS')
   .eq('result_json->>status', '00')
   .eq('result_json->>orderId', payment.provider_order_id ?? '')
   .maybeSingle();
  if (attempt && !attempt.data) return new NextResponse(null, { status: attempt.error ? 503 : 404 });

  console.info('[pos-fiuu-vt] tablet_receipt_timing', {
   branchCode: device.branchCode,
   paymentId: payment.id,
   webCommit: getReleaseMetadata().commitSha,
   fiuuVtVersionCode: device.fiuuVt?.versionCode ?? null,
   handedOffAt,
   visibleAt,
  recoveryToReceiptMs: timing.recoveryToReceiptMs,
   status,
   serverLaunchedAt: attempt?.data?.launched_at ?? null,
   serverReceivedAt: attempt?.data?.received_at ?? null,
  });
  return new NextResponse(null, { status: 204 });
 } catch (accessError) {
  return new NextResponse(null, { status: posAccessErrorStatus(accessError) });
 }
}
