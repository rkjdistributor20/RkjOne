import { createClient } from '@supabase/supabase-js';
import { handleVtStatusEvidence, type StatusEvidenceResult } from '@/lib/pos/fiuu-vt-status-ingress';

export const runtime = 'nodejs';

export async function POST(request: Request) {
 const {
  FIUU_VT_STATUS_SCAN_MODE: mode,
  FIUU_VT_STATUS_SCAN_ORG_ID: organizationId,
  FIUU_VT_STATUS_SCAN_BRANCH_ID: branchId,
  FIUU_VT_STATUS_SCAN_KEY_HEX: keyHex,
  NEXT_PUBLIC_SUPABASE_URL: url,
  SUPABASE_SERVICE_ROLE_KEY: serviceKey,
 } = process.env;
 const scope = mode === 'evidence-only' && organizationId && branchId && keyHex && url && serviceKey
  ? { organizationId, branchId, keyHex }
  : null;

 return handleVtStatusEvidence(request, scope, async evidence => {
  const client = createClient(url!, serviceKey!, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await client.rpc('record_fiuu_vt_status_scan_evidence', {
   p_organization: evidence.organizationId,
   p_branch: evidence.branchId,
   p_payment: evidence.paymentId,
   p_attempt: evidence.attemptId,
   p_order: evidence.orderId,
   p_amount_cents: evidence.amountCents,
   p_status: evidence.status,
   p_transaction: evidence.transactionId,
  });
  if (error || !['STORED', 'DUPLICATE', 'CONFLICT', 'OUT_OF_SCOPE'].includes(data)) {
   throw new Error('STATUS evidence unavailable');
  }
  return data as StatusEvidenceResult;
 });
}
