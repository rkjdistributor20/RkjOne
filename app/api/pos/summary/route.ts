import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { callRpc } from '@/lib/supabase/rpc';
import { getCurrentProfile } from '@/lib/auth/session';
import { mytDate, mytDayRange } from '@/lib/myt';
import {
 assertCanAccessPosBranch,
 posAccessErrorStatus,
} from '@/lib/pos/access';

function asIsoString(value: unknown) {
 if (typeof value !== 'string') return null;
 const date = new Date(value);
 return Number.isNaN(date.getTime()) ? null : value;
}

function earliest(values: Array<string | null>) {
 return values
 .filter((value): value is string => Boolean(value))
 .sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0] ?? null;
}

function latest(values: Array<string | null>) {
 return values
 .filter((value): value is string => Boolean(value))
 .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] ?? null;
}

type PosSummaryClient = Awaited<ReturnType<typeof createClient>>;

async function readMytSales(
 client: PosSummaryClient, organizationId: string, branchId: string, startIso: string, endIso: string,
) {
 const totals = { saleCents: 0, cashCents: 0, qrCents: 0, transactions: 0, voids: 0, refunds: 0 };
 const pageSize = 500;
 for (let offset = 0; ; offset += pageSize) {
  const { data, error } = await client.from('pos_operational_transactions')
   .select('status,total,cash_amount,change_amount,qr_amount,payment_method')
   .eq('organization_id', organizationId).eq('branch_id', branchId)
   .gte('created_at', startIso).lt('created_at', endIso)
   .order('created_at').order('id').range(offset, offset + pageSize - 1);
  if (error) return { totals: null, error };
  for (const sale of data ?? []) {
   if (sale.status === 'COMPLETED') {
    const totalCents = Math.round(Number(sale.total) * 100);
    totals.saleCents += totalCents;
    if (sale.payment_method === 'CASH' || sale.payment_method === 'MIXED') {
     totals.cashCents += Math.max(0, Math.min(totalCents,
      Math.round(Number(sale.cash_amount) * 100) - Math.round(Number(sale.change_amount ?? 0) * 100)));
    }
    totals.qrCents += Math.round(Number(sale.qr_amount) * 100);
    totals.transactions++;
   } else if (sale.status === 'VOIDED') totals.voids++;
   else if (sale.status === 'REFUNDED') totals.refunds++;
  }
  if ((data?.length ?? 0) < pageSize) return { totals, error: null };
 }
}

export async function GET(request: Request) {
 const profile = await getCurrentProfile();
 if (!profile) {
 return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
 }

 const { searchParams } = new URL(request.url);
 const branchId = searchParams.get('branch_id') ?? profile.branch_id;
 const date = searchParams.get('date') ?? mytDate();
 const range = mytDayRange(date);
 if (!range) return NextResponse.json({ error: 'Tarikh MYT tidak sah' }, { status: 400 });

 if (!branchId) {
 return NextResponse.json({ error: 'Branch required' }, { status: 400 });
 }

 const supabase = await createClient();
 try {
 await assertCanAccessPosBranch(supabase, profile, branchId);
 } catch (err) {
 return NextResponse.json(
 { error: err instanceof Error ? err.message : 'Akses cawangan ditolak' },
 { status: posAccessErrorStatus(err) });
 }

 const db = supabase as any;

 const { startIso, endIso } = range;
 // Re-read the original ledger for the selected MYT date. The legacy
 // materialized day totals can reflect the timezone of the writer session.
 const salesPromise = readMytSales(supabase, profile.organization_id, branchId, startIso, endIso);
 const { data: latestQrShiftClose, error: latestQrShiftCloseError } = await callRpc(
  supabase, 'latest_pos_fiuu_vt_shift_close', { p_branch_id: branchId },
 );
 if (latestQrShiftCloseError) {
  console.error('[pos-summary] shift_close_snapshot_unavailable', { code: latestQrShiftCloseError.code });
 }
 // A trial close remains visible to Finance on the original shift, but it
 // is not the last real shift on the operational summary.
 const latestClosedShiftNumber = latestQrShiftClose && typeof latestQrShiftClose === 'object'
  && !Array.isArray(latestQrShiftClose)
  && typeof latestQrShiftClose.shift_number === 'string'
  ? latestQrShiftClose.shift_number : null;
 const { data: operationalClose, error: operationalCloseError } = latestClosedShiftNumber
  ? await supabase.from('pos_operational_shifts').select('id')
   .eq('branch_id', branchId).eq('shift_number', latestClosedShiftNumber).maybeSingle()
  : { data: null, error: null };
 if (operationalCloseError) {
  console.error('[pos-summary] shift_close_classification_unavailable', { code: operationalCloseError.code });
 }
 const { data: shifts, error: shiftsError } = await db
 .from('pos_operational_shifts')
 .select('*')
 .eq('branch_id', branchId)
 .gte('opened_at', startIso)
 .lt('opened_at', endIso);

 if (shiftsError) {
 return NextResponse.json({ error: shiftsError.message }, { status: 500 });
 }

 const shiftRows = (shifts ?? []) as Array<Record<string, unknown>>;
 const { totals, error } = await salesPromise;
 if (error || !totals) {
  return NextResponse.json({ error: error?.message ?? 'Ringkasan jualan MYT tidak tersedia' }, { status: 500 });
 }
 const businessStartedAt = earliest(
 shiftRows.map((shift) =>
 asIsoString(shift.business_started_at) ?? asIsoString(shift.payroll_started_at)));
 const payrollStartedAt = earliest(
 shiftRows.map((shift) =>
 asIsoString(shift.payroll_started_at) ?? asIsoString(shift.business_started_at)));
 const actualWorkEndedAt = latest(
 shiftRows.map((shift) =>
 asIsoString(shift.actual_work_ended_at) ?? asIsoString(shift.closed_at)));

 const summary = {
 summary_date: date,
 total_sales: totals.saleCents / 100,
 total_cash: totals.cashCents / 100,
 total_qr: totals.qrCents / 100,
 transaction_count: totals.transactions,
 void_count: totals.voids,
 refund_count: totals.refunds,
 shift_count: shiftRows.length,
 };

 return NextResponse.json({
 summary: {
 ...summary,
 latest_qr_shift_close: !latestQrShiftCloseError && operationalClose ? latestQrShiftClose : null,
 business_started_at: businessStartedAt,
 payroll_started_at: payrollStartedAt,
 actual_work_ended_at: actualWorkEndedAt,
 },
 });
}
