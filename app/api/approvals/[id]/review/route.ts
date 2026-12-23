import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getCurrentProfile } from '@/lib/auth/session';
import { inventoryRpc } from '@/lib/supabase/inventory-rpc';

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const actions = new Set(['REVIEW','REQUEST_INFO','ESCALATE','REPLY']);

export async function POST(request: Request, {params}: {params: Promise<{id:string}>}) {
 const profile=await getCurrentProfile();
 if (!profile) return NextResponse.json({error:'Sesi diperlukan'},{status:401});
 const {id}=await params;
 const body=await request.json().catch(()=>null);
 if (!uuid.test(id) || typeof body?.eventId!=='string' || !uuid.test(body.eventId)
  || !actions.has(body.action) || typeof body.note!=='string' || !body.note.trim()
  || body.note.trim().length>1000 || (body.action==='ESCALATE' && (typeof body.recipient!=='string' || !uuid.test(body.recipient)))) {
  return NextResponse.json({error:'Tindakan, penerima atau catatan tidak sah'},{status:400});
 }
 const client=await createClient();
 const {data,error}=await inventoryRpc(client,'follow_up_approval_request',{
  p_request_id:id,p_event_id:body.eventId,p_action:body.action,p_note:body.note.trim(),
  p_recipient_id:body.action==='ESCALATE'?body.recipient:null,
 });
 if (error) {
  const status = error.code==='42501'?403:error.code==='PT409'?409:error.code==='22023'?400:503;
  return NextResponse.json({error:status===503?'Tindakan susulan gagal direkodkan. Cuba lagi.':error.message},{status});
 }
 return NextResponse.json({id:data});
}
