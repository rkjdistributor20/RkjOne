import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { provisionStaffPortalAccount } from './staff-auth';

describe('staff replacement provisioning', () => {
 it.each(['email_exists','user_already_exists'])('never overwrites Auth or staff on account collision %s', async (code) => {
  const createUser = vi.fn().mockResolvedValue({ error: { code, message: 'Email already exists' } });
  const updateUserById = vi.fn();
  const from = vi.fn();
  const client = { auth: { admin: { createUser, updateUserById } }, from } as unknown as SupabaseClient;
  await expect(provisionStaffPortalAccount(client, {
   staffId: 'new-staff', organizationId: 'org', staffCode: 'S1234',
   fullName: 'Synthetic replacement', branchId: 'branch', regionId: null, legalEntityId: 'company', createdBy: 'hq',
  })).rejects.toThrow('akaun lama tidak akan digunakan semula');
  expect(createUser).toHaveBeenCalledOnce();
  expect(updateUserById).not.toHaveBeenCalled();
  expect(from).not.toHaveBeenCalled();
 });

 it('does not report success when the new profile write did not match a row', async () => {
  const createUser = vi.fn().mockResolvedValue({ data: { user: { id: 'new-login' } }, error: null });
  const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
  const chain = { update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), maybeSingle };
  const from = vi.fn().mockReturnValue(chain);
  const client = { auth: { admin: { createUser } }, from } as unknown as SupabaseClient;
  await expect(provisionStaffPortalAccount(client, {
   staffId: 'new-staff', organizationId: 'org', staffCode: 'S1234',
   fullName: 'Synthetic replacement', branchId: 'branch', regionId: null, legalEntityId: 'company', createdBy: 'hq',
  })).rejects.toThrow('Profil bagi akaun baharu belum dapat disahkan');
  expect(from.mock.calls).toEqual([['profiles']]);
  expect(chain.eq).toHaveBeenCalledWith('id', 'new-login');
 });
});
