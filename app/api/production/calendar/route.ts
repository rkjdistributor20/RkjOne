import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getCurrentProfile } from '@/lib/auth/session';
import { inventoryRpc } from '@/lib/supabase/inventory-rpc';
import { addCalendarDays, mytDate } from '@/lib/myt';

function parseRpcJsonArray(data: unknown): Record<string, unknown>[] {
 if (Array.isArray(data)) return data as Record<string, unknown>[];
 if (typeof data === 'string') {
 try {
 const parsed = JSON.parse(data) as unknown;
 return Array.isArray(parsed) ? (parsed as Record<string, unknown>[]) : [];
 } catch {
 return [];
 }
 }
 return [];
}

export async function GET(request: Request) {
 const profile = await getCurrentProfile();
 if (!profile) {
 return NextResponse.json({ error: 'Tidak dibenarkan' }, { status: 401 });
 }

 const { searchParams } = new URL(request.url);
 const today = mytDate();
 const from = searchParams.get('from') ?? today;
 const to = searchParams.get('to') ?? addCalendarDays(today, 90);

 const supabase = await createClient();

 // Tutup window expired (write) - jangan panggil dari STABLE read function
 await inventoryRpc(supabase, 'close_expired_production_order_windows', {});

 const { data, error } = await inventoryRpc(supabase, 'get_published_production_dates', {
 p_from: from,
 p_to: to,
 });

 if (error) {
 return NextResponse.json({ error: error.message }, { status: 500 });
 }

 const dates = parseRpcJsonArray(data);
 if (dates.length === 0) {
 const { data: weeks } = await supabase.from('factory_production_weeks').select('id, status').eq('organization_id', profile.organization_id).eq('status', 'PUBLISHED').limit(1);
 if ((weeks ?? []).length > 0) {
 console.error('[production/calendar] RPC returned empty but published weeks exist', {
 org: profile.organization_id,
 from,
 to,
 rpcData: data,
 });
 }
 }

 return NextResponse.json({ dates });
}
