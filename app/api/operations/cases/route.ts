import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { inventoryRpc } from '@/lib/supabase/inventory-rpc';

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const types = new Set(['QR','CASH','STOCK']);
const actions = new Set(['REVIEW','REQUEST_INFO','REPLY','ESCALATE','NO_LOSS','CONFIRMED_LOSS']);
const managers = new Set(['AREA_MANAGER','OPERATION_MANAGER','ADMIN','SUPER_ADMIN']);
const json = (body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
const isId = (input:unknown):input is string=>typeof input==='string'&&uuid.test(input);
const failure = (error:{code:string;message:string}) => {
 const status=error.code==='42501'?403:error.code==='PT409'?409:error.code==='22023'?400:503;
 return json({error:status===503?'Kes operasi tidak dapat diproses. Cuba lagi.':error.message},status);
};

export async function GET(request:Request) {
 const profile=await getCurrentProfile();
 if (!profile) return json({error:'Sesi diperlukan'},401);
 if (!managers.has(profile.role)) return json({error:'Akses kes operasi ditolak'},403);
 const params=new URL(request.url).searchParams;
 const id=params.get('case'),branch=params.get('branch'),kind=params.get('kind'),reference=params.get('ref'),before=params.get('before');
 if ((id&&!isId(id))||(branch&&!isId(branch))||(before&&!Number.isFinite(Date.parse(before)))
  || ((kind!==null||reference!==null)&&(!kind||!types.has(kind)||!reference?.trim()||reference.length>120))) {
  return json({error:'Penapis kes tidak sah'},400);
 }
 const db=await createClient();
 if (kind&&reference) {
  const {data,error}=await inventoryRpc(db,'find_operations_case_sources',{p_kind:kind,p_reference:reference.trim(),p_branch:branch});
  return error?failure(error):json({sources:data??[]});
 }
 const {data,error}=await inventoryRpc(db,'read_operations_cases',{p_case:id,p_branch:branch,p_before:before});
 if (error) return failure(error);
 if (id&&!data?.length) return json({error:'Kes tidak tersedia dalam skop anda'},404);
 const recipients=id?await inventoryRpc(db,'approval_escalation_recipients',{}):null;
 return json({cases:data??[],recipients:recipients?.data??[]});
}

export async function POST(request:Request) {
 const profile=await getCurrentProfile();
 if (!profile) return json({error:'Sesi diperlukan'},401);
 if (!managers.has(profile.role)) return json({error:'Akses kes operasi ditolak'},403);
 const body=await request.json().catch(()=>null);
 if (typeof body?.note!=='string'||!body.note.trim()||body.note.trim().length>1000) return json({error:'Catatan diperlukan'},400);
 const db=await createClient();
 if (body.action==='OPEN') {
  if (!types.has(body.kind)||!isId(body.source)||(body.due!=null
   && (typeof body.due!=='string'||!Number.isFinite(Date.parse(body.due))))) return json({error:'Sumber atau tarikh tidak sah'},400);
  const {data,error}=await inventoryRpc(db,'open_operations_case',{p_kind:body.kind,p_id:body.source,p_due:body.due??null,p_note:body.note.trim()});
  return error?failure(error):json({id:data});
 }
 if (!actions.has(body.action)||!isId(body.case)||!isId(body.event)||!Number.isSafeInteger(body.revision)||body.revision<0
  || ((body.action==='REQUEST_INFO'||body.action==='ESCALATE')?!isId(body.recipient):body.recipient!=null)) {
  return json({error:'Tindakan atau penerima tidak sah'},400);
 }
 const {data,error}=await inventoryRpc(db,'act_on_operations_case',{
  p_case:body.case,p_event:body.event,p_revision:body.revision,p_action:body.action,p_note:body.note.trim(),p_recipient:body.recipient??null,
 });
 return error?failure(error):json({id:data});
}
