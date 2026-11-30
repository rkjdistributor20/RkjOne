import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/auth/session';
import { assertCanAccessPosBranch, canViewFullPosHistory, posAccessErrorStatus } from '@/lib/pos/access';
import { isStockRecordId } from '@/lib/inventory/stock-guard';
import { staffTimeRows, type BranchOverviewDetails } from '@/lib/pos/shift-report';
import { createClient } from '@/lib/supabase/server';

const json = (data: unknown, status = 200) =>
 NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function GET(request: Request) {
 const profile = await getCurrentProfile();
 if (!profile) return json({ error: 'Unauthorized' }, 401);
 if (!canViewFullPosHistory(profile.role)) return json({ error: 'Akses butiran operasi ditolak' }, 403);
 const id = new URL(request.url).searchParams.get('branch_id');
 if (!isStockRecordId(id)) return json({ error: 'Cawangan tidak sah' }, 400);
 const client = await createClient();
 try {
  await assertCanAccessPosBranch(client, profile, id);
 } catch (error) {
  return json({ error: 'Cawangan di luar skop POS anda' }, posAccessErrorStatus(error));
 }
 const org = profile.organization_id;
 const [locations, active, closed] = await Promise.all([
  client.from('inventory_locations').select('id').eq('organization_id', org).eq('branch_id', id)
   .eq('location_type', 'BRANCH_KIOSK').eq('is_active', true).limit(2),
  client.from('pos_operational_shifts').select('id,shift_number,opened_at')
   .eq('organization_id', org).eq('branch_id', id).eq('status', 'OPEN').maybeSingle(),
  client.from('pos_operational_shifts').select('id,shift_number')
   .eq('organization_id', org).eq('branch_id', id).eq('status', 'CLOSED')
   .not('closed_at', 'is', null).order('closed_at', { ascending: false }).limit(1).maybeSingle(),
 ]);
 const result: BranchOverviewDetails = {
  checkedAt: '', stock: { rows: [], status: 'unavailable' }, openShift: null,
  shiftsAvailable: !active.error && !closed.error, lastClosed: null,
 };
 if (closed.data?.id && closed.data.shift_number) {
  result.lastClosed = { branchId: id, shiftId: closed.data.id, number: closed.data.shift_number };
 }
 const kiosk = locations.data?.length === 1 ? locations.data[0] : null;
 if (!locations.error && locations.data?.length === 0) result.stock.status = 'no-kiosk';
 const open = active.data;
 await Promise.all([
  (async () => {
   if (!kiosk) return;
   const rows = await client.from('inventory_balances')
    .select('stock_item_id,quantity,unit,updated_at,stock_item:stock_items(name,item_code,category,base_unit,pack_unit,pack_quantity)')
    .eq('organization_id', org).eq('location_id', kiosk.id).limit(501);
   if (rows.error || (rows.data?.length ?? 0) > 500) return;
   const balances = rows.data ?? [];
   if (balances.some((row) => !row.stock_item)) return;
   result.stock = { status: 'read', rows: balances.flatMap((row) => row.stock_item ? [{
    itemId: row.stock_item_id, item: row.stock_item, quantity: row.quantity, unit: row.unit, updatedAt: row.updated_at,
   }] : []).sort((a,b) => a.item.name.localeCompare(b.item.name)) };
  })(),
  (async () => {
   if (!open?.id || !open.shift_number || !open.opened_at) return;
   result.openShift = { number: open.shift_number, openedAt: open.opened_at, staff: null };
   const [members, presence] = await Promise.all([
    client.from('pos_shift_staff_members').select('id,profile_id,full_name,role_in_shift,status,started_at,ended_at,ended_by')
     .eq('organization_id', org).eq('branch_id', id).eq('shift_id', open.id).order('started_at').limit(501),
    client.from('pos_staff_presence_logs').select('staff_profile_id')
     .eq('organization_id', org).eq('branch_id', id).eq('shift_id', open.id).eq('status', 'OUT').limit(501),
   ]);
   if (!members.error && !presence.error && (members.data?.length ?? 0) <= 500 && (presence.data?.length ?? 0) <= 500) {
    result.openShift.staff = staffTimeRows(members.data ?? [], undefined, undefined,
     new Set((presence.data ?? []).map((row) => row.staff_profile_id)));
   }
  })(),
 ]);
 result.checkedAt = new Date().toISOString();
 return json(result);
}
