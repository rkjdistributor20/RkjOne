import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getCurrentProfile } from '@/lib/auth/session';
import { isDatabaseEnumValue } from '@/lib/validation/database-enum';
import type { Enums } from '@/types/database';
import { resolveScopedBranches } from '@/lib/auth/branch-scope';
import { isAdminRole } from '@/lib/auth/permissions';
import { OM_APPROVAL_TYPES, readOmRoster } from '@/lib/dashboard/om-am-supervision';
import type { ApprovalRequest } from '@/lib/approvals/types';
import type { SupabaseClient } from '@supabase/supabase-js';

const APPROVAL_STATUSES = [
 'PENDING',
 'APPROVED',
 'REJECTED',
] as const satisfies readonly Enums<'approval_status'>[];

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request) {
 const profile = await getCurrentProfile();
 if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

 const {searchParams}=new URL(request.url);
 const status = searchParams.get('status') ?? 'PENDING';
 const branch=searchParams.get('branch');
 const area=searchParams.get('area');
 const id=searchParams.get('request');
 if ([branch,id].some(value=>value!==null && !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value))) {
  return NextResponse.json({error:'Penapis kelulusan tidak sah'},{status:400});
 }
 if (!isDatabaseEnumValue(status, APPROVAL_STATUSES)) {
  return NextResponse.json({ error: 'Invalid approval status' }, { status: 400 });
 }
 const supabase = await createClient();
 const delegated = profile.role === 'OPERATION_MANAGER' ? await readOmRoster() : null;
 if (profile.role==='OPERATION_MANAGER' && !delegated) {
  return NextResponse.json({error:'Skop kelulusan OM tidak tersedia'},{status:503});
 }
 const omBranchIds = new Set(delegated?.map(item=>item.branchId));
 if (profile.role==='OPERATION_MANAGER' && branch && !omBranchIds.has(branch)) {
  return NextResponse.json({error:'Cawangan di luar skop'},{status:403});
 }

 let query = supabase.from('approval_requests').select(`
 id, entity_type, entity_id, title, description, status, created_at, updated_at, assigned_to, branch_id, requested_by,
 branch:branches(branch_name,region:regions!branches_region_id_fkey(name)),
 requester:profiles!approval_requests_requested_by_fkey(full_name, email),
 assignee:profiles!approval_requests_assigned_to_fkey(full_name)
 `).eq('organization_id', profile.organization_id).order('created_at', { ascending: false }).limit(50);

 if (status) query = query.eq('status', status);
 if (branch && (profile.role === 'AREA_MANAGER' || isAdminRole(profile.role))) {
  try { await resolveScopedBranches(supabase,profile,branch); }
  catch { return NextResponse.json({error:'Cawangan di luar skop'},{status:403}); }
 }
 if (branch) query=query.eq('branch_id',branch);
 if (id) query=query.eq('id',id);
 if (profile.role==='OPERATION_MANAGER') {
  if (!omBranchIds.size) return NextResponse.json({approvals:[]});
  query=query.in('branch_id',[...omBranchIds]).in('entity_type',OM_APPROVAL_TYPES as Enums<'approval_entity_type'>[]);
 }

 const { data, error } = await query;
 if (error) return NextResponse.json({ error: error.message }, { status: 500 });
 const rows = data ?? [];
 const countIds = rows.filter(row=>row.entity_type==='STOCK_TRANSFER').map(row=>row.entity_id);
 const cashIds = rows.filter(row=>row.entity_type==='CASH_RECONCILIATION').map(row=>row.entity_id);
 const [counts,cash,review] = await Promise.all([
  countIds.length ? supabase.from('stock_counts').select('id,stock_count_items(system_quantity,counted_quantity,unit,stock_items(name))')
   .eq('organization_id',profile.organization_id).in('id',countIds) : {data:[]},
  cashIds.length ? supabase.from('cash_reconciliations').select('id,expected_cash,actual_cash').eq('organization_id',profile.organization_id).in('id',cashIds) : {data:[]},
  rows.length ? supabase.from('approval_review_events' as never)
   .select('id,request_id,action,note,created_at,actor_name,recipient_name')
   .in('request_id',rows.map(row=>row.id)).order('created_at',{ascending:false}).order('id',{ascending:false})
   .returns<(NonNullable<ApprovalRequest['review']>[number]&{request_id:string})[]>() : {data:[],error:null},
 ]);
 if (review.error) return NextResponse.json({error:'Jejak semakan tidak tersedia'},{status:503});
 const countById = new Map((counts.data??[]).map(row=>[row.id,row.stock_count_items]));
 const cashById = new Map((cash.data??[]).map(row=>[row.id,row]));
 const approvals = rows.filter(row=>!area || row.branch?.region?.name===area).map(({requested_by, ...row})=>{
  const branch_id = row.branch_id;
  const count = countById.get(row.entity_id);
  const cashEntry = cashById.get(row.entity_id);
  const withinQueue = isAdminRole(profile.role)
   || (profile.role==='AREA_MANAGER' && Boolean(branch_id)
    && (['SHIFT','POS_SHIFT_STAFF'].includes(row.entity_type) || Boolean(count)))
   || (profile.role==='OPERATION_MANAGER' && branch_id!==null
    && omBranchIds.has(branch_id) && OM_APPROVAL_TYPES.includes(row.entity_type))
   || (!['AREA_MANAGER','OPERATION_MANAGER'].includes(profile.role) && row.assigned_to===profile.id);
  const evidence: ApprovalRequest['evidence'] = cashEntry && cashEntry.expected_cash!==null && cashEntry.actual_cash!==null
   ? [{label:'Kiraan tunai',expected:cashEntry.expected_cash,actual:cashEntry.actual_cash,unit:'RM'}]
   : (count??[]).map(item=>({label:item.stock_items?.name??'Item kiraan',expected:item.system_quantity,actual:item.counted_quantity,unit:item.unit}));
  const trail=(review.data??[]).filter(event=>event.request_id===row.id);
  const awaitingInfo = trail[0]?.action==='REQUEST_INFO';
  return {...row,mine:row.status==='PENDING' && !awaitingInfo && withinQueue && (!row.assigned_to || row.assigned_to===profile.id),
   canReply:row.status==='PENDING' && awaitingInfo && requested_by===profile.id, review:trail,evidence};
 });
 const {data:recipients}=approvals.some(row=>row.mine) && ['AREA_MANAGER','OPERATION_MANAGER','ADMIN','SUPER_ADMIN'].includes(profile.role)
  ? await (supabase as SupabaseClient).rpc('approval_escalation_recipients')
  : {data:[]};
 return NextResponse.json({ approvals,recipients:recipients??[] });
}
