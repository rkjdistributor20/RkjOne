import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { inventoryRpc } from '@/lib/supabase/inventory-rpc';
import { getCurrentProfile } from '@/lib/auth/session';

export async function POST(
 request: Request,
 { params }: { params: Promise<{ id: string }> }) {
 const profile = await getCurrentProfile();
 if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

 const { id } = await params;
 const body = await request.json().catch(() => ({}));
 const supabase = await createClient();

 const { data, error } = profile.role==='OPERATION_MANAGER'
  ? await inventoryRpc(supabase,'resolve_om_am_approval',{p_id:id,p_action:'REJECT',p_reason:body.reason??null})
  : await inventoryRpc(supabase, 'resolve_approval_request', {
 p_request_id: id,
 p_action: 'REJECT',
 p_reason: body.reason ?? null,
 });

 if (error) return NextResponse.json({ error: error.message }, { status: error.code === 'PT409' ? 409 : 400 });
 return NextResponse.json({ result: data });
}
