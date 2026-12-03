import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PATCH } from './route';

const mocks = vi.hoisted(() => ({
 createAdminClient: vi.fn(),
 createClient: vi.fn(),
 createServiceClient: vi.fn(),
 getCurrentProfile: vi.fn(),
 sourceScope: vi.fn(),
 branchScope: vi.fn(),
 rpc: vi.fn(),
 from: vi.fn(),
 update: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
 createClient: mocks.createClient,
 createServiceClient: mocks.createServiceClient,
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock('@/lib/auth/session', () => ({ getCurrentProfile: mocks.getCurrentProfile }));
vi.mock('@/lib/security/rate-limit', () => ({ enforceRateLimit: () => null }));
vi.mock('@/lib/settings/personnel-access', () => ({
 assertCanManagePersonnel: (value: unknown) => value,
 assertStaffTargetInScope: mocks.sourceScope,
 assertBranchInPersonnelScope: mocks.branchScope,
}));

const context = { params: Promise.resolve({ id: 'staff' }) };
function request(data: unknown) {
 return new Request('https://rkj.example/api/settings/staff/staff', { method: 'PATCH', body: JSON.stringify(data) });
}

beforeEach(() => {
 vi.resetAllMocks();
 mocks.getCurrentProfile.mockResolvedValue({ id: 'om', organization_id: 'org', role: 'OPERATION_MANAGER' });
 const preimage = {
  id: 'staff', staff_code: 'S001', profile_id: 'staff-login', branch_id: 'source',
  worker_type: 'FOREIGN', full_name: 'Test Staff',
 };
 const query = {
  select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), update: mocks.update,
  single: vi.fn().mockResolvedValue({ data: preimage }),
 };
 mocks.from.mockReturnValue(query);
 mocks.createClient.mockResolvedValue({ from: mocks.from });
 mocks.createAdminClient.mockReturnValue({ rpc: mocks.rpc });
 mocks.branchScope.mockResolvedValue('destination');
});

describe('PATCH staff placement', () => {
 it('calls one atomic RPC through the cookie-free service client', async () => {
  const output = {
   staff: { id: 'staff', branch_id: 'destination' },
   placement: { changed: true, pos_state: 'PROFILE_ALIGNED', effective_at: '2026-12-03T03:00:00Z' },
  };
  mocks.rpc.mockResolvedValue({ data: output, error: null });
  const response = await PATCH(request({ branch_id: 'destination', full_name: 'Test Staff' }), context);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(output);
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('update_staff_branch_placement', {
   p_actor_id: 'om', p_staff_id: 'staff', p_expected_branch_id: 'source',
   p_expected_profile_id: 'staff-login', p_destination_branch_id: 'destination',
   p_changes: { full_name: 'Test Staff' },
  });
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.createServiceClient).not.toHaveBeenCalled();
 });

 it('does not report success or fall back to split writes if the transaction fails', async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: { code: '23514', message: 'Pindahan tidak disimpan.' } });
  const response = await PATCH(request({ branch_id: 'destination' }), context);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'Pindahan tidak disimpan.' });
  expect(mocks.update).not.toHaveBeenCalled();
 });

 it.each(['sourceScope', 'branchScope'] as const)('rejects a transfer denied by %s before RPC', async (scope) => {
  mocks[scope].mockRejectedValue(new Error('Cawangan di luar skop.'));
  expect((await PATCH(request({ branch_id: 'destination' }), context)).status).toBe(403);
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
 });

 it('keeps an unlinked account distinct from a POS-aligned placement', async () => {
  mocks.rpc.mockResolvedValue({ data: {
   staff: { id: 'staff', branch_id: 'destination', profile_id: null },
   placement: { changed: true, pos_state: 'PROFILE_UNLINKED' },
  }, error: null });
  const response = await PATCH(request({ branch_id: 'destination' }), context);
  expect(response.status).toBe(200);
  expect((await response.json()).placement.pos_state).toBe('PROFILE_UNLINKED');
 });

 it('does not provision a login as a side effect of a branch edit', async () => {
  expect((await PATCH(request({ branch_id: 'destination', create_portal_account: true }), context)).status).toBe(400);
  expect(mocks.createAdminClient).not.toHaveBeenCalled();
 });

 it('does not return success when the database confirmation is missing', async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: null });
  expect((await PATCH(request({ branch_id: 'destination' }), context)).status).toBe(503);
  expect(mocks.update).not.toHaveBeenCalled();
 });
});
