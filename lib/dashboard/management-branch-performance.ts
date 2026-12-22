import type { MytPosRollup } from '@/lib/pos/myt-rollups';

export type ManagementBranch = {
 id: string;
 branch_code: string;
 branch_name: string;
 region_id: string | null;
};

export function rankManagementBranches(
 branches: readonly ManagementBranch[],
 regions: readonly { id: string; name: string }[],
 rollups: readonly MytPosRollup[] | null,
 managers: readonly { branch_id: string; name: string }[] | null,
) {
 const branchById = new Map(branches.map(branch => [branch.id, branch]));
 const regionNames = new Map(regions.map(region => [region.id, region.name]));
 const totals = new Map<string, { sales: number; confirmed: number }>();
 const managersByBranch = new Map<string, Set<string>>();

 for (const row of rollups ?? []) {
  if (!branchById.has(row.branch_id)) continue;
  const tally = totals.get(row.branch_id) ?? { sales: 0, confirmed: 0 };
  tally.sales += Math.round(Number(row.total_sales) * 100);
  tally.confirmed += Math.round(Number(row.total_cash) * 100) + Math.round(Number(row.total_qr) * 100);
  totals.set(row.branch_id, tally);
 }

 for (const manager of managers ?? []) {
  const name = manager.name.trim();
  if (!name || !branchById.has(manager.branch_id)) continue;
  const names = managersByBranch.get(manager.branch_id) ?? new Set<string>();
  names.add(name);
  managersByBranch.set(manager.branch_id, names);
 }

 const ranked = Array.from(branchById.values(), branch => {
  const tally = totals.get(branch.id);
  return {
   branch,
   sales: tally ? tally.sales / 100 : null,
   confirmed: tally ? tally.confirmed / 100 : null,
  };
 }).sort((a, b) => (b.sales ?? -Infinity) - (a.sales ?? -Infinity)
  || a.branch.branch_code.localeCompare(b.branch.branch_code, 'ms'));

 type Group = {
  id: string | null;
  name: string;
  managers: Set<string>;
  rows: typeof ranked;
  salesCents: number | null;
 };
 const grouped = new Map<string | null, Group>();
 for (const row of ranked) {
  const id = row.branch.region_id;
  const group = grouped.get(id) ?? {
   id, name: (id && regionNames.get(id)) || 'Kawasan belum ditetapkan', managers: new Set<string>(), rows: [], salesCents: null,
  };
  group.rows.push(row);
  if (row.sales !== null) group.salesCents = (group.salesCents ?? 0) + Math.round(row.sales * 100);
  for (const name of managersByBranch.get(row.branch.id) ?? []) group.managers.add(name);
  grouped.set(id, group);
 }
 const groups = Array.from(grouped.values())
  .sort((a, b) => (b.salesCents ?? -Infinity) - (a.salesCents ?? -Infinity) || a.name.localeCompare(b.name, 'ms'))
  .map(({ salesCents, managers: names, ...group }) => ({
   ...group,
   managers: managers === null ? null : Array.from(names).sort((a, b) => a.localeCompare(b, 'ms')),
   sales: salesCents === null ? null : salesCents / 100,
  }));
 const overall = Array.from(totals.values()).reduce((sum, tally) => ({
  sales: sum.sales + tally.sales, confirmed: sum.confirmed + tally.confirmed,
 }), { sales: 0, confirmed: 0 });
 return {
  ranked,
  groups,
  overall: totals.size ? { sales: overall.sales / 100, confirmed: overall.confirmed / 100 } : null,
 };
}
