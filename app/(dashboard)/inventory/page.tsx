import { redirect } from 'next/navigation';
import { getCurrentProfile } from '@/lib/auth/session';
import { resolveScopedBranches } from '@/lib/auth/branch-scope';
import { createClient } from '@/lib/supabase/server';
import { isAdminRole } from '@/lib/auth/permissions';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * Satu URL /inventory - server pilih komponen ikut role.
 * AM: area-manager-inventory-dashboard (tiada dropdown HQ)
 * Lain: inventory-dashboard
 */
export default async function InventoryPage({ searchParams }: { searchParams: Promise<{ branch?: string | string[] }> }) {
 const profile = await getCurrentProfile();
 if (!profile) {
 redirect('/login');
 }

 const deployCommit =
 process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? undefined;

 if (profile.role === 'AREA_MANAGER') {
 const { branch } = await searchParams;
 let initialBranchId: string | undefined;
 if (typeof branch === 'string' && branch) {
  const client = await createClient();
  try {
   initialBranchId = (await resolveScopedBranches(client,profile,branch)).branchId ?? undefined;
  } catch {
   redirect('/inventory');
  }
 }
 const { AreaManagerInventoryDashboard } = await import(
 '@/components/inventory/area-manager-inventory-dashboard');
 return (
 <AreaManagerInventoryDashboard
 serverProfile={{
 role: profile.role,
 branch_id: profile.branch_id,
 region_id: profile.region_id,
 full_name: profile.full_name,
 }}
 deployCommit={deployCommit}
 initialBranchId={initialBranchId}
 />);
 }

 const { InventoryDashboard } = await import('@/components/inventory/inventory-dashboard');
 const { branch } = await searchParams;
 let initialBranchId: string | undefined;
 if (isAdminRole(profile.role) && typeof branch === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(branch)) {
  try {
   initialBranchId = (await resolveScopedBranches(await createClient(),profile,branch)).branchId ?? undefined;
  } catch {
   redirect('/inventory');
  }
 }
 return <InventoryDashboard key={initialBranchId ?? 'inventory'} initialBranchId={initialBranchId} />;
}
