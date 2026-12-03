import type { SupabaseClient } from '@supabase/supabase-js';
import type { CountReviewStockItem } from '@/lib/inventory/types';
import { addCalendarDays, mytDate, mytDayRange } from '@/lib/myt';

type Option = { id: string; name: string };
export type OmKioskStock = CountReviewStockItem & {
 quantity: number | null;
 reported_unit: string | null;
 updated_at: string | null;
 min_threshold: number | null;
 critical_threshold: number | null;
};
export type OmKioskBranch = Option & {
 code: string;
 managers: string[];
 recorded_sales: number | null;
 cash: number | null;
 confirmed_qr: number | null;
 transactions: number | null;
 qr_review_attempts: number;
 has_kiosk: boolean;
 stock: OmKioskStock[];
 pending_counts: number | null;
 inbound_transfers: number | null;
 shift: {
  number: string;
  status: 'OPEN' | 'CLOSED';
  opened_at: string;
  actual_ended_at: string | null;
  members: { name: string; active: boolean; started_at: string; ended_at: string | null }[];
 } | null;
};
export type OmKioskDashboardData = {
 from: string;
 to: string;
 generated_at: string;
 managers: Option[];
 branches: (Option & { code: string })[];
 rows: OmKioskBranch[];
};

export type OmDashboardQuery = Record<string, string | string[] | undefined>;
type OmFilters = { p_am_id: string | null; p_branch_id: string | null; p_from: string; p_to: string };
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function parseOmDashboardFilters(query: OmDashboardQuery, today = mytDate()): OmFilters | null {
 const one = (key: string) => query[key] || '';
 const am = one('om_am');
 const branch = one('om_branch');
 const from = one('om_from') || today;
 const to = one('om_to') || today;
 if (typeof am !== 'string' || typeof branch !== 'string' || typeof from !== 'string' || typeof to !== 'string'
  || (am && !uuid.test(am)) || (branch && !uuid.test(branch))
  || !mytDayRange(from) || !mytDayRange(to) || from < '1900-01-01'
  || from > to || to > today || to > addCalendarDays(from, 30)) return null;
 return { p_am_id: am || null, p_branch_id: branch || null, p_from: from, p_to: to };
}

export async function readOmKioskDashboard(client: SupabaseClient, query: OmDashboardQuery) {
 const filters = parseOmDashboardFilters(query);
 if (!filters) return { kind: 'invalid' } as const;
 const { data, error } = await client.rpc('read_om_kiosk_dashboard', filters);
 if (error?.code === 'PGRST202') return { kind: 'not_configured' } as const;
 if (error?.code === '42501') return { kind: 'outside_scope' } as const;
 if (error) {
  console.error('[om-kiosk-dashboard]', error.code);
  return { kind: 'unavailable' } as const;
 }
 if (data === null) return { kind: 'not_configured' } as const;
 return { kind: 'ready', filters, data: data as OmKioskDashboardData } as const;
}
