import { describe, expect, it } from 'vitest';
import { managementDashboardReturn, managementView } from './management-view';

describe('management presentation', () => {
 it('uses group ownership metadata only for the Owner presentation', () => {
  expect(managementView('SUPER_ADMIN',{group_owner:true})).toBe('owner');
  expect(managementView('SUPER_ADMIN',{dashboard_label:'Pemilik Kumpulan'})).toBe('admin');
  expect(managementView('ADMIN',{group_owner:true})).toBe('admin');
  expect(managementView('AREA_MANAGER',{group_owner:true})).toBeNull();
 });
 it('keeps valid dashboard filters and rejects redirect or invalid scope input', () => {
  expect(managementDashboardReturn('/dashboard?hq_period=week&hq_branch=00000000-0000-0000-0000-000000000001'))
   .toBe('/dashboard?hq_period=week&hq_branch=00000000-0000-0000-0000-000000000001');
  for (const invalid of ['//other.site','/dashboard#x','/dashboard?next=//other.site','/dashboard?hq_region=bad','/dashboard?hq_period=today&hq_period=week']) {
   expect(managementDashboardReturn(invalid)).toBeNull();
  }
 });
});
