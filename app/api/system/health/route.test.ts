import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const fake = vi.hoisted(() => ({
 profile: vi.fn(),
 admin: vi.fn(),
 snapshot: vi.fn(),
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentProfile: fake.profile }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: fake.admin }));
vi.mock('@/lib/system/health', () => ({ buildSystemHealthSnapshot: fake.snapshot }));

beforeEach(() => { vi.resetAllMocks(); });

describe('admin system health endpoint', () => {
 it.each([[null, 401], [{ role: 'STAFF' }, 403], [{ role: 'OPERATION_MANAGER' }, 403]])(
  'does not use the admin DB client for an unauthorized request',
  async (profile, status) => {
   fake.profile.mockResolvedValue(profile);
   const response = await GET();
   expect(response.status).toBe(status);
   expect(response.headers.get('cache-control')).toBe('no-store');
   expect(fake.admin).not.toHaveBeenCalled();
  },
 );

 it.each(['ADMIN', 'SUPER_ADMIN'])('allows authorized %s without caching data', async (role) => {
  fake.profile.mockResolvedValue({ role });
  fake.snapshot.mockResolvedValue({ overall: 'WARN' });
  const response = await GET();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({ snapshot: { overall: 'WARN' } });
 });

 it('does not expose internal errors', async () => {
  fake.profile.mockResolvedValue({ role: 'SUPER_ADMIN' });
  fake.admin.mockImplementation(() => { throw new Error('raw configuration detail'); });
  const response = await GET();
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: 'Gagal semak kesihatan sistem' });
 });
});
