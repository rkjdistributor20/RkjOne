import { cache } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { mytDate } from '@/lib/myt';

export const OM_APPROVAL_TYPES = ['SHIFT', 'POS_SHIFT_STAFF', 'STOCK_TRANSFER', 'STOCK_ADJUSTMENT', 'STOCK_WRITE_OFF'];

export type OmAssignment = {
 managerId: string;
 managerName: string;
 branchId: string;
 branchCode: string;
 branchName: string;
 regionId: string;
 regionName: string;
};

export type OmBranchDetail = {
 sales: { summary_date: string; total_sales: number; total_cash: number; total_qr: number; transaction_count: number }[];
 qr: { id: string; amount_rm: number; provider: string; status: string; review_status: string | null; created_at: string }[];
};

export type AmTaskNotice = { id: string; booking_id: string; title: string; message: string; created_at: string };

export async function readAmTaskNotices(client: SupabaseClient): Promise<AmTaskNotice[]> {
 const { data, error } = await client.rpc('read_am_task_notifications').order('created_at', { ascending: false }).limit(15);
 if (error && error.code !== 'PGRST202') console.error('[am-task-notices]', error.code);
 return data ?? [];
}

export async function readOmBranchDetail(client: SupabaseClient, branch: string, from: string, to: string): Promise<OmBranchDetail | null> {
 const { data, error } = await client.rpc('read_om_am_branch_detail', { p_branch: branch, p_from: from, p_to: to });
 if (error) console.error('[om-am-branch-detail]', error.code);
 return data ?? null;
}

export const readOmRoster = cache(async (): Promise<OmAssignment[] | null> => {
 const client = await createClient() as SupabaseClient;
 const { data, error } = await client.rpc('read_om_am_roster');
 if (error) {
  if (error.code !== 'PGRST202') console.error('[om-am-roster]', error.code);
  return null;
 }
 return data ?? [];
});

export async function readOmActions(client: SupabaseClient, org: string, assignments: OmAssignment[]) {
 const branches = [...new Set(assignments.map(row => row.branchId))];
 const managers = [...new Set(assignments.map(row => row.managerId))];
 if (!branches.length) return { tasks: [], approvals: [], issues: [], unavailable: false };
 const today = mytDate();
 const bookingQuery = () => client.from('bookings')
  .select('id,title,status,priority,branch_id,assigned_to,created_by,scheduled_date,scheduled_time,updated_at')
  .eq('organization_id', org).in('branch_id', branches).in('assigned_to', managers);
 const [overdue, upcoming, approvals, issues] = await Promise.all([
  bookingQuery().in('status', ['PENDING','CONFIRMED']).lt('scheduled_date', today)
   .order('scheduled_date').limit(30),
  bookingQuery().in('status', ['PENDING','CONFIRMED','COMPLETED','CANCELLED','NO_SHOW'])
   .or(`scheduled_date.gte.${today},updated_at.gte.${today}T00:00:00+08:00`)
   .order('updated_at', { ascending: false }).limit(30),
  client.from('approval_requests').select('id,title,entity_type,branch_id,created_at')
   .eq('organization_id', org).eq('status','PENDING').in('branch_id', branches)
   .in('entity_type', OM_APPROVAL_TYPES).order('created_at').limit(30),
  client.from('maintenance_reports')
   .select('id,report_number,title,priority,status,branch_id,assigned_to,updated_at,assignee:profiles!maintenance_reports_assigned_to_fkey(full_name)')
   .eq('organization_id',org).in('branch_id',branches).not('status','in','(RESOLVED,CANCELLED)')
   .order('updated_at', { ascending: false }).limit(50),
 ]);
 const allowedPairs = new Set(assignments.map(row => `${row.managerId}/${row.branchId}`));
 const tasks = Array.from(new Map([...(overdue.data ?? []), ...(upcoming.data ?? [])]
  .filter(row => allowedPairs.has(`${row.assigned_to}/${row.branch_id}`))
  .map(row => [row.id, row])).values());
 const rank: Record<string, number> = { URGENT: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
 return {
  tasks, approvals: approvals.data ?? [],
  issues: (issues.data ?? []).sort((a,b) => (rank[a.priority] ?? 4) - (rank[b.priority] ?? 4)),
  unavailable: [overdue, upcoming, approvals, issues].some(result => Boolean(result.error)),
 };
}
