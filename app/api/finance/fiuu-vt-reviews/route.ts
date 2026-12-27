import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Json } from '@/types/database';

const REVIEW_ROLES = new Set(['SUPER_ADMIN', 'ADMIN', 'FINANCE']);
const SENSITIVE_KEY_PATTERN = /(secret|password|token|credential|authorization|signature|api[_-]?key)/i;

const REVIEW_COLUMNS = `
 id,
 amount_rm,
 status,
 provider_order_id,
 created_at,
 expires_at,
 fiuu_vt_cashier_released_at,
 fiuu_vt_provider_error_code,
 fiuu_vt_provider_error_count,
 fiuu_vt_provider_error_at,
 fiuu_vt_reconciliation_state,
 fiuu_vt_review_archived_at,
 fiuu_vt_review_evidence,
 provider_transaction_id,
 provider_result,
 provider_confirmed_at,
 provider_confirmed_by,
 paid_at,
 failed_at,
 transaction_id,
 branch:branches(branch_code, branch_name)
`;

function providerEvidenceSummary(value: Json | null | undefined) {
 if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
 const operation = value.opType;
 if (operation !== 'SALE' && operation !== 'STATUS' && operation !== 'VOID') return null;
 const code = value.errorCode;
 const status = value.status;
 return {
  operation,
  error_code: typeof code === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(code) ? code : null,
  status_code: typeof status === 'string' && /^\d{2}$/.test(status) ? status : null,
 };
}

function sanitizeEvidence(value: Json, depth = 0): unknown {
 if (depth > 6) return '[dipendekkan]';
 if (value === null || typeof value !== 'object') return value;
 if (Array.isArray(value)) {
 return value.slice(0, 50).map((item) => sanitizeEvidence(item, depth + 1));
 }

 return Object.fromEntries(
 Object.entries(value)
 .slice(0, 100)
 .map(([key, item]) => [
 key,
 SENSITIVE_KEY_PATTERN.test(key)
 ? '[DILINDUNGI]'
 : sanitizeEvidence(item ?? null, depth + 1),
 ]));
}

function hasMatchedStatus(evidence: Json, latest: Json, transactionId: string | null): boolean {
 if (!transactionId || !evidence || typeof evidence !== 'object' || Array.isArray(evidence)
  || !latest || typeof latest !== 'object' || Array.isArray(latest)) return false;
 const match = evidence.automaticStatusValidated;
 return Boolean(match && typeof match === 'object' && !Array.isArray(match)
  && match.source === 'REGISTERED_VT_STATUS' && match.providerTransactionId === transactionId
  && latest.opType === 'STATUS' && latest.status === '00' && latest.transactionId === transactionId);
}

export async function GET(request: Request) {
 const profile = await getCurrentProfile();
 if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
 if (!REVIEW_ROLES.has(profile.role)) {
 return NextResponse.json({ error: 'Tiada akses semakan Fiuu VT' }, { status: 403 });
 }

 const { searchParams } = new URL(request.url);
 const orderId = searchParams.get('orderId')?.trim().toUpperCase();
 const archived = searchParams.get('archived') === '1' && !orderId;
 if (orderId !== undefined && !/^RKJ_[0-9A-F]{32}$/.test(orderId)) {
  return NextResponse.json({ error: 'Masukkan Order ID RKJ penuh.' }, { status: 400 });
 }
 const requestedLimit = Number(searchParams.get('limit') ?? 100);
 const limit = Number.isFinite(requestedLimit)
 ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 100)
 : 100;
 const db = createAdminClient();
 const scope = () => {
  const query = db.from('pos_online_payments').select(REVIEW_COLUMNS, { count: 'exact' })
   .eq('organization_id', profile.organization_id)
   .eq('provider', 'fiuu_vt');
  if (orderId) return query.eq('provider_order_id', orderId);
  return archived ? query.not('fiuu_vt_review_archived_at', 'is', null) : query.is('fiuu_vt_review_archived_at', null);
 };
 const now = Date.now();
 const recentSaleError = new Date(now - 24 * 60 * 60 * 1000).toISOString();
 const expiredAt = new Date(now).toISOString();
 const stalledAt = new Date(now - 20 * 60 * 1000).toISOString();
 const stalledWithoutExpiryAt = new Date(now - 35 * 60 * 1000).toISOString();
 const lockedAttention = [
  `and(provider_sale_reported_at.not.is.null,fiuu_vt_provider_error_count.gt.0,expires_at.lte.${expiredAt})`,
  `and(provider_sale_reported_at.is.null,provider_result->>opType.eq.SALE,provider_result->>errorCode.not.is.null,created_at.gte.${recentSaleError},expires_at.lte.${expiredAt})`,
  `expires_at.lte.${stalledAt}`,
  `and(expires_at.is.null,created_at.lte.${stalledWithoutExpiryAt})`,
 ].join(',');
 const releasedAttention = orderId
  ? 'fiuu_vt_cashier_released_at.not.is.null'
  : `and(fiuu_vt_cashier_released_at.not.is.null,or(expires_at.lte.${expiredAt},and(expires_at.is.null,created_at.lte.${stalledWithoutExpiryAt})))`;

 const scopedReviews = scope();
 const reviewQueue = archived ? scopedReviews : orderId
  ? scopedReviews.or('and(status.in.(QUARANTINED,PAID),fiuu_vt_review_required.eq.true,fiuu_vt_review_resolved_at.is.null),fiuu_vt_review_archived_at.not.is.null')
  : scopedReviews
   .in('status', ['QUARANTINED', 'PAID'])
   .eq('fiuu_vt_review_required', true)
   .is('fiuu_vt_review_resolved_at', null);
 const [quarantine, awaitingProvider] = await Promise.all([
  reviewQueue.order('created_at', { ascending: true }).limit(limit),
  // Visibility only. A SALE error with no later result is not proof the
  // customer was not charged. Give HQ the original reference before the
  // cashier sends it to quarantine; never release the lane from this read.
  archived ? Promise.resolve({ data: [], count: 0, error: null }) : scope()
   .eq('status', 'PENDING')
   .eq('fiuu_vt_review_required', false)
   .or(`and(fiuu_vt_cashier_released_at.is.null,or(${lockedAttention})),${releasedAttention}`)
   .is('paid_at', null)
   .is('transaction_id', null)
   .order('created_at', { ascending: true })
   .limit(Math.max(1, Math.floor(limit / 2))),
 ]);

 if (quarantine.error || awaitingProvider.error) {
 return NextResponse.json({ error: 'Gagal memuatkan semakan Fiuu VT' }, { status: 500 });
 }

 // Parallel reads may straddle the transition to quarantine. Prefer the
 // quarantine row on a duplicate, and never show the same order twice.
 const quarantinedRows = quarantine.data ?? [];
 const awaitingRows = awaitingProvider.data ?? [];
 const quarantinedIds = new Set(quarantinedRows.map((row) => row.id));
 const overlaps = awaitingRows.filter((row) => quarantinedIds.has(row.id)).length;
 const rows = [...awaitingRows.filter((row) => !quarantinedIds.has(row.id)), ...quarantinedRows]
  .slice(0, limit);
 const uploadedEvidence = orderId && rows[0]
  ? await db.from('audit_logs').select('created_at,new_values')
   .eq('organization_id', profile.organization_id).eq('entity_type', 'pos_online_payments')
   .eq('entity_id', rows[0].id).eq('action', 'FIUU_VT_HQ_UPLOAD_MATCHED')
   .order('created_at', { ascending: false }).limit(10)
  : null;
 const reviews = rows.map((row) => {
 const deadline = row.expires_at ? Date.parse(row.expires_at) + 20 * 60_000 : Date.parse(row.created_at) + 35 * 60_000;
 return ({
 id: row.id,
 amount_rm: row.amount_rm,
 status: row.status,
 order_id: row.provider_order_id,
 created_at: row.created_at,
 error_code: row.fiuu_vt_provider_error_code,
 error_count: row.fiuu_vt_provider_error_count,
 error_at: row.fiuu_vt_provider_error_at,
 last_provider_evidence: providerEvidenceSummary(row.provider_result),
 automatic_status_matched: row.fiuu_vt_reconciliation_state === 'LATE_SUCCESS_REVIEW'
  && hasMatchedStatus(row.fiuu_vt_review_evidence, row.provider_result, row.provider_transaction_id),
 review_state: row.fiuu_vt_reconciliation_state,
 archived_at: row.fiuu_vt_review_archived_at,
 operational_attention: row.status === 'PENDING'
  ? row.fiuu_vt_cashier_released_at
   ? { kind: 'RELEASED_PENDING' as const, attention_since: row.fiuu_vt_cashier_released_at, final_status_unknown: true as const }
   : Number.isFinite(deadline) && deadline <= now
    ? { kind: 'AGED_PENDING' as const, attention_since: new Date(deadline).toISOString(), final_status_unknown: true as const }
    : null
  : null,
 review_evidence: sanitizeEvidence(row.fiuu_vt_review_evidence),
 imported_evidence: orderId && row.id === rows[0]?.id && !uploadedEvidence?.error
  ? uploadedEvidence?.data?.map((entry) => ({ at: entry.created_at, evidence: sanitizeEvidence(entry.new_values) })) ?? [] : [],
 provider_transaction_id: row.provider_transaction_id,
 provider_confirmed_at: row.provider_confirmed_at,
 provider_confirmed_by: row.provider_confirmed_by,
 paid_at: row.paid_at,
 failed_at: row.failed_at,
 transaction_id: row.transaction_id,
 branch: Array.isArray(row.branch) ? (row.branch[0] ?? null) : row.branch,
 });
 });

 return NextResponse.json({
  reviews,
  pending_count: (quarantine.count ?? quarantinedRows.length)
   + (awaitingProvider.count ?? awaitingRows.length) - overlaps,
 }, {
 headers: { 'Cache-Control': 'private, no-store' },
 });
}
