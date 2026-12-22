import type { SupabaseClient } from '@supabase/supabase-js';
import { mytDate, mytWeekStart } from '@/lib/myt';
import { readMytPosRollups } from '@/lib/pos/myt-rollups';

export const AM_APPROVAL_TYPES = ['SHIFT', 'POS_SHIFT_STAFF', 'STOCK_ADJUSTMENT', 'STOCK_TRANSFER'];
export type AmPeriod = 'today' | 'week' | 'month';
export type AmBranchOption = { id: string; branch_code: string; branch_name: string };
export type AmQr = { branch_id: string; active: number; blocked: number; hq: number };
export type AmShift = { id: string; branch_id: string; shift_number: string; status: 'OPEN' | 'CLOSED'; opened_at: string; closed_at: string | null };

export function amReportPeriod(input: unknown, now = new Date()) {
 const period: AmPeriod = input === 'week' || input === 'month' ? input : 'today';
 const to = mytDate(now);
 const from = period === 'week' ? mytWeekStart(now) : period === 'month' ? `${to.slice(0,7)}-01` : to;
 return { period, from, to };
}

export function amDashboardLink(branch: string, period: AmPeriod, section = 'butiran-cawangan') {
 return `/dashboard?${new URLSearchParams({ branch, period })}#${section}`;
}

export async function getAmBranchOptions(client: SupabaseClient, org: string, grants: string[]) {
 if (!grants.length) return { data: [] as AmBranchOption[], error: null };
 return client.from('branches').select('id,branch_code,branch_name').eq('organization_id',org)
  .eq('status','ACTIVE').in('id',grants).order('branch_code');
}

export async function readAmCommand(client: SupabaseClient, org: string, actor: string,
  branches: AmBranchOption[], selected: string, range: ReturnType<typeof amReportPeriod>) {
 const ids = [...new Set(branches.map(row => row.id))];
 const visible = selected ? ids.filter(id => id === selected) : ids;
 const works = visible.length > 0;
 const scoped = works ? visible : ['00000000-0000-0000-0000-000000000000'];
 const todayStart = `${range.to}T00:00:00+08:00`;
 const [rollups, qr, shifts, bookings, approvals, issues, locations] = await Promise.all([
  works ? readMytPosRollups(client,org,visible,range.from,range.to) : { data: [], error:null },
  client.rpc('read_am_qr_position'),
  client.from('pos_operational_shifts').select('id,branch_id,shift_number,status,opened_at,closed_at')
   .eq('organization_id',org).in('branch_id',scoped).or(`status.eq.OPEN,closed_at.gte.${todayStart}`).order('opened_at',{ascending:false}),
  client.from('bookings').select('id,branch_id,title,scheduled_date,status,updated_at')
   .eq('organization_id',org).eq('assigned_to',actor).in('branch_id',scoped).in('status',['PENDING','CONFIRMED']).order('scheduled_date').limit(25),
  client.from('approval_requests').select('id,branch_id,entity_id,title,entity_type,created_at,assigned_to')
   .eq('organization_id',org).in('branch_id',scoped).eq('status','PENDING').in('entity_type',AM_APPROVAL_TYPES).order('created_at').limit(40),
  client.from('maintenance_reports').select('id,branch_id,title,priority,status,preferred_visit_date,updated_at,assignee:profiles!maintenance_reports_assigned_to_fkey(full_name)')
   .eq('organization_id',org).in('branch_id',scoped).not('status','in','(RESOLVED,CANCELLED)')
   .order('updated_at',{ascending:false}).limit(250),
  selected ? client.from('inventory_locations').select('id').eq('organization_id',org).in('branch_id',scoped)
   .eq('location_type','BRANCH_KIOSK').eq('is_active',true).order('id') : { data: [], error: null },
 ]);
 const latestShifts = new Map<string,AmShift>();
 for (const shift of (shifts.data ?? []) as AmShift[]) {
  if (!latestShifts.has(shift.branch_id) || (shift.status === 'OPEN' && latestShifts.get(shift.branch_id)?.status !== 'OPEN')) latestShifts.set(shift.branch_id,shift);
 }
 const shift = latestShifts.get(selected);
 const locationIds = (locations.data ?? []).map(row => row.id as string);
 const countIds = (approvals.data ?? []).filter(row => row.entity_type === 'STOCK_TRANSFER').map(row => row.entity_id);
 const approverIds = [...new Set((approvals.data ?? []).flatMap(row => row.assigned_to ? [row.assigned_to] : []))];
 const [balances,counts,inbound,members,stockApprovals,approvers] = await Promise.all([
  locationIds.length ? client.from('inventory_balances').select('location_id,quantity,unit,updated_at,item:stock_items(name,item_code,base_unit,min_threshold,critical_threshold)')
   .eq('organization_id',org).in('location_id',locationIds).order('location_id').limit(200) : {data: [],error:null},
  locationIds.length ? client.from('stock_counts').select('id',{count:'exact',head:true}).eq('organization_id',org).in('location_id',locationIds).eq('status','PENDING') : null,
  locationIds.length ? client.from('stock_transfers').select('id',{count:'exact',head:true}).eq('organization_id',org).in('to_location_id',locationIds).eq('status','IN_TRANSIT') : null,
  shift ? client.from('pos_shift_staff_members').select('full_name,status,started_at,ended_at').eq('organization_id',org)
   .eq('branch_id',selected).eq('shift_id',shift.id).in('status',['ACTIVE','ENDED']).order('started_at') : {data:[],error:null},
  countIds.length ? client.from('stock_counts').select('id').eq('organization_id',org).in('id',countIds).eq('status','PENDING') : {data:[],error:null},
  approverIds.length ? client.from('profiles').select('id,full_name').eq('organization_id',org).in('id',approverIds) : {data:[],error:null},
 ]);
 const validCounts = new Set((stockApprovals.data ?? []).map(row => row.id));
 const approverNames = new Map((approvers.data ?? []).map(row => [row.id,row.full_name]));
 return {
  branches: branches.filter(row => visible.includes(row.id)),
  rollups: rollups.error ? null : rollups.data ?? [],
  qr: qr.error ? null : (qr.data ?? []) as AmQr[],
  shifts: shifts.error ? null : latestShifts,
  tasks: bookings.error ? null : bookings.data ?? [],
  approvals: approvals.error || stockApprovals.error ? null : (approvals.data ?? [])
   .filter(row => row.entity_type !== 'STOCK_TRANSFER' || validCounts.has(row.entity_id))
   .map(row => ({...row, owner: approverNames.get(row.assigned_to) ?? null})),
  issues: issues.error ? null : issues.data ?? [],
  details: {
   hasKiosk: locations.error ? null : locationIds.length > 0,
   balances: balances.error ? null : balances.data ?? [],
   pendingCounts: counts?.count ?? null, inbound: inbound?.count ?? null,
   members: members.error ? null : members.data ?? [],
  },
  checkedAt: new Date().toISOString(),
 };
}
