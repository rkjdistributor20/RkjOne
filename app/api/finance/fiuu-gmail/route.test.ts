import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ profile: vi.fn(), client: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/auth/session', () => ({ getCurrentProfile: mocks.profile }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.client }));

import { GET, POST } from './route';

const url = 'https://rkj.example/api/finance/fiuu-gmail';
const profile = { id: 'actor', organization_id: 'organization', role: 'FINANCE' };
const payload = (body: object, origin = 'https://rkj.example') => new Request(url, {
 method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
});

beforeEach(() => {
 vi.resetAllMocks();
 mocks.profile.mockResolvedValue(profile);
 mocks.client.mockReturnValue({ rpc: mocks.rpc });
});

it('denies anonymous and cashier requests before opening the service client', async () => {
 mocks.profile.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...profile, role: 'STAFF' });
 expect((await GET(new Request(url))).status).toBe(401);
 expect((await POST(payload({ action: 'stop' }))).status).toBe(403);
 expect(mocks.client).not.toHaveBeenCalled();
});

it('validates filters and binds the reporting organization to the authenticated profile', async () => {
 expect((await GET(new Request(`${url}?from=2026-02-31`))).status).toBe(400);
 mocks.rpc.mockResolvedValue({ data: { matched: 2 }, error: null });
 const response = await GET(new Request(`${url}?branch=BR002&shift=CLOSED&organization=foreign`));
 expect(response.headers.get('cache-control')).toBe('private, no-store');
 expect(await response.json()).toEqual({ matched: 2 });
 expect(mocks.rpc).toHaveBeenCalledWith('fiuu_gmail_dashboard', {
  p_organization_id: profile.organization_id, p_actor_id: profile.id, p_branch: 'BR002',
  p_from: null, p_through: null, p_shift: 'CLOSED',
 });
});

it('rejects a cross-origin control and denies posting enablement to Finance', async () => {
 expect((await POST(payload({ action: 'stop' }, 'https://foreign.example'))).status).toBe(403);
 expect((await POST(payload({ action: 'enable_posting' }))).status).toBe(403);
 expect(mocks.client).not.toHaveBeenCalled();
 mocks.rpc.mockResolvedValue({ data: null, error: null });
 expect((await POST(payload({ action: 'stop' }))).status).toBe(200);
 expect(mocks.rpc).toHaveBeenCalledWith('fiuu_gmail_control', {
  p_organization_id: profile.organization_id, p_actor_id: profile.id, p_action: 'stop',
 });
});

it.each(['FINANCE', 'SUPER_ADMIN'])('denies both posting actions to %s before opening the service client', async role => {
 mocks.profile.mockResolvedValue({ ...profile, role });
 for (const action of ['match', 'enable_posting']) {
  const response = await POST(payload({ action, messageId: 'abcdef1234567890' }));
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ status: 'DISABLED' });
 }
 expect(mocks.client).not.toHaveBeenCalled();
});

it('keeps scan requests and owner scan-only controls available', async () => {
 mocks.rpc.mockResolvedValue({ data: null, error: null });
 expect(await (await POST(payload({ action: 'scan' }))).json()).toEqual({ status: 'QUEUED' });
 expect((await POST(payload({ action: 'scan_only' }))).status).toBe(403);
 mocks.profile.mockResolvedValue({ ...profile, role: 'SUPER_ADMIN' });
 expect((await POST(payload({ action: 'scan_only' }))).status).toBe(200);
 expect(mocks.rpc).toHaveBeenLastCalledWith('fiuu_gmail_control', {
  p_organization_id: profile.organization_id, p_actor_id: profile.id, p_action: 'scan_only',
 });
});
