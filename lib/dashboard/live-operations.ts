import type { SupabaseClient } from '@supabase/supabase-js';
import type { Profile } from '@/types/database';
import { resolveScopedBranches } from '@/lib/auth/branch-scope';
import { readOmRoster } from '@/lib/dashboard/om-am-supervision';
import { mytDate } from '@/lib/myt';

export type LiveBranch = {
 id: string;
 code: string;
 name: string;
 region: string;
 shift: { id: string; number: string; openedAt: string } | null;
 lastClose: { id: string; number: string; at: string; expected: number | null; counted: number | null } | null;
 counter: { name: string; awaySince: string | null; reason: string | null }[] | null;
 blockedQr: number | null;
 activeQr?: number | null;
 hqQr?: number | null;
};

export type LiveOperations = {
 checkedAt: string;
 branches: LiveBranch[];
 lateTasks?: {id:string; title:string; branchId:string; due:string}[] | null;
};
const roles = new Set(['AREA_MANAGER', 'OPERATION_MANAGER', 'ADMIN', 'SUPER_ADMIN']);

export function canReadLiveOperations(role: string) {
 return roles.has(role);
}

export async function readLiveOperations(client: SupabaseClient, profile: Profile): Promise<LiveOperations> {
 const checkedAt = new Date().toISOString();
 const scope = profile.role === 'OPERATION_MANAGER'
  ? await readOmRoster().then(rows => {
    if (!rows) throw new Error('Skop operasi OM tidak tersedia');
    return Array.from(new Set(rows.map(row => row.branchId)));
   })
  : (await resolveScopedBranches(client, profile)).branchIds;
 if (scope?.length === 0) return { checkedAt, branches: [] };

 type Shift = { id: string; shift_number: string; opened_at: string; closed_at: string | null; expected_cash: number | null; closing_cash: number | null };
 type Branch = { id: string; branch_code: string; branch_name: string; region: { name: string } | null; opened: Shift[]; closed: Shift[] };
 const query = client.from('branches').select(`
  id,branch_code,branch_name,region:regions!branches_region_id_fkey(name),
  opened:pos_operational_shifts!pos_shifts_branch_id_fkey(id,shift_number,opened_at),
  closed:pos_operational_shifts!pos_shifts_branch_id_fkey(id,shift_number,closed_at,expected_cash,closing_cash)
 `).eq('organization_id', profile.organization_id).eq('status', 'ACTIVE')
  .eq('opened.organization_id', profile.organization_id).eq('opened.status', 'OPEN')
  .order('opened_at', { referencedTable: 'opened', ascending: false }).limit(1, { referencedTable: 'opened' })
  .eq('closed.organization_id', profile.organization_id).eq('closed.status', 'CLOSED').not('closed.closed_at', 'is', null)
  .order('closed_at', { referencedTable: 'closed', ascending: false }).order('id', { referencedTable: 'closed', ascending: false }).limit(1, { referencedTable: 'closed' })
  .order('branch_code');
 const [branches, qr] = await Promise.all([
  (scope ? query.in('id', scope) : query).returns<Branch[]>(),
  profile.role === 'OPERATION_MANAGER' ? null : client.rpc('read_management_qr_position'),
 ]);
 if (branches.error) throw new Error('Status cawangan tidak tersedia');
 const ids = branches.data.flatMap(branch => branch.opened.map(shift => shift.id));
 const branchIds = branches.data.map(branch=>branch.id);
 const lateTasks = branchIds.length ? await client.from('bookings').select('id,title,branch_id,scheduled_date')
  .eq('organization_id',profile.organization_id).in('branch_id',branchIds).in('status',['PENDING','CONFIRMED'])
  .lt('scheduled_date',mytDate()).order('scheduled_date').limit(20) : {data:[],error:null};
 const [members, away] = ids.length ? await Promise.all([
  client.from('pos_shift_staff_members').select('shift_id,branch_id,profile_id,full_name')
   .eq('organization_id', profile.organization_id).eq('status', 'ACTIVE').in('shift_id', ids).limit(1000),
  client.from('pos_staff_presence_logs').select('shift_id,branch_id,staff_profile_id,left_at,reason')
   .eq('organization_id', profile.organization_id).eq('status', 'OUT').in('shift_id', ids).limit(1000),
 ]) : [{ data: [], error: null }, { data: [], error: null }];
 const staffAvailable = !members.error && !away.error && (members.data?.length ?? 0) < 1000 && (away.data?.length ?? 0) < 1000;
 const qrByBranch = new Map(((qr?.data ?? []) as {branch_id:string;blocked:number;active:number;hq:number}[]).map(row => [row.branch_id,row]));

 return { checkedAt, lateTasks:lateTasks.error ? null : (lateTasks.data??[]).map(task=>({
  id:task.id,title:task.title,branchId:task.branch_id,due:task.scheduled_date,
 })), branches: branches.data.map(branch => {
  const open = branch.opened[0], closed = branch.closed[0];
  const counter = open && staffAvailable ? (members.data ?? [])
   .filter(member => member.shift_id === open.id && member.branch_id === branch.id)
   .map(member => {
    const log = (away.data ?? []).find(row => row.shift_id === open.id && row.branch_id === branch.id && row.staff_profile_id === member.profile_id);
    return { name: member.full_name, awaySince: log?.left_at ?? null,
     reason: profile.role === 'ADMIN' || profile.role === 'SUPER_ADMIN' ? log?.reason ?? null : null };
   }) : null;
  return { id: branch.id, code: branch.branch_code, name: branch.branch_name, region: branch.region?.name ?? 'Kawasan belum ditetapkan',
   shift: open ? {id:open.id, number:open.shift_number, openedAt:open.opened_at} : null,
   lastClose: closed?.closed_at ? {id:closed.id, number:closed.shift_number, at:closed.closed_at, expected:closed.expected_cash, counted:closed.closing_cash} : null,
   counter, blockedQr: qrByBranch.get(branch.id)?.blocked ?? null,
   activeQr:qrByBranch.get(branch.id)?.active??null,hqQr:qrByBranch.get(branch.id)?.hq??null };
 }) };
}
