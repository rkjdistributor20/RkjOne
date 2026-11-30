import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/auth/session';
import { isStockRecordId } from '@/lib/inventory/stock-guard';
import { assertCanAccessPosBranch, canViewFullPosHistory, posAccessErrorStatus } from '@/lib/pos/access';
import { buildClosedShiftReport, type ClosedShift, type CloseSnapshot, type LedgerSale, type Movement } from '@/lib/pos/shift-report';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import type { SupabaseClient } from '@supabase/supabase-js';

const json = (data: unknown, status = 200) =>
 NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });

const PAGE = 500;
const MAX_ROWS = 8000;
class ReportLimit extends Error {}

async function readPages<T>(query: (first: number, last: number) =>
 PromiseLike<{ data: T[] | null; error: { code?: string } | null }>): Promise<T[]> {
 const rows: T[] = [];
 for (let first = 0; first <= MAX_ROWS; first += PAGE) {
  const { data, error } = await query(first, first + PAGE - 1);
  if (error) throw new Error(error.code ?? 'read_failed');
  rows.push(...(data ?? []));
  if (rows.length > MAX_ROWS) throw new ReportLimit();
  if ((data?.length ?? 0) < PAGE) return rows;
 }
 throw new ReportLimit();
}

export async function GET(request: Request) {
 const profile = await getCurrentProfile();
 if (!profile) return json({ error: 'Unauthorized' }, 401);
 if (profile.role !== 'STAFF' && !canViewFullPosHistory(profile.role)) return json({ error: 'Akses laporan syif ditolak' }, 403);
 const url = new URL(request.url);
 const branchId = url.searchParams.get('branch_id');
 const shiftId = url.searchParams.get('shift_id');
 if (!isStockRecordId(branchId) || !isStockRecordId(shiftId)) return json({ error: 'Cawangan dan syif yang sah diperlukan' }, 400);
 const org = profile.organization_id;
 const client = await createClient();
 try {
  await assertCanAccessPosBranch(client, profile, branchId);
 } catch (error) {
  return json({ error: 'Cawangan di luar skop POS anda' }, posAccessErrorStatus(error));
 }
 const { data, error } = await client.from('pos_operational_shifts')
  .select('id,organization_id,branch_id,shift_number,opened_at,closed_at,closed_by,actual_work_ended_at,closing_cash,expected_cash,cash_variance')
  .eq('id', shiftId).eq('organization_id', org).eq('branch_id', branchId).eq('status', 'CLOSED')
  .not('closed_at','is',null).maybeSingle();
 if (error) return json({ error: 'Rekod syif tidak dapat disemak' }, 500);
 if (!data) return json({ error: 'Syif operasi yang telah ditutup tidak dijumpai' }, 404);
 const shift = data as ClosedShift;
 // On POS the ordinary staff viewer must be the recorded closer of this
 // exact shift. Manager reads are bounded by the existing branch check.
 if (profile.role === 'STAFF' && shift.closed_by !== profile.id) {
  return json({ error: 'Hanya staf yang merekod penutupan boleh membuka laporan ini' }, 403);
 }
 const admin = createAdminClient();
 try {
  // Use the privileged client only after authorization for the immutable
  // closure snapshot (restricted in DB) and staff/report evidence. Every
  // read below carries the verified tenant + branch + shift or exact IDs.
  const [snapshot, members, payments, rawSales] = await Promise.all([
   (admin as SupabaseClient).from('pos_fiuu_vt_shift_closures').select('close_snapshot,review_payment_ids')
    .eq('organization_id', org).eq('branch_id', branchId).eq('shift_id', shiftId).maybeSingle(),
   readPages((first, last) => admin.from('pos_shift_staff_members')
    .select('id,profile_id,full_name,role_in_shift,status,started_at,ended_at,ended_by')
    .eq('organization_id', org).eq('branch_id', branchId).eq('shift_id', shiftId).order('started_at').order('id').range(first,last)),
   readPages((first, last) => admin.from('pos_online_payments').select('id,transaction_id,status,paid_at,amount_rm')
    .eq('organization_id', org).eq('branch_id', branchId).eq('shift_id', shiftId).order('id').range(first,last)),
   readPages((first,last) => admin.from('pos_operational_transactions')
    .select('id,created_at,status,voided_at,refunded_at,total,cash_amount,change_amount,qr_amount,payment_method,pos_receipts(created_at),pos_transaction_items(product_id,product_name,sku,quantity)')
    .eq('organization_id', org).eq('branch_id', branchId).eq('shift_id', shiftId).order('id').range(first,last)),
  ]);
  if (snapshot.error) throw new Error(snapshot.error.code ?? 'snapshot_failed');
  const sales = rawSales as unknown as LedgerSale[];
  const movements: Movement[] = [];
  const ids = sales.map((sale) => sale.id);
  for (let i = 0; i < ids.length; i += 80) {
   const rows = await readPages((first,last) => admin.from('stock_movements')
    .select('id,reference_id,reference_type,movement_type,stock_item_id,quantity,unit,created_at,stock_item:stock_items(name,item_code,category,base_unit,pack_unit,pack_quantity),location:inventory_locations!inner(branch_id,organization_id,location_type)')
    .eq('organization_id', org).eq('location.organization_id', org).eq('location.branch_id', branchId)
    .eq('location.location_type', 'BRANCH_KIOSK').in('reference_id', ids.slice(i,i+80))
    .in('reference_type',['pos_transaction','void_transaction','refund_transaction']).order('id').range(first,last));
   movements.push(...rows as unknown as Movement[]);
   if (movements.length > MAX_ROWS) throw new ReportLimit();
  }
  return json({
   branchId, shiftId, report: buildClosedShiftReport({
    shift, snapshot: (snapshot.data?.close_snapshot as CloseSnapshot | undefined) ?? null,
    reviewIds: (snapshot.data?.review_payment_ids ?? []) as string[], members, sales, payments, movements,
   }),
  });
 } catch (error) {
  if (error instanceof ReportLimit) return json({ error: 'Rekod syif terlalu banyak untuk paparan lengkap. Rujuk HQ.' }, 422);
  console.error('[pos-shift-report] read failed', { code: error instanceof Error ? error.message : 'unknown' });
  return json({ error: 'Ringkasan syif tidak dapat dimuatkan. Tiada rekod diubah.' }, 500);
 }
}
