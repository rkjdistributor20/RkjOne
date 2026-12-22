import type { SupabaseClient } from '@supabase/supabase-js';
import { amReportPeriod } from '@/lib/dashboard/am-command-data';
import { readMytPosRollups } from '@/lib/pos/myt-rollups';
import { fetchKioskOverviewForBranches } from '@/lib/inventory/kiosk-overview-data';
import type { OmDashboardQuery } from '@/lib/dashboard/om-kiosk-dashboard';
import type { AmQr } from '@/lib/dashboard/am-command-data';
import type { ManagementBranch } from '@/lib/dashboard/management-branch-performance';

type AmBranchGrant = { branch_id: string; profile: { full_name: string } };
type ShiftSummary = { id: string; shift_number: string; opened_at: string; closed_at: string | null };
type BranchShiftSummary = { id: string; opened: ShiftSummary[]; closed: ShiftSummary[] };
export type ManagementAction = {
 id:string; title:string; branchId:string|null; status:string; owner:string;
 updated:string; due?:string; href:string; kind:'approval'|'task'|'issue'|'qr'|'stock'; rank:number;
};

export async function readManagementDashboard(client: SupabaseClient, orgId:string, actor:string, query:OmDashboardQuery) {
 const range = amReportPeriod(query.hq_period);
 const [branchResult, regionResult] = await Promise.all([
  client.from('branches').select('id,branch_code,branch_name,region_id').eq('organization_id',orgId).eq('status','ACTIVE').order('branch_code'),
  client.from('regions').select('id,name').eq('organization_id',orgId).order('name'),
 ]);
 const options = (branchResult.data ?? []) as ManagementBranch[];
 const regions = (regionResult.data ?? []) as {id:string;name:string}[];
 const region = typeof query.hq_region === 'string' && regions.some(row => row.id === query.hq_region) ? query.hq_region : '';
 const regionOptions = options.filter(row => !region || row.region_id === region);
 const selected = typeof query.hq_branch === 'string' && regionOptions.some(row => row.id === query.hq_branch) ? query.hq_branch : '';
 const invalid = Boolean(query.hq_branch && !selected || query.hq_region && !region);
 const branches = invalid ? [] : regionOptions.filter(row => !selected || row.id === selected);
 const ids = [...new Set(branches.map(row => row.id))];
 const requestedScope = Boolean(region || selected);
 const scopedIds = ids.length ? ids : ['00000000-0000-0000-0000-000000000000'];
 const params = new URLSearchParams({hq_period:range.period});
 if(region) params.set('hq_region',region);
 if(selected) params.set('hq_branch',selected);
 const dashboardUrl = `/dashboard?${params}`;
 const checkedAt = new Date().toISOString();
 const approvalQuery = client.from('approval_requests').select('id,branch_id,title,assigned_to,updated_at,created_at,entity_type')
  .eq('organization_id',orgId).eq('status','PENDING').order('created_at').limit(40);
 const taskQuery = client.from('bookings').select('id,branch_id,title,assigned_to,status,updated_at,scheduled_date,scheduled_time')
  .eq('organization_id',orgId).in('status',['PENDING','CONFIRMED']).lte('scheduled_date',range.to).order('scheduled_date').limit(40);
 const issueQuery = client.from('maintenance_reports').select('id,branch_id,title,assigned_to,status,priority,updated_at,preferred_visit_date')
  .eq('organization_id',orgId).not('status','in','(RESOLVED,CANCELLED)').order('updated_at',{ascending:false}).limit(80);
 const [sales, qr, stock, approvals, tasks, issues, notices, managers, shifts] = await Promise.all([
  ids.length ? readMytPosRollups(client,orgId,ids,range.from,range.to) : {data:[],error:null},
  client.rpc('read_management_qr_position'),
  fetchKioskOverviewForBranches(client,orgId,ids),
  requestedScope || invalid ? approvalQuery.in('branch_id',scopedIds) : approvalQuery,
  requestedScope || invalid ? taskQuery.in('branch_id',scopedIds) : taskQuery,
  requestedScope || invalid ? issueQuery.in('branch_id',scopedIds) : issueQuery,
  client.from('notifications').select('id,title,link,created_at').eq('organization_id',orgId)
   .eq('recipient_id',actor).eq('is_read',false).order('created_at',{ascending:false}).limit(10),
  ids.length ? client.from('profile_branch_access')
   .select('branch_id,profile:profiles!profile_branch_access_profile_id_fkey!inner(full_name)')
   .in('branch_id',ids).eq('profile.organization_id',orgId).eq('profile.status','ACTIVE').eq('profile.role','AREA_MANAGER')
   .returns<AmBranchGrant[]>() : {data:[],error:null},
  ids.length ? client.from('branches')
   .select('id,opened:pos_operational_shifts!pos_shifts_branch_id_fkey(id,shift_number,opened_at,closed_at),closed:pos_operational_shifts!pos_shifts_branch_id_fkey(id,shift_number,opened_at,closed_at)')
   .eq('organization_id',orgId).in('id',ids)
   .eq('opened.organization_id',orgId).eq('opened.status','OPEN').order('opened_at',{referencedTable:'opened',ascending:false}).limit(1,{referencedTable:'opened'})
   .eq('closed.organization_id',orgId).eq('closed.status','CLOSED').not('closed.closed_at','is',null)
   .order('closed_at',{referencedTable:'closed',ascending:false}).order('id',{referencedTable:'closed',ascending:false}).limit(1,{referencedTable:'closed'})
   .returns<BranchShiftSummary[]>() : {data:[],error:null},
 ]);
 const actors=[...new Set([...(approvals.data??[]),...(tasks.data??[]),...(issues.data??[])].flatMap(row => row.assigned_to ? [row.assigned_to as string] : []))];
 const people = actors.length ? await client.from('profiles').select('id,full_name').eq('organization_id',orgId).in('id',actors) : {data:[],error:null};
 const names = new Map((people.data ?? []).map(row=>[row.id,row.full_name]));
 const owner = (id:string|null) => id ? names.get(id) ?? 'Pemilik ditetapkan' : 'Belum ditugaskan';
 const queue:ManagementAction[] = [];
 const reportLink = (branch?:string, actions=false) => {
  const p=new URLSearchParams({from:range.from,to:range.to,return_to:dashboardUrl});
  if(branch) p.set('branch_id',branch);
  if(actions) p.set('tab','actions');
  return `/reports?${p}`;
 };
 const qrRows = qr.error ? null : ((qr.data??[]) as AmQr[]).filter(row=>ids.includes(row.branch_id));
 for(const row of qrRows??[]) if(row.blocked) queue.push({id:`qr-${row.branch_id}`,title:`${row.blocked} bayaran QR menyekat penutupan`,branchId:row.branch_id,
  status:'Perlu semakan POS',owner:'Operasi / HQ',updated:checkedAt,href:reportLink(row.branch_id,true),kind:'qr',rank:0});
 for(const row of stock.branches) if(row.verified?.critical) queue.push({id:`stock-${row.branch_id}`,title:`${row.verified.critical} item stok kritikal`,branchId:row.branch_id,
  status:'Baki di bawah ambang',owner:'Operasi cawangan',updated:checkedAt,href:`/inventory?branch=${row.branch_id}`,kind:'stock',rank:2});
 for(const row of approvals.data??[]) {
  const p=new URLSearchParams({request:row.id,return_to:dashboardUrl});
  if(row.branch_id) p.set('branch',row.branch_id);
  queue.push({id:row.id,title:row.title,branchId:row.branch_id,status:'Menunggu kelulusan',owner:owner(row.assigned_to),updated:row.updated_at,
   href:`/approvals?${p}`,kind:'approval',rank:2});
 }
 for(const row of tasks.data??[]) {
  const due = `${row.scheduled_date}T${row.scheduled_time || '23:59:59'}+08:00`;
  if(Date.parse(due)>=Date.parse(checkedAt)) continue;
  queue.push({id:row.id,title:row.title,branchId:row.branch_id,status:'Tugasan lewat',owner:owner(row.assigned_to),updated:row.updated_at,
   due,href:`/bookings/${row.id}`,kind:'task',rank:1});
 }
 for(const row of issues.data??[]) {
  const p=new URLSearchParams({report:row.id});
  if(row.branch_id) p.set('branch',row.branch_id);
  queue.push({id:row.id,title:row.title,branchId:row.branch_id,status:({NEW:'Baharu',ASSIGNED:'Ditugaskan',REVIEWING:'Dalam semakan',IN_PROGRESS:'Sedang dibuat',WAITING_PARTS:'Menunggu alat ganti'} as Record<string,string>)[row.status] ?? row.status,
   owner:owner(row.assigned_to),updated:row.updated_at,due:row.preferred_visit_date ?? undefined,href:`/maintenance?${p}`,kind:'issue',
   rank:row.priority==='URGENT'?0:row.priority==='HIGH'?1:3});
 }
 queue.sort((a,b)=>a.rank-b.rank || (a.due??'9999').localeCompare(b.due??'9999') || a.updated.localeCompare(b.updated));
 return {range,region,selected,invalid,dashboardUrl,checkedAt,options,regions,branches,queue,reportLink,
  sales:sales.error?null:sales.data??[],qr:qrRows,stock:stock.branches,
  managers:managers.error?null:(managers.data??[]).map(row=>({branch_id:row.branch_id,name:row.profile.full_name})),
  shifts:shifts.error?null:shifts.data??[],
  notices:notices.error?null:notices.data??[],
  failures:[
   branchResult.error && 'Cawangan',regionResult.error && 'Kawasan',sales.error && 'Jualan',qr.error && 'QR',
   ids.some(id=>!stock.branches.some(row=>row.branch_id===id && row.verified!==null)) && 'Stok',
   approvals.error && 'Kelulusan',tasks.error && 'Tugasan',issues.error && 'Isu',people.error&&'Pemilik tindakan',
   managers.error && 'Pengurus kawasan',shifts.error && 'Status syif',
  ].filter(Boolean) as string[],
 };
}
