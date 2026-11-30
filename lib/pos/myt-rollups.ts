import type { SupabaseClient } from '@supabase/supabase-js';

export type MytPosRollup = {
 branch_id: string;
 summary_date: string;
 total_sales: number;
 total_cash: number;
 total_qr: number;
 transaction_count: number;
 void_count: number;
 refund_count: number;
};

export async function readMytPosRollups(
 client: SupabaseClient, organizationId: string, branches: string[] | null, from: string, to: string,
) {
 // One row per day/branch. Paginate the bounded aggregate, not the payment ledger.
 const pageSize = 500;
 const result: MytPosRollup[] = [];
 for (let offset = 0; ; offset += pageSize) {
  const { data, error } = await client.rpc('read_myt_pos_rollups', {
   p_org_id: organizationId, p_branch_ids: branches, p_from: from, p_to: to,
  }).order('summary_date').order('branch_id').range(offset, offset + pageSize - 1);
  if (error) return { data: null, error };
  const rows = (data ?? []) as MytPosRollup[];
  result.push(...rows);
  if (rows.length < pageSize) return { data: result, error: null };
 }
}
