import { describe, expect, it } from 'vitest';
import { parseOmDashboardFilters } from './om-kiosk-dashboard';

const day = '2026-12-03';
const am = '10000000-0000-4000-8000-000000000005';
const branch = '10000000-0000-4000-8000-000000000011';

describe('OM kiosk dashboard filters', () => {
 it('uses the MYT calendar date when no period is supplied', () => {
  expect(parseOmDashboardFilters({}, day)).toEqual({
   p_am_id: null, p_branch_id: null, p_from: day, p_to: day,
  });
 });

 it('parses explicit IDs and a bounded date range', () => {
  expect(parseOmDashboardFilters({ om_am: am, om_branch: branch, om_from: '2026-11-03', om_to: day }, day)).toEqual({
   p_am_id: am, p_branch_id: branch, p_from: '2026-11-03', p_to: day,
  });
 });

 it.each([
  { om_from: '2026-11-02' },
  { om_from: '2026-11-31' },
  { om_to: '2026-12-04' },
  { om_to: '2026-12-02' },
  { om_branch: 'BR022' },
  { om_am: [am, am] },
 ])('rejects malformed, ambiguous or out-of-range input: %j', (query) => {
  expect(parseOmDashboardFilters(query, day)).toBeNull();
 });
});
