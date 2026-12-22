import { expect, it } from 'vitest';
import { rankManagementBranches, type ManagementBranch } from './management-branch-performance';
import type { MytPosRollup } from '@/lib/pos/myt-rollups';

function branch(id: string, region_id: string | null): ManagementBranch {
 return { id, branch_code: id, branch_name: id, region_id };
}

function sale(branch_id: string, total_sales: number, total_cash = 0, total_qr = 0): MytPosRollup {
 return { branch_id, total_sales, total_cash, total_qr, summary_date: '2026-12-22', transaction_count: 1, void_count: 0, refund_count: 0 };
}

const regions = [{ id: 'utara', name: 'Utara' }, { id: 'tengah', name: 'Tengah' }, { id: 'selatan', name: 'Selatan' }];

it('ranks regions by their aggregate and branches by recorded sales without double-counting shared AM branches', () => {
 const b1 = branch('BR001', 'utara');
 const result = rankManagementBranches(
  [b1, branch('BR002', 'utara'), b1, branch('BR013', 'tengah'), branch('BR014', 'tengah'), branch('BR023', 'selatan')],
  regions,
  [sale('BR001', 5.14), sale('BR001', 4.86), sale('BR002', 80, 50, 20), sale('BR013', 44), sale('BR014', 12), sale('BR023', 60), sale('outside', 1000)],
  [{ branch_id: 'BR001', name: 'Faiz' }, { branch_id: 'BR001', name: 'Amin' }, { branch_id: 'BR002', name: 'Faiz' }],
 );
 expect(result.groups.map(({ name, sales }) => [name, sales])).toEqual([['Utara', 90], ['Selatan', 60], ['Tengah', 56]]);
 expect(result.groups[0].rows.map(row => row.branch.id)).toEqual(['BR002', 'BR001']);
 expect(result.groups[0].managers).toEqual(['Amin', 'Faiz']);
 expect(result.overall).toEqual({ sales: 206, confirmed: 70 });
 expect(result.ranked.map(row => row.branch.id)).toEqual(['BR002', 'BR023', 'BR013', 'BR014', 'BR001']);
});

it('keeps recorded zero and negative sales separate from missing records and resolves ties by branch code', () => {
 const result = rankManagementBranches(
  ['BR006', 'BR009', 'BR008', 'BR007', 'BR010'].map(id => branch(id, null)),
  regions,
  [sale('BR006', -5), sale('BR008', 10), sale('BR007', 10), sale('BR009', 0)],
  null,
 );
 expect(result.groups[0].name).toBe('Kawasan belum ditetapkan');
 expect(result.groups[0].managers).toBeNull();
 expect(result.ranked.map(row => [row.branch.id, row.sales])).toEqual([
  ['BR007', 10], ['BR008', 10], ['BR009', 0], ['BR006', -5], ['BR010', null],
 ]);
 expect(rankManagementBranches([branch('BR006', 'utara')], regions, null, []).overall).toBeNull();
});
