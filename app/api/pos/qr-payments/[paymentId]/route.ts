import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/admin';
import {
 assertCanAccessPosBranch,
 posAccessErrorStatus,
} from '@/lib/pos/access';
import { isFiuuReconciliationExpired } from '@/lib/pos/fiuu';
import {
 buildFiuuCloudEcrReferenceId,
 type FiuuCloudEcrResponse,
} from '@/lib/pos/fiuu-cloudecr';
import { reconcileFiuuCloudEcrLast } from '@/lib/pos/fiuu-cloudecr-runtime';
import type { Json } from '@/types/database';
import { posPaymentFingerprintFromSalePayload } from '@/lib/pos/payment-fingerprint';
import { recoverReportedFiuuVtPayment } from '@/lib/pos/fiuu-vt-reliability';

export const maxDuration = 100;

function providerResultRecord(value: Json | null): Record<string, unknown> | null {
 return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function sanitizedCloudEcrResult(result: FiuuCloudEcrResponse): Json {
 return {
  transType: result.transType,
  posId: result.posId,
  deviceId: result.deviceId,
  referenceId: result.referenceId,
  statusCode: result.statusCode,
  responseCode: result.responseCode,
  responseText: result.responseText,
  softwareVersion: result.softwareVersion,
  terminalSn: result.terminalSn,
  apiVersion: result.apiVersion,
  transData: result.transData ? { ...result.transData } : null,
  signature: result.signature,
  verified_payload: result.verifiedPayload as unknown as Json,
 };
}

export async function GET(
 request: Request,
 context: { params: Promise<{ paymentId: string }> }) {
 const profile = await getCurrentProfile();
 if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

 const { paymentId } = await context.params;
 const service = createAdminClient();
 const paymentSelect =
  'id, branch_id, shift_id, amount_rm, status, provider, gateway_ref, paid_at, transaction_id, expires_at, created_by, provider_result, provider_order_id, provider_transaction_id, provider_sale_reported_at, provider_status_checked_at, fiuu_vt_provider_error_code, fiuu_vt_review_required, fiuu_vt_reconciliation_state, fiuu_vt_cancel_requested_at, fiuu_vt_cashier_released_at, sale_payload' as const;
 const initial = await service.from('pos_online_payments').select(paymentSelect)
  .eq('id', paymentId).eq('organization_id', profile.organization_id).maybeSingle();

 if (initial.error) return NextResponse.json({ error: initial.error.message }, { status: 400 });
 let data = initial.data;
 if (!data) return NextResponse.json({ error: 'QR payment tidak dijumpai' }, { status: 404 });

 try {
  await assertCanAccessPosBranch(service, profile, data.branch_id);
 } catch (err) {
  return NextResponse.json(
   { error: err instanceof Error ? err.message : 'Akses cawangan ditolak' },
   { status: posAccessErrorStatus(err) });
 }

 if (new URL(request.url).searchParams.get('probe') === '1') {
  if (data.provider !== 'fiuu_vt') return new NextResponse(null, { status: 404 });
  return NextResponse.json({ id: data.id, orderId: data.provider_order_id }, {
   headers: { 'Cache-Control': 'no-store, private' },
  });
 }

 if (data.provider === 'fiuu' && data.status === 'REPORTED' && data.gateway_ref) {
  const { error: fulfillError } = await service.rpc('fulfill_pos_fiuu_payment', {
   p_payment_id: data.id,
   p_gateway_ref: data.gateway_ref,
   p_amount: Number(data.amount_rm),
   p_currency: 'MYR',
   p_channel_id: '24',
  });
  if (fulfillError) {
   console.error('[pos-fiuu] reported_fulfillment_retry_failed', {
    paymentId: data.id,
    reason: fulfillError.message.slice(0, 160),
   });
  }

  const refreshed = await service.from('pos_online_payments').select(paymentSelect)
   .eq('id', paymentId).eq('organization_id', profile.organization_id).maybeSingle();
  if (!refreshed.error && refreshed.data) data = refreshed.data;
 }

 if (data.provider === 'fiuu_cloudecr') {
  if (data.status === 'REPORTED') {
   const { error: fulfillError } = await service.rpc('fulfill_pos_fiuu_cloudecr_payment', {
    p_payment_id: data.id,
   });
   if (fulfillError) {
    console.error('[pos-fiuu-cloudecr] reported_fulfillment_retry_failed', {
     paymentId: data.id,
     reason: fulfillError.message.slice(0, 160),
    });
   }
  }

  if (data.status === 'PENDING'
   && data.provider_order_id
   && (!data.expires_at || !isFiuuReconciliationExpired(data.expires_at))) {
   const queryReferenceId = buildFiuuCloudEcrReferenceId(
    `${data.id}:getLast:${randomUUID()}`,
   );
   const { data: claimed, error: claimError } = await service.rpc(
    'claim_pos_fiuu_cloudecr_reconciliation',
    {
     p_payment_id: data.id,
     p_query_reference_id: queryReferenceId,
     p_min_interval_seconds: 180,
    },
   );
   if (claimError) {
    console.error('[pos-fiuu-cloudecr] reconcile_claim_failed', {
     paymentId: data.id,
     reason: claimError.message.slice(0, 160),
    });
   } else if (claimed) {
    try {
     const providerResult = await reconcileFiuuCloudEcrLast({
      queryReferenceId,
      originalReferenceId: data.provider_order_id,
      amountRm: Number(data.amount_rm),
     });
     const safeResult = sanitizedCloudEcrResult(providerResult);
     const checkedAt = new Date().toISOString();
     if (providerResult.statusCode === '00' && providerResult.responseCode === '00') {
      const { error: reportError } = await service.rpc(
       'report_pos_fiuu_cloudecr_payment',
       { p_payment_id: data.id, p_provider_result: safeResult },
      );
      if (reportError) {
       console.error('[pos-fiuu-cloudecr] reconcile_report_failed', {
        paymentId: data.id,
        reason: reportError.message.slice(0, 160),
       });
      } else {
       const { error: fulfillError } = await service.rpc(
        'fulfill_pos_fiuu_cloudecr_payment',
        { p_payment_id: data.id },
       );
       if (fulfillError) {
        console.error('[pos-fiuu-cloudecr] reconcile_fulfillment_failed', {
         paymentId: data.id,
         reason: fulfillError.message.slice(0, 160),
        });
       }
      }
     } else {
      const { data: statusUpdatedPayment, error: statusUpdateError } = await service.from('pos_online_payments').update({
       provider_result: safeResult,
       provider_status_checked_at: checkedAt,
       updated_at: checkedAt,
      })
       .eq('id', data.id)
       .eq('provider', 'fiuu_cloudecr')
       .eq('status', 'PENDING')
       .eq('provider_reconcile_reference_id', queryReferenceId)
       .select('id').maybeSingle();
      if (statusUpdateError || !statusUpdatedPayment) {
       console.error('[pos-fiuu-cloudecr] reconcile_status_update_failed', {
        paymentId: data.id,
        reason: statusUpdateError?.message.slice(0, 160) ?? 'conditional update changed no row',
       });
      }
     }
    } catch (reconcileError) {
     console.error('[pos-fiuu-cloudecr] reconcile_unknown', {
      paymentId: data.id,
      reason: reconcileError instanceof Error ? reconcileError.message.slice(0, 160) : 'unknown',
     });
    }
   }
  }

  const refreshed = await service.from('pos_online_payments').select(paymentSelect)
   .eq('id', paymentId).eq('organization_id', profile.organization_id).maybeSingle();
  if (!refreshed.error && refreshed.data) data = refreshed.data;
 }

 const providerResult = providerResultRecord(data.provider_result);
 const hasStoredVtSuccess = data.provider === 'fiuu_vt'
  && data.status === 'PENDING'
  && providerResult?.opType === 'STATUS'
  && providerResult?.status === '00';
 if (data.provider === 'fiuu_vt' && (data.status === 'REPORTED' || hasStoredVtSuccess)) {
  const outcome = await recoverReportedFiuuVtPayment(service, data);
  if (outcome === 'fulfilled' || outcome === 'already_paid' || outcome === 'quarantined') {
   const refreshed = await service.from('pos_online_payments').select(paymentSelect)
    .eq('id', paymentId).eq('organization_id', profile.organization_id).maybeSingle();
   if (!refreshed.error && refreshed.data) data = refreshed.data;
  }
 }
 const reconciliationExpired = data.provider === 'fiuu_vt'
  && data.status === 'PENDING'
  && Boolean(data.expires_at && isFiuuReconciliationExpired(data.expires_at));
 const payment = data.provider !== 'fiuu'
  && data.provider !== 'fiuu_vt'
  && data.status === 'PENDING'
  && data.expires_at
  && isFiuuReconciliationExpired(data.expires_at)
  ? { ...data, status: 'EXPIRED' }
  : data;

 let result = null;
 if (payment.status === 'PAID' && payment.transaction_id) {
  const { data: receipt } = await service
   .from('pos_receipts')
   .select('receipt_data')
   .eq('transaction_id', payment.transaction_id)
   .maybeSingle();
  result = receipt?.receipt_data ?? null;
 }

 const latestProviderResult = providerResultRecord(payment.provider_result);
 return NextResponse.json({
  payment: {
   id: payment.id,
   branch_id: payment.branch_id,
   shift_id: payment.shift_id,
   provider: payment.provider,
   provider_order_id: payment.provider_order_id,
   amount_rm: payment.amount_rm,
   status: payment.status,
   gateway_ref: payment.gateway_ref,
   paid_at: payment.paid_at,
   transaction_id: payment.transaction_id,
   expires_at: payment.expires_at,
   reconciliation_expired: reconciliationExpired,
   fiuu_vt_review_required: payment.fiuu_vt_review_required,
   fiuu_vt_reconciliation_state: payment.fiuu_vt_reconciliation_state,
   fiuu_vt_cancel_requested_at: payment.fiuu_vt_cancel_requested_at,
   fiuu_vt_cashier_released_at: payment.fiuu_vt_cashier_released_at,
   // Expose only the retry signal, not the provider callback payload.
   fiuu_vt_status_offline: payment.provider === 'fiuu_vt'
    && payment.status === 'PENDING'
    && !payment.fiuu_vt_review_required && !payment.fiuu_vt_cashier_released_at
    && (payment.fiuu_vt_provider_error_code === '-100'
     || (latestProviderResult?.kind === 'ERROR' && latestProviderResult?.opType === 'SALE'
      && latestProviderResult?.errorCode === '-100')),
   cancellation_phase: payment.status === 'CANCELLED'
    ? 'CANCELLED_CONFIRMED'
    : payment.fiuu_vt_cancel_requested_at
     ? 'CANCEL_REQUESTED'
     : ['FAILED', 'EXPIRED', 'QUARANTINED'].includes(payment.status)
      ? 'TERMINAL'
      : 'NONE',
   cart_fingerprint: posPaymentFingerprintFromSalePayload(payment.sale_payload),
  },
  result,
 }, {
  headers: { 'Cache-Control': 'no-store, private' },
 });
}
