import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
 profile: vi.fn(), branch: vi.fn(), from: vi.fn(), admin: vi.fn(), result: vi.fn(),
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentProfile: m.profile }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ from: m.from }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: m.admin }));
vi.mock('@/lib/pos/access', async (importOriginal) => ({
 ...await importOriginal<typeof import('@/lib/pos/access')>(),
 assertCanAccessPosBranch: m.branch,
}));

import { GET as shiftReport } from './route';
import { GET as branchOverview } from '../branch-overview/route';

const branch = '55555555-5555-4555-8555-555555555555';
const shift = '66666666-6666-4666-8666-666666666666';
const url = (route: string, params: string) => new Request(`https://rkj.local/api/pos/${route}?${params}`);
const report = () => shiftReport(url('shift-report', `branch_id=${branch}&shift_id=${shift}`));
const overview = () => branchOverview(url('branch-overview', `branch_id=${branch}`));

beforeEach(() => {
 vi.resetAllMocks();
 m.profile.mockResolvedValue({ role: 'AREA_MANAGER', id: 'am', organization_id: 'org' });
 m.branch.mockResolvedValue({ id: branch });
 const scoped = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), not: vi.fn().mockReturnThis(),
  maybeSingle: m.result };
 m.from.mockReturnValue(scoped);
});

describe('scope for POS operations read endpoints', () => {
 it('rejects unauthenticated requests before business data reads', async () => {
  m.profile.mockResolvedValue(null);
  expect((await report()).status).toBe(401);
  expect((await overview()).status).toBe(401);
  expect(m.from).not.toHaveBeenCalled();
  expect(m.admin).not.toHaveBeenCalled();
 });
 it('rejects managers outside their assigned branch', async () => {
  m.branch.mockRejectedValue(new Error('outside scope'));
  expect((await report()).status).toBe(403);
  expect((await overview()).status).toBe(403);
  expect(m.from).not.toHaveBeenCalled();
  expect(m.admin).not.toHaveBeenCalled();
 });
 it('does not open shift data if the exact operational closed shift is missing', async () => {
  m.result.mockResolvedValue({ data: null, error: null });
  expect((await report()).status).toBe(404);
  expect(m.from).toHaveBeenCalledWith('pos_operational_shifts');
  expect(m.admin).not.toHaveBeenCalled();
 });
 it('does not disclose another staff member’s report or grant staff a dashboard view', async () => {
  m.profile.mockResolvedValue({ role: 'STAFF', id: 'staff', organization_id: 'org' });
  m.result.mockResolvedValue({ data: { id: shift, closed_by: 'other-staff' }, error: null });
  expect((await report()).status).toBe(403);
  expect((await overview()).status).toBe(403);
  expect(m.admin).not.toHaveBeenCalled();
 });
});
